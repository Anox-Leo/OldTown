package dev.oldtown.android.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.runtime.toMutableStateList
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.oldtown.android.files.ForwardItem
import dev.oldtown.android.files.forwardFromString
import dev.oldtown.android.files.forwardToString
import dev.oldtown.android.files.forwardedText
import dev.oldtown.android.notify.Foreground
import dev.oldtown.android.notify.Notifications
import dev.oldtown.android.relay.Notice
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.ui.components.BriefHost
import dev.oldtown.android.ui.components.rememberBriefState
import dev.oldtown.android.ui.admin.AddServiceScreen
import dev.oldtown.android.ui.admin.AdminScreen
import dev.oldtown.android.ui.admin.InviteScreen
import dev.oldtown.android.ui.admin.PersonAdminScreen
import dev.oldtown.android.ui.admin.UpdatesScreen
import dev.oldtown.android.ui.onboarding.ASK_ANOTHER_MESSAGE
import dev.oldtown.android.ui.onboarding.AddedScreen
import dev.oldtown.android.ui.onboarding.FIRST_MESSAGE_LOST
import dev.oldtown.android.ui.onboarding.LinkOutcome
import dev.oldtown.android.ui.onboarding.LocalNotifyAsk
import dev.oldtown.android.ui.onboarding.LocalUpdatesAsk
import dev.oldtown.android.ui.onboarding.NotifyAsk
import dev.oldtown.android.ui.onboarding.OnboardingScreen
import dev.oldtown.android.ui.onboarding.UpdatesAsk
import dev.oldtown.android.ui.onboarding.WaitingScreen
import dev.oldtown.android.ui.onboarding.deviceCategory
import dev.oldtown.android.ui.onboarding.draftAtArrival
import dev.oldtown.android.ui.onboarding.isInviteLink
import dev.oldtown.android.ui.onboarding.linkOutcome
import dev.oldtown.android.ui.onboarding.shareText
import dev.oldtown.android.ui.theme.AppearanceStore
import dev.oldtown.android.ui.theme.OldTownAppTheme
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.update.UpdateStart
import dev.oldtown.android.update.Updater
import dev.oldtown.android.update.Updating
import dev.oldtown.android.update.asksForUpdates
import dev.oldtown.android.update.updateStart
import dev.oldtown.core.classifyQr
import dev.oldtown.core.invitePageHost
import dev.oldtown.core.isPendingInvite
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

private const val ENTRANCE = "onboarding"
private const val WAITING = "waiting"
private const val ADDED = "added"

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) openFrom(intent)
        AppearanceStore.load(this)
        setContent { OldTownAppTheme { App() } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        openFrom(intent)
    }

    private fun openFrom(intent: Intent) {
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        intent.getStringExtra(EXTRA_CHANNEL)?.let { openChannel.value = conversationOf(it) }
        if (intent.getBooleanExtra(EXTRA_START_UPDATE, false)) startUpdate.value = true
        val data = intent.data
        if (intent.action == Intent.ACTION_VIEW && isInviteLink(data?.scheme, data?.host, data?.path, ::invitePageHost)) {
            openInvite.value = intent.dataString
        }
    }

    companion object {
        const val EXTRA_CHANNEL = "dev.oldtown.android.extra.CHANNEL"
        const val EXTRA_START_UPDATE = "dev.oldtown.android.extra.START_UPDATE"

        internal val startUpdate = MutableStateFlow(false)

        internal val openChannel = MutableStateFlow<String?>(null)

        internal val openInvite = MutableStateFlow<String?>(null)
    }

    override fun onStart() {
        super.onStart()
        Foreground.mainVisible = true
        Notifications.clearUpdateDone(this)
        Notifications.clearWelcomed(this)
    }

    override fun onStop() {
        Foreground.mainVisible = false
        super.onStop()
    }
}

