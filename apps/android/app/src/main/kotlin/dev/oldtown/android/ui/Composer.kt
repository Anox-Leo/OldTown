package dev.oldtown.android.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
fun Composer(hub: HubState, channel: String) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    var text by rememberSaveable(channel) { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    val ready = hub.group != null
    val pickFiles = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        FileTransfers.keepAccess(context, uris)
        RelayHub.sendFiles(context, uris, channel)
    }
    val send: () -> Unit = {
        val body = text
        text = ""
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

    Column(
        Modifier.fillMaxWidth().padding(start = OtTokens.Space.md, end = OtTokens.Space.md, top = OtTokens.Space.xs, bottom = OtTokens.Space.sm),
        verticalArrangement = Arrangement.spacedBy(OtTokens.Space.sm),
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
        ComposerField(
            text = text,
            onText = {
                text = it
                error = null
            },
            canSend = ready && text.isNotBlank(),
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
