package dev.oldtown.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.ui.components.Avatar
import dev.oldtown.android.ui.components.ErrorState
import dev.oldtown.android.ui.components.GhostIcon
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.components.SectionLabel
import dev.oldtown.android.ui.components.TopBar
import dev.oldtown.android.ui.components.icon
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtShapes
import dev.oldtown.core.OtException
import dev.oldtown.core.PersonDevice
import dev.oldtown.core.RelayDevice
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.launch

private sealed interface Pending {
    data class Main(val row: MyDeviceRow) : Pending
    data class Rename(val device: PersonDevice) : Pending
    data class Remove(val device: PersonDevice, val kind: DeviceKind) : Pending
}

private data class RowError(val deviceId: String, val error: UserError, val retry: () -> Unit)

@Composable
fun MyDevicesScreen(hub: HubState, onBack: () -> Unit, open: (Screen) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<RowError?>(null) }
    var pending by remember { mutableStateOf<Pending?>(null) }
    var strangers by remember { mutableStateOf<List<RelayDevice>>(emptyList()) }
    val me = hub.device?.deviceId
    val devices = hub.me?.devices ?: hub.group?.members.orEmpty().map {
        PersonDevice(it.deviceId, it.name, null, reachable = true, default = false, upToDate = true, online = false)
    }
    val rows = myDevices(devices, me)

    LaunchedEffect(hub.isAdmin, hub.group?.rosterVersion) {
        if (!hub.isAdmin) return@LaunchedEffect
        strangers = try {
            RelayHub.client(context).devices().filterNot { it.member }
        } catch (_: OtException) {
            emptyList()
        } catch (_: TimeoutCancellationException) {
            emptyList()
        }
    }

    fun act(device: PersonDevice, place: ErrorPlace, block: suspend () -> Unit) {
        busy = true
        error = null
        scope.launch {
            val failed = attempt(ErrorContext(place, admin = hub.isAdmin, name = device.name)) {
                block()
                RelayHub.refreshPeople(context)
            }
            error = failed?.let { RowError(device.deviceId, it) { act(device, place, block) } }
            busy = false
        }
    }

    fun save(device: PersonDevice, edit: DeviceEdit, onTaken: () -> Unit) {
        var left = edit
        val send: suspend () -> Unit = {
            val client = RelayHub.client(context)
            saveEdit(
                left,
                rename = { client.renameDevice(device.deviceId, it) },
                categorize = { client.updateDevice(device.deviceId, it.wire, null, null) },
                onLeft = { left = it },
            )
        }
        busy = true
        error = null
        scope.launch {
            var taken = false
            val failed = attempt(ErrorContext(ErrorPlace.DEVICE, admin = hub.isAdmin, name = device.name)) {
                try {
                    send()
                    RelayHub.refreshPeople(context)
                } catch (_: OtException.NameTaken) {
                    taken = true
                }
            }
            if (taken) onTaken() else pending = null
            error = failed?.let { RowError(device.deviceId, it) { act(device, ErrorPlace.DEVICE, send) } }
            busy = false
        }
    }

    Column(Modifier.fillMaxSize()) {
        TopBar("Mes appareils", onBack)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.fillMaxWidth().clip(OtShapes.card).background(Ot.colors.groupedCard).testTag("my-devices")) {
                for (row in rows) {
                    DeviceRow(
                        row,
                        busy = busy,
                        canChoose = hub.me != null,
                        onMain = { pending = Pending.Main(row) },
                        onRename = { pending = Pending.Rename(row.device) },
                        onRemove = { pending = Pending.Remove(row.device, row.kind) },
                    )
                    error?.takeIf { it.deviceId == row.device.deviceId }?.let { RowErrorState(it) { error = null } }
                }
            }
            WideButton("Ajouter un appareil", OtIcons.Plus, onClick = { open(Screen.AddDevice) })

            if (hub.isAdmin) {
                val cli = commandLineDevices(devices)
                if (cli.isNotEmpty()) {
                    SectionLabel("Ligne de commande")
                    Column(Modifier.fillMaxWidth().clip(OtShapes.card).background(Ot.colors.groupedCard)) {
                        for (d in cli) {
                            PlainRow(d.name, if (d.online) "En ligne" else "Hors ligne", DeviceKind.CLI, d.deviceId) {
                                GhostIcon(OtIcons.Trash, "Retirer ${d.name}", { pending = Pending.Remove(d, DeviceKind.CLI) }, tint = Ot.colors.muted)
                            }
                            error?.takeIf { it.deviceId == d.deviceId }?.let { RowErrorState(it) { error = null } }
                        }
                    }
                }
                if (strangers.isNotEmpty()) {
                    SectionLabel("Appareils inconnus")
                    Column(Modifier.fillMaxWidth().clip(OtShapes.card).background(Ot.colors.groupedCard)) {
                        for (d in strangers) {
                            PlainRow(d.name, "Pas dans vos appareils", DeviceKind.UNKNOWN, d.deviceId) {}
                        }
                    }
                }
            }

            Spacer(Modifier.height(24.dp))
        }
    }

    when (val p = pending) {
        null -> Unit
        is Pending.Main -> Confirm(
            title = "Faire de « ${p.row.device.name} » votre appareil principal ?",
            text = "Vous serez notifié des messages reçus sur cet appareil.",
            confirm = "Confirmer",
            danger = false,
            onDismiss = { pending = null },
        ) {
            pending = null
            act(p.row.device, ErrorPlace.DEVICE) { RelayHub.client(context).updateDevice(p.row.device.deviceId, null, null, true) }
        }
        is Pending.Remove -> Confirm(
            title = "Retirer « ${p.device.name} » ?",
            text = "${pronoun(p.kind)} ne recevra plus vos messages.",
            confirm = "Retirer",
            danger = true,
            onDismiss = { pending = null },
        ) {
            pending = null
            act(p.device, ErrorPlace.REMOVE_DEVICE) { RelayHub.client(context).removeDevice(p.device.deviceId) }
        }
        is Pending.Rename -> RenameDialog(
            p.device,
            devices,
            categories = hub.me != null,
            busy = busy,
            onDismiss = { if (!busy) pending = null },
        ) { edit, taken -> save(p.device, edit, taken) }
    }
}

