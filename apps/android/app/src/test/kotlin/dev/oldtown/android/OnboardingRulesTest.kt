package dev.oldtown.android

import dev.oldtown.android.relay.Connection
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.PairingFailure
import dev.oldtown.android.ui.CodeEntry
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.onboarding.INVITE_LIFETIME_MS
import dev.oldtown.android.ui.onboarding.LinkOutcome
import dev.oldtown.android.ui.onboarding.MAX_FIRST_MESSAGE_CHARS
import dev.oldtown.android.ui.onboarding.MAX_NAME_CHARS
import dev.oldtown.android.ui.onboarding.Step
import dev.oldtown.android.ui.onboarding.afterLink
import dev.oldtown.android.ui.onboarding.deviceCategory
import dev.oldtown.android.ui.onboarding.deviceName
import dev.oldtown.android.ui.onboarding.draftAtArrival
import dev.oldtown.android.ui.onboarding.firstMessageText
import dev.oldtown.android.ui.onboarding.greeting
import dev.oldtown.android.ui.onboarding.invitationIn
import dev.oldtown.android.ui.onboarding.invitationTitle
import dev.oldtown.android.ui.onboarding.inviteDead
import dev.oldtown.android.ui.onboarding.isDeviceName
import dev.oldtown.android.ui.onboarding.isInviteLink
import dev.oldtown.android.ui.onboarding.linkOutcome
import dev.oldtown.android.ui.onboarding.numberedName
import dev.oldtown.android.ui.onboarding.waitingText
import dev.oldtown.android.ui.onboarding.waitingTitle
import dev.oldtown.android.ui.onboarding.withFreeName
import dev.oldtown.core.OtException
import dev.oldtown.core.QrKind
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class OnboardingRulesTest {
    private fun classify(text: String): QrKind = when {
        "ot2-" in text -> QrKind.Invite("wss://relais", text.substring(text.indexOf("ot2-")), "Alice", "Bob")
        "c=" in text -> QrKind.Invalid("code")
        else -> QrKind.Unknown
    }

    @Test
    fun theTitleNamesWhoeverIsKnown() {
        assertEquals("Bob, Alice vous invite", invitationTitle("Alice", "Bob"))
        assertEquals("Alice vous invite", invitationTitle("Alice", null))
        assertEquals("Une invitation vous attend", invitationTitle(null, "Bob"))
        assertEquals("Une invitation vous attend", invitationTitle(null, null))
    }

    @Test
    fun onlyAnInvitationIsTakenFromACopiedMessage() {
        assertEquals(CodeEntry.Invite("wss://relais", "ot2-a", "Alice", "Bob"), invitationIn("Rejoins-moi ot2-a", ::classify))
        assertNull(invitationIn(null, ::classify))
        assertNull(invitationIn("  ", ::classify))
        assertNull(invitationIn("liste de courses", ::classify))
        assertNull(invitationIn("https://exemple.org/i/#c=coupé", ::classify))
        assertNull(invitationIn("un autre appareil") { QrKind.Join("wss://relais", "ot1-a") })
    }

    @Test
    fun theDeviceNameIsGuessed() {
        assertEquals("Galaxy A54", deviceName(" Galaxy A54 ", "SM-A546B"))
        assertEquals("SM-A546B", deviceName(null, "SM-A546B"))
        assertEquals("SM-A546B", deviceName("   ", "SM-A546B"))
        assertEquals("SM-A546B", deviceName("Mon\ntéléphone", "SM-A546B"))
        assertEquals("Téléphone", deviceName(null, ""))
        assertEquals("a".repeat(63), deviceName("a".repeat(63) + " bcd", null))
        val emoji = "📱".repeat(70)
        assertEquals("📱".repeat(MAX_NAME_CHARS), deviceName(emoji, null))
    }

    @Test
    fun aDeviceNameFollowsTheRuleOfTheProtocol() {
        assertTrue(isDeviceName("Téléphone de Bob"))
        assertTrue(isDeviceName("📱".repeat(MAX_NAME_CHARS)))
        for (bad in listOf("", " a", "a ", "a\tb", "a".repeat(MAX_NAME_CHARS + 1))) assertFalse(bad, isDeviceName(bad))
    }

    @Test
    fun aWideScreenIsATabletUnlessItFolds() {
        assertEquals("phone", deviceCategory(411, hinge = false))
        assertEquals("phone", deviceCategory(599, hinge = false))
        assertEquals("tablet", deviceCategory(600, hinge = false))
        assertEquals("phone", deviceCategory(673, hinge = true))
    }

    @Test
    fun aNumberedNameStaysWithinTheLimit() {
        assertEquals("Pixel 2", numberedName("Pixel", 2))
        val long = numberedName("a".repeat(MAX_NAME_CHARS), 4)
        assertEquals("a".repeat(MAX_NAME_CHARS - 2) + " 4", long)
        assertTrue(isDeviceName(long))
        assertEquals("a".repeat(61) + " 2", numberedName("a".repeat(61) + " bc", 2))
    }

    @Test
    fun aTakenNameIsRetriedWithNumbers() = runTest {
        val tried = mutableListOf<String>()
        val name = withFreeName("Pixel") {
            tried += it
            if (tried.size < 3) throw OtException.NameTaken("pris")
            it
        }
        assertEquals("Pixel 3", name)
        assertEquals(listOf("Pixel", "Pixel 2", "Pixel 3"), tried)
    }

    @Test
    fun aNameTakenFourTimesIsAskedToThePerson() {
        val tried = mutableListOf<String>()
        assertThrows(OtException.NameTaken::class.java) {
            runTest {
                withFreeName("Pixel") {
                    tried += it
                    throw OtException.NameTaken("pris")
                }
            }
        }
        assertEquals(listOf("Pixel", "Pixel 2", "Pixel 3", "Pixel 4"), tried)
    }

    @Test
    fun anotherErrorIsNotRetried() {
        var tries = 0
        assertThrows(OtException.Offline::class.java) {
            runTest {
                withFreeName("Pixel") {
                    tries += 1
                    throw OtException.Offline("coupé")
                }
            }
        }
        assertEquals(1, tries)
    }

    @Test
    fun onlyTheInvitationPageOpensTheApp() {
        val page = { "page.exemple" }
        assertTrue(isInviteLink("https", "page.exemple", "/i/", page))
        assertTrue(isInviteLink("https", "page.exemple", "/i", page))
        assertTrue(isInviteLink("oldtown", "invite", "") { error("inutile") })
        assertFalse(isInviteLink("https", "autre.exemple", "/i/", page))
        assertFalse(isInviteLink("https", "page.exemple", "/", page))
        assertFalse(isInviteLink("http", "page.exemple", "/i/", page))
        assertFalse(isInviteLink("oldtown", "pair", "", page))
        assertFalse(isInviteLink(null, null, null, page))
    }

    @Test
    fun aLinkWithoutItsSecretLeadsBackToTheMessage() {
        assertEquals(Step.INVITATION, afterLink(classify("ot2-a")))
        assertEquals(Step.FIND_INVITE, afterLink(classify("https://page.exemple/i/")))
        assertEquals(Step.FIND_INVITE, afterLink(classify("https://page.exemple/i/#c=x")))
    }

    private fun outcome(link: String, paired: Boolean = true, waiting: Boolean = true) =
        linkOutcome(link, paired, waiting, ::classify) { it == "ot2-current" }

    @Test
    fun aLinkReceivedWhileWaitingIsTheSameInvitationOrANewOne() {
        assertEquals(LinkOutcome.IGNORE, outcome("ot2-current"))
        assertEquals(LinkOutcome.SHOW, outcome("ot2-new"))
        assertEquals(LinkOutcome.IGNORE, outcome("https://page.exemple/i/"))
    }

    @Test
    fun aMemberIsToldAndANewcomerIsShownTheInvitation() {
        assertEquals(LinkOutcome.ALREADY_USING, outcome("ot2-new", waiting = false))
        assertEquals(LinkOutcome.SHOW, outcome("ot2-new", paired = false, waiting = false))
    }

    @Test
    fun theWaitSpeaksOfTheHostOrOfThePersonWhoInvited() {
        assertEquals("Alice", waitingTitle("Alice"))
        assertEquals("Presque prêt", waitingTitle(null))
        assertTrue(waitingText("Alice").startsWith("Alice doit ouvrir OldTown"))
        assertTrue(waitingText(null).startsWith("La personne qui vous a invité doit ouvrir OldTown"))
        assertEquals("Bonjour Alice, me voilà !", greeting("Alice"))
        assertEquals("Bonjour, me voilà !", greeting(null))
    }

    @Test
    fun theConversationOpensWithWhatWasBeingTyped() {
        assertEquals("Bonjour Alice, me voilà !", draftAtArrival(null, hadMessage = false, "Alice"))
        assertEquals("Salut, c'est", draftAtArrival("Salut, c'est", hadMessage = false, "Alice"))
        assertEquals("", draftAtArrival("", hadMessage = false, "Alice"))
        assertEquals("", draftAtArrival("Salut", hadMessage = true, "Alice"))
        assertEquals("", draftAtArrival(null, hadMessage = true, "Alice"))
    }

    @Test
    fun aFirstMessageIsCutWithoutBreakingACharacter() {
        val long = "😀".repeat(MAX_FIRST_MESSAGE_CHARS + 1)
        assertEquals("😀".repeat(MAX_FIRST_MESSAGE_CHARS), firstMessageText(long))
    }

    @Test
    fun anInvitationDiesAfterTwoDaysOrWhenTheDeviceIsRefused() {
        val connected = Connection.Connected(0u)
        assertFalse(inviteDead(connected, null, 1_000, 1_000 + INVITE_LIFETIME_MS - 1))
        assertTrue(inviteDead(connected, null, 1_000, 1_000 + INVITE_LIFETIME_MS))
        assertFalse(inviteDead(connected, null, null, Long.MAX_VALUE))
        for (kind in listOf(ErrorKind.DEVICE_REVOKED, ErrorKind.USER_REVOKED, ErrorKind.NOT_PAIRED)) {
            assertTrue(inviteDead(Connection.AuthFailed(kind, ""), null, 1_000, 1_000))
        }
        for (kind in listOf(ErrorKind.UPDATE_REQUIRED, ErrorKind.BUSY)) {
            assertFalse(inviteDead(Connection.AuthFailed(kind, ""), null, 1_000, 1_000))
        }
        assertTrue(inviteDead(connected, PairingFailure.Invite(Failure(ErrorKind.INVITE_FAILED)), 1_000, 1_000))
        assertFalse(inviteDead(Connection.Reconnecting("coupé", 9), null, 1_000, 1_000))
    }
}
