package dev.oldtown.android.ui

import android.content.Context
import android.util.Log
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.unit.Constraints
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import kotlin.math.roundToInt
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.oldtown.android.files.FileTransfers
import dev.oldtown.android.files.ForwardItem
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.relay.failure
import dev.oldtown.android.ui.components.Avatar
import dev.oldtown.android.ui.components.BriefHost
import dev.oldtown.android.ui.components.ErrorState
import dev.oldtown.android.ui.components.rememberBriefState
import dev.oldtown.android.ui.components.GhostIcon
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.components.OtTextField
import dev.oldtown.android.ui.onboarding.SetupCards
import dev.oldtown.android.ui.onboarding.notifyTitle
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtTokens
import dev.oldtown.core.ContentKind
import dev.oldtown.core.OtException
import dev.oldtown.core.Quote
import dev.oldtown.core.Received
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

internal data class Header(
    val name: String,
    val kind: DeviceKind,
    val color: Long,
    val initials: String = "",
    val readOnly: Boolean = false,
    val photo: ByteArray? = null,
)

internal fun headerOf(hub: HubState, channel: String): Header = when (val t = parseChannel(channel)) {
    is ChannelTarget.Mine -> {
        val member = hub.group?.members?.firstOrNull { !it.isSelf && it.deviceId == channel }
        if (member == null) {
            Header("Appareil retiré", DeviceKind.UNKNOWN, avatarColor(channel), readOnly = true)
        } else {
            val profile = hub.me?.devices?.firstOrNull { it.deviceId == member.deviceId }
            Header(member.name, deviceKind(profile?.kind), avatarColor(member.deviceId))
        }
    }
    is ChannelTarget.Person -> {
        val person = hub.people.firstOrNull { it.userId == t.user }
        val name = person?.name ?: "Personne inconnue"
        if (person?.isService == true) {
            Header(name, DeviceKind.SERVICE, avatarColor(t.user), readOnly = true)
        } else {
            Header(
                name,
                DeviceKind.PERSON,
                avatarColor(t.user),
                initials = initial(name),
                photo = photoOf(hub.photos, t.user, hub.me?.userId),
            )
        }
    }
}

private val SWIPE_BACK = 96.dp
private const val KEYBOARD_SETTLE_MS = 400L
private const val KEYBOARD_WAIT_MS = 600L
private const val POINTED_MS = 900L

