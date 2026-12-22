package dev.oldtown.android.ui

import android.os.Build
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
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
import dev.oldtown.android.ui.theme.AppearanceStore
import dev.oldtown.android.ui.theme.OldTownAppTheme
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.update.UpdateStart
import dev.oldtown.android.update.Updater
import dev.oldtown.android.update.Updating
import dev.oldtown.android.update.updateStart
import kotlinx.coroutines.flow.MutableStateFlow

private const val PERSON_JOINED_MS = 12_000L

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
        intent.getStringExtra(EXTRA_CHANNEL)?.let { openChannel.value = conversationOf(it) }
        if (intent.getBooleanExtra(EXTRA_START_UPDATE, false)) startUpdate.value = true
        val data = intent.data
        if (intent.action == Intent.ACTION_VIEW && data?.scheme == "oldtown" && data.host == "invite") {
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
    }

    override fun onStop() {
        Foreground.mainVisible = false
        super.onStop()
    }
}

sealed interface Screen {
    data object Settings : Screen
    data object AddDevice : Screen
    data class Conversation(val channel: String) : Screen
    data object MyDevices : Screen
    data object Admin : Screen
    data object Invite : Screen
    data class Person(val userId: String) : Screen
    data object AddService : Screen
    data object Updates : Screen
}

@Composable
private fun App() {
    val context = LocalContext.current
    val hub by RelayHub.state.collectAsStateWithLifecycle()
    val stack = remember { mutableStateListOf<Screen>() }
    val briefs = rememberBriefState()
    val invite by MainActivity.openInvite.collectAsStateWithLifecycle()

    LaunchedEffect(Unit) {
        RelayHub.reload(context)
        RelayHub.ensureStarted(context)
    }
    LaunchedEffect(Unit) {
        RelayHub.notices.collect { n ->
            val admin = RelayHub.state.value.isAdmin
            when (n) {
                is Notice.PairingCompleted -> briefs.say("${n.name} fait partie de vos appareils.")
                is Notice.PersonJoined -> if (admin) {
                    briefs.say("${n.name} a rejoint OldTown. Empreinte à comparer de vive voix : ${n.fingerprint}", PERSON_JOINED_MS)
                } else {
                    briefs.say("${n.name} a rejoint OldTown.")
                }
                Notice.Joined -> briefs.say("Vous avez rejoint OldTown.")
            }
        }
    }
    LaunchedEffect(Unit) {
        MainActivity.openChannel.collect { channel ->
            if (channel == null) return@collect
            stack.clear()
            stack.add(Screen.Conversation(channel))
            MainActivity.openChannel.value = null
        }
    }
    LaunchedEffect(invite, hub.loaded, hub.device) {
        if (invite != null && hub.loaded && hub.device != null) {
            briefs.show(userError(ErrorKind.ALREADY_USING, ErrorContext(ErrorPlace.INVITE, admin = hub.isAdmin)))
            MainActivity.openInvite.value = null
        }
    }

    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        if (!SystemState.batteryExempt(context)) SystemState.requestBatteryExemption(context)
    }
    LaunchedEffect(hub.device != null) {
        if (hub.device != null && SystemState.firstLaunch(context)) {
            permissions.launch(permissionsToAsk(Build.VERSION.SDK_INT).toTypedArray())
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
            hub.device == null -> "onboarding"
            else -> stack.lastOrNull() ?: "home"
        }
        AnimatedContent(current, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "screen") { screen ->
            when (screen) {
                null -> Box(Modifier.fillMaxSize())
                "onboarding" -> OnboardingScreen(invite, onInviteRead = { MainActivity.openInvite.value = null })
                "home" -> HomeScreen(hub, open = { stack.add(it) })
                Screen.Settings -> SettingsScreen(hub, onBack = pop, open = { stack.add(it) }, onForgotten = { stack.clear() })
                Screen.AddDevice -> AddDeviceScreen(hub.isAdmin, onBack = pop)
                is Screen.Conversation -> ConversationScreen(hub, screen.channel, onBack = pop, onOpened = { channel ->
                    Notifications.clearRead(context, channel)
                    val now = RelayHub.state.value
                    val until = readUntil(now.history, channel, now.device?.deviceId)
                    if (until != null) {
                        when (val target = parseChannel(channel)) {
                            is ChannelTarget.Person -> RelayHub.markRead(context, target.user, until)
                            is ChannelTarget.Mine -> RelayHub.markOpenedHere(context, target.device, until)
                        }
                    }
                })
                Screen.MyDevices -> MyDevicesScreen(hub, onBack = pop, open = { stack.add(it) })
                Screen.Admin -> AdminScreen(hub, onBack = pop, open = { stack.add(it) })
                Screen.Invite -> InviteScreen(hub, onBack = pop)
                is Screen.Person -> PersonAdminScreen(hub, screen.userId, onBack = pop)
                Screen.AddService -> AddServiceScreen(hub, onBack = pop)
                Screen.Updates -> UpdatesScreen(hub, onBack = pop)
            }
        }
        BriefHost(briefs, Modifier.align(Alignment.BottomCenter).navigationBarsPadding())
    }
}
