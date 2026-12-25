package dev.oldtown.android.ui.onboarding

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.ui.ConnectionBanner
import dev.oldtown.android.ui.ErrorAction
import dev.oldtown.android.ui.ErrorContext
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.ErrorPlace
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.components.OtTextField
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtShapes
import dev.oldtown.android.ui.theme.OtTokens
import dev.oldtown.android.ui.userError
import kotlinx.coroutines.delay

@Composable
private fun rememberInviteDead(hub: HubState): Boolean {
    val redeemedAt = hub.invite?.redeemedAtMs
    val now by produceState(System.currentTimeMillis(), redeemedAt) {
        value = System.currentTimeMillis()
        while (true) {
            val wait = inviteExpiresIn(redeemedAt, value)?.takeIf { it > 0 } ?: break
            delay(wait.coerceAtMost(CLOCK_CHECK_MS))
            value = System.currentTimeMillis()
        }
    }
    return inviteDead(hub.connection, hub.pairingFailure, redeemedAt, now)
}

@Composable
fun WaitingScreen(
    hub: HubState,
    typed: String?,
    onTyped: (String) -> Unit,
    onSend: (String) -> Unit,
    onEdit: () -> Unit,
    onAskAnother: () -> Unit,
    leaving: Boolean = false,
) {
    val host = hub.invite?.host
    if (rememberInviteDead(hub)) {
        val dead = userError(ErrorKind.INVITE_FAILED, ErrorContext(ErrorPlace.INVITE, admin = false))
        StepPage(dead.text.orEmpty(), Modifier.testTag("invite-dead"), picture = Picture.EXPIRED) {
            MainButton(ErrorAction.ASK_INVITE.label, onAskAnother, Modifier.testTag("ask-another"), loading = leaving)
        }
        return
    }
    val kept = hub.firstMessage
    StepPage(
        waitingTitle(host),
        Modifier.testTag("waiting"),
        text = waitingText(host),
        content = {
            ConnectionBanner(hub)
            if (kept != null) KeptMessage(kept, onEdit)
        },
    ) {
        SetupCards(notifyTitle(host ?: "la personne qui vous a invité"), Modifier.padding(bottom = OtTokens.Space.sm))
        if (kept == null) {
            val text = typed ?: greeting(host)
            OtTextField(
                text,
                { onTyped(firstMessageText(it)) },
                "Message",
                singleLine = false,
                maxLines = 5,
                modifier = Modifier.testTag("first-message"),
            )
            MainButton("Envoyer", { onSend(text) }, Modifier.testTag("send-first"), enabled = text.isNotBlank())
        }
    }
}

@Composable
private fun KeptMessage(text: String, onEdit: () -> Unit) {
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
        Box(Modifier.fillMaxWidth(BUBBLE_WIDTH), contentAlignment = Alignment.CenterEnd) {
            Column(
                Modifier.clip(OtShapes.card).background(Ot.colors.bubbleOut).padding(OtTokens.Space.md).testTag("kept-message"),
                verticalArrangement = Arrangement.spacedBy(OtTokens.Space.xs),
            ) {
                Text(text, style = MaterialTheme.typography.bodyLarge, color = Ot.colors.foreground)
                Row(
                    Modifier.align(Alignment.End),
                    horizontalArrangement = Arrangement.spacedBy(OtTokens.Space.xs),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(OtIcons.Clock, contentDescription = null, tint = Ot.colors.muted, modifier = Modifier.size(12.dp))
                    Text("en attente", style = MaterialTheme.typography.labelSmall, color = Ot.colors.muted)
                }
            }
        }
        LinkButton("Modifier", onEdit, Modifier.fillMaxWidth(EDIT_WIDTH).testTag("edit-first"))
    }
}

@Composable
fun AddedScreen(hub: HubState, tablet: Boolean, onDone: () -> Unit) {
    val waiting = hub.group == null
    val pending = setupPending()
    var asked by rememberSaveable { mutableStateOf(pending) }
    LaunchedEffect(pending) {
        if (pending) asked = true else if (asked) onDone()
    }
    StepPage(
        addedTitle(tablet),
        Modifier.testTag("added"),
        picture = Picture.DEVICES,
        text = if (waiting) "Presque prêt : ouvrez OldTown sur votre autre appareil." else null,
        content = { ConnectionBanner(hub) },
    ) {
        if (pending || asked) {
            SetupCards(notifyTitle(null))
        } else {
            MainButton("Continuer", onDone, Modifier.testTag("added-done"))
        }
    }
}

private const val BUBBLE_WIDTH = 0.85f
private const val EDIT_WIDTH = 0.4f
private const val CLOCK_CHECK_MS = 60_000L