@Composable
fun ConversationScreen(
    hub: HubState,
    channel: String,
    onBack: () -> Unit,
    onOpened: suspend (channel: String) -> Unit,
    initialAttachments: List<PendingFile> = emptyList(),
    initialGallery: GalleryStop = GalleryStop.HIDDEN,
    draft: String = "",
    onForward: (List<ForwardItem>) -> Unit = {},
    onDelete: suspend (ids: List<String>, forEveryone: Boolean) -> Unit = { _, _ -> },
) {
    val context = LocalContext.current
    val density = LocalDensity.current
    val me = hub.device?.deviceId
    val header = headerOf(hub, channel)
    val presence = rememberPresence(hub.connection)
    val online = channelOnline(channel, hub.people, presence)
    val visible = remember(hub.history, me, channel) {
        hub.history.filter { inChannel(it, channel, me) }.sortedByDescending { it.createdAtMs }
    }
    val uploads = hub.transfers.filter { it.upload && conversationOf(it.channel) == conversationOf(channel) }
    var selected by remember { mutableStateOf<Received?>(null) }
    var viewer by rememberSaveable(channel, stateSaver = OpenPhotoSaver) { mutableStateOf<OpenPhoto?>(null) }
    val viewed = viewer?.let { open -> visible.firstOrNull { it.msgId == open.msgId } }
    val download: (Received, List<FileView>) -> Unit = { item, views ->
        RelayHub.download(context, item.msgId, if (item.files.isEmpty()) emptyList() else views.map { it.file.blobId })
    }
    val briefs = rememberBriefState()
    val noApp: (String, String) -> Unit = { saved, mime ->
        briefs.show(
            userError(ErrorKind.NO_APP, ErrorContext(ErrorPlace.OPEN_FILE, admin = hub.isAdmin)),
            onAction = { if (it == ErrorAction.SHARE) context.startActivity(FileTransfers.shareIntent(saved, mime)) },
        )
    }
    val openView: (Received, FileView) -> Unit = { item, view ->
        val saved = view.file.savedUri
        when {
            view.file.isPhoto() -> viewer = OpenPhoto(item.msgId, viewerPhotos(filesOf(item)).indexOfFirst { it.blobId == view.file.blobId })
            saved != null && (!item.outgoing || isReadable(context, saved)) ->
                if (!openFile(context, saved, view.file.mime)) noApp(saved, view.file.mime)
            canDownload(view) -> download(item, listOf(view))
        }
    }
    val onFailed: (Received, ErrorAction) -> Unit = { item, action ->
        val ids = failedViews(viewsOf(item, hub.transfers, System.currentTimeMillis())).map { transferIdOf(item, it) }
        when (action) {
            ErrorAction.RETRY -> ids.forEach { RelayHub.retryTransfer(context, it) }
            ErrorAction.CANCEL -> ids.forEach { RelayHub.cancelTransfer(context, it) }
            else -> Unit
        }
    }
    val list = rememberLazyListState()
    val days = remember(visible) { dayBreaks(visible.map { it.createdAtMs }) }
    LaunchedEffect(visible.firstOrNull()?.msgId, uploads.size) { list.scrollToItem(0) }
    LaunchedEffect(channel, visible.firstOrNull()?.msgId) {
        try {
            onOpened(channel)
        } catch (e: OtException) {
            Log.w("OldTown", "non-lus non rangés : ${e.kind.wire}")
        }
    }
    val swipe = with(density) { SWIPE_BACK.toPx() }
    var dragged by remember { mutableFloatStateOf(0f) }

    var attached by rememberSaveable(channel, stateSaver = PendingSaver) { mutableStateOf(initialAttachments) }
    var galleryOpen by rememberSaveable(channel) { mutableStateOf(initialGallery != GalleryStop.HIDDEN) }
    val gallery = remember(galleryOpen) {
        GalleryState(if (initialGallery == GalleryStop.HIGH) GalleryStop.HIGH else GalleryStop.HIDDEN)
    }
    var reserved by remember { mutableFloatStateOf(0f) }
    var snapOpen by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    val ime = WindowInsets.ime
    val nav = WindowInsets.navigationBars
    val imeAbove: () -> Int = { (ime.getBottom(density) - nav.getBottom(density)).coerceAtLeast(0) }
    var keyboardPx by remember { mutableIntStateOf(SystemState.keyboardHeight(context)) }
    LaunchedEffect(Unit) {
        snapshotFlow { imeAbove() }.collectLatest { px ->
            if (px > 0) {
                delay(KEYBOARD_SETTLE_MS)
                keyboardPx = px
                SystemState.rememberKeyboardHeight(context, px)
            }
        }
    }
    LaunchedEffect(reserved) {
        if (reserved > 0f) {
            delay(KEYBOARD_WAIT_MS)
            reserved = 0f
        }
    }
    val haptic = rememberHaptics()
    val closeGallery: () -> Unit = {
        haptic.perform(Haptic.CLICK)
        galleryOpen = false
    }
    val openGallery: () -> Unit = {
        haptic.perform(Haptic.CLICK)
        snapOpen = imeAbove() > 0
        focusManager.clearFocus()
        keyboard?.hide()
        galleryOpen = true
    }
    BackHandler(galleryOpen, closeGallery)

    var reply by rememberSaveable(channel, stateSaver = QuoteSaver) { mutableStateOf<Quote?>(null) }
    var writing by remember { mutableStateOf(false) }
    val window = LocalWindowInfo.current
    LaunchedEffect(writing) {
        if (!writing) return@LaunchedEffect
        withTimeoutOrNull(KEYBOARD_WAIT_MS) { snapshotFlow { window.isWindowFocused }.first { it } }
        focus.requestFocus()
        keyboard?.show()
        writing = false
    }

    val screenPx = (window.containerSize.height - WindowInsets.statusBars.getTop(density) - nav.getBottom(density))
        .coerceAtLeast(0).toFloat()
    val heights = remember(screenPx, keyboardPx) { sheetHeights(screenPx, keyboardPx.takeIf { it > 0 }?.toFloat()) }

    var selection by rememberSaveable(channel, stateSaver = SelectionSaver) { mutableStateOf(emptySet()) }
    var deleting by rememberSaveable(channel, stateSaver = SelectionSaver) { mutableStateOf(emptySet()) }
    val chosen = selectedIn(visible, selection)
    val selecting = chosen.isNotEmpty()
    val unreadable by produceState(emptySet<String>(), chosen) { value = unreadableOf(context, chosen) }
    val forwardable = canForward(chosen, hub.transfers, System.currentTimeMillis()) { it !in unreadable }
    val endSelection: () -> Unit = { selection = emptySet() }
    val select: (Received) -> Unit = {
        haptic.perform(Haptic.CLICK)
        selection = if (selecting) selection + it.msgId else setOf(it.msgId)
    }
    val scope = rememberCoroutineScope()
    fun answer(item: Received) {
        reply = quoteOf(item)
        if (galleryOpen) {
            reserved = heights.low
            galleryOpen = false
        }
        writing = true
    }
    fun forward(items: List<Received>, handed: List<ForwardItem>, wanted: () -> Boolean, leave: () -> Unit) {
        scope.launch {
            val gone = unreadableOf(context, items)
            if (!wanted()) return@launch
            if (canForward(items, hub.transfers, System.currentTimeMillis()) { it !in gone }) {
                leave()
                onForward(handed)
            } else {
                briefs.say(FILE_GONE)
            }
        }
    }
    var pointedAt by remember { mutableStateOf<String?>(null) }
    var pointing by remember { mutableStateOf<Job?>(null) }
    fun showOriginal(msgId: String) {
        val line = lineOf(msgId, visible, days.keys, uploads.size) ?: return
        pointing?.cancel()
        pointedAt = null
        pointing = scope.launch {
            val shown = list.layoutInfo
            val whole = shown.visibleItemsInfo.any {
                it.key == msgId && it.offset >= shown.viewportStartOffset && it.offset + it.size <= shown.viewportEndOffset
            }
            if (!whole) list.animateScrollToItem(line, -(shown.viewportEndOffset - shown.viewportStartOffset) / 3)
            pointedAt = msgId
            delay(POINTED_MS)
            pointedAt = null
        }
    }
    val quoteOn: (Quote?) -> (@Composable (Modifier) -> Unit)? = { quote ->
        quote?.let {
            { modifier ->
                QuoteBlock(
                    quoteAuthor(it, channel, visible, me, hub.people, hub.group?.members.orEmpty()),
                    quoteText(it, visible),
                    onClick = if (quoted(it, visible) == null) null else ({ showOriginal(it.msgId) }),
                    modifier = modifier,
                )
            }
        }
    }
    fun delete(ids: List<String>, forEveryone: Boolean) {
        scope.launch {
            val failure = try {
                onDelete(ids, forEveryone)
                return@launch
            } catch (e: OtException) {
                e.failure()
            } catch (e: TimeoutCancellationException) {
                Failure(ErrorKind.UNAVAILABLE, e.message)
            }
            briefs.show(
                userError(failure.kind, ErrorContext(ErrorPlace.DELETE, admin = hub.isAdmin, name = header.name), failure.detail),
            )
        }
    }
    val leave by rememberUpdatedState(if (selecting) endSelection else onBack)
    BackHandler(selecting, endSelection)

    Box(Modifier.fillMaxSize()) {
        Column(
            Modifier.fillMaxSize().pointerInput(Unit) {
                detectHorizontalDragGestures(
                    onDragStart = { dragged = 0f },
                    onDragEnd = { if (dragged > swipe) leave() },
                    onDragCancel = { dragged = 0f },
                ) { _, amount -> dragged += amount }
            },
        ) {
            if (selecting) {
                SelectionBar(
                    count = chosen.size,
                    canReply = canReply(chosen, header.readOnly),
                    canForward = forwardable,
                    onClose = endSelection,
                    onReply = {
                        endSelection()
                        answer(chosen.first())
                    },
                    onForward = {
                        forward(chosen, chosen.map { ForwardItem(it.msgId) }, wanted = { selection.isNotEmpty() }, leave = endSelection)
                    },
                    onDelete = { deleting = chosen.mapTo(mutableSetOf()) { it.msgId } },
                )
            } else {
                ConversationHeader(header, online, onBack)
            }
            ConnectionBanner(hub, Modifier.padding(horizontal = OtTokens.Space.md, vertical = OtTokens.Space.xs))

            LazyColumn(
                Modifier.weight(1f).fillMaxWidth().testTag("messages"),
                state = list,
                reverseLayout = true,
                contentPadding = PaddingValues(vertical = 5.dp),
                verticalArrangement = Arrangement.Bottom,
            ) {
                items(uploads, key = { "up:" + it.id }) { t ->
                    Box(Modifier.padding(LINE_PADDING)) {
                        UploadBubble(
                            t,
                            uploadError(t, hub.isAdmin, header.name),
                            onDismiss = { RelayHub.cancelTransfer(context, t.id) },
                            quote = quoteOn(t.reply),
                        ) { action ->
                            when (action) {
                                ErrorAction.RETRY -> RelayHub.retryTransfer(context, t.id)
                                ErrorAction.CANCEL -> RelayHub.cancelTransfer(context, t.id)
                                else -> Unit
                            }
                        }
                    }
                }
                visible.forEachIndexed { i, item ->
                    item(key = item.msgId) {
                        SelectableLine(
                            item,
                            selecting = selecting,
                            selected = selecting && item.msgId in selection,
                            onToggle = { selection = toggle(selection, item.msgId) },
                            pointedAt = item.msgId == pointedAt,
                        ) {
                            MessageBubble(
                                item,
                                transfers = hub.transfers,
                                admin = hub.isAdmin,
                                onOpen = { selected = item },
                                onFile = { view -> openView(item, view) },
                                onDownload = { views -> download(item, views) },
                                onFailed = { action -> onFailed(item, action) },
                                onSelect = if (selectable(item)) ({ select(item) }) else null,
                                quote = quoteOn(item.reply),
                            )
                        }
                    }
                    days[i]?.let { label -> item(key = "day:" + item.msgId) { DayLabel(label) } }
                }
                if (visible.isEmpty() && uploads.isEmpty()) {
                    item {
                        Text(
                            "Aucun message avec ${header.name}.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = Ot.colors.muted,
                            modifier = Modifier.fillMaxWidth().padding(horizontal = OtTokens.Space.md, vertical = 32.dp),
                            textAlign = TextAlign.Center,
                        )
                    }
                }
            }

            if (header.readOnly) {
                Text(
                    "Ce service ne lit pas les réponses.",
                    style = MaterialTheme.typography.bodySmall,
                    color = Ot.colors.muted,
                    modifier = Modifier.fillMaxWidth().padding(16.dp),
                    textAlign = TextAlign.Center,
                )
            } else {
                if (header.kind == DeviceKind.PERSON && visible.any { it.outgoing }) {
                    SetupCards(notifyTitle(header.name), Modifier.padding(horizontal = OtTokens.Space.md, vertical = OtTokens.Space.xs))
                }
                Composer(
                    hub,
                    channel,
                    name = header.name,
                    briefs = briefs,
                    attached = attached,
                    onAttached = { attached = it },
                    galleryOpen = galleryOpen,
                    onClip = { if (galleryOpen) closeGallery() else openGallery() },
                    focus = focus,
                    initialText = draft,
                    reply = reply,
                    onReplyDone = { reply = null },
                )
                Spacer(
                    Modifier.fillMaxWidth().layout { measurable, constraints ->
                        val sheet = if (galleryOpen) minOf(heights.low, gallery.height) else reserved
                        val h = (sheet - imeAbove()).roundToInt().coerceAtLeast(0)
                        val placeable = measurable.measure(Constraints.fixed(constraints.maxWidth, h))
                        layout(placeable.width, h) { placeable.place(0, 0) }
                    },
                )
            }
        }
        if (galleryOpen && !header.readOnly) {
            GallerySheet(
                state = gallery,
                low = heights.low,
                high = heights.high,
                snapOpen = snapOpen,
                imeAbove = imeAbove,
                attached = attached,
                onAttached = { attached = it },
                onConfirm = {
                    haptic.perform(Haptic.CLICK)
                    reserved = heights.low
                    galleryOpen = false
                    focus.requestFocus()
                    keyboard?.show()
                },
                onClose = closeGallery,
            )
        }
        if (viewed == null) BriefHost(briefs, Modifier.align(Alignment.BottomCenter).padding(bottom = 72.dp))
    }
    selected?.let { ItemSheet(it, onDismiss = { selected = null }, onNoApp = noApp) }
    LaunchedEffect(viewed == null, hub.loaded) { if (viewed == null && hub.loaded) viewer = null }
    viewer?.let { open ->
        viewed?.let { item ->
            val photos = viewsOf(item, hub.transfers, System.currentTimeMillis()).filter { it.file.isPhoto() }
            PhotoViewer(
                photos,
                open.index,
                onDownload = { download(item, listOf(it)) },
                onDismiss = { viewer = null },
                onPage = { viewer = viewer?.copy(index = it) },
                overlay = { BriefHost(briefs, Modifier.align(Alignment.BottomCenter)) },
            ) { view ->
                val shown = remember(item, view.file.blobId) { listOf(withOnlyFile(item, view.file.blobId)) }
                val lost by produceState(emptySet<String>(), shown) { value = unreadableOf(context, shown) }
                MessageActions(
                    canReply = canReply(shown, header.readOnly),
                    canForward = canForward(shown, hub.transfers, System.currentTimeMillis()) { it !in lost },
                    onReply = {
                        viewer = null
                        answer(item)
                    },
                    onForward = {
                        val photo = ForwardItem(item.msgId, listOf(view.file.blobId))
                        forward(shown, listOf(photo), wanted = { viewer != null }, leave = { viewer = null })
                    },
                    onDelete = { deleting = setOf(item.msgId) },
                )
            }
        }
    }
    val condemned = selectedIn(visible, deleting)
    if (condemned.isNotEmpty()) {
        DeleteDialog(
            condemned,
            everyone = canDeleteForEveryone(condemned, channel),
            onlyHere = header.kind != DeviceKind.PERSON,
            onDelete = { forEveryone ->
                deleting = emptySet()
                endSelection()
                delete(condemned.map { it.msgId }, forEveryone)
            },
            onDismiss = { deleting = emptySet() },
        )
    }
}

