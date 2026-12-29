package dev.oldtown.android

import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.relay.without
import dev.oldtown.android.ui.excerptOf
import dev.oldtown.android.ui.lineOf
import dev.oldtown.android.ui.liveQuote
import dev.oldtown.android.ui.quoteAuthor
import dev.oldtown.android.ui.quoteFromStrings
import dev.oldtown.android.ui.quoteOf
import dev.oldtown.android.ui.quoteText
import dev.oldtown.android.ui.quoteToStrings
import dev.oldtown.core.ContentKind
import dev.oldtown.core.FileItem
import dev.oldtown.core.Member
import dev.oldtown.core.PersonDevice
import dev.oldtown.core.PersonItem
import dev.oldtown.core.Quote
import dev.oldtown.core.Received
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ReplyTest {
    private fun message(
        id: String,
        body: String = "",
        from: String = "d-bob",
        outgoing: Boolean = false,
        file: FileItem? = null,
        files: List<FileItem> = emptyList(),
        reply: Quote? = null,
    ) = Received(
        msgId = id,
        fromId = from,
        fromName = "Nom de $from",
        createdAtMs = 1,
        kind = ContentKind.TEXT,
        body = body,
        file = file,
        to = emptyList(),
        outgoing = outgoing,
        pending = false,
        files = files,
        reply = reply,
    )

    private fun photo(n: Int) = FileItem("b$n", "IMG_$n.jpg", "image/jpeg", 10u, null)

    private val pdf = FileItem("b9", "Devis cuisine.pdf", "application/pdf", 10u, null)

    @Test
    fun theExcerptOfATextIsOnOneLine() {
        assertEquals("On part à 8 h ?", excerptOf(message("m", "On part à 8 h ?")))
        assertEquals("On part à 8 h ? Ou à 9 h", excerptOf(message("m", "  On part\nà 8 h ?\n\n\tOu à 9 h  ")))
    }

    @Test
    fun theExcerptStopsAt200Characters() {
        assertEquals("a".repeat(200), excerptOf(message("m", "a".repeat(200))))
        assertEquals("a".repeat(200), excerptOf(message("m", "a".repeat(201))))
        assertEquals("🎉".repeat(200), excerptOf(message("m", "🎉".repeat(201))))
    }

    @Test
    fun theExcerptOfFilesSaysWhatTheyAre() {
        assertEquals("Photo", excerptOf(message("m", files = listOf(photo(1)))))
        assertEquals("3 photos", excerptOf(message("m", files = listOf(photo(1), photo(2), photo(3)))))
        assertEquals("Devis cuisine.pdf", excerptOf(message("m", files = listOf(pdf))))
        assertEquals("2 fichiers", excerptOf(message("m", files = listOf(photo(1), pdf))))
        assertEquals("Samedi au lac", excerptOf(message("m", "Samedi\nau lac", files = listOf(photo(1), photo(2)))))
        assertEquals("Photo", excerptOf(message("m", "IMG_1.jpg", file = photo(1))))
        assertEquals("Devis cuisine.pdf", excerptOf(message("m", "Devis cuisine.pdf", file = pdf)))
    }

    @Test
    fun aQuoteNamesTheMessageAndTheDeviceThatSentIt() {
        assertEquals(Quote("m1", "d-bob", "Salut"), quoteOf(message("m1", "Salut")))
    }

    private fun device(id: String) = PersonDevice(id, id, "phone", reachable = true, default = true, upToDate = true, online = true)

    private fun person(id: String, name: String, vararg devices: String) =
        PersonItem(id, name, isAdmin = false, isService = false, muted = false, devices = devices.map(::device))

    private val people = listOf(person("u-alice", "Alice", "d-phone", "d-laptop"), person("u-bob", "Bob", "d-bob"))
    private val members = listOf(
        Member("d-phone", "Téléphone", "", "", 1u, isSelf = true),
        Member("d-laptop", "Portable", "", "", 1u, isSelf = false),
    )

    private fun author(from: String, channel: String, items: List<Received> = emptyList()) =
        quoteAuthor(Quote("m1", from, "x"), channel, items, "d-phone", people, members)

    @Test
    fun withAPersonAnyOfMyDevicesIsMe() {
        assertEquals("Vous", author("d-phone", "user:u-bob"))
        assertEquals("Vous", author("d-laptop", "user:u-bob"))
        assertEquals("Bob", author("d-bob", "user:u-bob"))
        assertEquals("Bob", author("d-ancien", "user:u-bob"))
    }

    @Test
    fun betweenMyDevicesOnlyThisOneIsMe() {
        assertEquals("Vous", author("d-phone", "d-laptop"))
        assertEquals("Portable", author("d-laptop", "d-laptop"))
        assertEquals("Appareil retiré", author("d-ancien", "d-ancien"))
    }

    @Test
    fun theOriginalDecidesWhoWroteIt() {
        val mine = message("m1", "x", from = "d-ancien", outgoing = true).copy(toUser = "u-bob")
        assertEquals("Vous", author("d-bob", "user:u-bob", listOf(mine)))
        assertEquals("Bob", author("d-phone", "user:u-bob", listOf(message("m1", "x").copy(fromUser = "u-bob"))))
    }

    @Test
    fun theOriginalIsShownWhileItIsThere() {
        val quote = Quote("m1", "d-bob", "ce que dit la réponse")
        assertEquals("ce que dit l'original", quoteText(quote, listOf(message("m1", "ce que dit\nl'original"))))
        assertEquals("ce que dit la réponse", quoteText(quote, listOf(message("m2", "autre"))))
        assertEquals("Message supprimé", quoteText(quote.copy(excerpt = ""), emptyList()))
        assertEquals("Message supprimé", quoteText(quote.copy(excerpt = " \n"), emptyList()))
    }

    @Test
    fun aReplyBeingWrittenFallsWithItsOriginal() {
        val quote = Quote("m1", "d-bob", "x")
        assertEquals(quote, liveQuote(quote, listOf(message("m1", "x")), loaded = true))
        assertNull(liveQuote(quote, listOf(message("m2", "x")), loaded = true))
        assertEquals(quote, liveQuote(quote, emptyList(), loaded = false))
        assertNull(liveQuote(null, listOf(message("m1", "x")), loaded = true))
    }

    @Test
    fun aQuoteIsKeptAsStrings() {
        val quote = Quote("m1", "d-bob", "deux\nlignes")
        assertEquals(quote, quoteFromStrings(quoteToStrings(quote)))
        assertNull(quoteFromStrings(null))
        assertNull(quoteFromStrings(emptyList()))
    }

    @Test
    fun theLineOfAMessageCountsUploadsAndDays() {
        val items = listOf(message("m4"), message("m3"), message("m2"), message("m1"))
        assertEquals(0, lineOf("m4", items, setOf(1, 3), uploads = 0))
        assertEquals(1, lineOf("m3", items, setOf(1, 3), uploads = 0))
        assertEquals(3, lineOf("m2", items, setOf(1, 3), uploads = 0))
        assertEquals(6, lineOf("m1", items, setOf(1, 3), uploads = 2))
        assertNull(lineOf("m0", items, setOf(1, 3), uploads = 0))
    }

    @Test
    fun aDeletedMessageLeavesTheHistoryAndTheRepliesThatQuotedIt() {
        val toGone = Quote("m1", "d-bob", "secret")
        val toKept = Quote("m2", "d-bob", "reste")
        val hub = HubState(
            history = listOf(message("m4", "b", reply = toKept), message("m3", "a", reply = toGone), message("m2"), message("m1")),
        )
        val left = hub.without(setOf("m1", "inconnu"))
        assertEquals(listOf("m4", "m3", "m2"), left.history.map { it.msgId })
        assertEquals(listOf(toKept, toGone.copy(excerpt = ""), null), left.history.map { it.reply })
    }

    @Test
    fun aDeletedMessageTakesItsDownloadsButNoUpload() {
        val gone = Quote("m1", "d-bob", "secret")
        val hub = HubState(
            transfers = listOf(
                Transfer("m1/b1", "a", upload = false, done = 0, total = 1, msgId = "m1"),
                Transfer("m2/b1", "a", upload = false, done = 0, total = 1, msgId = "m2"),
                Transfer("forward:1", "a", upload = true, done = 0, total = 1, msgId = "m1"),
                Transfer("post:1", "a", upload = true, done = 0, total = 1, reply = gone),
            ),
        )
        val left = hub.without(setOf("m1")).transfers
        assertEquals(listOf("m2/b1", "forward:1", "post:1"), left.map { it.id })
        assertEquals(gone.copy(excerpt = ""), left.last().reply)
    }
}
