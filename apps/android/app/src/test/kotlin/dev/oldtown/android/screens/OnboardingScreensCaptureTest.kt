package dev.oldtown.android.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.captureRoboImage
import dev.oldtown.android.relay.Connection
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.ui.CodeEntry
import dev.oldtown.android.ui.ConversationScreen
import dev.oldtown.android.ui.ErrorContext
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.ErrorPlace
import dev.oldtown.android.ui.LocalPresence
import dev.oldtown.android.ui.UserError
import dev.oldtown.android.ui.onboarding.AddedScreen
import dev.oldtown.android.ui.onboarding.LocalNotifyAsk
import dev.oldtown.android.ui.onboarding.LocalUpdatesAsk
import dev.oldtown.android.ui.onboarding.NotifyAsk
import dev.oldtown.android.ui.onboarding.UpdatesAsk
import dev.oldtown.android.ui.onboarding.OnboardingScreen
import dev.oldtown.android.ui.onboarding.Step
import dev.oldtown.android.ui.onboarding.WaitingScreen
import dev.oldtown.android.ui.theme.OldTownTheme
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.userError
import dev.oldtown.core.InviteWait
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "fr-rFR-w411dp-h891dp-xxhdpi")
class OnboardingScreensCaptureTest(private val theme: String) {
    @get:Rule
    val compose = createComposeRule()

    private val longHost = "Marie-Antoinette de la Tour-Dupin"
    private val longGuest = "Jean-Baptiste Emmanuel Archambault"

    private fun capture(screen: String, fontScale: Float = 1f, content: @Composable () -> Unit) {
        RuntimeEnvironment.setFontScale(fontScale)
        compose.setContent {
            OldTownTheme(dark = theme == ScreensCaptureTest.NIGHT) {
                Box(Modifier.fillMaxSize().background(Ot.colors.screen)) { content() }
            }
        }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/entree-$screen-$theme.png")
    }

    private fun invite(host: String? = null, guest: String? = null) = CodeEntry.Invite("wss://relais", "ot2-x", host, guest)

    private fun entrance(
        screen: String,
        start: Step,
        fontScale: Float = 1f,
        opened: CodeEntry? = null,
        error: UserError? = null,
    ) = capture(screen, fontScale) {
        OnboardingScreen(entrance = FakeEntrance(), start = start, opened = opened, initialError = error)
    }

    private fun error(kind: ErrorKind, place: ErrorPlace) = userError(kind, ErrorContext(place, admin = false))

    @Test
    fun welcome() = entrance("bienvenue", Step.WELCOME)

    @Test
    fun welcomeInLargeText() = entrance("bienvenue-grand", Step.WELCOME, LARGE)

    @Test
    fun findInvite() = entrance("retrouver", Step.FIND_INVITE)

    @Test
    fun pasteInvite() =
        entrance("coller-lien", Step.PASTE_INVITE, error = error(ErrorKind.BAD_CODE, ErrorPlace.INVITE))

    @Test
    fun invitation() = entrance("invitation", Step.INVITATION, opened = invite("Alice", "Bob"))

    @Test
    fun invitationWithoutNames() = entrance("invitation-sans-prenoms", Step.INVITATION, opened = invite())

    @Test
    fun invitationWithLongNames() = entrance("invitation-longue", Step.INVITATION, LARGE, invite(longHost, longGuest))

    @Test
    fun invitationOffline() =
        entrance("invitation-hors-ligne", Step.INVITATION, opened = invite("Alice", "Bob"), error = error(ErrorKind.OFFLINE, ErrorPlace.INVITE))

    @Test
    fun deadInvitation() =
        entrance("invitation-morte", Step.INVITATION, opened = invite("Alice", "Bob"), error = error(ErrorKind.CODE_EXPIRED, ErrorPlace.INVITE))

    @Test
    fun otherDevice() = entrance("autre-appareil", Step.OTHER_DEVICE)