@Composable
private fun RowErrorState(row: RowError, onDismiss: () -> Unit) {
    ErrorState(
        row.error,
        onAction = { action ->
            onDismiss()
            if (action == ErrorAction.RETRY) row.retry()
        },
        onDismiss = onDismiss,
        modifier = Modifier.padding(start = 64.dp, end = 16.dp, bottom = 10.dp).testTag("device-error"),
    )
}

@Composable
private fun DeviceRow(
    row: MyDeviceRow,
    busy: Boolean,
    canChoose: Boolean,
    onMain: () -> Unit,
    onRename: () -> Unit,
    onRemove: () -> Unit,
) {
    val c = Ot.colors
    val d = row.device
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 60.dp)
            .clickable(enabled = canChoose && !busy && !d.default, role = Role.RadioButton, onClick = onMain)
            .padding(start = 16.dp, end = 8.dp, top = 10.dp, bottom = 10.dp)
            .testTag("my-device"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (canChoose) {
            Radio(d.default)
            Spacer(Modifier.width(12.dp))
        }
        Avatar(row.kind, avatarColor(d.deviceId), size = 36.dp, online = d.online && !row.self)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                d.name,
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
                color = c.foreground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                row.status,
                style = MaterialTheme.typography.bodySmall.copy(fontWeight = if (d.default) FontWeight.Medium else FontWeight.Normal),
                color = when {
                    d.default -> c.primaryText
                    !d.upToDate && !row.self -> c.warningForeground
                    else -> c.muted
                },
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        GhostIcon(OtIcons.Pencil, "Renommer ${d.name}", onRename, tint = c.muted, enabled = !busy)
        if (row.self) {
            Spacer(Modifier.width(40.dp))
        } else {
            GhostIcon(OtIcons.Trash, "Retirer ${d.name}", onRemove, tint = c.muted, enabled = !busy)
        }
    }
}

@Composable
private fun Radio(on: Boolean) {
    val c = Ot.colors
    Box(
        Modifier.size(22.dp).border(2.dp, if (on) c.primary else c.inputBorder, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        if (on) Box(Modifier.size(10.dp).clip(CircleShape).background(c.primary))
    }
}

@Composable
private fun PlainRow(name: String, status: String, kind: DeviceKind, id: String, actions: @Composable () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(start = 16.dp, end = 8.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Avatar(kind, avatarColor(id), size = 36.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium), color = Ot.colors.foreground)
            Text(status, style = MaterialTheme.typography.bodySmall, color = Ot.colors.muted)
        }
        actions()
    }
}