private suspend fun unreadableOf(context: Context, items: List<Received>): Set<String> {
    val uris = items.flatMap(::filesOf).mapNotNull { it.savedUri }
    if (uris.isEmpty()) return emptySet()
    return withContext(Dispatchers.IO) { uris.filterNotTo(mutableSetOf()) { isReadable(context, it) } }
}

@Composable
private fun ConversationHeader(header: Header, online: Boolean?, onBack: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().height(56.dp).padding(horizontal = OtTokens.Space.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        GhostIcon(OtIcons.Back, "Retour", onBack)
        Spacer(Modifier.width(OtTokens.Space.xs))
        Avatar(header.kind, header.color, size = 36.dp, initials = header.initials, photo = header.photo)
        Spacer(Modifier.width(OtTokens.Space.sm))
        Column(Modifier.weight(1f)) {
            Text(
                header.name,
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                color = Ot.colors.foreground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.testTag("conversation-title"),
            )
            if (online != null) {
                Text(
                    presenceLabel(online),
                    style = MaterialTheme.typography.bodySmall,
                    color = if (online) Ot.colors.success else Ot.colors.muted,
                    maxLines = 1,
                    modifier = Modifier.testTag("conversation-presence"),
                )
            }
        }
    }
}

@Composable
private fun DayLabel(label: String) {
    Text(
        label,
        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
        color = Ot.colors.muted,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(LINE_PADDING).padding(vertical = OtTokens.Space.sm),
    )
}

