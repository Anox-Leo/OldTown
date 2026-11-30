package dev.oldtown.android.ui

import android.content.Context
import androidx.compose.foundation.clickable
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
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.oldtown.android.notify.Notifications
import dev.oldtown.android.relay.Connection
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.ui.components.Avatar
import dev.oldtown.android.ui.components.Banner
import dev.oldtown.android.ui.components.BannerKind
import dev.oldtown.android.ui.components.GhostIcon
import dev.oldtown.android.ui.components.Logo
import dev.oldtown.android.ui.components.OtIcons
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
        is Connection.Connected -> if (waiting) "En attente du parrain" to c.warningForeground else "Connecté" to c.success
        is Connection.Reconnecting ->
            if (conn.failures >= Notifications.UNREACHABLE_AFTER) "Injoignable" to c.dangerForeground
            else "Reconnexion…" to c.warningForeground
        is Connection.AuthFailed -> "Refusé" to c.dangerForeground
        Connection.Connecting -> "Connexion…" to c.muted
        Connection.Stopped -> "Arrêté" to c.muted
    }
}

@Composable
fun HomeScreen(hub: HubState, open: (Screen) -> Unit) {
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

    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().height(56.dp).padding(start = 16.dp, end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Logo(26.dp)
            Spacer(Modifier.weight(1f))
            GhostIcon(OtIcons.Devices, "Mes appareils", { open(Screen.MyDevices) })
            GhostIcon(OtIcons.Settings, "Réglages", { open(Screen.Settings) })
        }
        Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Alerts(hub, notifications, battery)
            if (hub.transfers.isNotEmpty()) Transfers(hub.transfers)
        }
        if (entries.isNotEmpty()) {
            Band(entries, presence) { open(Screen.Conversation(it)) }
        }
        Text(
            "Messages",
            style = MaterialTheme.typography.titleLarge,
            color = Ot.colors.foreground,
            modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 4.dp),
        )
        LazyColumn(
            Modifier.fillMaxSize().testTag("conversations"),
            contentPadding = PaddingValues(bottom = 24.dp),
        ) {
            items(rows, key = { "p:" + it.channel }) { row ->
                PersonRowItem(row, channelPhoto(hub.photos, row.channel, hub.me?.userId)) {
                    open(Screen.Conversation(row.channel))
                }
            }
        }
    }
}

private val BAND_START = 16.dp

private const val BAND_ENTRIES = 3.6f

@Composable
private fun Band(entries: List<BandEntry>, presence: Map<String, Boolean>?, onOpen: (String) -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val width = (maxWidth - BAND_START) / BAND_ENTRIES
        LazyRow(
            Modifier.fillMaxWidth().testTag("band"),
            contentPadding = PaddingValues(start = BAND_START, top = 4.dp, bottom = 12.dp),
        ) {
            items(entries, key = { "b:" + it.channel }) { e ->
                BandItem(e, width, online = e.kind != DeviceKind.SERVICE && presence?.get(e.channel) == true) { onOpen(e.channel) }
            }
        }
    }
}

@Composable
private fun BandItem(e: BandEntry, width: Dp, online: Boolean, onClick: () -> Unit) {
    val unread = e.unread > 0
    Column(
        Modifier
            .width(width)
            .clip(OtShapes.control)
            .clickable(onClick = onClick)
            .padding(start = 4.dp, end = 4.dp, top = 4.dp, bottom = 2.dp)
            .semantics(mergeDescendants = true) {}
            .testTag("band-entry"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box {
            Avatar(e.kind, e.color, size = 56.dp, online = online)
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
            style = MaterialTheme.typography.bodySmall.copy(fontWeight = if (unread) FontWeight.Bold else FontWeight.Medium),
            color = Ot.colors.foreground,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().testTag("band-name"),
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
private fun PersonRowItem(row: PersonRow, photo: ByteArray?, onClick: () -> Unit) {
    val c = Ot.colors
    val unread = row.unread > 0
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp).testTag("person-row"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Avatar(DeviceKind.PERSON, row.color, initials = initial(row.name), photo = photo)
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
            if (last != null || unread) {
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
                        modifier = Modifier.weight(1f),
                    )
                    if (unread) {
                        Spacer(Modifier.width(8.dp))
                        Count(row.unread)
                    }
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
    RelayHub.client(context).devices().associate { it.deviceId to it.online }
} catch (_: OtException) {
    null
} catch (_: TimeoutCancellationException) {
    null
}

@Composable
private fun Alerts(hub: HubState, notifications: Boolean, battery: Boolean) {
    val context = LocalContext.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val conn = hub.connection
        if (hub.group == null && hub.invitePending) {
            Banner(
                "Invitation envoyée : l'appareil de l'admin qui vous a invité doit être en ligne pour vous accueillir.",
                BannerKind.Warning,
            )
        } else if (hub.group == null) {
            Banner(
                "Appairage en cours : le parrain doit être en ligne pour envoyer le groupe à ce téléphone.",
                BannerKind.Warning,
            )
        }
        if (hub.alerts.isNotEmpty()) {
            val n = hub.alerts.size
            Banner(
                "Annuaire : $n alerte" + (if (n > 1) "s" else "") + ", voir les réglages.",
                BannerKind.Danger,
            )
        }
        if (conn is Connection.AuthFailed) {
            Banner("Le relais refuse ce téléphone (révoqué ?) : ${conn.message}", BannerKind.Danger)
        }
        if (conn is Connection.Reconnecting && conn.failures >= Notifications.UNREACHABLE_AFTER) {
            Banner(
                "Relais injoignable. Tailscale est-il connecté sur ce téléphone ?",
                BannerKind.Danger,
                "Réessayer",
            ) { RelayHub.restart(context) }
        }
        if (!notifications) {
            Banner("Notifications désactivées : rien ne s'affichera à la réception.", BannerKind.Warning, "Activer") {
                SystemState.openNotificationSettings(context)
            }
        }
        if (!battery) {
            Banner("Optimisation de batterie active : les messages peuvent attendre le réveil.", BannerKind.Info, "Corriger") {
                SystemState.requestBatteryExemption(context)
            }
        }
    }
}

@Composable
private fun Transfers(transfers: List<Transfer>) {
    Column(
        Modifier.fillMaxWidth().clip(OtShapes.card).background(Ot.colors.groupedCard).padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        for (t in transfers) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    (if (t.upload) "↑ " else "↓ ") + t.name,
                    style = MaterialTheme.typography.bodySmall,
                    color = Ot.colors.foreground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    if (t.total > 0) "${t.done * 100 / t.total} %" else "",
                    style = MaterialTheme.typography.labelMedium,
                    color = Ot.colors.muted,
                )
            }
            if (t.error != null) {
                Text(t.error, style = MaterialTheme.typography.bodySmall, color = Ot.colors.dangerForeground)
            } else {
                androidx.compose.material3.LinearProgressIndicator(
                    progress = { if (t.total > 0) t.done.toFloat() / t.total else 0f },
                    modifier = Modifier.fillMaxWidth().height(4.dp).clip(OtShapes.pill),
                    color = Ot.colors.primary,
                    trackColor = Ot.colors.screen,
                    drawStopIndicator = {},
                    gapSize = 0.dp,
                )
            }
        }
    }
}
