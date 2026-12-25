package dev.oldtown.android.ui.onboarding

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import dev.oldtown.android.ui.CodeEntry
import dev.oldtown.android.ui.ErrorAction
import dev.oldtown.android.ui.ErrorContext
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.ErrorPlace
import dev.oldtown.android.ui.SystemState
import dev.oldtown.android.ui.UserError
import dev.oldtown.android.ui.components.ErrorState
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.components.OtTextField
import dev.oldtown.android.ui.kind
import dev.oldtown.android.ui.pairing.QrScanner
import dev.oldtown.android.ui.readCode
import dev.oldtown.android.ui.theme.OtTokens
import dev.oldtown.android.ui.userError
import dev.oldtown.core.OtException
import dev.oldtown.core.QrKind
import dev.oldtown.core.classifyQr
import kotlinx.coroutines.launch

private val EntrySaver = Saver<CodeEntry?, ArrayList<String?>>(
    save = { entry ->
        when (entry) {
            is CodeEntry.Invite -> arrayListOf("invite", entry.server, entry.code, entry.host, entry.guest)
            is CodeEntry.Join -> arrayListOf("join", entry.server, entry.code)
            else -> null
        }
    },
    restore = { saved ->
        val server = saved[1].orEmpty()
        val code = saved[2].orEmpty()
        if (saved[0] == "invite") CodeEntry.Invite(server, code, saved[3], saved[4]) else CodeEntry.Join(server, code)
    },
)