private val BUBBLE = 16.dp
private val TAIL = 4.dp

private fun bubbleShape(out: Boolean) =
    if (out) RoundedCornerShape(BUBBLE, BUBBLE, TAIL, BUBBLE) else RoundedCornerShape(BUBBLE, BUBBLE, BUBBLE, TAIL)

@Composable
private fun BubbleRow(out: Boolean, content: @Composable () -> Unit) {
    Box(Modifier.fillMaxWidth(), contentAlignment = if (out) Alignment.CenterEnd else Alignment.CenterStart) {
        Box(Modifier.fillMaxWidth(0.78f), contentAlignment = if (out) Alignment.CenterEnd else Alignment.CenterStart) {
            content()
        }
    }
}

@Composable
private fun BubbleTime(text: String, modifier: Modifier = Modifier, pending: Boolean = false) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Text(text + if (pending) " · " else "", style = MaterialTheme.typography.labelSmall, color = Ot.colors.muted)
        if (pending) {
            Icon(OtIcons.Clock, null, tint = Ot.colors.muted, modifier = Modifier.size(11.dp))
            Spacer(Modifier.width(3.dp))
            Text("en attente", style = MaterialTheme.typography.labelSmall, color = Ot.colors.muted, modifier = Modifier.testTag("pending"))
        }
    }
}