sealed interface Screen {
    data object Settings : Screen
    data object AddDevice : Screen
    data class Conversation(val channel: String, val draft: String = "") : Screen
    data object MyDevices : Screen
    data object Admin : Screen
    data object Invite : Screen
    data class Person(val userId: String) : Screen
    data object AddService : Screen
    data object Updates : Screen
    data class Forward(val items: List<ForwardItem>) : Screen
}

private val FIXED_SCREENS = mapOf(
    "settings" to Screen.Settings,
    "add_device" to Screen.AddDevice,
    "my_devices" to Screen.MyDevices,
    "admin" to Screen.Admin,
    "invite" to Screen.Invite,
    "add_service" to Screen.AddService,
    "updates" to Screen.Updates,
)

private const val CONVERSATION = "conversation"
private const val PERSON = "person"
private const val FORWARD = "forward"

fun screenToStrings(screen: Screen): List<String> = when (screen) {
    is Screen.Conversation -> listOf(CONVERSATION, screen.channel, screen.draft)
    is Screen.Person -> listOf(PERSON, screen.userId)
    is Screen.Forward -> listOf(FORWARD) + screen.items.map(::forwardToString)
    else -> FIXED_SCREENS.filterValues { it == screen }.keys.toList()
}

fun screenFromStrings(saved: List<String>): Screen? = when (saved.firstOrNull()) {
    CONVERSATION -> Screen.Conversation(saved[1], saved[2])
    PERSON -> Screen.Person(saved[1])
    FORWARD -> Screen.Forward(saved.drop(1).map(::forwardFromString))
    else -> FIXED_SCREENS[saved.firstOrNull()]
}

private val StackSaver = Saver<SnapshotStateList<Screen>, ArrayList<ArrayList<String>>>(
    save = { stack -> stack.mapTo(ArrayList()) { ArrayList(screenToStrings(it)) } },
    restore = { saved -> saved.mapNotNull(::screenFromStrings).toMutableStateList() },
)

private fun conversationKey(screen: Screen.Conversation): String = screenToStrings(screen).joinToString("\n")

private fun conversationKeys(stack: List<Screen>): Set<String> =
    stack.filterIsInstance<Screen.Conversation>().map(::conversationKey).toSet()

private val COMPOSER = 72.dp

