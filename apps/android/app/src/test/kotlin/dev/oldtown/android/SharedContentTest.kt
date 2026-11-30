package dev.oldtown.android

import android.content.Intent
import dev.oldtown.android.share.SharedContent
import dev.oldtown.android.share.Shortcuts
import dev.oldtown.android.share.postBatches
import dev.oldtown.android.share.readShare
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SharedContentTest {
    @Test
    fun textIsAccepted() {
        assertEquals(
            SharedContent.Text("https://example.org"),
            readShare(Intent.ACTION_SEND, "text/plain", "https://example.org"),
        )
    }

    @Test
    fun filesAreAccepted() {
        val photo = "content://media/external/images/media/42"
        assertEquals(SharedContent.Files(listOf(photo)), readShare(Intent.ACTION_SEND, "image/png", null, listOf(photo)))
        val two = listOf(photo, "content://com.android.providers.downloads.documents/document/7")
        assertEquals(SharedContent.Files(two), readShare(Intent.ACTION_SEND_MULTIPLE, "*/*", null, two))
        assertEquals(SharedContent.Files(listOf(photo), "x"), readShare(Intent.ACTION_SEND, "text/plain", " x ", listOf(photo)))
        assertEquals(SharedContent.Files(two), readShare(Intent.ACTION_SEND_MULTIPLE, "image/*", "  ", two))
    }

    @Test
    fun onlyContentUrisAreSent() {
        val own = "file:///data/data/dev.oldtown.android/no_backup/device.key"
        assertEquals(SharedContent.Empty, readShare(Intent.ACTION_SEND, "application/octet-stream", null, listOf(own)))
        assertEquals(
            SharedContent.Files(listOf("content://a/1")),
            readShare(Intent.ACTION_SEND_MULTIPLE, "*/*", null, listOf(own, "content://a/1")),
        )
        assertEquals(SharedContent.Empty, readShare(Intent.ACTION_SEND, "image/png", null))
    }

    @Test
    fun emptyOrForeignIntents() {
        assertEquals(SharedContent.Empty, readShare(Intent.ACTION_SEND, "text/plain", "  "))
        assertEquals(SharedContent.Empty, readShare(Intent.ACTION_VIEW, "text/plain", "x"))
    }

    @Test
    fun shortcutIds() {
        assertEquals("dev_01ABC", Shortcuts.targetOf(Shortcuts.idOf("dev_01ABC")))
        assertEquals("user:usr_bob", Shortcuts.targetOf(Shortcuts.idOf("user:usr_bob")))
        assertEquals("", Shortcuts.targetOf(Shortcuts.idOf("")))
        assertNull(Shortcuts.targetOf("autre"))
        assertNull(Shortcuts.targetOf(null))
    }

    @Test
    fun aSharedSelectionLeavesAsOnePostTheTextWithTheFirstOne() {
        val uris = (1..70).map { "content://media/$it" }
        val batches = postBatches(uris, "Les photos de dimanche")
        assertEquals(listOf(32, 32, 6), batches.map { it.second.size })
        assertEquals(listOf("Les photos de dimanche", "", ""), batches.map { it.first })
        assertEquals(uris, batches.flatMap { it.second })
        assertEquals(listOf("" to listOf("content://media/1")), postBatches(listOf("content://media/1"), null))
    }
}
