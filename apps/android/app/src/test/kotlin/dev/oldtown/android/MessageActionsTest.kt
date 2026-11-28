package dev.oldtown.android

import dev.oldtown.android.notify.MessageAction.COPY
import dev.oldtown.android.notify.MessageAction.OPEN
import dev.oldtown.android.notify.MessageAction.SHARE
import dev.oldtown.android.notify.actionsFor
import dev.oldtown.android.notify.alertsOnArrival
import dev.oldtown.android.notify.isPrimary
import dev.oldtown.android.notify.isWebLink
import dev.oldtown.android.notify.preview
import dev.oldtown.android.notify.senderTitle
import dev.oldtown.core.ContentKind
import dev.oldtown.core.PersonDevice
import dev.oldtown.core.PersonItem
import dev.oldtown.core.Received
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MessageActionsTest {
    @Test
    fun textGetsCopyAndShare() {
        assertEquals(listOf(COPY, SHARE), actionsFor(ContentKind.TEXT, "code 4821"))
        assertEquals(listOf(COPY, SHARE), actionsFor(ContentKind.TEXT, "https://example.org"))
    }

    @Test
    fun webLinkGetsOpen() {
        assertEquals(listOf(COPY, OPEN, SHARE), actionsFor(ContentKind.LINK, "https://example.org/a?b=c"))
        assertEquals(listOf(COPY, OPEN, SHARE), actionsFor(ContentKind.LINK, " HTTP://exemple.fr "))
    }

    @Test
    fun otherSchemesNeverOpen() {
        for (link in listOf("intent://x#Intent;end", "file:///sdcard/x", "javascript:alert(1)", "https://", "https://a b")) {
            assertEquals(link, listOf(COPY, SHARE), actionsFor(ContentKind.LINK, link))
        }
    }

    @Test
    fun webLinkDetection() {
        assertTrue(isWebLink("https://example.org"))
        assertTrue(isWebLink("http://192.168.1.2:8080/x"))
        assertFalse(isWebLink("ftp://example.org"))
        assertFalse(isWebLink("voir https://example.org"))
    }

    @Test
    fun previewIsOneShortLine() {
        assertEquals("a b c", preview("  a\n\n b\tc "))
        val long = "x".repeat(200)
        assertEquals(140, preview(long).length)
        assertTrue(preview(long).endsWith("…"))
    }

    @Test
    fun anotherPersonsTitleNamesHerThenTheDevice() {
        assertEquals("Bob · bob-phone", senderTitle("Bob", "bob-phone"))
        assertEquals("Notifier", senderTitle("Notifier", ""))
        assertEquals("Notifier", senderTitle("Notifier", "Notifier"))
    }

    private fun device(id: String, default: Boolean) =
        PersonDevice(deviceId = id, name = id, kind = "phone", reachable = true, default = default, upToDate = true, online = false)

    private fun me(vararg devices: PersonDevice) =
        PersonItem(userId = "usr_me", name = "Alice", isAdmin = false, isService = false, muted = false, devices = devices.toList())

    private fun received(fromUser: String? = null, toUser: String? = null, outgoing: Boolean = false) = Received(
        msgId = "m",
        fromId = "dev_x",
        fromName = "x",
        createdAtMs = 1,
        kind = ContentKind.TEXT,
        body = "salut",
        file = null,
        to = listOf("dev_me"),
        outgoing = outgoing,
        pending = false,
        fromUser = fromUser,
        toUser = toUser,
    )

    @Test
    fun theMainDeviceIsTheOneMarkedDefault() {
        val mine = me(device("dev_me", default = true), device("dev_pc", default = false))
        assertTrue(isPrimary(mine, "dev_me"))
        assertFalse(isPrimary(mine, "dev_pc"))
    }

    @Test
    fun withoutAnyMainDeviceOrDirectoryEveryDeviceStaysLoud() {
        assertTrue(isPrimary(me(device("dev_me", false), device("dev_pc", false)), "dev_me"))
        assertTrue(isPrimary(null, "dev_me"))
        assertTrue(isPrimary(me(device("dev_pc", true)), "dev_me"))
    }

    @Test
    fun onlyTheMainDeviceAlertsForAnotherPersonOrAService() {
        val fromBob = received(fromUser = "usr_bob")
        assertTrue(alertsOnArrival(fromBob, primary = true))
        assertFalse(alertsOnArrival(fromBob, primary = false))
    }

    @Test
    fun aMessageFromOneOfMyDevicesAlwaysAlerts() {
        assertTrue(alertsOnArrival(received(), primary = false))
    }

    @Test
    fun myOwnMessagesAndTheirCopiesNeverAlert() {
        assertFalse(alertsOnArrival(received(toUser = "usr_bob"), primary = true))
        assertFalse(alertsOnArrival(received(outgoing = true), primary = true))
    }
}
