package dev.oldtown.android.ui

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.AnchoredDraggableDefaults
import androidx.compose.foundation.gestures.AnchoredDraggableState
import androidx.compose.foundation.gestures.FlingBehavior
import androidx.compose.foundation.gestures.ScrollScope
import androidx.compose.foundation.gestures.DraggableAnchors
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.animateTo
import androidx.compose.foundation.gestures.anchoredDraggable
import androidx.compose.foundation.gestures.snapTo
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.core.app.ActivityCompat
import androidx.core.net.toUri
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import dev.oldtown.android.files.FileTransfers
import dev.oldtown.android.files.LocalMediaLibrary
import dev.oldtown.android.files.describe
import dev.oldtown.android.files.dropCameraPhoto
import dev.oldtown.android.files.newCameraPhoto
import dev.oldtown.android.ui.components.OtButton
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtTokens
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

@Stable
class GalleryState(initial: GalleryStop) {
    internal val drag = AnchoredDraggableState(initial)

    val height: Float get() = drag.offset.let { if (it.isNaN()) 0f else it }

    val stop: GalleryStop get() = drag.targetValue

    suspend fun lower() = drag.animateTo(GalleryStop.LOW)
}

private fun sheetScroll(drag: AnchoredDraggableState<GalleryStop>, fling: FlingBehavior) = object : NestedScrollConnection {
    private val scope = object : ScrollScope {
        override fun scrollBy(pixels: Float): Float = drag.dispatchRawDelta(pixels)
    }

    private suspend fun settle(velocity: Float) {
        with(fling) { scope.performFling(velocity) }
    }

    override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
        val dy = available.y
        return if (dy < 0 && source == NestedScrollSource.UserInput) Offset(0f, -drag.dispatchRawDelta(-dy)) else Offset.Zero
    }

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        val dy = available.y
        return if (dy > 0 && source == NestedScrollSource.UserInput) Offset(0f, -drag.dispatchRawDelta(-dy)) else Offset.Zero
    }

    override suspend fun onPreFling(available: Velocity): Velocity {
        val high = drag.anchors.positionOf(GalleryStop.HIGH)
        return if (available.y < 0 && drag.requireOffset() < high) {
            settle(-available.y)
            available
        } else {
            Velocity.Zero
        }
    }

    override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
        settle(-available.y)
        return available
    }
}

private fun mediaPermissions(): Array<String> = buildList {
    add(Manifest.permission.READ_MEDIA_IMAGES)
    add(Manifest.permission.READ_MEDIA_VIDEO)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) add(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
}.toTypedArray()

private val CELL_GAP = OtTokens.Space.xs
private val PICK = 26.dp
private val CONFIRM = 56.dp
private val TOOLBAR_SPACE = 104.dp