@Composable
private fun TimeOver(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.labelSmall,
        color = Ot.colors.onAvatar,
        modifier = Modifier
            .clip(RoundedCornerShape(OtTokens.Radius.pill))
            .background(Ot.colors.backdrop)
            .padding(horizontal = 6.dp, vertical = 1.dp),
    )
}

@Composable
private fun MessageBubble(
    item: Received,
    transfers: List<Transfer>,
    admin: Boolean,
    onOpen: () -> Unit,
    onFile: (FileView) -> Unit,
    onDownload: (List<FileView>) -> Unit,
    onFailed: (ErrorAction) -> Unit,
    onSelect: (() -> Unit)?,
    quote: (@Composable (Modifier) -> Unit)?,
) {
    val select by rememberUpdatedState(onSelect)
    val hold = if (onSelect == null) Modifier else Modifier.onLongPress { select?.invoke() }
    val out = item.outgoing
    val c = Ot.colors
    val shape = bubbleShape(out)
    val now = System.currentTimeMillis()
    val views = viewsOf(item, transfers, now)
    val text = if (item.file != null) "" else item.body
    val time = shortTime(item.createdAtMs)
    val link = item.kind == ContentKind.LINK
    val textStyle = MaterialTheme.typography.bodyMedium.copy(textDecoration = if (link) TextDecoration.Underline else null)
    BubbleRow(out) {
        if (views.isEmpty()) {
            Column(
                Modifier
                    .clip(shape)
                    .background(if (out) c.bubbleOut else c.groupedCard)
                    .then(hold)
                    .clickable(onClick = onOpen)
                    .selectAction(onSelect)
                    .padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 6.dp)
                    .then(if (quote == null) Modifier else Modifier.width(IntrinsicSize.Max))
                    .testTag("bubble"),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                quote?.let { Box(Modifier.padding(bottom = 4.dp)) { it(Modifier.selectAction(onSelect)) } }
                Text(text, style = textStyle, color = if (link) c.primaryText else c.foreground, maxLines = 12, overflow = TextOverflow.Ellipsis)
                BubbleTime(time, Modifier.align(Alignment.End), pending = item.pending)
            }
            return@BubbleRow
        }
        val layout = postLayout(views.map { it.file })
        val over = text.isEmpty() && layout.documents.isEmpty()
        Column(
            Modifier
                .clip(shape)
                .background(if (out) c.bubbleOut else c.groupedCard)
                .then(hold)
                .padding(OtTokens.Space.xs)
                .width(POST_WIDTH)
                .testTag("bubble"),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            quote?.let { Box(Modifier.padding(bottom = 2.dp)) { it(Modifier.selectAction(onSelect)) } }
            PostContent(
                views,
                onFile,
                onDownload = { onDownload(listOf(it)) },
                timeOver = if (over) ({ TimeOver(time) }) else null,
                onSelect = onSelect,
            )
            failedViews(views).firstOrNull()?.let { view ->
                val failure = view.failure ?: return@let
                ErrorState(
                    userError(failure.kind, ErrorContext(ErrorPlace.DOWNLOAD, admin = admin), failure.detail),
                    onAction = onFailed,
                    onDismiss = { onFailed(ErrorAction.CANCEL) },
                    modifier = Modifier.padding(horizontal = OtTokens.Space.sm).testTag("file-error"),
                )
            }
            if (!out && offersDownloadAll(item, now)) {
                DownloadAll(downloadAllEnabled(views)) { onDownload(views.filter(::canDownload)) }
            }
            if (text.isNotEmpty()) {
                Text(
                    text,
                    style = textStyle,
                    color = if (link) c.primaryText else c.foreground,
                    maxLines = 12,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier
                        .clip(RoundedCornerShape(OtTokens.Radius.control))
                        .clickable(onClick = onOpen)
                        .selectAction(onSelect)
                        .padding(start = OtTokens.Space.sm, end = OtTokens.Space.sm, top = 4.dp),
                )
            }
            if (!over) {
                BubbleTime(time, Modifier.align(Alignment.End).padding(end = OtTokens.Space.sm, bottom = 2.dp), pending = item.pending)
            }
        }
    }
}