@Composable
internal fun WideButton(text: String, icon: ImageVector, danger: Boolean = false, onClick: () -> Unit) {
    val c = Ot.colors
    val (bg, fg) = if (danger) c.danger to c.dangerForeground else c.groupedCard to c.foreground
    Row(
        Modifier
            .fillMaxWidth()
            .height(48.dp)
            .clip(OtShapes.control)
            .background(bg)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, tint = fg, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(8.dp))
        Text(text, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold), color = fg)
    }
}

@Composable
internal fun Confirm(
    title: String,
    text: String?,
    confirm: String,
    danger: Boolean,
    onDismiss: () -> Unit,
    enabled: Boolean = true,
    body: (@Composable () -> Unit)? = null,
    onConfirm: () -> Unit,
) {
    val c = Ot.colors
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = c.card,
        shape = OtShapes.sheet.copy(bottomStart = OtShapes.sheet.topStart, bottomEnd = OtShapes.sheet.topEnd),
        title = { Text(title, style = MaterialTheme.typography.titleLarge, color = c.foreground) },
        text = when {
            body != null -> body
            text != null -> ({ Text(text, style = MaterialTheme.typography.bodyMedium, color = c.muted) })
            else -> null
        },
        confirmButton = {
            TextButton(onClick = onConfirm, enabled = enabled) {
                Text(
                    confirm,
                    style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                    color = (if (danger) c.dangerForeground else c.primaryText).copy(alpha = if (enabled) 1f else 0.4f),
                )
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Annuler", style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold), color = c.foreground)
            }
        },
    )
}

@Composable
private fun RenameDialog(
    device: PersonDevice,
    devices: List<PersonDevice>,
    categories: Boolean,
    busy: Boolean,
    onDismiss: () -> Unit,
    onSave: (edit: DeviceEdit, taken: () -> Unit) -> Unit,
) {
    val c = Ot.colors
    var field by remember { mutableStateOf(TextFieldValue(device.name, TextRange(0, device.name.length))) }
    var category by remember { mutableStateOf(categoryOf(device)) }
    var takenByRelay by remember { mutableStateOf<String?>(null) }
    val name = field.text
    val edit = deviceEdit(device, name, category)
    val taken = edit?.name != null && (nameTaken(name, devices, device.deviceId) || takenByRelay == edit.name)
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    Confirm(
        title = "Renommer l'appareil",
        text = null,
        confirm = "Enregistrer",
        danger = false,
        onDismiss = onDismiss,
        enabled = edit != null && !taken && !busy,
        body = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                BasicTextField(
                    value = field,
                    onValueChange = { field = it },
                    singleLine = true,
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = c.foreground),
                    cursorBrush = SolidColor(c.primary),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus).testTag("rename-field"),
                    decorationBox = { inner ->
                        Box(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                                .clip(OtShapes.control)
                                .background(c.screen)
                                .border(2.dp, c.primary, OtShapes.control)
                                .padding(horizontal = 12.dp),
                            contentAlignment = Alignment.CenterStart,
                        ) { inner() }
                    },
                )
                if (taken) {
                    Text("Un autre de vos appareils porte déjà ce nom.", style = MaterialTheme.typography.bodySmall, color = c.dangerForeground)
                }
                if (categories) CategoryChoice(category) { category = it }
            }
        },
    ) { edit?.let { onSave(it) { takenByRelay = it.name } } }
}

@Composable
private fun CategoryChoice(selected: Category?, onSelect: (Category) -> Unit) {
    val c = Ot.colors
    Column(Modifier.fillMaxWidth().selectableGroup()) {
        for (category in Category.entries) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clip(OtShapes.control)
                    .selectable(selected = category == selected, role = Role.RadioButton, onClick = { onSelect(category) })
                    .testTag("category-${category.wire}"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Radio(category == selected)
                Spacer(Modifier.width(12.dp))
                Icon(category.kind.icon(), null, tint = c.muted, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(10.dp))
                Text(category.label, style = MaterialTheme.typography.bodyMedium, color = c.foreground)
            }
        }
    }
}
