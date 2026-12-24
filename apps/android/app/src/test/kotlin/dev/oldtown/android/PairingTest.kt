package dev.oldtown.android

import android.Manifest
import dev.oldtown.android.ui.CodeEntry
import dev.oldtown.android.ui.permissionsToAsk
import dev.oldtown.android.ui.readCode
import dev.oldtown.core.QrKind
import org.junit.Assert.assertEquals
import org.junit.Test

class PairingTest {
    private fun classify(text: String): QrKind = when {
        text.startsWith("oldtown://pair") -> QrKind.Join("wss://relais:7878", "ot1-abc")
        text.startsWith("oldtown://invite") -> QrKind.Invite("wss://relais:7878", "inv-abc", "Alice", "Bob")
        text.startsWith("oldtown-offer") -> QrKind.Sponsor("Pixel", "dev_x")
        else -> QrKind.Unknown
    }

    @Test
    fun aCopiedLinkCarriesTheServer() {
        assertEquals(CodeEntry.Join("wss://relais:7878", "ot1-abc"), readCode(" oldtown://pair?x ", "", ::classify))
        assertEquals(CodeEntry.Invite("wss://relais:7878", "inv-abc", "Alice", "Bob"), readCode("oldtown://invite?x", "", ::classify))
    }

    @Test
    fun aBareCodeAsksForTheServerOnlyThen() {
        assertEquals(CodeEntry.NeedsServer("ot1-abc"), readCode("ot1-abc", "", ::classify))
        assertEquals(CodeEntry.NeedsServer("ot1-abc"), readCode("ot1-abc", "wss://", ::classify))
        assertEquals(CodeEntry.Join("wss://relais:7878", "ot1-abc"), readCode("ot1-abc", " wss://relais:7878 ", ::classify))
    }

    @Test
    fun anythingElseIsNotACode() {
        assertEquals(CodeEntry.Invalid, readCode("", "", ::classify))
        assertEquals(CodeEntry.Invalid, readCode("bonjour à tous", "", ::classify))
        assertEquals(CodeEntry.Invalid, readCode("https://example.org", "", ::classify))
        assertEquals(CodeEntry.Invalid, readCode("oldtown-offer:x", "", ::classify))
    }

    @Test
    fun photosAndVideosAreAskedWithTheNotifications() {
        val media = listOf(
            Manifest.permission.POST_NOTIFICATIONS,
            Manifest.permission.READ_MEDIA_IMAGES,
            Manifest.permission.READ_MEDIA_VIDEO,
        )
        assertEquals(media, permissionsToAsk(33))
        assertEquals(media + Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED, permissionsToAsk(34))
    }
}
