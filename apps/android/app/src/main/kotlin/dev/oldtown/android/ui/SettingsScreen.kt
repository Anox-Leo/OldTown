package dev.oldtown.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.oldtown.android.relay.Connection
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.ui.components.Avatar
import dev.oldtown.android.ui.components.Banner
import dev.oldtown.android.ui.components.BriefHost
import dev.oldtown.android.ui.components.ErrorDetails
import dev.oldtown.android.ui.components.ErrorState
import dev.oldtown.android.ui.components.rememberBriefState
import dev.oldtown.android.ui.components.BannerKind
import dev.oldtown.android.ui.components.ButtonKind
import dev.oldtown.android.ui.components.OtButton
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.components.OtSwitch
import dev.oldtown.android.ui.components.OtTextField
import dev.oldtown.android.ui.components.SectionLabel
import dev.oldtown.android.ui.components.StatusPill
import dev.oldtown.android.ui.components.TopBar
import dev.oldtown.android.ui.theme.Appearance
import dev.oldtown.android.ui.theme.AppearanceStore
import dev.oldtown.android.ui.theme.Mono
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtShapes
import dev.oldtown.core.DeviceState
import dev.oldtown.core.clearHistory
import dev.oldtown.core.coreVersion
import dev.oldtown.core.setServerUrl
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun SettingsScreen(hub: HubState, onBack: () -> Unit, open: (Screen) -> Unit = {}, onForgotten: () -> Unit = {}) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val device = hub.device ?: return
    var notifications by remember { mutableStateOf(true) }
    var battery by remember { mutableStateOf(true) }
    var clearing by remember { mutableStateOf(false) }
    var forgetting by remember { mutableStateOf(false) }
    val briefs = rememberBriefState()
    LifecycleResumeEffect(Unit) {
        notifications = SystemState.notificationsAllowed(context)
        battery = SystemState.batteryExempt(context)
        onPauseOrDispose {}
    }
    val services = hub.people.filter { it.isService }

    Box(Modifier.fillMaxSize()) {
    Column(Modifier.fillMaxSize()) {
        TopBar("Réglages", onBack)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            for (section in settingsSections(hub.isAdmin, services.isNotEmpty())) {
                when (section) {
                    SettingsSection.PHOTO -> MyPhoto(hub)
                    SettingsSection.CONNECTION -> ConnectionSettings(hub, device)
                    SettingsSection.THIS_DEVICE -> {
                        SectionLabel("Cet appareil")
                        SettingsCard {
                            SettingRow("Nom", device.name)
                            SettingRow("Identifiant", device.deviceId, mono = true)
                            if (hub.lostItems > 0) {
                                SettingRow(
                                    "Messages perdus",
                                    lostCount(hub.lostItems),
                                    icon = OtIcons.Alert,
                                    warn = true,
                                    action = ErrorAction.OK.label,
                                    onClick = { RelayHub.dismissLost(context) },
                                    modifier = Modifier.testTag("lost-count"),
                                )
                            }
                            hub.storageError?.let { detail ->
                                SettingRow(
                                    "Enregistrement en échec",
                                    null,
                                    icon = OtIcons.Alert,
                                    warn = true,
                                    action = ErrorAction.OK.label,
                                    onClick = { RelayHub.dismissStorageError() },
                                )
                                ErrorDetails(detail, Modifier.padding(start = 56.dp, end = 16.dp, bottom = 12.dp))
                            }
                            SettingRow(
                                "Oublier cet appareil",
                                "Efface ses clés, son groupe et son historique",
                                icon = OtIcons.Logout,
                                onClick = { forgetting = true },
                                modifier = Modifier.testTag("forget"),
                            )
                        }
                    }
                    SettingsSection.DIRECTORY -> DirectorySettings(hub)
                    SettingsSection.PHONE -> {
                        SectionLabel("Téléphone")
                        SettingsCard {
                            SettingRow(
                                "Notifications",
                                if (notifications) "Activées" else "Coupées",
                                icon = if (notifications) OtIcons.Bell else OtIcons.BellOff,
                                warn = !notifications,
                                action = if (notifications) null else "Activer",
                                chevron = notifications,
                                onClick = { SystemState.openNotificationSettings(context) },
                            )
                            SettingRow(
                                "Batterie",
                                if (battery) "Sans restriction" else "Limitée",
                                icon = OtIcons.Battery,
                                warn = !battery,
                                action = if (battery) null else "Autoriser",
                                onClick = if (battery) null else ({ SystemState.requestBatteryExemption(context) }),
                            )
                        }
                    }
                    SettingsSection.SERVICES -> {
                        SectionLabel("Services")
                        SettingsCard {
                            for (svc in services) {
                                SettingRow(
                                    svc.name,
                                    if (svc.muted) "Coupé" else "Reçu",
                                    leading = { Avatar(DeviceKind.SERVICE, avatarColor(svc.userId), size = 36.dp) },
                                ) {
                                    OtSwitch(
                                        checked = !svc.muted,
                                        onCheckedChange = { on ->
                                            scope.launch {
                                                attempt(ErrorContext(ErrorPlace.SETTING, admin = hub.isAdmin)) {
                                                    RelayHub.client(context).muteService(svc.userId, !on)
                                                    RelayHub.refreshPeople(context)
                                                }?.let { briefs.show(it) }
                                            }
                                        },
                                    )
                                }
                            }
                        }
                    }
                    SettingsSection.APPEARANCE -> {
                        SectionLabel("Apparence")
                        AppearanceChooser()
                    }
                    SettingsSection.HISTORY -> {
                        SectionLabel("Historique")
                        SettingsCard {
                            SettingRow(
                                "Effacer l'historique",
                                historyCount(hub.history.size),
                                icon = OtIcons.History,
                                onClick = { clearing = true },
                            )
                        }
                    }
                    SettingsSection.ADMINISTRATION -> {
                        SectionLabel("Administration")
                        SettingsCard {
                            SettingRow(
                                "Personnes",
                                "Invitations, liens, services",
                                icon = OtIcons.Users,
                                chevron = true,
                                onClick = { open(Screen.Admin) },
                                modifier = Modifier.testTag("admin"),
                            )
                        }
                    }
                    SettingsSection.VERSION -> {
                        val appVersion = remember {
                            context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "?"
                        }
                        SectionLabel("Version")
                        SettingsCard {
                            SettingRow("Appli", appVersion)
                            SettingRow("Cœur Rust", coreVersion())
                        }
                    }
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
    BriefHost(briefs, Modifier.align(Alignment.BottomCenter))
    }

    if (forgetting) {
        Confirm(
            title = "Oublier cet appareil ?",
            text = "Ses clés, son groupe et son historique sont effacés ; il reste listé sur vos autres appareils jusqu'à son retrait.",
            confirm = "Oublier",
            danger = true,
            onDismiss = { forgetting = false },
        ) {
            forgetting = false
            scope.launch {
                RelayHub.forget(context)
                onForgotten()
            }
        }
    }

    if (clearing) {
        Confirm(
            title = "Effacer l'historique ?",
            text = "Les messages de ce téléphone seront effacés.",
            confirm = "Effacer",
            danger = true,
            onDismiss = { clearing = false },
        ) {
            clearing = false
            scope.launch {
                withContext(Dispatchers.IO) { clearHistory(RelayHub.store(context)) }
                RelayHub.setHistory(emptyList())
            }
        }
    }
}

fun connectionDetail(connection: Connection): String? = when (connection) {
    is Connection.Reconnecting -> connection.reason
    is Connection.AuthFailed -> connection.message
    is Connection.StartFailed -> connection.failure.detail
    else -> null
}

fun lostCount(n: Int): String = if (n > 1) "$n messages reçus non affichés" else "1 message reçu non affiché"

@Composable
private fun ConnectionSettings(hub: HubState, device: DeviceState) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var url by remember(device.serverUrl) { mutableStateOf(device.serverUrl) }
    var saved by remember { mutableStateOf(false) }
    var urlError by remember { mutableStateOf<UserError?>(null) }
    SectionLabel("Connexion")
    SettingsCard(padding = true) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("État", style = MaterialTheme.typography.bodyMedium, color = Ot.colors.foreground, modifier = Modifier.weight(1f))
            val (label, color) = connectionLabel(hub)
            StatusPill(label, color)
        }
        connectionDetail(hub.connection)?.let {
            Spacer(Modifier.height(6.dp))
            ErrorDetails(it)
        }
        Spacer(Modifier.height(14.dp))
        Text("URL du relais", style = MaterialTheme.typography.labelMedium, color = Ot.colors.muted)
        Spacer(Modifier.height(6.dp))
        OtTextField(url, { url = it.trim(); saved = false; urlError = null }, "wss://relais:7878", mono = true)
        Spacer(Modifier.height(10.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) {
                val error = urlError
                if (error != null) {
                    ErrorState(error, onAction = {}, onDismiss = { urlError = null })
                } else if (saved) {
                    Text("Enregistrée, reconnexion…", style = MaterialTheme.typography.bodySmall, color = Ot.colors.success)
                }
            }
            OtButton(
                "Enregistrer",
                {
                    scope.launch {
                        urlError = attempt(ErrorContext(ErrorPlace.SETTING, admin = true)) {
                            withContext(Dispatchers.IO) { setServerUrl(RelayHub.store(context), url) }
                            RelayHub.reload(context)
                            RelayHub.restart(context)
                        }
                        saved = urlError == null
                    }
                },
                kind = ButtonKind.Secondary,
                enabled = url != device.serverUrl,
            )
        }
        if (url.startsWith("ws://")) {
            Spacer(Modifier.height(10.dp))
            Banner("ws:// : connexion sans TLS, réservée aux essais.", BannerKind.Warning)
        }
    }
}

