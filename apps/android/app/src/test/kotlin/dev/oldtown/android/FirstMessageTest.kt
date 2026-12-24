package dev.oldtown.android

import dev.oldtown.android.relay.Delivery
import dev.oldtown.android.relay.FirstMessage
import dev.oldtown.android.relay.FirstMessageBox
import dev.oldtown.android.relay.Sending
import dev.oldtown.android.relay.reachableAdmin
import dev.oldtown.android.relay.refusedSending
import dev.oldtown.android.screens.Sample
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.core.SecretStore
import dev.oldtown.core.StoreException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FirstMessageTest {
    private class MemoryStore : SecretStore {
        val kept = mutableMapOf<String, ByteArray>()
        var refusesToErase = false

        override fun get(name: String): ByteArray? = kept[name]

        override fun put(name: String, value: ByteArray) {
            kept[name] = value
        }

        override fun delete(name: String) {
            if (refusesToErase) throw StoreException.Failed("arrêt")
            kept.remove(name)
        }
    }

    private val store = MemoryStore()
    private var shown: FirstMessage? = null
    private val box = FirstMessageBox(store) { shown = it }
    private val sent = mutableListOf<Pair<String, String>>()

    private suspend fun FirstMessageBox.attempt(result: Sending = Sending.SENT, fallback: String? = null) =
        deliver({ fallback }) { text, to ->
            sent += text to to
            result
        }

    @Test
    fun theRecordKeepsLinesAndTarget() {
        for (message in listOf(FirstMessage("Bonjour\nme voilà\n"), FirstMessage("", "u-alice"), FirstMessage("é\n", "u-alice"))) {
            assertEquals(message, FirstMessage.decode(message.encode()))
        }
    }

    @Test
    fun nothingLeavesBeforeTheArrival() = runBlocking {
        box.keep("Bonjour")
        assertEquals("Bonjour", shown?.text)
        assertEquals(Delivery.WAITING, box.attempt())
        assertTrue(sent.isEmpty())
    }

    @Test
    fun theMessageGoesToTheVerifiedPersonThenDisappears() = runBlocking {
        box.keep("Bonjour")
        assertEquals(Delivery.WAITING, box.arrived("u-alice"))
        assertEquals(Delivery.SENT, box.attempt(fallback = "u-autre"))
        assertEquals(listOf("Bonjour" to "u-alice"), sent)
        assertNull(shown)
        assertTrue(store.kept.isEmpty())
        assertEquals(Delivery.NOTHING, box.attempt())
    }

    @Test
    fun anOutageKeepsTheMessageForTheNextConnection() = runBlocking {
        box.keep("Bonjour")
        box.arrived("u-alice")
        assertEquals(Delivery.WAITING, box.attempt(Sending.LATER))
        assertEquals(Delivery.SENT, FirstMessageBox(store).attempt())
        assertEquals(2, sent.size)
    }

    @Test
    fun aRefusalLosesTheMessage() = runBlocking {
        box.keep("Bonjour")
        box.arrived("u-alice")
        assertEquals(Delivery.LOST, box.attempt(Sending.REFUSED))
        assertTrue(store.kept.isEmpty())
    }

    @Test
    fun withoutAPersonToWriteToTheMessageIsLost() = runBlocking {
        box.keep("Bonjour")
        assertEquals(Delivery.LOST, box.arrived(null))
        assertNull(shown)
        assertTrue(store.kept.isEmpty())
        assertEquals(Delivery.NOTHING, box.arrived(null))
    }

    @Test
    fun aStopBetweenSendingAndErasingSendsAgain() = runBlocking {
        box.keep("Bonjour")
        box.arrived("u-alice")
        store.refusesToErase = true
        assertTrue(runCatching { box.attempt() }.exceptionOrNull() is StoreException)
        store.refusesToErase = false
        assertEquals(Delivery.SENT, FirstMessageBox(store).attempt())
        assertEquals(listOf("Bonjour" to "u-alice", "Bonjour" to "u-alice"), sent)
    }

    @Test
    fun aStopBeforeTheTargetWasWrittenFindsTheAdminAgain() = runBlocking {
        box.keep("Bonjour")
        val restarted = FirstMessageBox(store)
        assertEquals(Delivery.WAITING, restarted.attempt(Sending.LATER, fallback = "u-alice"))
        assertEquals("u-alice", restarted.read()?.to)
    }

    @Test
    fun aMessageCanBeTakenBackWhileItWaits() = runBlocking {
        box.keep("Bonjour")
        assertEquals("Bonjour", box.withdraw())
        assertNull(box.withdraw())
        box.keep("Bonsoir")
        box.arrived("u-alice")
        box.attempt()
        assertEquals(listOf("Bonsoir" to "u-alice"), sent)
    }

    @Test
    fun aMessageBeingSentIsNotTakenBack() = runBlocking {
        box.keep("Bonjour")
        box.arrived("u-alice")
        val answer = CompletableDeferred<Unit>()
        val delivery = async { box.deliver({ null }) { _, _ -> answer.await(); Sending.SENT } }
        yield()
        val withdrawn = async { box.withdraw() }
        yield()
        assertFalse(withdrawn.isCompleted)
        answer.complete(Unit)
        assertEquals(Delivery.SENT, delivery.await())
        assertNull(withdrawn.await())
    }

    @Test
    fun forgettingTheDeviceErasesTheMessage() = runBlocking {
        box.keep("Bonjour")
        box.clear()
        assertTrue(store.kept.isEmpty())
        assertNull(shown)
    }

    @Test
    fun onlyPassingErrorsKeepTheMessage() {
        for (kind in listOf(ErrorKind.OFFLINE, ErrorKind.BUSY, ErrorKind.UNAVAILABLE)) assertEquals(Sending.LATER, refusedSending(kind))
        for (kind in listOf(ErrorKind.NOT_LINKED, ErrorKind.UNKNOWN_PERSON, ErrorKind.RECIPIENT_OUTDATED, ErrorKind.QUOTA)) {
            assertEquals(Sending.REFUSED, refusedSending(kind))
        }
    }

    @Test
    fun anAdminWithoutDevicesCannotBeWrittenTo() {
        val alice = Sample.people.first()
        val bob = Sample.people[1]
        assertNull(reachableAdmin(listOf(alice, bob), alice.userId))
        assertEquals(bob.userId, reachableAdmin(listOf(alice, bob.copy(isAdmin = true)), alice.userId))
        assertNull(reachableAdmin(listOf(alice, bob.copy(isAdmin = true, devices = emptyList())), alice.userId))
        assertNull(reachableAdmin(listOf(alice.copy(isAdmin = true)), alice.userId))
    }
}
