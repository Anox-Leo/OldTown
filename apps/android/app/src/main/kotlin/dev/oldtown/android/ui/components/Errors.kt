package dev.oldtown.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import dev.oldtown.android.ui.BRIEF_MS
import dev.oldtown.android.ui.ErrorAction
import dev.oldtown.android.ui.ErrorClass
import dev.oldtown.android.ui.ErrorDisplay
import dev.oldtown.android.ui.UserError
import dev.oldtown.android.ui.theme.Mono
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtShapes
import kotlinx.coroutines.delay

@Composable
private fun ErrorActions(
    actions: List<ErrorAction>,
    color: Color,
    onAction: (ErrorAction) -> Unit,
    labels: Map<ErrorAction, String> = emptyMap(),
) {
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        actions.forEach { action ->
            Text(
                labels[action] ?: action.label,
                style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                color = color,
                modifier = Modifier
                    .clip(OtShapes.control)
                    .clickable { onAction(action) }
                    .padding(horizontal = 8.dp, vertical = 6.dp),
            )
        }
    }
}

@Composable
fun DismissButton(onDismiss: () -> Unit, tint: Color, modifier: Modifier = Modifier) {
    Box(
        modifier
            .size(32.dp)
            .clip(OtShapes.control)
            .clickable(role = Role.Button, onClick = onDismiss)
            .testTag("error-dismiss"),
        contentAlignment = Alignment.Center,
    ) {
        Icon(OtIcons.X, contentDescription = "Fermer", tint = tint, modifier = Modifier.size(16.dp))
    }
}

@Composable
fun ErrorDetails(detail: String, modifier: Modifier = Modifier, onOpen: (Boolean) -> Unit = {}) {
    var open by rememberSaveable { mutableStateOf(false) }
    val c = Ot.colors
    Column(modifier) {
        Text(
            "Détails",
            style = MaterialTheme.typography.labelSmall.copy(textDecoration = TextDecoration.Underline),
            color = c.muted,
            modifier = Modifier
                .clip(OtShapes.control)
                .clickable {
                    open = !open
                    onOpen(open)
                }
                .padding(vertical = 2.dp),
        )
        if (open) {
            Text(
                detail,
                style = MaterialTheme.typography.labelSmall.copy(fontFamily = Mono),
                color = c.muted,
                modifier = Modifier
                    .padding(top = 4.dp)
                    .fillMaxWidth()
                    .clip(OtShapes.control)
                    .background(c.groupedCard)
                    .padding(8.dp),
            )
        }
    }
}

@Composable
fun ErrorBanner(
    error: UserError,
    onAction: (ErrorAction) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    labels: Map<ErrorAction, String> = emptyMap(),
) {
    val c = Ot.colors
    Column(
        modifier
            .fillMaxWidth()
            .clip(OtShapes.control)
            .background(c.warning)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .padding(start = 14.dp, end = 10.dp, top = 10.dp, bottom = 10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                error.text.orEmpty(),
                style = MaterialTheme.typography.bodySmall,
                color = c.foreground,
                modifier = Modifier.weight(1f),
            )
            if (error.actions.isNotEmpty()) {
                Spacer(Modifier.width(10.dp))
                ErrorActions(error.actions, c.warningForeground, onAction, labels)
            }
            if (!error.closesItself()) DismissButton(onDismiss, c.warningForeground)
        }
        error.detail?.let { ErrorDetails(it) }
    }
}

@Composable
fun ErrorState(
    error: UserError,
    onAction: (ErrorAction) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Ot.colors
    Column(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            FlowRow(
                Modifier.weight(1f, fill = false),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.Center,
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                error.text?.let {
                    Text(
                        it,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (error.isQuiet()) c.muted else c.dangerForeground,
                    )
                }
                if (error.actions.isNotEmpty()) ErrorActions(error.actions, c.primaryText, onAction)
            }
            if (!error.closesItself()) {
                Spacer(Modifier.width(4.dp))
                DismissButton(onDismiss, c.muted)
            }
        }
        error.detail?.let { ErrorDetails(it) }
    }
}

fun UserError.closesItself(): Boolean = ErrorAction.CANCEL in actions || ErrorAction.OK in actions

fun UserError.isQuiet(): Boolean =
    errorClass == ErrorClass.PASSING || (errorClass == ErrorClass.SILENT && actions.isEmpty())

data class Brief(
    val error: UserError,
    val onAction: (ErrorAction) -> Unit = {},
    val durationMs: Long = BRIEF_MS,
    val closable: Boolean = true,
)

@Stable
class BriefState {
    var current by mutableStateOf<Brief?>(null)
        private set

    private var shown = 0L

    val generation: Long get() = shown

    fun show(error: UserError, onAction: (ErrorAction) -> Unit = {}, durationMs: Long = BRIEF_MS) =
        post(Brief(error, onAction, durationMs))

    fun say(text: String, durationMs: Long = BRIEF_MS) =
        post(Brief(UserError(ErrorClass.SILENT, ErrorDisplay.BRIEF, text), durationMs = durationMs, closable = false))

    private fun post(brief: Brief) {
        if (brief.error.display == ErrorDisplay.NONE || brief.error.text == null) return
        shown += 1
        current = brief
    }

    fun dismiss() {
        current = null
    }

    fun act(action: ErrorAction) {
        val brief = current
        dismiss()
        brief?.onAction?.invoke(action)
    }
}

@Composable
fun rememberBriefState(): BriefState = remember { BriefState() }

@Composable
fun BriefHost(state: BriefState, modifier: Modifier = Modifier) {
    val brief = state.current ?: return
    var held by remember(state.generation) { mutableStateOf(false) }
    LaunchedEffect(state.generation, held) {
        if (held) return@LaunchedEffect
        delay(brief.durationMs)
        state.dismiss()
    }
    val c = Ot.colors
    Box(modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.BottomCenter) {
        Column(
            Modifier
                .clip(OtShapes.control)
                .background(c.foreground)
                .semantics { liveRegion = LiveRegionMode.Polite }
                .padding(start = 14.dp, end = 10.dp, top = 10.dp, bottom = 10.dp)
                .testTag("brief"),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    brief.error.text.orEmpty(),
                    style = MaterialTheme.typography.bodySmall,
                    color = c.screen,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (brief.error.actions.isNotEmpty()) {
                    Spacer(Modifier.width(10.dp))
                    ErrorActions(brief.error.actions, c.screen, state::act)
                }
                if (brief.closable && !brief.error.closesItself()) {
                    Spacer(Modifier.width(4.dp))
                    DismissButton(state::dismiss, c.screen)
                }
            }
            brief.error.detail?.let { detail ->
                key(state.generation) { ErrorDetails(detail, onOpen = { held = it }) }
            }
        }
    }
}
