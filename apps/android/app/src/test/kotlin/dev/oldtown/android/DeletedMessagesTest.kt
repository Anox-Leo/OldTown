package dev.oldtown.android

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import android.net.Uri
import androidx.core.net.toUri
import dev.oldtown.android.files.FileTransfers
import dev.oldtown.android.notify.Notifications
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.relay.RelayService
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.screens.Sample
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.quoteFromStrings
import dev.oldtown.core.FileSink
import dev.oldtown.core.OtException
import dev.oldtown.core.Quote
import dev.oldtown.core.StoreException
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class DeletedMessagesTest {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val manager = app.getSystemService(NotificationManager::class.java)
    private val client = FakeClient()
    private val quote = Quote("b5", Sample.BOB_PHONE, "Tu passes à quelle heure demain ?")

    @Before
    fun setUp() {
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        Notifications.createChannels(app)
        RelayHub.setHistory(Sample.history)
        RelayHub.attach(client)
    }

    @After
    fun tearDown() {
        RelayHub.detach()
        RelayHub.setHistory(emptyList())
        RelayHub.state.value.transfers.forEach { RelayHub.removeTransfer(it.id) }
    }

    private fun item(id: String) = Sample.history.first { it.msgId == id }

    private fun shown() = shadowOf(manager).allNotifications.size

    @Test
    fun aDeletionClearsOnlyItsNotifications() {
        Notifications.showMessage(app, item("b5"))
        Notifications.showMessage(app, item("m3"))
        assertEquals(3, shown())
        RelayHub.applyDeleted(app, listOf("b5"))
        assertEquals(2, shown())
        assertTrue(RelayHub.state.value.history.none { it.msgId == "b5" })
        RelayHub.applyDeleted(app, listOf("m3"))
        assertEquals("le résumé part avec le dernier", 0, shown())
    }

    @Test
    fun aDeletionGivesBackTheAccessToMyOriginals() {
        val uri: Uri = "content://documents/1".toUri()
        val mine = Sample.mosaics.history.first { it.msgId == "dm3" }
        FileTransfers.keepAccess(app, listOf(uri))
        RelayHub.setHistory(listOf(mine.copy(files = mine.files.map { it.copy(savedUri = uri.toString()) })))
        RelayHub.applyDeleted(app, listOf("dm3"))
        assertEquals(emptyList<Uri>(), app.contentResolver.persistedUriPermissions.map { it.uri })
    }

    @Test
    fun aDownloadOfADeletedMessageStopsWithoutComingBack() {
        val download = Transfer("b2", "photos-vacances.zip", upload = false, done = 0, total = 10, msgId = "b2")
        val written = mutableListOf<ULong>()
        var aborted = false
        val sink = FileTransfers.CancellableSink("b2", object : FileSink {
            override fun writeAt(offset: ULong, data: ByteArray) {
                written += offset
            }

            override fun finish() = "content://media/1"

            override fun abort() {
                aborted = true
            }
        })
        RelayHub.setTransfer(download)
        sink.writeAt(0u, ByteArray(1))
        RelayHub.applyDeleted(app, listOf("b2"))
        assertThrows(StoreException::class.java) { sink.writeAt(1u, ByteArray(1)) }
        assertThrows(StoreException::class.java) { sink.finish() }
        sink.abort()
        assertTrue(aborted)
        assertEquals(listOf<ULong>(0u), written)
        assertFalse(RelayHub.progress(download.copy(done = 5)))
        FileTransfers.failed(app, download, Failure(ErrorKind.SAVE_FAILED))
        assertNull(RelayHub.transfer("b2"))
        assertEquals(0, shown())
    }

    @Test
    fun aDeletionGoesOnWhenTheScreenIsLeft() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        client.gate = gate
        val screen = launch(Dispatchers.Default) { RelayHub.deleteMessages(app, listOf("b4"), Sample.BOB) }
        delay(100)
        screen.cancelAndJoin()
        assertEquals(emptyList<Any>(), client.deleted)
        gate.complete(Unit)
        withTimeout(5_000) { while (client.deleted.isEmpty()) delay(10) }
        assertEquals(listOf(listOf("b4") to Sample.BOB), client.deleted)
    }

    @Test
    fun aRefusedDeletionTellsItsCaller() {
        client.refusal = OtException.RecipientOutdated("aucun appareil à jour")
        assertThrows(OtException.RecipientOutdated::class.java) {
            runBlocking { RelayHub.deleteMessages(app, listOf("b4"), Sample.BOB) }
        }
        assertTrue(RelayHub.state.value.history.any { it.msgId == "b4" })
    }

    @Test
    fun nothingToDeleteAsksNothing() = runBlocking {
        RelayHub.deleteMessages(app, emptyList(), null)
        assertEquals(emptyList<Any>(), client.deleted)
    }

    @Test
    fun aReplyGoesToThePersonOrTheDevice() = runBlocking {
        RelayHub.send(app, "Vers 8 h", Sample.bobChannel, quote)
        RelayHub.send(app, "Fait", Sample.LAPTOP, quote)
        RelayHub.send(app, "Bonjour", Sample.bobChannel)
        assertEquals(
            listOf(
                FakeClient.Sent("Vers 8 h", emptyList(), Sample.BOB, quote),
                FakeClient.Sent("Fait", listOf(Sample.LAPTOP), null, quote),
                FakeClient.Sent("Bonjour", emptyList(), Sample.BOB, null),
            ),
            client.sent,
        )
    }

    private fun file(): Uri = Uri.fromFile(File.createTempFile("reponse", ".txt", app.cacheDir).apply { writeText("abc") })

    @Test
    fun aReplyWithFilesKeepsItsQuoteUntilItIsSent() = runBlocking {
        client.refusal = OtException.Interrupted("coupé")
        val uris = listOf(file())
        FileTransfers.sendPost(app, { client }, "Voilà", uris, Sample.bobChannel, "post:1", quote)
        assertEquals(quote, client.sent.single().reply)
        assertEquals(quote, RelayHub.transfer("post:1")?.reply)

        RelayHub.retryTransfer(app, "post:1")
        val again = generateSequence { shadowOf(app).nextStartedService }.last { it.action == RelayService.ACTION_SEND_POST }
        assertEquals(quote, quoteFromStrings(again.getStringArrayListExtra(RelayService.EXTRA_REPLY)))

        client.refusal = null
        FileTransfers.sendPost(app, { client }, "Voilà", uris, Sample.bobChannel, "post:1", quote)
        assertNull(RelayHub.transfer("post:1"))
        assertEquals(listOf(quote, quote), client.sent.map { it.reply })
    }

    @Test
    fun aFailedReplyForgetsTheTextOfADeletedOriginal() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        client.gate = gate
        client.refusal = OtException.Interrupted("coupé")
        val sending = launch(Dispatchers.Default) {
            FileTransfers.sendPost(app, { client }, "Voilà", listOf(file()), Sample.bobChannel, "post:1", quote)
        }
        withTimeout(5_000) { while (client.sent.isEmpty()) delay(10) }
        RelayHub.applyDeleted(app, listOf("b5"))
        gate.complete(Unit)
        sending.join()
        assertEquals(quote.copy(excerpt = ""), RelayHub.transfer("post:1")?.reply)
    }
}
