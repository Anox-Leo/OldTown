package dev.oldtown.android.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitLongPressOrCancellation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.ui.components.GhostIcon
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtShapes
import dev.oldtown.android.ui.theme.OtTokens
import dev.oldtown.core.Received

const val FILE_GONE = "Ce fichier n'est plus disponible."

fun selectable(item: Received): Boolean = !item.pending

fun toggle(selection: Set<String>, id: String): Set<String> = if (id in selection) selection - id else selection + id

fun selectedIn(items: List<Received>, selection: Set<String>): List<Received> =
    items.filter { it.msgId in selection && selectable(it) }

fun canReply(items: List<Received>, readOnly: Boolean): Boolean = !readOnly && items.size == 1

fun canForward(items: List<Received>, transfers: List<Transfer>, nowMs: Long, readable: (uri: String) -> Boolean): Boolean =
    items.isNotEmpty() && items.all { item ->
        viewsOf(item, transfers, nowMs).all { view ->
            view.state == FileState.AVAILABLE || view.file.savedUri?.let(readable) == true
        }
    }

fun canDeleteForEveryone(items: List<Received>, channel: String): Boolean =
    parseChannel(channel) is ChannelTarget.Person && items.isNotEmpty() && items.all(::isMine)

fun deleteTitle(items: List<Received>): String {
    val files = items.singleOrNull()?.let(::filesOf).orEmpty()
    return when {
        items.size > 1 -> "Supprimer ${items.size} messages ?"
        files.size > 1 -> "Supprimer cet envoi de ${files.size} ${if (files.all { it.isPhoto() }) "photos" else "fichiers"} ?"
        else -> "Supprimer ce message ?"
    }
}

fun clearable(items: List<Received>, channel: String, me: String?): List<Received> =
    items.filter { inChannel(it, channel, me) && selectable(it) }

const val CLEAR_TITLE = "Supprimer les messages ?"

fun clearText(kind: DeviceKind, name: String): String = when (kind) {
    DeviceKind.PERSON -> "Tous les messages avec $name seront supprimés, pour vous uniquement."
    DeviceKind.SERVICE -> "Tous les messages de $name seront supprimés."
    else -> "Tous les messages avec $name seront supprimés."
}

val SelectionSaver = listSaver<Set<String>, String>(save = { it.toList() }, restore = { it.toSet() })

fun Modifier.onLongPress(action: () -> Unit): Modifier = pointerInput(Unit) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        if (awaitLongPressOrCancellation(down.id) == null) return@awaitEachGesture
        action()
        do {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            event.changes.forEach { it.consume() }
        } while (event.changes.any { it.pressed })
    }
}

fun Modifier.selectAction(onSelect: (() -> Unit)?): Modifier =
    if (onSelect == null) {
        this
    } else {
        semantics {
            onLongClick("Sélectionner") {
                onSelect()
                true
            }
        }
    }

val LINE_PADDING = PaddingValues(horizontal = OtTokens.Space.md, vertical = 3.dp)
private const val TINT = 0.22f
private const val TINT_IN_MS = 150
private const val TINT_OUT_MS = 600

@Composable
fun SelectableLine(
    item: Received,
    selecting: Boolean,
    selected: Boolean,
    onToggle: () -> Unit,
    pointedAt: Boolean = false,
    content: @Composable () -> Unit,
) {
    val c = Ot.colors
    val glow by animateFloatAsState(if (pointedAt) TINT else 0f, tween(if (pointedAt) TINT_IN_MS else TINT_OUT_MS), label = "glow")
    Box(Modifier.fillMaxWidth().background(c.primary.copy(alpha = if (selected) TINT else glow))) {
        Box(Modifier.padding(LINE_PADDING).then(if (selecting) Modifier.clearAndSetSemantics {} else Modifier)) { content() }
        if (selected) SelectedMark(if (item.outgoing) Alignment.CenterStart else Alignment.CenterEnd)
        if (selecting) {
            Box(
                Modifier
                    .matchParentSize()
                    .toggleable(value = selected, enabled = selectable(item), role = Role.Checkbox, onValueChange = { onToggle() })
                    .semantics { contentDescription = postSummary(item) }
                    .testTag("line:${item.msgId}"),
            )
        }
    }
}

@Composable
private fun BoxScope.SelectedMark(side: Alignment) {
    val c = Ot.colors
    Box(
        Modifier.align(side).padding(horizontal = OtTokens.Space.lg).size(24.dp).clip(CircleShape).background(c.primary),
        contentAlignment = Alignment.Center,
    ) {
        Icon(OtIcons.Check, null, tint = c.onPrimary, modifier = Modifier.size(16.dp))
    }
}

@Composable
fun SelectionBar(
    count: Int,
    canReply: Boolean,
    canForward: Boolean,
    onClose: () -> Unit,
    onReply: () -> Unit,
    onForward: () -> Unit,
    onDelete: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().height(56.dp).padding(horizontal = OtTokens.Space.sm).testTag("selection-bar"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        GhostIcon(OtIcons.X, "Quitter la sélection", onClose)
        Text(
            "$count",
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
            color = Ot.colors.foreground,
            modifier = Modifier
                .weight(1f)
                .padding(start = OtTokens.Space.sm)
                .semantics {
                    contentDescription = if (count > 1) "$count messages sélectionnés" else "1 message sélectionné"
                    liveRegion = LiveRegionMode.Polite
                }
                .testTag("selection-count"),
        )
        MessageActions(canReply, canForward, onReply, onForward, onDelete)
    }
}

@Composable
fun MessageActions(
    canReply: Boolean,
    canForward: Boolean,
    onReply: () -> Unit,
    onForward: () -> Unit,
    onDelete: () -> Unit,
) {
    val c = Ot.colors
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (canReply) GhostIcon(OtIcons.Reply, "Répondre", onReply)
        GhostIcon(OtIcons.Forward, "Transférer", onForward, tint = c.foreground.copy(alpha = if (canForward) 1f else 0.4f))
        GhostIcon(OtIcons.Trash, "Supprimer", onDelete)
    }
}

@Composable
fun DeleteDialog(
    items: List<Received>,
    everyone: Boolean,
    onlyHere: Boolean,
    onDelete: (forEveryone: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    val c = Ot.colors
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = c.card,
        shape = OtShapes.sheet.copy(bottomStart = OtShapes.sheet.topStart, bottomEnd = OtShapes.sheet.topEnd),
        title = { Text(deleteTitle(items), style = MaterialTheme.typography.titleLarge, color = c.foreground) },
        confirmButton = {
            if (onlyHere) {
                DialogChoice("Supprimer", c.dangerForeground) { onDelete(false) }
            } else {
                if (everyone) DialogChoice("Pour tous", c.dangerForeground) { onDelete(true) }
                DialogChoice("Pour moi", c.dangerForeground) { onDelete(false) }
            }
        },
        dismissButton = { DialogChoice("Annuler", c.foreground, onDismiss) },
    )
}

@Composable
private fun DialogChoice(label: String, color: Color, onClick: () -> Unit) {
    TextButton(onClick = onClick) {
        Text(label, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold), color = color)
    }
}
