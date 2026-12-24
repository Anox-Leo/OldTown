package dev.oldtown.android

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import dev.oldtown.android.screens.FakeEntrance
import dev.oldtown.android.screens.INVITE_LINK
import dev.oldtown.android.screens.PAIR_LINK
import dev.oldtown.android.ui.CodeEntry
import dev.oldtown.android.ui.onboarding.ASK_ANOTHER_MESSAGE
import dev.oldtown.android.ui.onboarding.ASK_INVITE_MESSAGE
import dev.oldtown.android.ui.onboarding.OnboardingScreen
import dev.oldtown.android.ui.onboarding.Step
import dev.oldtown.android.ui.theme.OldTownTheme
import dev.oldtown.core.OtException
import dev.oldtown.core.invitePageHost
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "fr-rFR-w411dp-h891dp-xxhdpi")
class OnboardingFlowTest {
    @get:Rule
    val compose = createComposeRule()

    private val phone = FakeEntrance()
    private var link by mutableStateOf<String?>(null)
    private var left = 0

    private fun show(start: Step = Step.WELCOME, opened: CodeEntry? = null, waiting: Boolean = false) = compose.setContent {
        OldTownTheme(dark = true) {
            OnboardingScreen(
                link = link,
                onLinkRead = { link = null },
                onLeave = if (waiting) ({ left += 1 }) else null,
                entrance = phone,
                start = start,
                opened = opened,
            )
        }
    }

    private fun tap(tag: String) = compose.onNodeWithTag(tag).performScrollTo().performClick()

    @Test
    fun theClipboardIsReadOnlyWhenAsked() {
        phone.copied = "Rejoins-moi : $INVITE_LINK"
        show()
        compose.waitForIdle()
        assertEquals(0, phone.clipboardReads)
        tap("invited")
        assertEquals(1, phone.clipboardReads)
        compose.onNodeWithText("Bob, Alice vous invite").assertIsDisplayed()
        assertTrue(phone.entered.isEmpty())
    }

    @Test
    fun withoutACopiedInvitationThePersonGoesBackToTheMessage() {
        phone.copied = "liste de courses"
        show()
        tap("invited")
        compose.onNodeWithTag("find-invite").assertIsDisplayed()
        compose.onNodeWithTag("join-error").assertDoesNotExist()
    }

    @Test
    fun aLinkNeverEntersByItself() {
        show()
        link = INVITE_LINK
        compose.waitForIdle()
        compose.onNodeWithTag("invitation").assertIsDisplayed()
        assertTrue(phone.entered.isEmpty())
        tap("enter")
        compose.waitForIdle()
        val (entry, name) = phone.entered.single()
        assertEquals("Alice", (entry as CodeEntry.Invite).host)
        assertEquals("Pixel", name)
    }

    @Test
    fun aLinkReplacesTheScreenInProgress() {
        show(Step.NO_INVITE)
        link = INVITE_LINK
        compose.waitForIdle()
        compose.onNodeWithTag("invitation").assertIsDisplayed()
        compose.onNodeWithContentDescription("Retour").performClick()
        compose.onNodeWithTag("welcome").assertIsDisplayed()
    }

    @Test
    fun aLinkThatLostItsSecretIsNotAnError() {
        show()
        link = "https://${invitePageHost()}/i/"
        compose.waitForIdle()
        compose.onNodeWithTag("find-invite").assertIsDisplayed()
        compose.onNodeWithTag("join-error").assertDoesNotExist()
    }

    @Test
    fun aLinkWithoutItsSecretKeepsTheInvitationShown() {
        show()
        link = INVITE_LINK
        compose.waitForIdle()
        link = "https://${invitePageHost()}/i/"
        compose.waitForIdle()
        compose.onNodeWithTag("invitation").assertIsDisplayed()
    }

    @Test
    fun offlineKeepsTheInvitationAndTriesAgain() {
        phone.failures += OtException.Offline("coupé")
        show()
        link = INVITE_LINK
        compose.waitForIdle()
        tap("enter")
        compose.onNodeWithText("Réessayer").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(2, phone.entered.size)
        assertEquals(phone.entered[0].first, phone.entered[1].first)
    }

    @Test
    fun aDeadInvitationProposesToAskForAnother() {
        phone.failures += OtException.CodeExpired("expiré")
        show()
        link = INVITE_LINK
        compose.waitForIdle()
        tap("enter")
        compose.onNodeWithText("Cette invitation ne marche plus.").assertIsDisplayed()
        compose.onNodeWithTag("enter").assertDoesNotExist()
        tap("ask-another")
        assertEquals(listOf(ASK_ANOTHER_MESSAGE), phone.shared)
    }

    @Test
    fun withoutAnInvitationOneIsAskedFor() {
        show()
        tap("no-invite")
        tap("ask")
        assertEquals(listOf(ASK_INVITE_MESSAGE), phone.shared)
    }

    @Test
    fun aPairingCodeEntersAtOnceEvenFromTheInvitationDoor() {
        show(Step.PASTE_INVITE)
        compose.onNodeWithTag("pasted").performTextInput(PAIR_LINK)
        tap("read")
        compose.waitForIdle()
        assertTrue(phone.entered.single().first is CodeEntry.Join)
    }

    @Test
    fun anInvitationPastedAtTheOtherDoorIsShownFirst() {
        show(Step.PASTE_CODE)
        compose.onNodeWithTag("pasted").performTextInput(INVITE_LINK)
        tap("read")
        compose.onNodeWithTag("invitation").assertIsDisplayed()
        assertTrue(phone.entered.isEmpty())
    }

    @Test
    fun aBareCodeAsksForTheAddress() {
        show(Step.PASTE_CODE)
        compose.onNodeWithTag("server").assertDoesNotExist()
        compose.onNodeWithTag("pasted").performTextInput("ot1-abc")
        tap("read")
        compose.onNodeWithTag("server").performTextInput("wss://relais:7878")
        tap("read")
        compose.waitForIdle()
        assertEquals(CodeEntry.Join("wss://relais:7878", "ot1-abc"), phone.entered.single().first)
    }

    @Test
    fun theNameIsAskedOnlyAfterFourTakenNames() {
        repeat(4) { phone.failures += OtException.NameTaken("pris") }
        show(Step.PASTE_CODE)
        compose.onNodeWithTag("pasted").performTextInput(PAIR_LINK)
        tap("read")
        compose.waitForIdle()
        assertEquals(listOf("Pixel", "Pixel 2", "Pixel 3", "Pixel 4"), phone.entered.map { it.second })
        compose.onNodeWithTag("device-name").performTextReplacement("Cuisine")
        tap("name-chosen")
        compose.waitForIdle()
        assertEquals("Cuisine", phone.entered.last().second)
        assertEquals(5, phone.entered.size)
    }

    @Test
    fun aNewInvitationCanBeRefusedWhileWaiting() {
        show(waiting = true)
        link = INVITE_LINK
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Retour").performClick()
        assertEquals(1, left)
        assertTrue(phone.entered.isEmpty())
    }
}
