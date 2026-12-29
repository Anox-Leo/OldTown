package dev.oldtown.android

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import dev.oldtown.android.notify.Notifications
import dev.oldtown.android.relay.Connection
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.Notice
import dev.oldtown.android.relay.PairingFailure
import dev.oldtown.android.screens.Sample
import dev.oldtown.android.ui.ConversationScreen
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.LocalPresence
import dev.oldtown.android.ui.MainActivity
import dev.oldtown.android.ui.SystemState
import dev.oldtown.android.ui.onboarding.AddedScreen
import dev.oldtown.android.ui.onboarding.INVITE_LIFETIME_MS
import dev.oldtown.android.ui.onboarding.LocalNotifyAsk
import dev.oldtown.android.ui.onboarding.LocalUpdatesAsk
import dev.oldtown.android.ui.onboarding.NotifyAsk
import dev.oldtown.android.ui.onboarding.UpdatesAsk
import dev.oldtown.android.ui.onboarding.WaitingScreen
import dev.oldtown.android.ui.theme.OldTownTheme
import dev.oldtown.core.InviteWait
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "fr-rFR-w411dp-h891dp-xxhdpi")
class WaitingFlowTest {
    @get:Rule
    val compose = createComposeRule()

    private val app: Application = RuntimeEnvironment.getApplication()
    private var hub by mutableStateOf(
        HubState(
            device = Sample.hub.device,
            connection = Connection.Connected(0u),
            loaded = true,
            invite = InviteWait("Alice", System.currentTimeMillis()),
        ),
    )
    private var typed by mutableStateOf<String?>(null)
    private var answered by mutableStateOf(false)
    private val answers = mutableListOf<Boolean>()
    private var updatesPending by mutableStateOf(false)
    private val updatesAnswers = mutableListOf<Boolean>()
    private var asked = 0
    private var done = 0

    private fun show(content: @Composable () -> Unit) = compose.setContent {
        OldTownTheme(dark = true) {
            CompositionLocalProvider(
                LocalPresence provides { null },
                LocalNotifyAsk provides NotifyAsk(answered) { answers += it; answered = true },
                LocalUpdatesAsk provides UpdatesAsk(updatesPending) { updatesAnswers += it; updatesPending = false },
                content = content,
            )
        }
    }

    private fun showWaiting() = show {
        WaitingScreen(
            hub,
            typed,
            onTyped = { typed = it },
            onSend = { typed = ""; hub = hub.copy(firstMessage = it) },
            onEdit = { typed = hub.firstMessage; hub = hub.copy(firstMessage = null) },
            onAskAnother = { asked += 1 },
        )
    }

    private fun tap(tag: String) = compose.onNodeWithTag(tag).performScrollTo().performClick()

    @Test
    fun theGreetingCanBeSentAsItIs() {
        showWaiting()
        tap("send-first")
        assertEquals("Bonjour Alice, me voilà !", hub.firstMessage)
        compose.onNodeWithTag("kept-message").assertIsDisplayed()
        compose.onNodeWithTag("first-message").assertDoesNotExist()
    }

    @Test
    fun aMessageThatWaitsCanBeChanged() {
        showWaiting()
        compose.onNodeWithTag("first-message").performTextReplacement("Coucou")
        tap("send-first")
        tap("edit-first")
        compose.onNodeWithTag("first-message").performTextReplacement("Coucou Alice")
        tap("send-first")
        assertEquals("Coucou Alice", hub.firstMessage)
    }

    @Test
    fun theCardDisappearsAtTheFirstAnswer() {
        showWaiting()
        compose.onNodeWithText("Me prévenir quand Alice répond").assertIsDisplayed()
        tap("notify-later")
        compose.onNodeWithTag("notify-card").assertDoesNotExist()
        assertEquals(listOf(false), answers)
    }

    @Test
    fun updatesAreAskedAfterTheNotificationsAndOnce() {
        updatesPending = true
        showWaiting()
        compose.onNodeWithTag("updates-card").assertDoesNotExist()
        tap("notify-yes")
        compose.onNodeWithTag("notify-card").assertDoesNotExist()
        compose.onNodeWithText("Recevoir les nouvelles versions d'OldTown").assertIsDisplayed()
        tap("updates-yes")
        compose.onNodeWithTag("updates-card").assertDoesNotExist()
        assertEquals(listOf(true), updatesAnswers)
    }

    @Test
    fun aLinkedPhoneLeavesOnlyAfterBothCards() {
        updatesPending = true
        show { AddedScreen(hub, tablet = false, onDone = { done += 1 }) }
        tap("notify-later")
        compose.waitForIdle()
        assertEquals(0, done)
        tap("updates-later")
        compose.waitForIdle()
        assertEquals(listOf(false), updatesAnswers)
        assertEquals(1, done)
    }

