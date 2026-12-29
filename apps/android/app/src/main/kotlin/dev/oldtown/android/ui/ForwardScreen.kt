package dev.oldtown.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.oldtown.android.files.ForwardItem
import dev.oldtown.android.files.forward
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.components.RecipientRow
import dev.oldtown.android.ui.components.SectionLabel
import dev.oldtown.android.ui.components.TopBar
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtTokens
import dev.oldtown.core.Member
import dev.oldtown.core.PersonItem
import dev.oldtown.core.Received

fun forwardTargets(
    members: List<Member>,
    items: List<Received>,
    me: String?,
    people: List<PersonItem>,
): List<ShareTarget> {
    val (persons, devices) = shareTargets(members, items, me, people).partition { it.kind == DeviceKind.PERSON }
    return persons + devices
}

@Composable
fun ForwardScreen(hub: HubState, items: List<ForwardItem>, onBack: () -> Unit, onSent: () -> Unit) {
    val context = LocalContext.current
    val haptic = rememberHaptics()
    val targets = remember(hub.group, hub.people) {
        forwardTargets(hub.group?.members.orEmpty(), hub.history, hub.device?.deviceId, hub.people)
    }
    var picked by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var note by rememberSaveable { mutableStateOf("") }
    var sent by remember { mutableStateOf(false) }
    val chosen = targets.map { it.channel }.filter { it in picked }
    val (persons, devices) = targets.partition { it.kind == DeviceKind.PERSON }
    val toggle: (String) -> Unit = { channel ->
        haptic.perform(Haptic.CLICK)
        picked = if (channel in picked) picked - channel else picked + channel
    }
    Column(Modifier.fillMaxSize()) {
        TopBar("Transférer", onBack = onBack)
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth().testTag("forward-targets"),
            contentPadding = PaddingValues(start = OtTokens.Space.sm, end = OtTokens.Space.sm, bottom = OtTokens.Space.lg),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            section("Personnes", persons, chosen, hub, toggle)
            section("Mes appareils", devices, chosen, hub, toggle)
        }
        if (chosen.isNotEmpty()) {
            NoteBar(note, onNote = { note = it }) {
                if (sent) return@NoteBar
                sent = true
                RelayHub.forward(context, items, chosen, note)
                onSent()
            }
        }
    }
}

private fun LazyListScope.section(
    title: String,
    targets: List<ShareTarget>,
    chosen: List<String>,
    hub: HubState,
    onToggle: (String) -> Unit,
) {
    if (targets.isEmpty()) return
    item(key = title) { SectionLabel(title, Modifier.padding(start = OtTokens.Space.xs, top = OtTokens.Space.md)) }
    items(targets, key = { it.channel }) { TargetRow(it, it.channel in chosen, hub, onToggle) }
}

@Composable
private fun TargetRow(target: ShareTarget, checked: Boolean, hub: HubState, onToggle: (String) -> Unit) {
    val c = Ot.colors
    val row = Modifier.clip(RoundedCornerShape(OtTokens.Radius.card))
    RecipientRow(
        target.name,
        target.kind,
        target.color,
        (if (checked) row.background(c.groupedCard) else row)
            .toggleable(value = checked, role = Role.Checkbox, onValueChange = { onToggle(target.channel) })
            .testTag("forward-target"),
        initials = initial(target.name),
        photo = channelPhoto(hub.photos, target.channel, hub.me?.userId),
        padding = PaddingValues(horizontal = OtTokens.Space.sm, vertical = 10.dp),
    ) {
        Box(
            Modifier.size(24.dp).clip(CircleShape).background(if (checked) c.primary else c.inputBorder),
            contentAlignment = Alignment.Center,
        ) {
            if (checked) Icon(OtIcons.Check, contentDescription = null, tint = c.onPrimary, modifier = Modifier.size(16.dp))
        }
    }
}

@Composable
private fun NoteBar(note: String, onNote: (String) -> Unit, onSend: () -> Unit) {
    val c = Ot.colors
    val style = MaterialTheme.typography.bodyMedium.copy(color = c.foreground)
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = OtTokens.Space.md, vertical = OtTokens.Space.sm)
            .clip(RoundedCornerShape(OtTokens.Radius.sheet))
            .background(c.groupedCard)
            .padding(start = OtTokens.Space.lg, end = 6.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(OtTokens.Space.sm),
    ) {
        BasicTextField(
            value = note,
            onValueChange = onNote,
            textStyle = style,
            maxLines = 4,
            cursorBrush = SolidColor(c.primary),
            modifier = Modifier.weight(1f).heightIn(min = 44.dp).testTag("forward-note"),
            decorationBox = { inner ->
                Box(Modifier.heightIn(min = 44.dp).padding(vertical = 10.dp), contentAlignment = Alignment.CenterStart) {
                    if (note.isEmpty()) Text("Message", style = style.copy(color = c.muted))
                    inner()
                }
            },
        )
        Box(
            Modifier
                .size(44.dp)
                .clip(RoundedCornerShape(OtTokens.Radius.card))
                .background(c.primary)
                .clickable(role = Role.Button, onClick = onSend)
                .testTag("forward-send"),
            contentAlignment = Alignment.Center,
        ) {
            Icon(OtIcons.Send, contentDescription = "Envoyer", tint = c.onPrimary, modifier = Modifier.size(20.dp))
        }
    }
}
