package dev.oldtown.android.ui

import android.content.Context
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.sp
import dev.oldtown.android.ui.theme.OtShapes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.oldtown.android.notify.Notifications
import dev.oldtown.android.relay.Connection
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.relay.failure
import dev.oldtown.android.notify.isPrimary
import dev.oldtown.android.ui.components.Avatar
import dev.oldtown.android.ui.components.Banner
import dev.oldtown.android.ui.components.ErrorBanner
import dev.oldtown.android.ui.components.BannerKind
import dev.oldtown.android.ui.components.BriefHost
import dev.oldtown.android.ui.components.GhostIcon
import dev.oldtown.android.ui.components.Logo
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.components.rememberBriefState
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.core.OtException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val PRESENCE_EVERY_MS = 15_000L

val LocalPresence = staticCompositionLocalOf<suspend (Context) -> Map<String, Boolean>?> { ::loadPresence }

@Composable
fun connectionLabel(hub: HubState): Pair<String, Color> {
    val c = Ot.colors
    val waiting = hub.group == null
    return when (val conn = hub.connection) {
        is Connection.Connected -> if (waiting) "Presque prêt" to c.warningForeground else "Connecté" to c.success
        is Connection.Reconnecting ->
            if (conn.failures >= Notifications.UNREACHABLE_AFTER) "Injoignable" to c.dangerForeground
            else "Reconnexion…" to c.warningForeground
        is Connection.AuthFailed -> "Refusé" to c.dangerForeground
        is Connection.StartFailed -> "Arrêté" to c.dangerForeground
        Connection.Connecting -> "Connexion…" to c.muted
        Connection.Stopped -> "Arrêté" to c.muted
    }
}

@Composable
fun HomeScreen(hub: HubState, open: (Screen) -> Unit, onClear: suspend (ids: List<String>) -> Unit = {}) {
    val context = LocalContext.current
    var notifications by remember { mutableStateOf(true) }
    var battery by remember { mutableStateOf(true) }
    LifecycleResumeEffect(Unit) {
        notifications = SystemState.notificationsAllowed(context)
        battery = SystemState.batteryExempt(context)
        onPauseOrDispose {}
    }
    val presence = rememberPresence(hub.connection)
    val me = hub.device?.deviceId
    val entries = remember(hub.group, hub.history, hub.people, hub.opened, me) {
        band(hub.group?.members.orEmpty(), hub.history, me, hub.people, hub.opened)
    }
    val rows = remember(hub.history, hub.people, hub.opened, me) { personRows(hub.people, hub.history, me, hub.opened) }
    val scope = rememberCoroutineScope()
    val briefs = rememberBriefState()
    val haptic = rememberHaptics()
    var clearing by rememberSaveable { mutableStateOf<String?>(null) }
    var condemned by rememberSaveable(stateSaver = SelectionSaver) { mutableStateOf(emptySet()) }
    val hold: (String) -> (() -> Unit)? = { channel ->
        val ids = clearable(hub.history, channel, me).mapTo(mutableSetOf()) { it.msgId }
        if (ids.isEmpty()) {
            null
        } else {
            {
                haptic.perform(Haptic.CLICK)
                clearing = channel
                condemned = ids
            }
        }
    }
    fun clear(ids: List<String>) {
        scope.launch {
            val failure = try {
                onClear(ids)
                return@launch
            } catch (e: OtException) {
                e.failure()
            } catch (e: TimeoutCancellationException) {
                Failure(ErrorKind.UNAVAILABLE, e.message)
            }
            briefs.show(userError(failure.kind, ErrorContext(ErrorPlace.DELETE, admin = hub.isAdmin), failure.detail))
        }
    }

    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().height(56.dp).padding(start = 16.dp, end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Logo(26.dp)
            Spacer(Modifier.weight(1f))
            GhostIcon(OtIcons.Devices, "Mes appareils", { open(Screen.MyDevices) })
            Box {
                GhostIcon(OtIcons.Settings, "Réglages", { open(Screen.Settings) })
                if (settingsDot(hub)) {
                    Box(
                        Modifier
                            .align(Alignment.TopEnd)
                            .offset(x = (-8).dp, y = 8.dp)
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(Ot.colors.primary)
                            .testTag("settings-dot"),
                    )
                }
            }
        }
        Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Alerts(hub, notifications, battery)
        }
        if (entries.isNotEmpty()) {
            Band(entries, presence, hold) { open(Screen.Conversation(it)) }
        }
        Text(
            "Messages",
            style = MaterialTheme.typography.titleLarge,
            color = Ot.colors.foreground,
            modifier = Modifier.padding(start = BAND_START, end = 16.dp, top = 8.dp, bottom = 12.dp),
        )
        LazyColumn(
            Modifier.fillMaxSize().testTag("conversations"),
            contentPadding = PaddingValues(bottom = 24.dp),
        ) {
            items(rows, key = { "p:" + it.channel }) { row ->
                PersonRowItem(
                    row,
                    channelPhoto(hub.photos, row.channel, hub.me?.userId),
                    online = presence != null && row.online,
                    onHold = hold(row.channel),
                ) {
                    open(Screen.Conversation(row.channel))
                }
            }
        }
    }
    Box(Modifier.fillMaxSize()) { BriefHost(briefs, Modifier.align(Alignment.BottomCenter)) }

    val channel = clearing
    val doomed = selectedIn(hub.history, condemned)
    if (channel != null && doomed.isNotEmpty()) {
        val header = headerOf(hub, channel)
        val close = {
            clearing = null
            condemned = emptySet()
        }
        Confirm(
            title = CLEAR_TITLE,
            text = clearText(header.kind, header.name),
            confirm = "Supprimer",
            danger = true,
            onDismiss = close,
        ) {
            close()
            clear(doomed.map { it.msgId })
        }
    }
}

