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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtShapes
import dev.oldtown.android.ui.theme.OtTokens

class NotifyAsk(val answered: Boolean, val answer: (wanted: Boolean) -> Unit)

val LocalNotifyAsk = compositionLocalOf { NotifyAsk(answered = true) {} }

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NotifyCard(title: String, modifier: Modifier = Modifier, onAnswered: () -> Unit = {}) {
    val ask = LocalNotifyAsk.current
    if (ask.answered) return
    val answer: (Boolean) -> Unit = { wanted ->
        ask.answer(wanted)
        onAnswered()
    }
    Column(
        modifier
            .fillMaxWidth()
            .clip(OtShapes.card)
            .background(Ot.colors.groupedCard)
            .padding(start = OtTokens.Space.lg, end = OtTokens.Space.sm, top = OtTokens.Space.lg, bottom = OtTokens.Space.xs)
            .testTag("notify-card"),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(OtTokens.Space.md), verticalAlignment = Alignment.CenterVertically) {
            Icon(OtIcons.Bell, contentDescription = null, tint = Ot.colors.primaryText, modifier = Modifier.size(22.dp))
            Text(title, style = MaterialTheme.typography.bodyLarge, color = Ot.colors.foreground, modifier = Modifier.weight(1f))
        }
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            Answer("Plus tard", Ot.colors.muted, Modifier.testTag("notify-later")) { answer(false) }
            Answer("Me prévenir", Ot.colors.primaryText, Modifier.testTag("notify-yes")) { answer(true) }
        }
    }
}

@Composable
private fun Answer(text: String, color: Color, modifier: Modifier, onClick: () -> Unit) =
    TextButton(onClick, modifier) {
        Text(text, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold), color = color)
    }
