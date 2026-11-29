package dev.oldtown.android.ui

import android.text.format.DateFormat
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import dev.oldtown.android.notify.Clipboard
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.Notice
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.ui.components.Banner
import dev.oldtown.android.ui.components.BannerKind
import dev.oldtown.android.ui.components.ButtonKind
import dev.oldtown.android.ui.components.Divider
import dev.oldtown.android.ui.components.Dot
import dev.oldtown.android.ui.components.GhostIcon
import dev.oldtown.android.ui.components.ListRow
import dev.oldtown.android.ui.components.Mark
import dev.oldtown.android.ui.components.OtButton
import dev.oldtown.android.ui.components.OtCard
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.components.SectionLabel
import dev.oldtown.android.ui.components.TopBar
import dev.oldtown.android.ui.components.icon
import dev.oldtown.android.ui.pairing.QrImage
import dev.oldtown.android.ui.pairing.QrScanner
import dev.oldtown.android.ui.theme.Mono
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtShapes
import dev.oldtown.core.Invitation
import dev.oldtown.core.Member
import dev.oldtown.core.OtException
import dev.oldtown.core.QrKind
import dev.oldtown.core.RelayDevice
import dev.oldtown.core.classifyQr
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.flow.filterIsInstance
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

@Composable
fun SponsorScreen(onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var scanned by remember { mutableStateOf<Pair<String, String>?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var done by remember { mutableStateOf<String?>(null) }

    Column(Modifier.fillMaxSize()) {
        TopBar("Ajouter un appareil", onBack)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            val name = done
            when {
                name != null -> {
                    Banner("« $name » a rejoint le groupe.")
                    OtButton("Terminé", onBack, Modifier.fillMaxWidth())
                }
                scanned != null -> {
                    val (qr, device) = scanned!!
                    OtCard {
                        Text("Ajouter « $device » au groupe ?", style = MaterialTheme.typography.titleSmall, color = Ot.colors.foreground)
                        Spacer(Modifier.height(6.dp))
                        Text(
                            "Il recevra la clé du groupe et pourra lire et envoyer comme vos autres appareils. " +
                                "Vérifiez que ce nom est bien celui affiché sur l'écran que vous venez de scanner.",
                            style = MaterialTheme.typography.bodySmall,
                            color = Ot.colors.muted,
                        )
                    }
                    error?.let { Banner(it, BannerKind.Danger) }
                    OtButton(
                        "Ajouter",
                        {
                            busy = true
                            error = null
                            scope.launch {
                                try {
                                    done = RelayHub.client(context).sponsor(qr).name
                                } catch (e: OtException) {
                                    error = e.message
                                } catch (_: TimeoutCancellationException) {
                                    error = "le service ne répond pas"
                                }
                                busy = false
                            }
                        },
                        Modifier.fillMaxWidth(),
                        loading = busy,
                    )
                    OtButton("Annuler", { scanned = null; error = null }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary, enabled = !busy)
                }
                else -> {
                    Text(
                        "Sur le nouvel appareil : ot pair join --qr --server <url> --name <nom>, puis visez le QR affiché.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = Ot.colors.muted,
                    )
                    error?.let { Banner(it, BannerKind.Danger) }
                    QrScanner(
                        onResult = { text ->
                            when (val kind = classifyQr(text)) {
                                is QrKind.Sponsor -> {
                                    error = null
                                    scanned = text to kind.name
                                }
                                is QrKind.Join -> error = "Ce QR sert à rejoindre un groupe, pas à y ajouter un appareil."
                                is QrKind.Invite -> error = "Ce QR est une invitation : il se scanne sur l'appareil de la personne invitée."
                                is QrKind.Invalid -> error = kind.reason
                                QrKind.Unknown -> error = "Ce n'est pas un QR OldTown."
                            }
                        },
                        modifier = Modifier.fillMaxWidth().aspectRatio(1f),
                    )
                    if (error != null) {
                        OtButton("Scanner à nouveau", { error = null; scanned = null }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary)
                    }
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
fun ShowCodeScreen(onBack: () -> Unit) {
    val context = LocalContext.current
    var invitation by remember { mutableStateOf<Invitation?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var joined by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        try {
            invitation = RelayHub.client(context).pairNew()
        } catch (e: OtException) {
            error = e.message
        } catch (_: TimeoutCancellationException) {
            error = "le service ne répond pas"
        }
    }
    LaunchedEffect(invitation) {
        if (invitation == null) return@LaunchedEffect
        joined = RelayHub.notices.filterIsInstance<Notice.PairingCompleted>().first().name
    }

    Column(Modifier.fillMaxSize()) {
        TopBar("Code d'appairage", onBack)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            error?.let { Banner(it, BannerKind.Danger) }
            joined?.let {
                Banner("« $it » a rejoint le groupe.")
                OtButton("Terminé", onBack, Modifier.fillMaxWidth())
            }
            val inv = invitation
            if (inv != null && joined == null) {
                Mark(32.dp, Modifier.align(Alignment.CenterHorizontally))
                QrImage(inv.uri, Modifier.padding(horizontal = 24.dp))
                OtCard {
                    SelectionContainer {
                        Text(inv.code, style = MaterialTheme.typography.bodySmall.copy(fontFamily = Mono), color = Ot.colors.foreground)
                    }
                    Spacer(Modifier.height(10.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            "Valable jusqu'à ${DateFormat.getTimeFormat(context).format(inv.expiresAtMs)}, une seule fois",
                            style = MaterialTheme.typography.bodySmall,
                            color = Ot.colors.muted,
                            modifier = Modifier.weight(1f),
                        )
                        GhostIcon(OtIcons.Copy, "Copier le code", {
                            Clipboard.copy(context, inv.code, sensitive = true)
                        }, tint = Ot.colors.muted)
                    }
                }
                Banner(
                    "Le code contient un secret : ne le montrez qu'à l'appareil qui rejoint, sans passer par un service tiers. " +
                        "Gardez cet écran ouvert jusqu'à la fin.",
                    BannerKind.Warning,
                )
                Text(
                    "Sur l'ordinateur : ot pair join --server <url> --name <nom> <code>",
                    style = MaterialTheme.typography.bodySmall.copy(fontFamily = Mono),
                    color = Ot.colors.muted,
                )
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}