    @Test
    fun otherDeviceInLargeText() =
        entrance("autre-appareil-grand", Step.OTHER_DEVICE, LARGE, error = error(ErrorKind.QUOTA, ErrorPlace.JOIN))

    @Test
    fun pasteCode() = entrance("coller-code", Step.PASTE_CODE)

    @Test
    fun scanner() = entrance("scanner", Step.SCAN)

    @Test
    fun noInvite() = entrance("sans-invitation", Step.NO_INVITE)

    @Test
    fun nameTaken() = entrance("nom", Step.NAME, error = error(ErrorKind.NAME_TAKEN, ErrorPlace.JOIN))

    private fun waiting(
        screen: String,
        host: String?,
        fontScale: Float = 1f,
        kept: String? = null,
        answered: Boolean = false,
        connection: Connection = Connection.Connected(0u),
        redeemedAt: Long? = null,
        updates: Boolean = false,
    ) = capture(screen, fontScale) {
        val hub = HubState(
            device = Sample.hub.device,
            connection = connection,
            loaded = true,
            invite = InviteWait(host, redeemedAt),
            firstMessage = kept,
        )
        CompositionLocalProvider(
            LocalNotifyAsk provides NotifyAsk(answered) {},
            LocalUpdatesAsk provides UpdatesAsk(updates) {},
        ) { WaitingScreen(hub, null, {}, {}, {}, {}) }
    }

    @Test
    fun waitingForTheHost() = waiting("attente", "Alice")

    @Test
    fun waitingWithoutNames() = waiting("attente-sans-prenoms", null)

    @Test
    fun waitingWithALongName() = waiting("attente-longue", longHost, LARGE)

    @Test
    fun waitingWithAMessage() = waiting("attente-message", "Alice", kept = "Bonjour Alice, me voilà !")

    @Test
    fun waitingWithALongMessage() =
        waiting("attente-message-long", longHost, LARGE, "Bonjour, me voilà ! Merci pour l'invitation, on s'écrit ici.", answered = true)

    @Test
    fun waitingDuringAnOutage() = waiting(
        "attente-coupure",
        "Alice",
        kept = "Bonjour Alice, me voilà !",
        answered = true,
        connection = Connection.StartFailed(Failure(ErrorKind.INTERNAL)),
    )

    @Test
    fun waitingAsksForUpdates() = waiting("attente-mises-a-jour", "Alice", answered = true, updates = true)

    @Test
    fun waitingAsksForUpdatesInLargeText() =
        waiting("attente-mises-a-jour-grand", longHost, LARGE, "Bonjour, me voilà !", answered = true, updates = true)

    @Test
    fun deadWait() = waiting("attente-morte", "Alice", redeemedAt = 0)

    private fun added(screen: String, hub: HubState, tablet: Boolean, answered: Boolean, fontScale: Float = 1f) = capture(screen, fontScale) {
        CompositionLocalProvider(LocalNotifyAsk provides NotifyAsk(answered) {}) { AddedScreen(hub, tablet) {} }
    }

    @Test
    fun deviceAdded() = added("relie", Sample.hub, tablet = false, answered = false)

    @Test
    fun deviceAddedInLargeText() = added("relie-grand", Sample.hub.copy(group = null), tablet = true, answered = false, LARGE)

    @Test
    fun deviceAddedAlreadyAnswered() = added("relie-continuer", Sample.hub, tablet = false, answered = true)

    @Test
    fun firstConversation() = capture("premiere-conversation") {
        CompositionLocalProvider(LocalNotifyAsk provides NotifyAsk(false) {}, LocalPresence provides { Sample.presence }) {
            ConversationScreen(Sample.hub, Sample.bobChannel, onBack = {}, onOpened = {})
        }
    }

    companion object {
        const val LARGE = 1.8f

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun themes() = listOf(ScreensCaptureTest.NIGHT, ScreensCaptureTest.PARCHMENT)
    }
}
