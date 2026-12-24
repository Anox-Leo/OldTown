package dev.oldtown.android.ui

import android.text.format.DateFormat
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.oldtown.android.notify.Clipboard
import dev.oldtown.android.relay.Notice
import dev.oldtown.android.relay.RelayHub
import androidx.compose.ui.platform.testTag
import dev.oldtown.android.ui.components.ButtonKind
import dev.oldtown.android.ui.components.ErrorState
import dev.oldtown.android.ui.components.OtButton
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.components.TopBar
import dev.oldtown.android.ui.pairing.FullBrightness
import dev.oldtown.android.ui.pairing.QrImage
import dev.oldtown.android.ui.pairing.QrScanner
import dev.oldtown.android.ui.theme.Mono
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.core.Invitation
import dev.oldtown.core.OtException
import dev.oldtown.core.QrKind
import dev.oldtown.core.classifyQr
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.flow.filterIsInstance
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

private sealed interface AddStep {
    data object Choose : AddStep
    data object Show : AddStep
    data object Scan : AddStep
    data class Confirm(val qr: String, val name: String) : AddStep
    data class Done(val name: String) : AddStep
}


@Composable
fun AddDeviceScreen(admin: Boolean, onBack: () -> Unit) {
    val hub by RelayHub.state.collectAsState()
    AddDeviceScreen(admin, hub.device?.serverUrl, onBack)
}