@Composable
internal fun SettingsCard(padding: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(OtShapes.card)
            .background(Ot.colors.groupedCard)
            .then(if (padding) Modifier.padding(16.dp) else Modifier),
        content = content,
    )
}

@Composable
private fun SettingRow(
    title: String,
    subtitle: String?,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    leading: (@Composable () -> Unit)? = null,
    mono: Boolean = false,
    warn: Boolean = false,
    action: String? = null,
    chevron: Boolean = false,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    val c = Ot.colors
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 60.dp)
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (leading != null) {
            leading()
            Spacer(Modifier.width(14.dp))
        } else if (icon != null) {
            Icon(icon, null, tint = c.muted, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(14.dp))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                title,
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
                color = c.foreground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            subtitle?.let {
                Text(
                    it,
                    style = MaterialTheme.typography.bodySmall.copy(fontFamily = if (mono) Mono else null),
                    color = if (warn) c.warningForeground else c.muted,
                    maxLines = if (mono) 2 else 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (action != null) {
            Text(
                action,
                style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold),
                color = c.warningForeground,
                modifier = Modifier.padding(start = 8.dp),
            )
        }
        if (chevron) Icon(OtIcons.ChevronRight, null, tint = c.muted, modifier = Modifier.padding(start = 4.dp))
        trailing?.invoke()
    }
}

@Composable
private fun AppearanceChooser() {
    val context = LocalContext.current
    val current by AppearanceStore.current.collectAsState()
    val c = Ot.colors
    Row(
        Modifier.fillMaxWidth().clip(OtShapes.card).background(c.groupedCard).padding(4.dp).testTag("appearance"),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        for (a in Appearance.entries) {
            val on = a == current
            Box(
                Modifier
                    .weight(1f)
                    .heightIn(min = 44.dp)
                    .clip(OtShapes.control)
                    .background(if (on) c.primary else Color.Transparent)
                    .clickable(role = Role.RadioButton) { AppearanceStore.set(context, a) }
                    .padding(horizontal = 2.dp, vertical = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    a.label,
                    style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Medium),
                    color = if (on) c.onPrimary else c.foreground,
                    textAlign = TextAlign.Center,
                    maxLines = 1,
                )
            }
        }
    }
}