@Composable
fun OnboardingScreen(
    link: String? = null,
    onLinkRead: () -> Unit = {},
    onEntering: (Boolean) -> Unit = {},
    onEntered: (CodeEntry) -> Unit = {},
    onLeave: (() -> Unit)? = null,
    entrance: Entrance = LocalContext.current.let { remember(it) { PhoneEntrance(it) } },
    start: Step = Step.WELCOME,
    opened: CodeEntry? = null,
    initialError: UserError? = null,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var path by rememberSaveable {
        mutableStateOf(if (start == Step.WELCOME) arrayListOf(start) else arrayListOf(Step.WELCOME, start))
    }
    var entry by rememberSaveable(stateSaver = EntrySaver) { mutableStateOf(opened) }
    var pasted by rememberSaveable { mutableStateOf("") }
    var server by rememberSaveable { mutableStateOf("") }
    var needsServer by rememberSaveable { mutableStateOf(false) }
    var name by rememberSaveable { mutableStateOf(if (start == Step.NAME) entrance.deviceName() else "") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf(initialError) }
    val step = path.last()

    fun go(next: Step) {
        error = null
        path = ArrayList(path + next)
    }

    fun back() {
        error = null
        path = ArrayList(path.dropLast(1))
    }

    fun fail(kind: ErrorKind, place: ErrorPlace, detail: String? = null) {
        error = userError(kind, ErrorContext(place, admin = false), detail)
    }

    fun placeOf(target: CodeEntry?) = if (target is CodeEntry.Invite) ErrorPlace.INVITE else ErrorPlace.JOIN

    fun enter(target: CodeEntry, chosen: String? = null) {
        if (busy) return
        entry = target
        busy = true
        error = null
        onEntering(true)
        scope.launch {
            try {
                if (chosen != null) {
                    entrance.enter(target, chosen)
                } else {
                    withFreeName(entrance.deviceName()) { entrance.enter(target, it) }
                }
                onEntered(target)
            } catch (e: OtException) {
                if (e.kind == ErrorKind.NAME_TAKEN && step != Step.NAME) {
                    name = entrance.deviceName()
                    go(Step.NAME)
                }
                error = userError(e, ErrorContext(placeOf(target), admin = false))
            } finally {
                busy = false
                onEntering(false)
            }
        }
    }

    fun show(invitation: CodeEntry.Invite) {
        entry = invitation
        go(Step.INVITATION)
    }

    fun scanned(text: String) {
        back()
        when (val found = classifyQr(text)) {
            is QrKind.Join -> enter(CodeEntry.Join(found.serverUrl, found.code))
            is QrKind.Invite -> show(CodeEntry.Invite(found.serverUrl, found.code, found.host, found.guest))
            is QrKind.Sponsor -> fail(ErrorKind.WRONG_QR, ErrorPlace.JOIN)
            is QrKind.Invalid -> fail(ErrorKind.BAD_CODE, ErrorPlace.JOIN, found.reason)
            QrKind.Unknown -> fail(ErrorKind.NOT_OLDTOWN_QR, ErrorPlace.JOIN)
        }
    }

    fun read(place: ErrorPlace) {
        when (val found = readCode(pasted, server, ::classifyQr)) {
            is CodeEntry.Invite -> show(found)
            is CodeEntry.Join -> enter(found)
            is CodeEntry.NeedsServer -> if (place == ErrorPlace.INVITE) fail(ErrorKind.BAD_CODE, place) else needsServer = true
            CodeEntry.Invalid -> fail(ErrorKind.BAD_CODE, place)
        }
    }

    val pasteStep = if (Step.OTHER_DEVICE in path) Step.PASTE_CODE else Step.PASTE_INVITE
    val onAction: (ErrorAction) -> Unit = { action ->
        when (action) {
            ErrorAction.RETRY, ErrorAction.RESTART -> entry?.let { enter(it, name.trim().takeIf { step == Step.NAME }) }
            ErrorAction.RESCAN -> go(Step.SCAN)
            ErrorAction.TYPE_CODE -> go(pasteStep)
            ErrorAction.CAMERA_SETTINGS -> SystemState.openAppSettings(context)
            ErrorAction.ASK_INVITE -> entrance.share(ASK_ANOTHER_MESSAGE)
            else -> error = null
        }
    }

    LaunchedEffect(link, busy) {
        if (link == null || busy) return@LaunchedEffect
        val found = classifyQr(link)
        if (found !is QrKind.Invite && step == Step.INVITATION) return@LaunchedEffect onLinkRead()
        path = arrayListOf(Step.WELCOME)
        go(afterLink(found))
        if (found is QrKind.Invite) entry = CodeEntry.Invite(found.serverUrl, found.code, found.host, found.guest)
        if (found is QrKind.Invalid) fail(ErrorKind.BAD_CODE, ErrorPlace.INVITE, found.reason)
        onLinkRead()
    }

    val leave: (() -> Unit)? = when {
        busy -> null
        onLeave != null && step == Step.INVITATION -> onLeave
        path.size > 1 -> ::back
        else -> onLeave
    }
    BackHandler(busy || leave != null) { leave?.invoke() }

    val shownError: @Composable () -> Unit = {
        error?.let { ErrorState(it, onAction, { error = null }, Modifier.testTag("join-error")) }
    }

    when (step) {
        Step.WELCOME -> StepPage(
            "Bienvenue dans OldTown",
            Modifier.testTag("welcome"),
            picture = Picture.WELCOME,
            text = DESCRIPTION,
            content = {
                Explanation("Aucun compte à créer.")
                shownError()
            },
        ) {
            MainButton(
                "J'ai reçu une invitation",
                {
                    val found = invitationIn(entrance.clipboard(), ::classifyQr)
                    if (found != null) show(found) else go(Step.FIND_INVITE)
                },
                Modifier.testTag("invited"),
            )
            OtherButton("J'ai déjà OldTown sur un autre appareil", { go(Step.OTHER_DEVICE) }, Modifier.testTag("other-device"))
            LinkButton("Je n'ai pas d'invitation", { go(Step.NO_INVITE) }, Modifier.testTag("no-invite"))
        }
        Step.FIND_INVITE -> StepPage(
            "Cliquez à nouveau sur le lien reçu.",
            Modifier.testTag("find-invite"),
            onBack = leave,
            picture = Picture.MESSAGE,
            content = { shownError() },
        ) {
            MainButton("Scanner un QR code", { go(Step.SCAN) }, loading = busy)
            LinkButton("Coller le lien", { go(Step.PASTE_INVITE) }, Modifier.testTag("paste"), enabled = !busy)
        }
        Step.INVITATION -> {
            val invitation = entry as? CodeEntry.Invite
            val dead = error?.takeIf { ErrorAction.ASK_INVITE in it.actions }
            StepPage(
                dead?.text ?: invitationTitle(invitation?.host, invitation?.guest),
                Modifier.testTag("invitation"),
                onBack = leave,
                picture = if (dead == null) Picture.INVITATION else Picture.EXPIRED,
                content = { if (dead == null) shownError() },
            ) {
                if (dead == null) {
                    MainButton("Entrer", { invitation?.let { enter(it) } }, Modifier.testTag("enter"), loading = busy)
                } else {
                    MainButton(ErrorAction.ASK_INVITE.label, { onAction(ErrorAction.ASK_INVITE) }, Modifier.testTag("ask-another"))
                }
            }
        }
        Step.OTHER_DEVICE -> StepPage(
            "Sur l'autre appareil :",
            Modifier.testTag("other-device-steps"),
            onBack = leave,
            content = {
                Column(verticalArrangement = Arrangement.spacedBy(OtTokens.Space.md)) {
                    Vignette(1, OtIcons.Devices, "Mes appareils")
                    Vignette(2, OtIcons.Plus, "Ajouter un appareil")
                    Vignette(3, OtIcons.QrCode, "Montrer un QR code")
                }
                shownError()
            },
        ) {
            MainButton("Scanner le QR code", { go(Step.SCAN) }, Modifier.testTag("scan"), loading = busy)
            LinkButton("Coller le code", { go(Step.PASTE_CODE) }, Modifier.testTag("paste"), enabled = !busy)
        }
        Step.SCAN -> StepPage(
            "Visez le QR code",
            Modifier.testTag("scanner"),
            onBack = leave,
            content = {
                QrScanner(
                    onResult = ::scanned,
                    modifier = Modifier.fillMaxWidth().aspectRatio(1f),
                    onTypeCode = { go(pasteStep) },
                )
            },
        ) {
            LinkButton(if (pasteStep == Step.PASTE_CODE) "Coller le code" else "Coller le lien", { go(pasteStep) })
        }
        Step.PASTE_INVITE, Step.PASTE_CODE -> {
            val invited = step == Step.PASTE_INVITE
            StepPage(
                if (invited) "Collez le lien reçu" else "Collez le code",
                onBack = leave,
                text = if (invited) null else "Sur l'autre appareil, choisissez « Copier le code ».",
                content = {
                    OtTextField(
                        pasted,
                        { pasted = it; needsServer = false; error = null },
                        if (invited) "Lien" else "Code",
                        singleLine = false,
                        minLines = 3,
                        maxLines = 6,
                        modifier = Modifier.testTag("pasted"),
                    )
                    if (needsServer) {
                        OtTextField(server, { server = it.trim(); error = null }, "Adresse : wss://…", Modifier.testTag("server"))
                    }
                    shownError()
                },
            ) {
                MainButton(
                    "Continuer",
                    { read(if (invited) ErrorPlace.INVITE else ErrorPlace.JOIN) },
                    Modifier.testTag("read"),
                    enabled = pasted.isNotBlank(),
                    loading = busy,
                )
            }
        }
        Step.NO_INVITE -> StepPage(
            "Il vous faut une invitation",
            Modifier.testTag("no-invite-page"),
            onBack = leave,
            picture = Picture.DOOR,
            text = "OldTown marche entre proches : demandez une invitation à quelqu'un qui l'utilise.",
        ) {
            MainButton("Demander une invitation", { entrance.share(ASK_INVITE_MESSAGE) }, Modifier.testTag("ask"))
        }
        Step.NAME -> StepPage(
            "Nom de cet appareil",
            onBack = leave,
            content = {
                OtTextField(name, { name = it; error = null }, "Téléphone", Modifier.testTag("device-name"))
                shownError()
            },
        ) {
            MainButton(
                "Continuer",
                { entry?.let { enter(it, name.trim()) } },
                Modifier.testTag("name-chosen"),
                enabled = isDeviceName(name.trim()),
                loading = busy,
            )
        }
    }
}
