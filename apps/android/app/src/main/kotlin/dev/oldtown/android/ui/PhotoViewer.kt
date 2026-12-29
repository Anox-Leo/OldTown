package dev.oldtown.android.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.net.toUri
import dev.oldtown.android.files.scaledSize
import dev.oldtown.android.ui.components.ButtonKind
import dev.oldtown.android.ui.components.GhostIcon
import dev.oldtown.android.ui.components.OtButton
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtTokens
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

const val VIEWER_PX = 2048
const val VIEWER_FINE_PX = 4096
private const val ZOOM_MS = 220
private const val BAR_ALPHA = 0.8f

data class DecodedPhoto(val bitmap: Bitmap, val reduced: Boolean)

fun interface PhotoDecoder {
    fun decode(context: Context, uri: String, side: Int): DecodedPhoto?
}

val SystemPhotos = PhotoDecoder { context, uri, side ->
    try {
        var reduced = false
        val bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri.toUri())) { decoder, info, _ ->
            val (width, height) = scaledSize(info.size.width, info.size.height, side)
            reduced = width < info.size.width || height < info.size.height
            if (reduced) decoder.setTargetSize(width, height)
        }
        DecodedPhoto(bitmap, reduced)
    } catch (_: IOException) {
        null
    } catch (_: SecurityException) {
        null
    }
}

val LocalPhotoDecoder = compositionLocalOf { SystemPhotos }

private suspend fun PhotoDecoder.load(context: Context, uri: String, side: Int): DecodedPhoto? {
    var photo: DecodedPhoto? = null
    try {
        withContext(Dispatchers.IO) { photo = decode(context, uri, side) }
    } catch (e: CancellationException) {
        photo?.bitmap?.recycle()
        throw e
    }
    return photo
}

@Stable
private class ZoomState(private val scope: CoroutineScope) {
    private var zoom by mutableStateOf(FITTED)
    private var animation: Job? = null
    var image by mutableStateOf<ImageSize?>(null)
    var viewport by mutableStateOf(ImageSize(0f, 0f))

    val shown: Zoom get() = image?.let { clampPan(it, viewport, zoom) } ?: FITTED
    val enlarged: Boolean get() = shown.scale > 1f

    fun reset() {
        animation?.cancel()
        zoom = FITTED
    }

    fun doubleTap(at: Offset) {
        val size = image ?: return
        animateTo(doubleTapped(size, viewport, shown, at.x, at.y))
    }

    fun transform(centroid: Offset, pan: Offset, change: Float) {
        val size = image ?: return
        animation?.cancel()
        val scaled = zoomAt(viewport, shown, shown.scale * change, centroid.x, centroid.y)
        zoom = clampPan(size, viewport, scaled.copy(x = scaled.x + pan.x, y = scaled.y + pan.y))
    }

    fun settle() {
        val rest = settled(shown)
        if (rest != shown) animateTo(rest)
    }

    private fun animateTo(target: Zoom) {
        animation?.cancel()
        val from = shown
        animation = scope.launch {
            animate(0f, 1f, animationSpec = tween(ZOOM_MS)) { fraction, _ -> zoom = between(from, target, fraction) }
            zoom = target
        }
    }
}

private suspend fun PointerInputScope.detectZoom(zoom: ZoomState) = awaitEachGesture {
    awaitFirstDown(requireUnconsumed = false)
    var moving = false
    var travelled = Offset.Zero
    do {
        val event = awaitPointerEvent()
        val taken = event.changes.any { it.isConsumed }
        val pinching = event.changes.count { it.pressed } > 1
        if (!taken && (pinching || moving || zoom.enlarged)) {
            val pan = event.calculatePan()
            travelled += pan
            moving = moving || pinching || travelled.getDistance() > viewConfiguration.touchSlop
            if (moving) {
                val centroid = event.calculateCentroid(useCurrent = false)
                if (centroid != Offset.Unspecified) zoom.transform(centroid, pan, event.calculateZoom())
                event.changes.forEach { if (it.positionChanged()) it.consume() }
            }
        }
    } while (!taken && event.changes.any { it.pressed })
    if (moving) zoom.settle()
}

data class OpenPhoto(val msgId: String, val index: Int)

