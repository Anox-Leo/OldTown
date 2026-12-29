package dev.oldtown.android.ui.onboarding

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtShapes
import dev.oldtown.android.ui.theme.OtTokens

class NotifyAsk(val answered: Boolean, val answer: (wanted: Boolean) -> Unit)

val LocalNotifyAsk = compositionLocalOf { NotifyAsk(answered = true) {} }

class UpdatesAsk(val pending: Boolean, val answer: (wanted: Boolean) -> Unit)

val LocalUpdatesAsk = compositionLocalOf { UpdatesAsk(pending = false) {} }

@Composable
fun setupPending(): Boolean = !LocalNotifyAsk.current.answered || LocalUpdatesAsk.current.pending

@Composable
fun SetupCards(notifyTitle: String, modifier: Modifier = Modifier) {
    val notify = LocalNotifyAsk.current
    val updates = LocalUpdatesAsk.current
    if (!notify.answered) {
        AskCard(OtIcons.Bell, notifyTitle, null, "Me prévenir", "notify", modifier, notify.answer)
    } else if (updates.pending) {
        AskCard(OtIcons.Download, UPDATES_TITLE, UPDATES_HINT, "Autoriser", "updates", modifier, updates.answer)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AskCard(
    icon: ImageVector,
    title: String,
    hint: String?,
    yes: String,
    tag: String,
    modifier: Modifier,
    answer: (Boolean) -> Unit,
) {
    Column(
        modifier
            .fillMaxWidth()
            .clip(OtShapes.card)
            .background(Ot.colors.groupedCard)
            .padding(start = OtTokens.Space.lg, end = OtTokens.Space.sm, top = OtTokens.Space.lg, bottom = OtTokens.Space.xs)
            .testTag("$tag-card"),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(OtTokens.Space.md), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, contentDescription = null, tint = Ot.colors.primaryText, modifier = Modifier.size(22.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(OtTokens.Space.xs)) {
                Text(title, style = MaterialTheme.typography.bodyLarge, color = Ot.colors.foreground)
                if (hint != null) Text(hint, style = MaterialTheme.typography.bodyMedium, color = Ot.colors.muted)
            }
        }
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            Answer("Plus tard", Ot.colors.muted, Modifier.testTag("$tag-later")) { answer(false) }
            Answer(yes, Ot.colors.primaryText, Modifier.testTag("$tag-yes")) { answer(true) }
        }
    }
}

@Composable
private fun Answer(text: String, color: Color, modifier: Modifier, onClick: () -> Unit) =
    TextButton(onClick, modifier) {
        Text(text, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold), color = color)
    }
