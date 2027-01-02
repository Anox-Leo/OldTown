package dev.oldtown.android

import dev.oldtown.android.files.FILE_TTL_MS
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.ui.DeviceKind
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.canDeleteForEveryone
import dev.oldtown.android.ui.canForward
import dev.oldtown.android.ui.canReply
import dev.oldtown.android.ui.clearText
import dev.oldtown.android.ui.clearable
import dev.oldtown.android.ui.deleteTitle
import dev.oldtown.android.ui.selectable
import dev.oldtown.android.ui.selectedIn
import dev.oldtown.android.ui.toggle
import dev.oldtown.core.ContentKind
import dev.oldtown.core.FileItem
import dev.oldtown.core.Received
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SelectionTest {
    private val now = 10L * FILE_TTL_MS

    private fun item(
        id: String,
        outgoing: Boolean = false,
        fromUser: String? = null,
        toUser: String? = null,
        pending: Boolean = false,
        ageMs: Long = 0,
        file: FileItem? = null,
        files: List<FileItem> = emptyList(),
    ) = Received(
        msgId = id,
        fromId = "d-1",
        fromName = "Téléphone",
        createdAtMs = now - ageMs,
        kind = if (file == null && files.isEmpty()) ContentKind.TEXT else ContentKind.FILE,
        body = "",
        file = file,
        to = emptyList(),
        outgoing = outgoing,
        pending = pending,
        fromUser = fromUser,
        toUser = toUser,
        toDevice = null,
        files = files,
    )

    private fun photo(id: String, saved: String? = null) = FileItem(id, "$id.jpg", "image/jpeg", 1_000u, saved)

    private fun document(id: String) = FileItem(id, "$id.pdf", "application/pdf", 1_000u, null)

    private val mine = item("m1", outgoing = true, toUser = "u-bob")
    private val fromMyLaptop = item("m2", toUser = "u-bob")
    private val fromBob = item("m3", fromUser = "u-bob")
    private val waiting = item("m4", outgoing = true, toUser = "u-bob", pending = true)
    private val fromService = item("m5", fromUser = "u-codes")
    private val betweenMyDevices = item("m6", outgoing = true)

    private fun forwards(vararg items: Received, transfers: List<Transfer> = emptyList(), readable: (String) -> Boolean = { false }) =
        canForward(items.toList(), transfers, now, readable)

    @Test
    fun aMessageThatWaitsCannotBeSelected() {
        assertTrue(selectable(mine))
        assertTrue(selectable(fromBob))
        assertFalse(selectable(waiting))
    }

    @Test
    fun aTapAddsThenRemovesAndTheLastOneEndsTheSelection() {
        assertEquals(setOf("m1"), toggle(emptySet(), "m1"))
        assertEquals(setOf("m1", "m3"), toggle(setOf("m1"), "m3"))
        assertEquals(setOf("m3"), toggle(setOf("m1", "m3"), "m1"))
        assertEquals(emptySet<String>(), toggle(setOf("m3"), "m3"))
    }

    @Test
    fun aDeletedMessageLeavesTheSelection() {
        assertEquals(listOf(fromBob), selectedIn(listOf(fromBob, fromMyLaptop), setOf("m1", "m3")))
        assertEquals(emptyList<Received>(), selectedIn(listOf(fromBob), setOf("m1")))
    }

    @Test
    fun clearingADiscussionTakesOnlyItsMessagesAndLeavesTheOneThatWaits() {
        val items = listOf(mine, fromMyLaptop, fromBob, waiting, fromService, betweenMyDevices)
        assertEquals(listOf(mine, fromMyLaptop, fromBob), clearable(items, "user:u-bob", "d-1"))
        assertEquals(listOf(fromService), clearable(items, "user:u-codes", "d-1"))
        assertEquals(emptyList<Received>(), clearable(listOf(waiting), "user:u-bob", "d-1"))
    }

    @Test
    fun theConfirmationNamesTheDiscussion() {
        assertEquals("Tous les messages avec Bob seront supprimés, pour vous uniquement.", clearText(DeviceKind.PERSON, "Bob"))
        assertEquals("Tous les messages avec Portable seront supprimés.", clearText(DeviceKind.LAPTOP, "Portable"))
        assertEquals("Tous les messages de Codes seront supprimés.", clearText(DeviceKind.SERVICE, "Codes"))
    }

    @Test
    fun onlyOneMessageGetsAReplyAndNeverAService() {
        assertTrue(canReply(listOf(fromBob), readOnly = false))
        assertTrue(canReply(listOf(betweenMyDevices), readOnly = false))
        assertFalse(canReply(listOf(fromBob, mine), readOnly = false))
        assertFalse(canReply(listOf(fromService), readOnly = true))
        assertFalse(canReply(emptyList(), readOnly = false))
    }

    @Test
    fun deletingForEveryoneNeedsOnlyMyMessagesToAPerson() {
        assertTrue(canDeleteForEveryone(listOf(mine), "user:u-bob"))
        assertTrue(canDeleteForEveryone(listOf(mine, fromMyLaptop), "user:u-bob"))
        assertFalse(canDeleteForEveryone(listOf(fromBob), "user:u-bob"))
        assertFalse(canDeleteForEveryone(listOf(mine, fromBob), "user:u-bob"))
        assertFalse(canDeleteForEveryone(listOf(fromService), "user:u-codes"))
        assertFalse(canDeleteForEveryone(listOf(betweenMyDevices), "d-laptop"))
        assertFalse(canDeleteForEveryone(emptyList(), "user:u-bob"))
    }

    @Test
    fun theTitleSaysWhatIsDeleted() {
        val photos = item("p", files = listOf(photo("a"), photo("b"), photo("c"), photo("d")))
        val mixed = item("x", files = listOf(photo("a"), document("b")))
        assertEquals("Supprimer ce message ?", deleteTitle(listOf(mine)))
        assertEquals("Supprimer 3 messages ?", deleteTitle(listOf(mine, fromBob, photos)))
        assertEquals("Supprimer cet envoi de 4 photos ?", deleteTitle(listOf(photos)))
        assertEquals("Supprimer cet envoi de 2 fichiers ?", deleteTitle(listOf(mixed)))
        assertEquals("Supprimer ce message ?", deleteTitle(listOf(item("p1", files = listOf(photo("a"))))))
        assertEquals("Supprimer ce message ?", deleteTitle(listOf(item("f1", file = document("a")))))
    }

    @Test
    fun aTextIsAlwaysForwardable() {
        assertTrue(forwards(mine))
        assertTrue(forwards(mine, fromBob, betweenMyDevices))
        assertFalse(forwards())
    }

    @Test
    fun aReceivedFileIsForwardableWhileItCanBeDownloadedOrRead() {
        val fresh = item("a", fromUser = "u-bob", files = listOf(photo("a")))
        val expired = item("b", fromUser = "u-bob", files = listOf(photo("b")), ageMs = FILE_TTL_MS)
        val saved = item("c", fromUser = "u-bob", files = listOf(photo("c", saved = "content://c")), ageMs = FILE_TTL_MS)
        assertTrue(forwards(fresh))
        assertFalse(forwards(expired))
        assertTrue(forwards(saved) { it == "content://c" })
        assertFalse(forwards(saved))
        assertFalse(forwards(fresh, expired))
        assertFalse(forwards(mine, expired))
    }

    @Test
    fun aSentFileIsForwardableOnlyIfItsOriginalCanBeRead() {
        val sent = item("a", outgoing = true, toUser = "u-bob", files = listOf(photo("a", saved = "content://a"), photo("b", saved = "content://b")))
        val lost = item("b", outgoing = true, toUser = "u-bob", files = listOf(photo("c")))
        assertTrue(forwards(sent) { true })
        assertFalse(forwards(sent) { it == "content://a" })
        assertFalse(forwards(lost) { true })
    }

    @Test
    fun aFileTheRelayNoLongerHasIsNotForwardable() {
        val fresh = item("a", fromUser = "u-bob", files = listOf(photo("b")))
        val gone = Transfer("a/b", "b.jpg", upload = false, done = 0, total = 1_000, error = Failure(ErrorKind.FILE_EXPIRED), msgId = "a")
        assertFalse(forwards(fresh, transfers = listOf(gone)))
        assertTrue(forwards(fresh, transfers = listOf(gone.copy(error = Failure(ErrorKind.INTERRUPTED)))))
    }
}