val OpenPhotoSaver = listSaver<OpenPhoto?, Any>(
    save = { photo -> photo?.let { listOf(it.msgId, it.index) }.orEmpty() },
    restore = { saved -> if (saved.size == 2) OpenPhoto(saved[0] as String, saved[1] as Int) else null },
)

@Composable
fun PhotoViewer(
    photos: List<FileView>,
    start: Int,
    onDownload: (FileView) -> Unit,
    onDismiss: () -> Unit,
    onPage: (Int) -> Unit = {},
    overlay: @Composable BoxScope.() -> Unit = {},
    actions: @Composable RowScope.(FileView) -> Unit = {},
) {
    val pager = rememberPagerState(initialPage = start.coerceIn(0, (photos.size - 1).coerceAtLeast(0))) { photos.size }
    val turned by rememberUpdatedState(onPage)
    LaunchedEffect(pager) { snapshotFlow { pager.settledPage }.collect { turned(it) } }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(Ot.colors.screen).safeDrawingPadding().testTag("viewer")) {
            HorizontalPager(pager, Modifier.fillMaxSize()) { page ->
                ViewerPage(photos[page], current = pager.currentPage == page, onDownload)
            }
            Row(
                Modifier
                    .fillMaxWidth()
                    .background(Ot.colors.screen.copy(alpha = BAR_ALPHA))
                    .height(56.dp)
                    .padding(horizontal = OtTokens.Space.sm)
                    .testTag("viewer-bar"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                GhostIcon(OtIcons.X, "Fermer", onDismiss)
                if (photos.size > 1) {
                    Text(
                        "${pager.currentPage + 1} / ${photos.size}",
                        style = MaterialTheme.typography.titleSmall,
                        color = Ot.colors.foreground,
                        modifier = Modifier.padding(start = OtTokens.Space.sm),
                    )
                }
                Spacer(Modifier.weight(1f))
                photos.getOrNull(pager.currentPage)?.let { actions(it) }
            }
            overlay()
        }
    }
}

@Composable
private fun ViewerPage(view: FileView, current: Boolean, onDownload: (FileView) -> Unit) {
    val context = LocalContext.current
    val decoder = LocalPhotoDecoder.current
    val scope = rememberCoroutineScope()
    val saved = view.file.savedUri
    val zoom = remember(view.file.blobId) { ZoomState(scope) }
    val full by produceState<DecodedPhoto?>(null, saved) { value = saved?.let { decoder.load(context, it, VIEWER_PX) } }
    val fine = rememberFineImage(saved) { full?.reduced == true && zoom.enlarged }
    val base = remember(full) { full?.bitmap?.asImageBitmap() }
    val small = rememberFileImage(view.file)
    val image = fine ?: base ?: small
    SideEffect { zoom.image = image?.let { ImageSize(it.width.toFloat(), it.height.toFloat()) } }
    LaunchedEffect(zoom, current) { if (!current) zoom.reset() }
    Box(
        Modifier
            .fillMaxSize()
            .clipToBounds()
            .onSizeChanged { zoom.viewport = ImageSize(it.width.toFloat(), it.height.toFloat()) }
            .pointerInput(zoom) { detectTapGestures(onDoubleTap = zoom::doubleTap) }
            .pointerInput(zoom) { detectZoom(zoom) },
        contentAlignment = Alignment.Center,
    ) {
        if (image != null) {
            Image(
                image,
                contentDescription = view.file.name,
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize().graphicsLayer {
                    val (scale, x, y) = zoom.shown
                    scaleX = scale
                    scaleY = scale
                    translationX = x
                    translationY = y
                },
            )
        }
        if (full == null && canDownload(view)) {
            OtButton("Télécharger", { onDownload(view) }, kind = ButtonKind.Primary, icon = OtIcons.Download)
        }
    }
}

@Composable
private fun rememberFineImage(uri: String?, wanted: () -> Boolean): ImageBitmap? {
    val context = LocalContext.current
    val decoder = LocalPhotoDecoder.current
    var fine by remember(uri) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(uri) {
        if (uri == null) return@LaunchedEffect
        snapshotFlow(wanted).collectLatest { enlarged ->
            fine = if (enlarged) decoder.load(context, uri, VIEWER_FINE_PX)?.bitmap else null
        }
    }
    val shown = fine
    DisposableEffect(shown) { onDispose { shown?.recycle() } }
    return remember(shown) { shown?.asImageBitmap() }
}