    @Test
    fun updatesStayToAskAfterARestart() {
        assertFalse(SystemState.updatesToAsk(app))
        SystemState.setUpdatesToAsk(app, true)
        assertTrue(SystemState.updatesToAsk(app))
        SystemState.setUpdatesToAsk(app, false)
        assertFalse(SystemState.updatesToAsk(app))
    }

    @Test
    fun aRefusedDeviceTurnsTheWaitIntoADeadInvitation() {
        showWaiting()
        hub = hub.copy(connection = Connection.AuthFailed(ErrorKind.DEVICE_REVOKED, "révoqué"))
        compose.onNodeWithText("Cette invitation ne marche plus.").assertIsDisplayed()
        compose.onNodeWithTag("first-message").assertDoesNotExist()
        tap("ask-another")
        assertEquals(1, asked)
    }

    @Test
    fun aFailedExchangeAlsoDoes() {
        hub = hub.copy(pairingFailure = PairingFailure.Invite(Failure(ErrorKind.INVITE_FAILED)))
        showWaiting()
        compose.onNodeWithTag("invite-dead").assertIsDisplayed()
    }

    @Test
    fun twoDaysLaterTheInvitationIsDeadEvenAfterARestart() {
        hub = hub.copy(invite = InviteWait("Alice", System.currentTimeMillis() - INVITE_LIFETIME_MS))
        showWaiting()
        compose.onNodeWithTag("invite-dead").assertIsDisplayed()
    }

    @Test
    fun anOutageDoesNotKillTheInvitation() {
        hub = hub.copy(connection = Connection.Reconnecting("coupé", 12), offlineSince = 0)
        showWaiting()
        compose.onNodeWithTag("waiting").assertIsDisplayed()
        compose.onNodeWithTag("connection-banner").assertIsDisplayed()
    }

    @Test
    fun aLinkedPhoneLeavesOnceTheCardIsAnswered() {
        show { AddedScreen(hub, tablet = false, onDone = { done += 1 }) }
        compose.onNodeWithText("Ce téléphone est relié.").assertIsDisplayed()
        tap("notify-yes")
        compose.waitForIdle()
        assertEquals(listOf(true), answers)
        assertEquals(1, done)
    }

    @Test
    fun theFirstConversationShowsTheCardOnlyAfterASending() {
        hub = Sample.hub.copy(history = Sample.hub.history.filterNot { it.outgoing })
        show { ConversationScreen(hub, Sample.bobChannel, onBack = {}, onOpened = {}, draft = "Bonjour Bob, me voilà !") }
        compose.onNodeWithTag("notify-card").assertDoesNotExist()
        compose.onNodeWithText("Bonjour Bob, me voilà !").assertIsDisplayed()
        hub = Sample.hub
        compose.waitForIdle()
        compose.onNodeWithTag("notify-card").assertIsDisplayed()
        compose.onNodeWithTag("notify-later").performClick()
        compose.onNodeWithTag("notify-card").assertDoesNotExist()
    }

    @Test
    fun theAnswerIsRememberedOnlyOnceGiven() {
        assertFalse(SystemState.notifyAnswered(app))
        SystemState.answerNotify(app)
        assertTrue(SystemState.notifyAnswered(app))
        assertTrue(SystemState.askedThisRun)
    }

    @Test
    fun theWelcomeNotificationOpensTheConversation() {
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        Notifications.createChannels(app)
        Notifications.showWelcomed(app, Notice.Joined("u-alice", "Alice", hadMessage = true))
        val manager = shadowOf(app.getSystemService(NotificationManager::class.java))
        val shown = manager.allNotifications.single()
        assertEquals("people", shown.channelId)
        assertEquals("Alice vous a accueilli", shadowOf(shown).contentTitle)
        assertEquals("user:u-alice", shadowOf(shown.contentIntent).savedIntent.getStringExtra(MainActivity.EXTRA_CHANNEL))
        Notifications.clearWelcomed(app)
        assertTrue(manager.allNotifications.isEmpty())
    }

    @Test
    fun withoutAReachableInviterTheNotificationOpensTheApp() {
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        Notifications.createChannels(app)
        Notifications.showWelcomed(app, Notice.Joined(null, null, hadMessage = false))
        val shown = shadowOf(app.getSystemService(NotificationManager::class.java)).allNotifications.single()
        assertEquals("Vous avez rejoint OldTown", shadowOf(shown).contentTitle)
        assertFalse(shadowOf(shown.contentIntent).savedIntent.hasExtra(MainActivity.EXTRA_CHANNEL))
    }
}
