package dev.oldtown.android.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.saveable.Saver
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.core.net.toUri
import dev.oldtown.android.files.describe
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.oldtown.android.files.FileTransfers
import dev.oldtown.android.relay.Connection
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtTokens
import dev.oldtown.core.OtException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.launch

private val FIELD_MIN = 56.dp
private val SEND = 44.dp

@Composable
fun Composer(hub: HubState, channel: String, initialAttachments: List<PendingFile> = emptyList()) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    var text by rememberSaveable(channel) { mutableStateOf("") }
    var attached by rememberSaveable(channel, stateSaver = PendingSaver) { mutableStateOf(initialAttachments) }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    val ready = hub.group != null
    val pickFiles = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        FileTransfers.keepAccess(context, uris)
        scope.launch {
            val added = withContext(Dispatchers.IO) {
                uris.map { describe(context, it) }.map { PendingFile(it.uri.toString(), it.name, it.mime, it.size) }
            }
            attached = addPending(attached, added)
        }
    }
    val sendText: (String) -> Unit = { body ->
        notice = if (hub.connection is Connection.Connected) null else "Hors ligne : envoi au retour de la connexion."
        scope.launch {
            val failure = try {
                RelayHub.send(context, body, channel)
                null
            } catch (e: OtException) {
                e.message ?: "envoi impossible"
            } catch (_: TimeoutCancellationException) {
                "le service ne répond pas"
            }
            notice = null
            if (failure != null) {
                error = failure
                if (text.isEmpty()) text = body
            }
        }
    }
    val send: () -> Unit = {
        val body = text
        val files = attached
        text = ""
        attached = emptyList()
        if (files.isEmpty()) {
            sendText(body)
        } else {
            RelayHub.sendPost(context, body, files.map { it.uri.toUri() }, channel)
        }
    }

    Column(
        Modifier.fillMaxWidth().padding(start = OtTokens.Space.md, end = OtTokens.Space.md, top = OtTokens.Space.xs, bottom = OtTokens.Space.sm),
        verticalArrangement = Arrangement.spacedBy(OtTokens.Space.md),
    ) {
        val line = error ?: notice
        if (line != null) {
            Text(
                line,
                style = MaterialTheme.typography.bodySmall,
                color = if (error != null) Ot.colors.dangerForeground else Ot.colors.muted,
                modifier = Modifier.padding(start = OtTokens.Space.sm),
            )
        }
        if (attached.isNotEmpty()) {
            PendingStrip(attached, onRemove = { attached = removePending(attached, it.uri) })
        }
        ComposerField(
            text = text,
            onText = {
                text = it
                error = null
            },
            canSend = ready && (text.isNotBlank() || attached.isNotEmpty()),
            clipEnabled = ready,
            clipOn = false,
            onClip = {
                haptic.performHapticFeedback(HapticFeedbackType.ContextClick)
                pickFiles.launch(arrayOf("*/*"))
            },
            onSend = send,
        )
    }
}

private val PendingSaver = Saver<List<PendingFile>, ArrayList<String>>(
    save = { ArrayList(pendingToStrings(it)) },
    restore = { pendingFromStrings(it) },
)

private val TILE = 76.dp
private val CROSS = 26.dp
private val CROSS_OUT = 8.dp

@Composable
fun PendingStrip(files: List<PendingFile>, onRemove: (PendingFile) -> Unit) {
    LazyRow(
        Modifier.fillMaxWidth().testTag("pending"),
        horizontalArrangement = Arrangement.spacedBy(OtTokens.Space.md),
        contentPadding = PaddingValues(start = OtTokens.Space.xs, top = CROSS_OUT, end = CROSS_OUT),
    ) {
        items(files, key = { it.uri }) { PendingTile(it, onRemove) }
    }
}