private fun Modifier.opens(onClick: () -> Unit, onHold: (() -> Unit)?): Modifier = combinedClickable(
    onClick = onClick,
    onLongClick = onHold,
    onLongClickLabel = if (onHold == null) null else "Supprimer les messages",
    hapticFeedbackEnabled = false,
)

private val BAND_START = 16.dp

private val BAND_AVATAR = 68.dp

private const val BAND_ENTRIES = 3.6f

fun bandPitch(width: Dp, start: Dp = BAND_START, avatar: Dp = BAND_AVATAR): Dp =
    (width - start - avatar / 2) / (BAND_ENTRIES - 0.5f)

fun bandShift(pitch: Dp, start: Dp = BAND_START, avatar: Dp = BAND_AVATAR): Dp = start - (pitch - avatar) / 2

@Composable
private fun Band(
    entries: List<BandEntry>,
    presence: Map<String, Boolean>?,
    hold: (String) -> (() -> Unit)?,
    onOpen: (String) -> Unit,
) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val pitch = bandPitch(maxWidth)
        val shift = bandShift(pitch)
        LazyRow(
            Modifier
                .fillMaxWidth()
                .layout { measurable, constraints ->
                    val dx = shift.roundToPx()
                    val width = constraints.maxWidth - dx
                    val placeable = measurable.measure(constraints.copy(minWidth = width, maxWidth = width))
                    layout(constraints.maxWidth, placeable.height) { placeable.place(dx, 0) }
                }
                .testTag("band"),
            contentPadding = PaddingValues(top = 4.dp, bottom = 16.dp),
        ) {
            items(entries, key = { "b:" + it.channel }) { e ->
                val online = e.kind != DeviceKind.SERVICE && presence?.get(e.channel) == true
                BandItem(e, pitch, online, onHold = hold(e.channel)) { onOpen(e.channel) }
            }
        }
    }
}

@Composable
private fun BandItem(e: BandEntry, width: Dp, online: Boolean, onHold: (() -> Unit)?, onClick: () -> Unit) {
    val unread = e.unread > 0
    Column(
        Modifier
            .width(width)
            .clip(OtShapes.control)
            .opens(onClick, onHold)
            .padding(start = 4.dp, end = 4.dp, top = 4.dp, bottom = 2.dp)
            .semantics(mergeDescendants = true) {}
            .testTag("band-entry"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box {
            Avatar(e.kind, e.color, size = BAND_AVATAR, online = online)
            if (unread) {
                Count(
                    e.unread,
                    Modifier.align(Alignment.TopEnd).offset(x = 5.dp, y = (-3).dp),
                    ring = true,
                )
            }
        }
        Text(
            e.name,
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = if (unread) FontWeight.Bold else FontWeight.Medium),
            color = Ot.colors.foreground,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            textAlign = TextAlign.Center,
            modifier = Modifier.widthIn(max = BAND_AVATAR + BAND_START * 2).testTag("band-name"),
        )
    }
}

@Composable
private fun Count(n: Int, modifier: Modifier = Modifier, ring: Boolean = false) {
    val c = Ot.colors
    val height = if (ring) 22.dp else 20.dp
    Box(
        modifier
            .then(if (ring) Modifier.border(2.dp, c.screen, CircleShape).padding(2.dp) else Modifier)
            .heightIn(min = height - if (ring) 4.dp else 0.dp)
            .widthIn(min = height - if (ring) 4.dp else 0.dp)
            .clip(OtShapes.pill)
            .background(c.primary)
            .padding(horizontal = 6.dp)
            .testTag("count"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            countLabel(n),
            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold, fontSize = 12.sp, lineHeight = 16.sp),
            color = c.onPrimary,
            maxLines = 1,
        )
    }
}

private fun Attachment.icon(): ImageVector? = when (this) {
    Attachment.NONE -> null
    Attachment.PHOTO -> OtIcons.Image
    Attachment.VIDEO -> OtIcons.Video
    Attachment.DOCUMENT -> OtIcons.FileText
}

