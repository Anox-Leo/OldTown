package dev.oldtown.android

import android.net.Uri
import androidx.core.net.toUri
import dev.oldtown.android.files.FileTransfers
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.relay.Transfer
import dev.oldtown.core.ContentKind
import dev.oldtown.core.FileItem
import dev.oldtown.core.Received
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class KeptAccessTest {
    private val app get() = RuntimeEnvironment.getApplication()

    private val uri: Uri = "content://documents/1".toUri()

    private fun held() = app.contentResolver.persistedUriPermissions.map { it.uri }

    private fun sent(id: String) = Received(
        msgId = id,
        fromId = "d-me",
        fromName = "Moi",
        createdAtMs = 1,
        kind = ContentKind.FILE,
        body = "",
        file = null,
        to = listOf("d-laptop"),
        outgoing = true,
        pending = false,
        files = listOf(FileItem("b-$id", "a.pdf", "application/pdf", 1u, uri.toString())),
    )

    @After
    fun clean() {
        RelayHub.setHistory(emptyList())
        RelayHub.state.value.transfers.forEach { RelayHub.removeTransfer(it.id) }
    }

    @Test
    fun aDeletedMessageGivesItsAccessBackUnlessAnotherOneNeedsIt() {
        FileTransfers.keepAccess(app, listOf(uri))
        RelayHub.setHistory(listOf(sent("m2")))
        FileTransfers.releaseAccessOf(app, listOf(sent("m1")))
        assertEquals(listOf(uri), held())
        RelayHub.setHistory(emptyList())
        FileTransfers.releaseAccessOf(app, listOf(sent("m2")))
        assertEquals(emptyList<Uri>(), held())
    }

    @Test
    fun cancellingAFailedForwardKeepsTheOriginalOfMyMessage() = runBlocking {
        FileTransfers.keepAccess(app, listOf(uri))
        RelayHub.setHistory(listOf(sent("m1")))
        FileTransfers.abandonUpload(app, null, listOf(uri.toString()))
        assertEquals(listOf(uri), held())
    }

    @Test
    fun aTransferStillWaitingKeepsItsFile() = runBlocking {
        FileTransfers.keepAccess(app, listOf(uri))
        RelayHub.setTransfer(Transfer("t", "a.pdf", upload = true, done = 0, total = 1, uris = listOf(uri.toString())))
        FileTransfers.abandonUpload(app, null, listOf(uri.toString()))
        assertEquals(listOf(uri), held())
        RelayHub.removeTransfer("t")
        FileTransfers.abandonUpload(app, null, listOf(uri.toString()))
        assertEquals(emptyList<Uri>(), held())
    }
}
