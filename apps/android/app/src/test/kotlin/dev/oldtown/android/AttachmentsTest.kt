package dev.oldtown.android

import dev.oldtown.android.ui.MAX_POST_FILES
import dev.oldtown.android.ui.PendingFile
import dev.oldtown.android.ui.PostProgress
import dev.oldtown.android.ui.addPending
import dev.oldtown.android.ui.formatLabel
import dev.oldtown.android.ui.pendingFromStrings
import dev.oldtown.android.ui.pendingToStrings
import dev.oldtown.android.ui.postLabel
import dev.oldtown.android.ui.removePending
import dev.oldtown.android.ui.togglePending
import org.junit.Assert.assertEquals
import org.junit.Test

class AttachmentsTest {
    private fun file(n: Int, mime: String = "image/jpeg", name: String = "IMG_$n.jpg") =
        PendingFile("content://media/$n", name, mime, 1_000L * n)

    @Test
    fun aFileAddedTwiceIsKeptOnceInItsFirstPlace() {
        val list = addPending(listOf(file(1), file(2)), listOf(file(2), file(3)))
        assertEquals(listOf(1, 2, 3).map { "content://media/$it" }, list.map { it.uri })
    }

    @Test
    fun aPostHoldsThirtyTwoFilesAtMost() {
        val list = addPending((1..30).map { file(it) }, (31..40).map { file(it) })
        assertEquals(MAX_POST_FILES, list.size)
        assertEquals("content://media/32", list.last().uri)
    }

    @Test
    fun theCrossRemovesAndTheGridTogglesTheSameFile() {
        val list = listOf(file(1), file(2), file(3))
        assertEquals(listOf(file(1), file(3)), removePending(list, "content://media/2"))
        assertEquals(listOf(file(1), file(3)), togglePending(list, file(2)))
        assertEquals(listOf(file(1), file(3), file(2)), togglePending(listOf(file(1), file(3)), file(2)))
    }

    @Test
    fun aDocumentShowsItsFormat() {
        assertEquals("PDF", formatLabel("Devis.pdf", "application/pdf"))
        assertEquals("DOC", formatLabel("Notice.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"))
        assertEquals("CSV", formatLabel("comptes.csv", "text/csv"))
        assertEquals("FICHIER", formatLabel("sauvegarde.tar.zstd1", "application/octet-stream"))
        assertEquals("FICHIER", formatLabel("LISEZMOI", "application/octet-stream"))
    }

    @Test
    fun aTransferIsNamedAfterWhatItCarries() {
        assertEquals("IMG_1.jpg", postLabel(listOf(file(1))))
        assertEquals("2 photos", postLabel(listOf(file(1), file(2))))
        assertEquals("2 vidéos", postLabel(listOf(file(1, "video/mp4"), file(2, "video/mp4"))))
        assertEquals("2 photos et vidéos", postLabel(listOf(file(1), file(2, "video/mp4"))))
        assertEquals("2 fichiers", postLabel(listOf(file(1), file(2, "application/pdf"))))
    }

    @Test
    fun pendingFilesSurviveTheRotation() {
        val list = listOf(file(1), file(2, "video/mp4", "Vidéo, été.mp4").copy(durationMs = 42_000))
        assertEquals(list, pendingFromStrings(pendingToStrings(list)))
    }

    @Test
    fun progressAddsTheFilesAlreadySent() {
        val p = PostProgress(listOf(100, 300, 100))
        assertEquals(500L, p.total)
        assertEquals(50L, p.update(50, 100))
        assertEquals(100L, p.update(100, 100))
        assertEquals(200L, p.update(100, 300))
        assertEquals(400L, p.update(300, 300))
        assertEquals(450L, p.update(50, 100))
        assertEquals(500L, p.update(100, 100))
    }
}
