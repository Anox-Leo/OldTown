package dev.oldtown.android.ui.onboarding

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.oldtown.android.ui.components.GhostIcon
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtShapes
import dev.oldtown.android.ui.theme.OtTokens

private val BUTTON = 52.dp
private val NUMBER = 32.dp

@Composable
fun StepPage(
    title: String,
    modifier: Modifier = Modifier,
    onBack: (() -> Unit)? = null,
    picture: Picture? = null,
    text: String? = null,
    content: @Composable ColumnScope.() -> Unit = {},
    actions: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier.fillMaxSize()) {
        if (onBack != null) {
            Box(Modifier.padding(horizontal = OtTokens.Space.sm, vertical = OtTokens.Space.sm)) {
                GhostIcon(OtIcons.Back, "Retour", onBack)
            }
        }
        BoxWithConstraints(Modifier.fillMaxSize()) {
            Column(
                Modifier
                    .verticalScroll(rememberScrollState())
                    .heightIn(min = maxHeight)
                    .padding(horizontal = 20.dp)
                    .padding(top = if (onBack == null) 20.dp else 0.dp, bottom = 20.dp),
                verticalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(OtTokens.Space.lg)) {
                    picture?.let { Illustration(it) }
                    Text(
                        title,
                        style = MaterialTheme.typography.headlineSmall,
                        color = Ot.colors.foreground,
                        modifier = Modifier.semantics { heading() },
                    )
                    text?.let { Explanation(it) }
                    content()
                }
                Column(
                    Modifier.fillMaxWidth().padding(top = OtTokens.Space.xl),
                    verticalArrangement = Arrangement.spacedBy(OtTokens.Space.sm),
                    content = actions,
                )
            }
        }
    }
}

@Composable
fun Explanation(text: String) = Text(text, style = MaterialTheme.typography.bodyLarge, color = Ot.colors.muted)

@Composable
fun MainButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    loading: Boolean = false,
) = WideButton(text, onClick, Ot.colors.primary, Ot.colors.onPrimary, modifier, enabled, loading)

@Composable
fun OtherButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) =
    WideButton(text, onClick, Ot.colors.groupedCard, Ot.colors.foreground, modifier, enabled)

@Composable
fun LinkButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) =
    WideButton(text, onClick, Color.Transparent, Ot.colors.primaryText, modifier, enabled)

@Composable
private fun WideButton(
    text: String,
    onClick: () -> Unit,
    background: Color,
    foreground: Color,
    modifier: Modifier,
    enabled: Boolean,
    loading: Boolean = false,
) {
    val dim = if (enabled) 1f else 0.4f
    val tint = foreground.copy(alpha = foreground.alpha * dim)
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = BUTTON)
            .clip(OtShapes.card)
            .background(background.copy(alpha = background.alpha * dim))
            .clickable(enabled = enabled && !loading, role = Role.Button, onClick = onClick)
            .padding(horizontal = OtTokens.Space.lg, vertical = OtTokens.Space.md),
        horizontalArrangement = Arrangement.spacedBy(OtTokens.Space.md, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (loading) CircularProgressIndicator(Modifier.size(18.dp), color = tint, strokeWidth = 2.dp)
        Text(
            text,
            style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
            color = tint,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
fun Vignette(number: Int, icon: ImageVector, label: String) {
    val c = Ot.colors
    Row(
        Modifier
            .fillMaxWidth()
            .clip(OtShapes.card)
            .background(c.groupedCard)
            .padding(OtTokens.Space.lg)
            .semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(OtTokens.Space.md),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(NUMBER).clip(CircleShape).background(c.primary), contentAlignment = Alignment.Center) {
            Text(
                "$number",
                style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold),
                color = c.onPrimary,
                maxLines = 1,
            )
        }
        Text(label, style = MaterialTheme.typography.bodyLarge, color = c.foreground, modifier = Modifier.weight(1f))
        Icon(icon, contentDescription = null, tint = c.primaryText, modifier = Modifier.size(28.dp))
    }
}