@Composable
private fun App() {
    val context = LocalContext.current
    val hub by RelayHub.state.collectAsStateWithLifecycle()
    val stack = rememberSaveable(saver = StackSaver) { mutableStateListOf() }
    val conversations = rememberSaveableStateHolder()
    val briefs = rememberBriefState()
    val invite by MainActivity.openInvite.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var typed by rememberSaveable { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        var open = conversationKeys(stack)
        snapshotFlow { conversationKeys(stack) }.collect { now ->
            (open - now).forEach(conversations::removeState)
            open = now
        }
    }
    LaunchedEffect(Unit) {
        RelayHub.reload(context)
        RelayHub.ensureStarted(context)
    }
    LaunchedEffect(Unit) {
        RelayHub.notices.collect { n ->
            when (n) {
                is Notice.PairingCompleted -> briefs.say("${n.name} fait partie de vos appareils.")
                is Notice.PersonJoined -> briefs.say("${n.name} a rejoint OldTown.")
                is Notice.Forwarded -> briefs.say(forwardedText(n.names))
                is Notice.Joined -> {
                    stack.clear()
                    if (n.inviter != null) {
                        stack.add(Screen.Conversation(userChannel(n.inviter), draftAtArrival(typed, n.hadMessage, n.name)))
                    } else if (!n.hadMessage) {
                        briefs.say("Vous avez rejoint OldTown.")
                    }
                    typed = null
                }
            }
        }
    }
    LaunchedEffect(Unit) {
        MainActivity.openChannel.collect { channel ->
            if (channel == null) return@collect
            if ((stack.lastOrNull() as? Screen.Conversation)?.channel != channel) {
                stack.clear()
                stack.add(Screen.Conversation(channel))
            }
            MainActivity.openChannel.value = null
        }
    }
    var renewing by rememberSaveable { mutableStateOf(false) }
    var entering by remember { mutableStateOf(false) }
    LaunchedEffect(invite, hub.loaded, hub.device, hub.invite, entering) {
        val link = invite
        if (link == null || !hub.loaded || entering || hub.device == null) return@LaunchedEffect
        when (linkOutcome(link, paired = true, waiting = hub.invite != null, ::classifyQr) { isPendingInvite(RelayHub.store(context), it) }) {
            LinkOutcome.SHOW -> renewing = true
            LinkOutcome.IGNORE -> MainActivity.openInvite.value = null
            LinkOutcome.ALREADY_USING -> {
                briefs.show(userError(ErrorKind.ALREADY_USING, ErrorContext(ErrorPlace.INVITE, admin = hub.isAdmin)))
                MainActivity.openInvite.value = null
            }
        }
    }
    LaunchedEffect(hub.device, hub.invite, entering) {
        if (!entering && hub.device != null && hub.invite == null) renewing = false
    }

    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        if (!SystemState.batteryExempt(context)) SystemState.requestBatteryExemption(context)
    }
    var notifyAnswered by remember { mutableStateOf(SystemState.notifyAnswered(context)) }
    var updatesToAsk by remember { mutableStateOf(SystemState.updatesToAsk(context) && !Updater.canInstall(context)) }
    val notifyAsk = NotifyAsk(notifyAnswered) { wanted ->
        SystemState.answerNotify(context)
        notifyAnswered = true
        updatesToAsk = asksForUpdates(context.packageName, Updater.canInstall(context))
        SystemState.setUpdatesToAsk(context, updatesToAsk)
        if (wanted) permissions.launch(permissionsToAsk().toTypedArray())
    }
    val updatesAnswered = {
        updatesToAsk = false
        SystemState.setUpdatesToAsk(context, false)
    }
    val updatesAsk = UpdatesAsk(updatesToAsk) { wanted ->
        if (!wanted || !Updater.openUnknownSources(context)) updatesAnswered()
    }
    LifecycleResumeEffect(Unit) {
        if (updatesToAsk && Updater.canInstall(context)) updatesAnswered()
        onPauseOrDispose {}
    }

    LaunchedEffect(hub.loaded, hub.device == null) {
        if (hub.loaded && hub.device == null) typed = null
    }
    LaunchedEffect(hub.firstMessageLost) {
        if (!hub.firstMessageLost) return@LaunchedEffect
        briefs.say(FIRST_MESSAGE_LOST)
        RelayHub.dismissFirstMessageLoss(context)
    }
    var added by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(hub.pairingFailure) {
        if (hub.pairingFailure != null) added = false
    }
    var leaving by remember { mutableStateOf(false) }
    val askAnother: () -> Unit = {
        leaving = true
        scope.launch {
            try {
                if (RelayHub.leaveWait(context)) shareText(context, ASK_ANOTHER_MESSAGE)
            } finally {
                leaving = false
            }
        }
    }
    val keep: (String) -> Unit = { text ->
        typed = ""
        scope.launch {
            if (!RelayHub.keepFirstMessage(context, text)) {
                typed = text
                briefs.say("Message non gardé : réessayez.")
            }
        }
    }

    val allowInstalls = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        if (updateStart(Updater.canInstall(context), backFromSettings = true) == UpdateStart.Install) {
            RelayHub.installUpdate(context)
        }
    }
    val wantsUpdate by MainActivity.startUpdate.collectAsStateWithLifecycle()
    LaunchedEffect(wantsUpdate, hub.update) {
        if (!wantsUpdate || hub.update == null) return@LaunchedEffect
        MainActivity.startUpdate.value = false
        when (updateStart(Updater.canInstall(context), backFromSettings = false)) {
            UpdateStart.Install -> RelayHub.installUpdate(context)
            UpdateStart.OpenSettings -> try {
                allowInstalls.launch(Updater.unknownSourcesIntent(context))
            } catch (e: ActivityNotFoundException) {
                RelayHub.setUpdating(Updating.Failed("autorisation : réglage introuvable (${e.javaClass.simpleName})"))
            }
            UpdateStart.Wait -> Unit
        }
    }

    BackHandler(stack.isNotEmpty()) { stack.removeAt(stack.lastIndex) }
    val pop: () -> Unit = { if (stack.isNotEmpty()) stack.removeAt(stack.lastIndex) }

    Box(Modifier.fillMaxSize().background(Ot.colors.screen).safeDrawingPadding()) {
        val current: Any? = when {
            !hub.loaded -> null
            hub.device == null || renewing || entering -> ENTRANCE
            hub.invite != null -> WAITING
            added -> ADDED
            else -> stack.lastOrNull() ?: "home"
        }
        CompositionLocalProvider(LocalNotifyAsk provides notifyAsk, LocalUpdatesAsk provides updatesAsk) {
            AnimatedContent(current, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "screen") { screen ->
                when (screen) {
                    null -> Box(Modifier.fillMaxSize())
                    ENTRANCE -> OnboardingScreen(
                        link = invite,
                        onLinkRead = { MainActivity.openInvite.value = null },
                        onEntering = { entering = it },
                        onEntered = { entry ->
                            renewing = false
                            added = entry is CodeEntry.Join
                        },
                        onLeave = if (hub.device != null) ({ renewing = false }) else null,
                    )
                    WAITING -> WaitingScreen(
                        hub,
                        typed,
                        onTyped = { typed = it },
                        onSend = keep,
                        onEdit = {
                            typed = hub.firstMessage
                            scope.launch { RelayHub.withdrawFirstMessage(context) }
                        },
                        onAskAnother = askAnother,
                        leaving = leaving,
                    )
                    ADDED -> AddedScreen(hub, tablet = deviceCategory(context) == "tablet", onDone = { added = false })
                    "home" -> HomeScreen(
                        hub,
                        open = { stack.add(it) },
                        onClear = { ids -> RelayHub.deleteMessages(context, ids, everyone = null) },
                    )
                    Screen.Settings -> SettingsScreen(hub, onBack = pop, open = { stack.add(it) }, onForgotten = { stack.clear() })
                    Screen.AddDevice -> AddDeviceScreen(hub.isAdmin, onBack = pop)
                    is Screen.Conversation -> conversations.SaveableStateProvider(conversationKey(screen)) {
                        val person = (parseChannel(screen.channel) as? ChannelTarget.Person)?.user
                        ConversationScreen(
                            hub,
                            screen.channel,
                            draft = screen.draft,
                            onBack = pop,
                            onForward = { stack.add(Screen.Forward(it)) },
                            onDelete = { ids, forEveryone -> RelayHub.deleteMessages(context, ids, person.takeIf { forEveryone }) },
                            onOpened = { channel ->
                                Notifications.clearRead(context, channel)
                                val now = RelayHub.state.value
                                val until = readUntil(now.history, channel, now.device?.deviceId)
                                if (until != null) {
                                    when (val target = parseChannel(channel)) {
                                        is ChannelTarget.Person -> RelayHub.markRead(context, target.user, until)
                                        is ChannelTarget.Mine -> RelayHub.markOpenedHere(context, target.device, until)
                                    }
                                }
                            },
                        )
                    }
                    is Screen.Forward -> ForwardScreen(hub, screen.items, onBack = pop, onSent = pop)
                    Screen.MyDevices -> MyDevicesScreen(hub, onBack = pop, open = { stack.add(it) })
                    Screen.Admin -> AdminScreen(hub, onBack = pop, open = { stack.add(it) })
                    Screen.Invite -> InviteScreen(hub, onBack = pop)
                    is Screen.Person -> PersonAdminScreen(hub, screen.userId, onBack = pop)
                    Screen.AddService -> AddServiceScreen(hub, onBack = pop)
                    Screen.Updates -> UpdatesScreen(hub, onBack = pop)
                }
            }
        }
        val above = if (current is Screen.Conversation) COMPOSER else 0.dp
        BriefHost(briefs, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = above))
    }
}