@Composable
private fun PersonRowItem(row: PersonRow, photo: ByteArray?, online: Boolean, onHold: (() -> Unit)?, onClick: () -> Unit) {
    val c = Ot.colors
    val unread = row.unread > 0
    Row(
        Modifier.fillMaxWidth().opens(onClick, onHold).padding(horizontal = 16.dp).testTag("person-row"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Avatar(DeviceKind.PERSON, row.color, online = online, initials = initial(row.name), photo = photo)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f).padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    row.name,
                    style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                    color = c.foreground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).testTag("conversation-name"),
                )
                row.last?.let {
                    Spacer(Modifier.width(8.dp))
                    Text(
                        listDate(it.createdAtMs),
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Medium),
                        color = if (unread) c.primaryText else c.muted,
                    )
                }
            }
            val last = row.last?.let(::lastLine)
            Row(verticalAlignment = Alignment.CenterVertically) {
                val tint = if (unread) c.foreground else c.muted
                last?.attachment?.icon()?.let {
                    Icon(it, null, tint = tint, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(5.dp))
                }
                Text(
                    last?.text.orEmpty(),
                    style = MaterialTheme.typography.bodySmall.copy(fontWeight = if (unread) FontWeight.Medium else FontWeight.Normal),
                    color = tint,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).testTag("last-line"),
                )
                if (unread) {
                    Spacer(Modifier.width(8.dp))
                    Count(row.unread)
                }
            }
        }
    }
}

@Composable
internal fun rememberPresence(connection: Connection): Map<String, Boolean>? {
    val context = LocalContext.current
    val load = LocalPresence.current
    val scope = rememberCoroutineScope()
    var presence by remember { mutableStateOf<Map<String, Boolean>?>(null) }
    val connected = connection is Connection.Connected
    LifecycleResumeEffect(connected) {
        val job = if (connected) {
            scope.launch {
                while (true) {
                    presence = load(context)
                    delay(PRESENCE_EVERY_MS)
                }
            }
        } else {
            presence = null
            null
        }
        onPauseOrDispose { job?.cancel() }
    }
    return presence
}

private suspend fun loadPresence(context: Context): Map<String, Boolean>? = try {
    val client = RelayHub.client(context)
    client.refreshDirectory()
    client.devices().associate { it.deviceId to it.online }
} catch (_: OtException) {
    null
} catch (_: TimeoutCancellationException) {
    null
}

private const val NOTIFICATIONS_KEY = "notifications"

private const val BATTERY_KEY = "battery"

fun settingsDot(hub: HubState): Boolean =
    hub.isAdmin && (hub.alerts.isNotEmpty() || hub.lostItems > 0 || hub.storageError != null)

@Composable
private fun Alerts(hub: HubState, notifications: Boolean, battery: Boolean) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val primary = isPrimary(hub.me, hub.device?.deviceId) || SystemState.askedThisRun
    val here = ErrorContext(ErrorPlace.CONNECTION, admin = hub.isAdmin, primary = primary)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (hub.group == null) {
            val failure = hub.pairingFailure
            if (failure != null) {
                ErrorBanner(
                    userError(failure.failure.kind, here.copy(place = ErrorPlace.JOIN), failure.failure.detail),
                    onAction = { if (it == ErrorAction.RESTART) scope.launch { RelayHub.forget(context) } },
                    onDismiss = { RelayHub.setPairingFailure(null) },
                    modifier = Modifier.testTag("pairing-failed"),
                )
            } else {
                Banner("Presque prêt : ouvrez OldTown sur votre autre appareil.")
            }
        }
        ConnectionBanner(hub)
        UpdateBanner(
            offer = hub.update,
            updating = hub.updating,
            admin = hub.isAdmin,
            dismissed = hub.update?.let { updateDismissKey(it) in SystemState.dismissed } == true,
            onUpdate = { MainActivity.startUpdate.value = true },
            onConfirm = { RelayHub.confirmUpdate(context) },
            onDismiss = { hub.update?.let { SystemState.dismiss(updateDismissKey(it)) } },
            onDismissNotice = { RelayHub.dismissUpdateNotice() },
        )
        if (hub.lostItems > 0) {
            val lost = userError(ErrorKind.LOST_ITEMS, here.copy(count = hub.lostItems))
            if (lost.display == ErrorDisplay.BANNER) {
                ErrorBanner(
                    lost,
                    onAction = { RelayHub.dismissLost(context) },
                    onDismiss = { RelayHub.dismissLost(context) },
                    modifier = Modifier.testTag("lost-items"),
                )
            }
        }
        if (!notifications && NOTIFICATIONS_KEY !in SystemState.dismissed) {
            val off = userError(ErrorKind.NOTIFICATIONS_OFF, here)
            if (off.text != null) {
                ErrorBanner(
                    off,
                    onAction = { SystemState.openNotificationSettings(context) },
                    onDismiss = { SystemState.dismiss(NOTIFICATIONS_KEY) },
                )
            }
        }
        if (!battery && BATTERY_KEY !in SystemState.dismissed) {
            val restricted = userError(ErrorKind.BATTERY_RESTRICTED, here)
            if (restricted.text != null) {
                Banner(
                    restricted.text,
                    BannerKind.Info,
                    ErrorAction.BATTERY_SETTINGS.label,
                    onAction = { SystemState.requestBatteryExemption(context) },
                    onDismiss = { SystemState.dismiss(BATTERY_KEY) },
                )
            }
        }
    }
}