fun uploadError(t: Transfer, admin: Boolean, name: String): UserError? {
    val failure = t.error ?: return null
    return userError(failure.kind, ErrorContext(ErrorPlace.SEND_FILE, admin = admin, name = name), failure.detail)
}

@Composable
private fun UploadBubble(
    t: Transfer,
    error: UserError?,
    onDismiss: () -> Unit,
    quote: (@Composable (Modifier) -> Unit)?,
    onAction: (ErrorAction) -> Unit,
) {
    val c = Ot.colors
    BubbleRow(out = true) {
        Column(
            Modifier
                .clip(bubbleShape(true))
                .background(c.bubbleOut)
                .padding(horizontal = 12.dp, vertical = 8.dp)
                .testTag("upload"),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            quote?.invoke(Modifier)
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (t.uris.isNotEmpty() || t.blobIds.isNotEmpty()) {
                    Icon(OtIcons.Paperclip, null, tint = c.foreground, modifier = Modifier.size(16.dp).testTag("clip-mark"))
                    Spacer(Modifier.width(6.dp))
                }
                Text(t.name, style = MaterialTheme.typography.bodyMedium, color = c.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            t.text?.takeIf { it.isNotBlank() }?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium, color = c.foreground, maxLines = 12, overflow = TextOverflow.Ellipsis)
            }
            if (error != null) {
                ErrorState(error, onAction, onDismiss, Modifier.testTag("upload-error"))
            } else {
                Text(
                    if (t.total > 0) "${t.done * 100 / t.total} %" else "…",
                    style = MaterialTheme.typography.bodySmall,
                    color = c.foreground.copy(alpha = 0.75f),
                )
                LinearProgressIndicator(
                    progress = { if (t.total > 0) t.done.toFloat() / t.total else 0f },
                    modifier = Modifier.fillMaxWidth().height(3.dp),
                    color = c.primary,
                    trackColor = c.border,
                )
            }
        }
    }
}
