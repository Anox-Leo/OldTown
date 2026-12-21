package dev.oldtown.android

import dev.oldtown.android.files.FILE_TTL_MS
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.FileIcon
import dev.oldtown.android.ui.FileState
import dev.oldtown.android.ui.autoDownloads
import dev.oldtown.android.ui.blobTransferId
import dev.oldtown.android.ui.canDownload
import dev.oldtown.android.ui.downloadAllEnabled
import dev.oldtown.android.ui.fileIcon
import dev.oldtown.android.ui.fileMeta
import dev.oldtown.android.ui.fileState
import dev.oldtown.android.ui.filesOf
import dev.oldtown.android.ui.offersDownloadAll
import dev.oldtown.android.ui.postLayout
import dev.oldtown.android.ui.showsPreview
import dev.oldtown.android.ui.toDownload
import dev.oldtown.android.ui.viewerPhotos
import dev.oldtown.android.ui.viewsOf
import dev.oldtown.core.ContentKind
import dev.oldtown.core.FileItem
import dev.oldtown.core.Received
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PostRulesTest {
    private val now = 10L * FILE_TTL_MS

    private fun file(id: String, mime: String = "image/jpeg", size: ULong = 1_000u, saved: String? = null) =
        FileItem(blobId = id, name = "$id.bin", mime = mime, size = size, savedUri = saved)

    private fun post(files: List<FileItem>, outgoing: Boolean = false, ageMs: Long = 0, file: FileItem? = null) = Received(
        msgId = "m1",
        fromId = "d-bob",
        fromName = "Téléphone",
        createdAtMs = now - ageMs,
        kind = ContentKind.FILE,
        body = "",
        file = file,
        to = emptyList(),
        outgoing = outgoing,
        pending = false,
        fromUser = "u-bob",
        toUser = null,
        toDevice = null,
        files = files,
    )

    @Test
    fun photosAndVideosFillTheMosaicAndTheRestIsCounted() {
        val files = listOf(file("p1"), file("doc", "application/pdf"), file("v1", "video/mp4")) + (2..6).map { file("p$it") }
        val layout = postLayout(files)
        assertEquals(listOf("p1", "v1", "p2", "p3"), layout.tiles.map { it.blobId })
        assertEquals(3, layout.more)
        assertEquals(listOf("doc"), layout.documents.map { it.blobId })
    }

    @Test
    fun fewerThanFourHaveNoCounter() {
        assertEquals(0, postLayout(listOf(file("a"), file("b"))).more)
        assertEquals(0, postLayout(listOf(file("zip", "application/zip"))).tiles.size)
    }

    @Test
    fun aSingleFileMessageIsShownLikeAPost() {
        val single = file("f", "application/zip")
        assertEquals(listOf(single), filesOf(post(emptyList(), file = single)))
    }

    @Test
    fun aFileIsSentSavedAvailableOrExpired() {
        assertEquals(FileState.SENT, fileState(file("a"), outgoing = true, createdAtMs = 0, nowMs = now))
        assertEquals(FileState.SAVED, fileState(file("a", saved = "content://x"), false, 0, now))
        assertEquals(FileState.EXPIRED, fileState(file("a"), false, now - FILE_TTL_MS, now))
        assertEquals(FileState.AVAILABLE, fileState(file("a"), false, now - FILE_TTL_MS + 1, now))
    }

    @Test
    fun downloadAllTakesWhatIsLeftAndNeedsTwoFiles() {
        val item = post(listOf(file("a", saved = "content://a"), file("b"), file("c")))
        assertEquals(listOf("b", "c"), toDownload(item, now).map { it.blobId })
        assertTrue(offersDownloadAll(item, now))
        assertFalse(offersDownloadAll(post(listOf(file("a", saved = "content://a"), file("b"))), now))
        assertFalse(offersDownloadAll(post(listOf(file("a"), file("b")), outgoing = true), now))
        assertFalse(offersDownloadAll(post(listOf(file("a"), file("b")), ageMs = FILE_TTL_MS), now))
    }

    @Test
    fun onlyThePrimaryDownloadsSmallFilesOnArrival() {
        val item = post(listOf(file("small"), file("big", size = 30_000_000u), file("done", saved = "content://d")))
        assertEquals(listOf("small"), autoDownloads(item, unmetered = true, alerted = true).map { it.blobId })
        assertEquals(emptyList<FileItem>(), autoDownloads(item, unmetered = true, alerted = false))
        assertEquals(emptyList<FileItem>(), autoDownloads(item, unmetered = false, alerted = true))
    }

    @Test
    fun theViewerScrollsThroughThePhotosOnly() {
        val files = listOf(file("p1"), file("v1", "video/mp4"), file("p2"), file("doc", "application/pdf"))
        assertEquals(listOf("p1", "p2"), viewerPhotos(files).map { it.blobId })
    }

    @Test
    fun eachTypeHasItsPictogram() {
        assertEquals(FileIcon.TEXT, fileIcon("application/pdf"))
        assertEquals(FileIcon.TEXT, fileIcon("text/plain"))
        assertEquals(FileIcon.FILE, fileIcon("application/zip"))
        assertEquals(FileIcon.VIDEO, fileIcon("video/mp4"))
        assertEquals(FileIcon.IMAGE, fileIcon("image/png"))
    }

    @Test
    fun aPdfSaysItsFormatAndOtherFilesTheirSize() {
        assertEquals("PDF · 184,0 Ko", fileMeta(file("d", "application/pdf", 188_416u)))
        assertEquals("12,4 Mo", fileMeta(file("z", "application/zip", 13_002_342u)))
    }

    @Test
    fun aBlobTransferIsNamedAfterTheMessageAndTheBlob() {
        assertEquals("m1/b1", blobTransferId("m1", "b1"))
    }

    @Test
    fun anExpiredFileShowsNoPreview() {
        assertEquals(listOf(true, true, true, false), FileState.entries.map(::showsPreview))
        val expired = viewsOf(post(listOf(file("a"), file("b", saved = "content://b")), ageMs = FILE_TTL_MS), emptyList(), now)
        assertEquals(listOf(false, true), expired.map { showsPreview(it.state) })
        val gone = Transfer("m1/a", "a.bin", upload = false, done = 0, total = 1_000, error = Failure(ErrorKind.FILE_EXPIRED), msgId = "m1")
        assertFalse(showsPreview(viewsOf(post(listOf(file("a"))), listOf(gone), now).single().state))
        assertTrue(showsPreview(viewsOf(post(listOf(file("a")), outgoing = true, ageMs = FILE_TTL_MS), emptyList(), now).single().state))
    }

    @Test
    fun aFileBeingDownloadedCannotBeDownloadedAgain() {
        val item = post(listOf(file("a"), file("b"), file("c")))
        val running = Transfer("m1/a", "a.bin", upload = false, done = 10, total = 1_000, msgId = "m1", blobIds = listOf("a"))
        val queued = Transfer("m1/b", "b.bin", upload = false, done = 0, total = 1_000, msgId = "m1", blobIds = listOf("b"))
        val views = viewsOf(item, listOf(running, queued), now)
        assertEquals(listOf(false, false, true), views.map(::canDownload))
        assertFalse(downloadAllEnabled(views))
        assertTrue(downloadAllEnabled(viewsOf(item, emptyList(), now)))
    }

    @Test
    fun aFailedDownloadWaitsForRetryOrCancel() {
        val item = post(listOf(file("a"), file("b")))
        val failed = Transfer(
            "m1/a",
            "a.bin",
            upload = false,
            done = 0,
            total = 1_000,
            error = Failure(ErrorKind.INTERRUPTED),
            msgId = "m1",
            blobIds = listOf("a"),
        )
        val views = viewsOf(item, listOf(failed), now)
        assertEquals(listOf(false, true), views.map(::canDownload))
        assertTrue(downloadAllEnabled(views))
    }
}