@Composable
private fun PendingTile(file: PendingFile, onRemove: (PendingFile) -> Unit) {
    val c = Ot.colors
    Box(Modifier.size(TILE + CROSS_OUT, TILE + CROSS_OUT)) {
        val shape = RoundedCornerShape(OtTokens.Radius.card)
        Box(
            Modifier.align(Alignment.BottomStart).size(TILE).clip(shape).background(c.groupedCard),
            contentAlignment = Alignment.Center,
        ) {
            val thumb = rememberThumbnail(file)
            if (thumb != null) {
                Image(thumb, contentDescription = file.name, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
            } else if (file.isVisual) {
                Icon(if (file.isVideo) OtIcons.Video else OtIcons.Image, file.name, tint = c.muted, modifier = Modifier.size(28.dp))
            } else {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(OtTokens.Space.xs)) {
                    Icon(OtIcons.FileText, file.name, tint = c.primaryText, modifier = Modifier.size(28.dp))
                    Text(
                        formatLabel(file.name, file.mime),
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                        color = c.muted,
                    )
                }
            }
            file.durationMs?.let { DurationPill(it, Modifier.align(Alignment.BottomStart).padding(5.dp)) }
        }
        Box(
            Modifier
                .align(Alignment.TopEnd)
                .size(CROSS)
                .clip(CircleShape)
                .background(c.screen)
                .padding(2.dp)
                .clip(CircleShape)
                .background(c.foreground)
                .clickable(role = Role.Button) { onRemove(file) }
                .testTag("remove"),
            contentAlignment = Alignment.Center,
        ) {
            Icon(OtIcons.X, contentDescription = "Retirer", tint = c.screen, modifier = Modifier.size(14.dp))
        }
    }
}

@Composable
fun DurationPill(ms: Long, modifier: Modifier = Modifier) {
    Text(
        duration(ms),
        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
        color = Ot.colors.onAvatar,
        modifier = modifier
            .clip(RoundedCornerShape(OtTokens.Radius.pill))
            .background(Ot.colors.backdrop)
            .padding(horizontal = 5.dp, vertical = 1.dp),
    )
}

@Composable
fun ComposerField(
    text: String,
    onText: (String) -> Unit,
    canSend: Boolean,
    clipEnabled: Boolean,
    clipOn: Boolean,
    onClip: () -> Unit,
    onSend: () -> Unit,
) {
    val c = Ot.colors
    val shape = RoundedCornerShape(OtTokens.Radius.sheet)
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = FIELD_MIN)
            .clip(shape)
            .background(c.groupedCard)
            .border(1.dp, c.inputBorder, shape)
            .padding(start = OtTokens.Space.xs, end = 6.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(OtTokens.Space.xs),
    ) {
        Box(
            Modifier
                .size(SEND)
                .clip(RoundedCornerShape(OtTokens.Radius.card))
                .clickable(enabled = clipEnabled, role = Role.Button, onClick = onClip)
                .testTag("clip"),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                OtIcons.Paperclip,
                contentDescription = if (clipOn) "Fermer la galerie" else "Joindre des photos ou des fichiers",
                tint = when {
                    !clipEnabled -> c.muted.copy(alpha = 0.4f)
                    clipOn -> c.primaryText
                    else -> c.muted
                },
                modifier = Modifier.size(20.dp),
            )
        }
        val style = MaterialTheme.typography.bodyMedium.copy(color = c.foreground)
        BasicTextField(
            value = text,
            onValueChange = onText,
            textStyle = style,
            maxLines = 6,
            cursorBrush = SolidColor(c.primary),
            modifier = Modifier.weight(1f).heightIn(min = SEND).testTag("message-field"),
            decorationBox = { inner ->
                Box(Modifier.heightIn(min = SEND).padding(vertical = 10.dp), contentAlignment = Alignment.CenterStart) {
                    if (text.isEmpty()) Text("Message", style = style.copy(color = c.muted))
                    inner()
                }
            },
        )
        if (canSend) {
            Box(
                Modifier
                    .size(SEND)
                    .clip(RoundedCornerShape(OtTokens.Radius.card))
                    .background(c.primary)
                    .clickable(role = Role.Button, onClick = onSend)
                    .testTag("send"),
                contentAlignment = Alignment.Center,
            ) {
                Icon(OtIcons.Send, contentDescription = "Envoyer", tint = c.onPrimary, modifier = Modifier.size(20.dp))
            }
        }
    }
}
