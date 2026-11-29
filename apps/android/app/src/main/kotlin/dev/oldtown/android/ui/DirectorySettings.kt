package dev.oldtown.android.ui

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.oldtown.android.relay.DirectoryAlert
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.ui.components.ButtonKind
import dev.oldtown.android.ui.components.OtButton
import dev.oldtown.android.ui.components.SectionLabel
import dev.oldtown.android.ui.theme.Mono
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.core.OtException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.launch

suspend fun attempt(block: suspend () -> Unit): String? = try {
    block()
    null
} catch (e: OtException) {
    e.message ?: "échec"
} catch (_: TimeoutCancellationException) {
    "le service ne répond pas"
}

fun nameOf(hub: HubState, user: String): String = hub.people.firstOrNull { it.userId == user }?.name ?: user

@Composable
fun DirectorySettings(hub: HubState) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    SectionLabel("Annuaire")
    SettingsCard(padding = true) {
        val root = hub.rootMissing
        when {
            root != null -> {
                Text(
                    "Ce téléphone est à l'admin, mais l'annuaire n'est pas encore publié. Sa racine portera le nom " +
                        "« $root », signé une fois pour toutes : s'il ne convient pas, le changer d'abord sur le relais :",
                    style = MaterialTheme.typography.bodySmall,
                    color = Ot.colors.muted,
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    "ot-server user rename owner <nom>",
                    style = MaterialTheme.typography.bodySmall.copy(fontFamily = Mono),
                    color = Ot.colors.foreground,
                )
                Spacer(Modifier.height(12.dp))
                OtButton(
                    "Publier l'annuaire",
                    {
                        busy = true
                        error = null
                        scope.launch {
                            error = attempt { RelayHub.publishDirectory(context) }
                            busy = false
                        }
                    },
                    Modifier.fillMaxWidth().testTag("publish-directory"),
                    loading = busy,
                )
            }
            hub.alerts.isEmpty() -> Text("Aucune alerte", style = MaterialTheme.typography.bodyMedium, color = Ot.colors.muted)
            else -> {
                for (a in hub.alerts) {
                    Text(
                        when (a) {
                            DirectoryAlert.Fork ->
                                "Le relais publie pour vous un autre groupe que le vôtre : n'ajoutez ni ne retirez " +
                                    "d'appareil avant d'avoir vérifié."
                            is DirectoryAlert.Rejected -> "Objet refusé pour ${nameOf(hub, a.userId)} : ${a.reason}."
                            is DirectoryAlert.KeysChanged ->
                                "Les clés de ${nameOf(hub, a.userId)} ont changé (nouvel appareil après une réinvitation ?) : " +
                                    "à vérifier de vive voix."
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = Ot.colors.dangerForeground,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(8.dp))
                }
                OtButton("Effacer les alertes", { RelayHub.dismissAlerts() }, kind = ButtonKind.Secondary)
            }
        }
        error?.let {
            Spacer(Modifier.height(8.dp))
            Text(it, style = MaterialTheme.typography.bodySmall, color = Ot.colors.dangerForeground)
        }
    }
}