@Composable
fun GallerySheet(
    state: GalleryState,
    low: Float,
    high: Float,
    snapOpen: Boolean,
    imeAbove: () -> Int,
    attached: List<PendingFile>,
    onAttached: (List<PendingFile>) -> Unit,
    onConfirm: () -> Unit,
    onClose: () -> Unit,
) {
    val context = LocalContext.current
    val activity = LocalActivity.current
    val library = LocalMediaLibrary.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val c = Ot.colors
    val drag = state.drag
    val fling = AnchoredDraggableDefaults.flingBehavior(drag)
    val close by rememberUpdatedState(onClose)
    val current by rememberUpdatedState(attached)
    val add: (List<PendingFile>) -> Unit = { onAttached(addPending(current, it)) }

    LaunchedEffect(low, high) {
        drag.updateAnchors(
            DraggableAnchors {
                GalleryStop.HIDDEN at 0f
                GalleryStop.LOW at low
                GalleryStop.HIGH at high
            },
            drag.targetValue,
        )
    }
    LaunchedEffect(Unit) {
        if (drag.currentValue == GalleryStop.HIDDEN) {
            if (snapOpen) drag.snapTo(GalleryStop.LOW) else drag.animateTo(GalleryStop.LOW)
        }
        var previous = drag.settledValue
        snapshotFlow { drag.settledValue }.collect { value ->
            if (value != previous) {
                if (value == GalleryStop.HIDDEN) {
                    close()
                } else if (previous != GalleryStop.HIDDEN) {
                    haptic.performHapticFeedback(HapticFeedbackType.SegmentTick)
                }
                previous = value
            }
        }
    }

    var access by remember { mutableStateOf(library.access(context)) }
    var refresh by remember { mutableIntStateOf(0) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        val now = library.access(context)
        if (now != access) access = now
    }
    var media by remember { mutableStateOf(emptyList<PendingFile>()) }
    var exhausted by remember { mutableStateOf(false) }
    val grid = rememberLazyGridState()
    val leading = if (access == MediaAccess.PARTIAL) 2 else 1
    LaunchedEffect(access, refresh) {
        if (access == MediaAccess.NONE) {
            media = emptyList()
            exhausted = true
            return@LaunchedEffect
        }
        val first = safePage { library.page(context, 0, MEDIA_PAGE) }
        media = first
        exhausted = first.size < MEDIA_PAGE
        snapshotFlow { (grid.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) - leading to media.size }
            .collect { (last, loaded) ->
                if (needsMore(last, loaded, exhausted)) {
                    val next = safePage { library.page(context, loaded, MEDIA_PAGE) }
                    media = media + next.filterNot { n -> media.any { it.uri == n.uri } }
                    exhausted = next.size < MEDIA_PAGE
                }
            }
    }

    val askMedia = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val now = library.access(context)
        val blocked = activity != null && mediaPermissions().none { ActivityCompat.shouldShowRequestPermissionRationale(activity, it) }
        if (now == MediaAccess.NONE && blocked) SystemState.openAppSettings(context)
        access = now
        refresh++
    }
    var shot by rememberSaveable { mutableStateOf<String?>(null) }
    val takePicture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
        val uri = shot?.toUri() ?: return@rememberLauncherForActivityResult
        shot = null
        scope.launch {
            if (taken) {
                val file = withContext(Dispatchers.IO) { describe(context, uri) }
                add(listOf(PendingFile(uri.toString(), file.name, "image/jpeg", file.size)))
                refresh++
            } else {
                withContext(Dispatchers.IO) { runCatching { dropCameraPhoto(context, uri) } }
            }
        }
    }
    val shoot: () -> Unit = {
        val uri: Uri? = runCatching { newCameraPhoto(context) }.getOrNull()
        if (uri != null) {
            shot = uri.toString()
            try {
                takePicture.launch(uri)
            } catch (_: ActivityNotFoundException) {
                shot = null
                runCatching { dropCameraPhoto(context, uri) }
            }
        }
    }
    val askCamera = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) shoot()
    }
    val camera: () -> Unit = {
        if (context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            shoot()
        } else {
            askCamera.launch(Manifest.permission.CAMERA)
        }
    }
    val pickPhotos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(MAX_POST_FILES)) { uris ->
        if (uris.isNotEmpty()) attachUris(context, uris, scope, add)
    }
    val pickDocuments = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) attachUris(context, uris, scope, add)
    }
    val toggle: (PendingFile) -> Unit = { file ->
        if (canCheck(current, file.uri)) {
            haptic.performHapticFeedback(if (isChecked(current, file.uri)) HapticFeedbackType.ToggleOff else HapticFeedbackType.ToggleOn)
            onAttached(togglePending(current, file))
        } else {
            haptic.performHapticFeedback(HapticFeedbackType.Reject)
        }
    }

    Box(Modifier.fillMaxSize().testTag("gallery")) {
        val raised by remember(low) { derivedStateOf { state.height > low + 1f } }
        if (raised) {
            Box(
                Modifier
                    .fillMaxSize()
                    .graphicsLayer { alpha = ((state.height - low) / (high - low)).coerceIn(0f, 1f) }
                    .background(c.backdrop)
                    .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {
                        scope.launch { state.lower() }
                    }
                    .testTag("gallery-scrim"),
            )
        }
        val shape = RoundedCornerShape(topStart = OtTokens.Radius.sheet, topEnd = OtTokens.Radius.sheet)
        Box(
            Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .offset { IntOffset(0, imeAbove()) }
                .layout { measurable, constraints ->
                    val h = state.height.roundToInt().coerceAtLeast(0)
                    val placeable = measurable.measure(Constraints.fixed(constraints.maxWidth, h))
                    layout(placeable.width, h) { placeable.place(0, 0) }
                }
                .shadow(if (raised) 16.dp else 0.dp, shape, clip = false)
                .clip(shape)
                .background(c.card)
                .nestedScroll(remember(drag, fling) { sheetScroll(drag, fling) })
                .anchoredDraggable(drag, reverseDirection = true, orientation = Orientation.Vertical, flingBehavior = fling)
                .testTag("gallery-sheet"),
        ) {
            Column(Modifier.fillMaxSize()) {
                Box(Modifier.fillMaxWidth().height(20.dp), contentAlignment = Alignment.Center) {
                    Box(Modifier.width(36.dp).height(4.dp).clip(CircleShape).background(c.inputBorder))
                }
                Row(
                    Modifier.fillMaxWidth().padding(start = OtTokens.Space.lg, end = OtTokens.Space.lg, bottom = OtTokens.Space.sm),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        "Récents",
                        style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold),
                        color = c.foreground,
                        modifier = Modifier.weight(1f),
                    )
                    val label = chosenLabel(attached.size)
                    if (label != null && state.stop == GalleryStop.HIGH) {
                        Text(label, style = MaterialTheme.typography.bodySmall, color = c.muted)
                    }
                }
                LazyVerticalGrid(
                    columns = GridCells.Fixed(3),
                    state = grid,
                    modifier = Modifier.fillMaxWidth().weight(1f).testTag("gallery-grid"),
                    contentPadding = PaddingValues(start = OtTokens.Space.md, end = OtTokens.Space.md, bottom = TOOLBAR_SPACE),
                    horizontalArrangement = Arrangement.spacedBy(CELL_GAP),
                    verticalArrangement = Arrangement.spacedBy(CELL_GAP),
                ) {
                    item(key = "camera") { ActionCell(OtIcons.Camera, "Prendre une photo", camera, "camera") }
                    if (access == MediaAccess.PARTIAL) {
                        item(key = "more") { ActionCell(OtIcons.Plus, "Choisir d'autres photos", { askMedia.launch(mediaPermissions()) }, "more") }
                    }
                    if (access == MediaAccess.NONE) {
                        item(key = "allow", span = { GridItemSpan(2) }) {
                            Box(Modifier.fillMaxWidth().aspectRatio(2f), contentAlignment = Alignment.Center) {
                                OtButton(
                                    "Autoriser l'accès aux photos",
                                    onClick = { askMedia.launch(mediaPermissions()) },
                                    modifier = Modifier.testTag("allow-media"),
                                )
                            }
                        }
                    }
                    items(media, key = { it.uri }) { file ->
                        MediaCell(file, isChecked(attached, file.uri), onToggle = { toggle(file) })
                    }
                }
            }
            GalleryToolbar(
                count = attached.size,
                onPhotos = { pickPhotos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) },
                onDocuments = { pickDocuments.launch(arrayOf("*/*")) },
                onConfirm = onConfirm,
                modifier = Modifier.align(Alignment.BottomCenter),
            )
        }
    }
}

