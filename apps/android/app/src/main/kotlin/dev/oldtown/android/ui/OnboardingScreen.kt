package dev.oldtown.android.ui

import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.ui.components.ButtonKind
import dev.oldtown.android.ui.components.Logo
import dev.oldtown.android.ui.components.OtButton
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.components.OtTextField
import dev.oldtown.android.ui.components.SectionLabel
import dev.oldtown.android.ui.components.TopBar
import dev.oldtown.android.ui.components.icon
import dev.oldtown.android.ui.pairing.QrScanner
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtShapes
import dev.oldtown.core.OtException
import dev.oldtown.core.QrKind
import dev.oldtown.core.classifyQr
import dev.oldtown.android.ui.components.ErrorState
import dev.oldtown.core.join
import dev.oldtown.core.joinInvite
import kotlinx.coroutines.launch

private enum class Step { Intro, Scan, Manual }


@Composable
fun OnboardingScreen(invite: String? = null, onInviteRead: () -> Unit = {}) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var step by rememberSaveable { mutableStateOf(Step.Intro) }
    var name by rememberSaveable { mutableStateOf(Build.MODEL.take(64)) }
    var kind by rememberSaveable { mutableStateOf(JOIN_KINDS.first().first) }
    var server by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var needsServer by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<UserError?>(null) }
    var last by remember { mutableStateOf<CodeEntry?>(null) }
    val here = ErrorContext(ErrorPlace.JOIN, admin = false)

    fun joinWith(entry: CodeEntry) {
        when (entry) {
            is CodeEntry.NeedsServer -> {
                needsServer = true
                return
            }
            CodeEntry.Invalid -> {
                error = userError(ErrorKind.BAD_CODE, here)
                return
            }
            else -> Unit
        }
        busy = true
        error = null
        last = entry
        step = Step.Intro
        scope.launch {
            try {
                when (entry) {
                    is CodeEntry.Join -> join(RelayHub.store(context), entry.server, entry.code, name.trim(), kind)
                    is CodeEntry.Invite ->
                        joinInvite(RelayHub.store(context), entry.server, entry.code, name.trim(), kind, entry.host)
                    else -> Unit
                }
                RelayHub.reload(context)
                RelayHub.ensureStarted(context)
            } catch (e: OtException) {
                val place = if (entry is CodeEntry.Invite) ErrorPlace.INVITE else ErrorPlace.JOIN
                error = userError(e, here.copy(place = place))
            } finally {
                busy = false
            }
        }
    }

    val onAction: (ErrorAction) -> Unit = { action ->
        error = null
        when (action) {
            ErrorAction.RETRY, ErrorAction.RESTART -> last?.let(::joinWith)
            ErrorAction.RESCAN -> step = Step.Scan
            ErrorAction.TYPE_CODE -> step = Step.Manual
            ErrorAction.CAMERA_SETTINGS -> SystemState.openAppSettings(context)
            else -> Unit
        }
    }

    LaunchedEffect(invite) {
        if (invite != null) {
            code = invite
            step = Step.Manual
            onInviteRead()
        }
    }

    fun scanned(text: String) {
        when (val k = classifyQr(text)) {
            is QrKind.Join -> joinWith(CodeEntry.Join(k.serverUrl, k.code))
            is QrKind.Invite -> joinWith(CodeEntry.Invite(k.serverUrl, k.code, k.host))
            is QrKind.Sponsor -> {
                error = userError(ErrorKind.WRONG_QR, here)
                step = Step.Intro
            }
            is QrKind.Invalid -> {
                error = userError(ErrorKind.BAD_CODE, here, k.reason)
                step = Step.Intro
            }
            QrKind.Unknown -> {
                error = userError(ErrorKind.NOT_OLDTOWN_QR, here)
                step = Step.Intro
            }
        }
    }

    val ready = name.isNotBlank() && !busy
    Column(Modifier.fillMaxSize()) {
        if (step != Step.Intro) {
            TopBar(if (step == Step.Scan) "Scanner le QR" else "Saisir le code", onBack = { step = Step.Intro })
        }
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            when (step) {
                Step.Intro -> {
                    Spacer(Modifier.height(48.dp))
                    Logo(36.dp)
                    Text(
                        "Vos messages, liens et fichiers entre vos appareils et vos proches, chiffrés de bout en bout.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = Ot.colors.muted,
                    )
                    Spacer(Modifier.height(8.dp))
                    SectionLabel("Cet appareil est")
                    KindChooser(kind) { kind = it }
                    SectionLabel("Son nom")
                    OtTextField(name, { name = it.take(64) }, "Pixel", modifier = Modifier.testTag("device-name"))
                    error?.let { ErrorState(it, onAction, { error = null }, Modifier.testTag("join-error")) }
                    Spacer(Modifier.height(4.dp))
                    OtButton(
                        "Scanner le QR",
                        { error = null; step = Step.Scan },
                        Modifier.fillMaxWidth(),
                        icon = OtIcons.Scan,
                        enabled = name.isNotBlank(),
                        loading = busy,
                    )
                    OtButton(
                        "Saisir le code",
                        { error = null; step = Step.Manual },
                        Modifier.fillMaxWidth().testTag("invite"),
                        kind = ButtonKind.Secondary,
                        icon = OtIcons.Keyboard,
                        enabled = ready,
                    )
                    Text(
                        "Le QR et le code s'affichent sur votre autre appareil, dans « Mes appareils », ou dans l'invitation que l'on vous a envoyée.",
                        style = MaterialTheme.typography.bodySmall,
                        color = Ot.colors.muted,
                    )
                }
                Step.Scan -> {
                    Text(
                        "Visez le QR affiché par votre autre appareil, ou celui de votre invitation.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = Ot.colors.muted,
                    )
                    QrScanner(
                        onResult = ::scanned,
                        modifier = Modifier.fillMaxWidth().aspectRatio(1f),
                        onTypeCode = { step = Step.Manual },
                    )
                    OtButton("Saisir le code à la place", { step = Step.Manual }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary)
                }
                Step.Manual -> {
                    Text(
                        "Collez le code copié sur votre autre appareil, ou le lien de votre invitation.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = Ot.colors.muted,
                    )
                    OtTextField(
                        code,
                        { code = it; error = null },
                        "Code",
                        mono = true,
                        singleLine = false,
                        minLines = 2,
                        modifier = Modifier.testTag("invite-link"),
                    )
                    if (needsServer) {
                        SectionLabel("Adresse")
                        OtTextField(server, { server = it.trim(); error = null }, "wss://…", mono = true)
                    }
                    error?.let { ErrorState(it, onAction, { error = null }, Modifier.testTag("join-error")) }
                    OtButton(
                        "Rejoindre",
                        { joinWith(readCode(code, server) { classifyQr(it) }) },
                        Modifier.fillMaxWidth(),
                        enabled = ready && code.isNotBlank(),
                        loading = busy,
                    )
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun KindChooser(selected: String, onSelect: (String) -> Unit) {
    val c = Ot.colors
    Row(
        Modifier.fillMaxWidth().clip(OtShapes.card).background(c.groupedCard).padding(4.dp).testTag("device-kind"),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        for ((value, label) in JOIN_KINDS) {
            val on = value == selected
            Row(
                Modifier
                    .weight(1f)
                    .heightIn(min = 48.dp)
                    .clip(OtShapes.control)
                    .background(if (on) c.primary else Color.Transparent)
                    .clickable(role = Role.RadioButton) { onSelect(value) }
                    .padding(horizontal = 8.dp),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(deviceKind(value).icon(), null, tint = if (on) c.onPrimary else c.foreground, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(
                    label,
                    style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
                    color = if (on) c.onPrimary else c.foreground,
                )
            }
        }
    }
}
