package dev.oldtown.android.ui.components

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.oldtown.android.ui.DeviceKind
import dev.oldtown.android.ui.theme.Ot

@Composable
fun RecipientRow(
    name: String,
    kind: DeviceKind,
    color: Long,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    initials: String = "",
    photo: ByteArray? = null,
    padding: PaddingValues = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
    trailing: @Composable () -> Unit,
) {
    Row(modifier.fillMaxWidth().padding(padding), verticalAlignment = Alignment.CenterVertically) {
        Avatar(kind, color, size = 36.dp, initials = initials, photo = photo)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.bodyMedium, color = Ot.colors.foreground)
            if (subtitle != null) {
                Text(subtitle, style = MaterialTheme.typography.bodySmall, color = Ot.colors.muted)
            }
        }
        trailing()
    }
}