private suspend fun safePage(load: suspend () -> List<PendingFile>): List<PendingFile> = try {
    load()
} catch (_: SecurityException) {
    emptyList()
} catch (_: IllegalArgumentException) {
    emptyList()
}

private fun attachUris(
    context: android.content.Context,
    uris: List<Uri>,
    scope: kotlinx.coroutines.CoroutineScope,
    add: (List<PendingFile>) -> Unit,
) {
    FileTransfers.keepAccess(context, uris)
    scope.launch {
        val files = withContext(Dispatchers.IO) {
            uris.map { describe(context, it) }.map { PendingFile(it.uri.toString(), it.name, it.mime, it.size) }
        }
        add(files)
    }
}

@Composable
private fun ActionCell(icon: androidx.compose.ui.graphics.vector.ImageVector, description: String, onClick: () -> Unit, tag: String) {
    val c = Ot.colors
    Box(
        Modifier
            .aspectRatio(1f)
            .clip(RoundedCornerShape(OtTokens.Radius.control))
            .background(c.groupedCard)
            .clickable(role = Role.Button, onClick = onClick)
            .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = description, tint = c.muted, modifier = Modifier.size(32.dp))
    }
}

@Composable
private fun MediaCell(file: PendingFile, checked: Boolean, onToggle: () -> Unit) {
    val c = Ot.colors
    val shape = RoundedCornerShape(OtTokens.Radius.control)
    Box(
        Modifier
            .aspectRatio(1f)
            .clip(shape)
            .background(c.tile)
            .toggleable(value = checked, role = Role.Checkbox, onValueChange = { onToggle() })
            .semantics { contentDescription = file.name }
            .testTag("media"),
    ) {
        val thumb = rememberThumbnail(file)
        if (thumb != null) {
            Image(thumb, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
        }
        if (checked) Box(Modifier.matchParentSize().border(3.dp, c.primary, shape))
        val pick = Modifier.align(Alignment.TopEnd).padding(7.dp).size(PICK).clip(CircleShape)
        if (checked) {
            Box(pick.background(c.onAvatar), contentAlignment = Alignment.Center) {
                Icon(OtIcons.Check, contentDescription = null, tint = c.primary, modifier = Modifier.size(16.dp))
            }
        } else {
            Box(pick.background(c.backdrop.copy(alpha = 0.2f)).border(2.dp, c.onAvatar.copy(alpha = 0.9f), CircleShape))
        }
        file.durationMs?.let { DurationPill(it, Modifier.align(Alignment.BottomEnd).padding(6.dp)) }
    }
}

@Composable
private fun GalleryToolbar(count: Int, onPhotos: () -> Unit, onDocuments: () -> Unit, onConfirm: () -> Unit, modifier: Modifier) {
    val c = Ot.colors
    Box(modifier.fillMaxWidth().padding(bottom = OtTokens.Space.lg).heightIn(min = CONFIRM)) {
        val bar = RoundedCornerShape(OtTokens.Radius.sheet)
        Row(
            Modifier
                .align(Alignment.Center)
                .shadow(12.dp, bar)
                .clip(bar)
                .background(c.groupedCard)
                .padding(6.dp),
            horizontalArrangement = Arrangement.spacedBy(OtTokens.Space.xs),
        ) {
            Tool(OtIcons.Image, "Photos", onPhotos)
            Tool(OtIcons.Files, "Documents", onDocuments)
        }
        if (count > 0) {
            Box(
                Modifier
                    .align(Alignment.CenterEnd)
                    .padding(end = OtTokens.Space.lg)
                    .size(CONFIRM + 4.dp),
            ) {
                Box(
                    Modifier
                        .align(Alignment.BottomStart)
                        .size(CONFIRM)
                        .shadow(12.dp, CircleShape)
                        .clip(CircleShape)
                        .background(c.primary)
                        .clickable(role = Role.Button, onClick = onConfirm)
                        .testTag("gallery-confirm"),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(OtIcons.Check, contentDescription = "Valider", tint = c.onPrimary, modifier = Modifier.size(26.dp))
                }
                Text(
                    count.toString(),
                    style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                    color = c.screen,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .clip(CircleShape)
                        .background(c.card)
                        .padding(2.dp)
                        .clip(CircleShape)
                        .background(c.foreground)
                        .heightIn(min = 18.dp)
                        .padding(horizontal = 6.dp, vertical = 1.dp)
                        .testTag("gallery-count"),
                )
            }
        }
    }
}

@Composable
private fun Tool(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onClick: () -> Unit) {
    val c = Ot.colors
    Column(
        Modifier
            .width(92.dp)
            .height(58.dp)
            .clip(RoundedCornerShape(OtTokens.Radius.card))
            .clickable(role = Role.Button, onClick = onClick)
            .testTag("tool-" + label.lowercase()),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterVertically),
    ) {
        Icon(icon, contentDescription = null, tint = c.foreground, modifier = Modifier.size(20.dp))
        Text(label, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Medium), color = c.foreground)
    }
}