@Composable
internal fun AddDeviceScreen(admin: Boolean, serverUrl: String?, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var step by remember { mutableStateOf<AddStep>(AddStep.Choose) }
    var error by remember { mutableStateOf<UserError?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun failed(e: Exception, place: ErrorPlace) {
        val context = ErrorContext(place, admin = admin)
        error = if (e is OtException) userError(e, context) else userError(ErrorKind.UNAVAILABLE, context, e.message)
    }

    fun sponsor(qr: String) {
        busy = true
        error = null
        scope.launch {
            try {
                step = AddStep.Done(RelayHub.client(context).sponsor(qr).name)
            } catch (e: OtException) {
                failed(e, ErrorPlace.SPONSOR)
            } catch (e: TimeoutCancellationException) {
                failed(e, ErrorPlace.SPONSOR)
            }
            busy = false
        }
    }

    val onAction: (ErrorAction) -> Unit = { action ->
        val s = step
        error = null
        when (action) {
            ErrorAction.RESCAN -> step = AddStep.Scan
            ErrorAction.RETRY -> when (s) {
                is AddStep.Confirm -> sponsor(s.qr)
                AddStep.Choose -> step = AddStep.Show
                else -> Unit
            }
            else -> Unit
        }
    }

    Column(Modifier.fillMaxSize()) {
        TopBar("Ajouter un appareil", onBack = {
            if (step == AddStep.Choose || step is AddStep.Done) onBack() else {
                error = null
                step = AddStep.Choose
            }
        })
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            when (val s = step) {
                AddStep.Choose -> {
                    WideButton("Montrer un QR code", OtIcons.QrCode, onClick = { error = null; step = AddStep.Show })
                    WideButton("Scanner le nouvel appareil", OtIcons.Scan, onClick = { error = null; step = AddStep.Scan })
                    error?.let { Failure(it, onAction) { error = null } }
                }
                AddStep.Show -> ShowCode(
                    onJoined = { step = AddStep.Done(it) },
                    onError = {
                        failed(it, ErrorPlace.PAIRING_CODE)
                        step = AddStep.Choose
                    },
                )
                AddStep.Scan -> {
                    Text(
                        "Visez le QR code affiché par le nouvel appareil.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = Ot.colors.muted,
                    )
                    error?.let { Failure(it, onAction) { error = null } }
                    QrScanner(
                        onResult = { text ->
                            val here = ErrorContext(ErrorPlace.SPONSOR, admin = admin)
                            when (val k = classifyQr(text)) {
                                is QrKind.Sponsor -> {
                                    error = null
                                    step = AddStep.Confirm(text, k.name)
                                }
                                is QrKind.Invalid -> error = userError(ErrorKind.BAD_CODE, here, k.reason)
                                QrKind.Unknown -> error = userError(ErrorKind.NOT_OLDTOWN_QR, here)
                                else -> error = userError(ErrorKind.WRONG_QR, here)
                            }
                        },
                        modifier = Modifier.fillMaxWidth().aspectRatio(1f),
                    )
                    serverUrl?.let { AddressToCopy(addressToCopy(it)) }
                }
                is AddStep.Confirm -> {
                    Text("Ajouter « ${s.name} » à vos appareils ?", style = MaterialTheme.typography.titleLarge, color = Ot.colors.foreground)
                    Text(
                        "Vérifiez que ce nom est celui affiché sur l'autre écran.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = Ot.colors.muted,
                    )
                    error?.let { Failure(it, onAction) { error = null } }
                    OtButton(
                        "Ajouter",
                        { sponsor(s.qr) },
                        Modifier.fillMaxWidth(),
                        loading = busy,
                    )
                    OtButton("Annuler", { step = AddStep.Choose; error = null }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary, enabled = !busy)
                }
                is AddStep.Done -> {
                    Spacer(Modifier.height(24.dp))
                    Text(
                        "« ${s.name} » est ajouté à vos appareils.",
                        style = MaterialTheme.typography.titleLarge,
                        color = Ot.colors.foreground,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OtButton("Terminé", onBack, Modifier.fillMaxWidth())
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun Failure(error: UserError, onAction: (ErrorAction) -> Unit, onDismiss: () -> Unit) {
    ErrorState(error, onAction, onDismiss, Modifier.testTag("add-error"))
}

@Composable
private fun AddressToCopy(address: String) {
    Text(
        "Pas de caméra sur l'ordinateur ? Recopiez-y cette ligne :",
        style = MaterialTheme.typography.bodyMedium,
        color = Ot.colors.muted,
    )
    SelectionContainer {
        Text(
            address,
            style = MaterialTheme.typography.titleMedium.copy(fontFamily = Mono),
            color = Ot.colors.foreground,
            modifier = Modifier.testTag("relay-address"),
        )
    }
}

fun addressToCopy(serverUrl: String): String = serverUrl.removePrefix("wss://").removePrefix("https://").trimEnd('/')

@Composable
private fun ShowCode(onJoined: (String) -> Unit, onError: (Exception) -> Unit) {
    val context = LocalContext.current
    var invitation by remember { mutableStateOf<Invitation?>(null) }
    LaunchedEffect(Unit) {
        try {
            invitation = RelayHub.client(context).pairNew()
        } catch (e: OtException) {
            onError(e)
        } catch (e: TimeoutCancellationException) {
            onError(e)
        }
    }
    LaunchedEffect(invitation) {
        if (invitation == null) return@LaunchedEffect
        onJoined(RelayHub.notices.filterIsInstance<Notice.PairingCompleted>().first().name)
    }
    invitation?.let { PairingCode(it) }
}

@Composable
internal fun PairingCode(invitation: Invitation) {
    val context = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    FullBrightness()
    Text(
        "Scannez ce QR code avec le nouvel appareil.",
        style = MaterialTheme.typography.bodyMedium,
        color = Ot.colors.muted,
    )
    QrImage(invitation.uri, Modifier.padding(horizontal = 24.dp))
    Text(
        "Valable jusqu'à ${DateFormat.getTimeFormat(context).format(invitation.expiresAtMs)}, une seule fois.",
        style = MaterialTheme.typography.bodySmall,
        color = Ot.colors.muted,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth(),
    )
    OtButton(
        if (copied) "Code copié" else "Copier le code",
        {
            Clipboard.copy(context, invitation.uri, sensitive = true)
            copied = true
        },
        Modifier.fillMaxWidth(),
        kind = ButtonKind.Secondary,
        icon = OtIcons.Copy,
    )
}
