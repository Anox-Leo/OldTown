package dev.oldtown.android

import dev.oldtown.android.files.DRAFT_ACCESS_MS
import dev.oldtown.android.files.ForwardItem
import dev.oldtown.android.files.ForwardPort
import dev.oldtown.android.files.HeldAccess
import dev.oldtown.android.files.LocalCopy
import dev.oldtown.android.files.TransferClaims
import dev.oldtown.android.files.accessToRelease
import dev.oldtown.android.files.fetchOnce
import dev.oldtown.android.files.forwardFromString
import dev.oldtown.android.files.forwardOrder
import dev.oldtown.android.files.forwardParts
import dev.oldtown.android.files.forwardPlan
import dev.oldtown.android.files.forwardToString
import dev.oldtown.android.files.forwardedText
import dev.oldtown.android.files.originalsOf
import dev.oldtown.android.files.runForward
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.screens.Sample
import dev.oldtown.android.ui.DeviceKind
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.Screen
import dev.oldtown.android.ui.forwardTargets
import dev.oldtown.android.ui.screenFromStrings
import dev.oldtown.android.ui.screenToStrings
import dev.oldtown.android.ui.shareTargets
import dev.oldtown.core.ContentKind
import dev.oldtown.core.FileItem
import dev.oldtown.core.Received
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val ALICE = "user:u-alice"
private const val LAPTOP = "d-laptop"

class ForwardingTest {
    private fun file(id: String, saved: String? = null) = FileItem(id, "$id.jpg", "image/jpeg", 10u, saved)

    private fun item(id: String, at: Long, body: String = "", files: List<FileItem> = emptyList(), outgoing: Boolean = false) = Received(
        msgId = id,
        fromId = "d-bob",
        fromName = "Bob",
        createdAtMs = at,
        kind = if (files.isEmpty()) ContentKind.TEXT else ContentKind.FILE,
        body = body,
        file = null,
        to = emptyList(),
        outgoing = outgoing,
        pending = false,
        files = files,
    )

    private class Port(
        val broken: Set<String> = emptySet(),
        val refused: Set<String> = emptySet(),
        val onSend: suspend (Transfer) -> Unit = {},
    ) : ForwardPort {
        val log = mutableListOf<String>()
        val queued = mutableListOf<String>()
        val failures = mutableListOf<Pair<Transfer, ErrorKind>>()

        override fun queued(transfer: Transfer) {
            queued += "${transfer.channel} ${transfer.name}"
        }

        override suspend fun copy(msgId: String, blobId: String): LocalCopy {
            log += "copy $blobId"
            return if (blobId in broken) LocalCopy.Missing(Failure(ErrorKind.FILE_EXPIRED)) else LocalCopy.Ready("content://$blobId")
        }

        override suspend fun sendText(transfer: Transfer, text: String) {
            onSend(transfer)
            log += "${transfer.channel} text $text"
            if (text in refused) failed(transfer, Failure(ErrorKind.OFFLINE))
        }

        override suspend fun sendFiles(transfer: Transfer, uris: List<String>) {
            onSend(transfer)
            log += "${transfer.channel} files ${uris.joinToString(",")} ${transfer.text.orEmpty()}".trim()
        }

        override fun failed(transfer: Transfer, failure: Failure) {
            failures += transfer to failure.kind
        }
    }

    private val history = listOf(
        item("m3", 30, "après"),
        item("m2", 20, "Les photos", listOf(file("a"), file("b"))),
        item("m1", 10, "avant"),
    )

    private fun plan(vararg ids: String, channels: List<String> = listOf(ALICE, LAPTOP), note: String = "") =
        forwardPlan(forwardParts(ids.map { ForwardItem(it) }, history), channels, note)

    @Test
    fun peopleComeBeforeMyDevicesEachInTheShareOrder() {
        val hub = Sample.hub
        val members = hub.group!!.members
        val share = shareTargets(members, hub.history, Sample.PHONE, hub.people)
        val targets = forwardTargets(members, hub.history, Sample.PHONE, hub.people)
        assertEquals(share.filter { it.kind == DeviceKind.PERSON } + share.filter { it.kind != DeviceKind.PERSON }, targets)
        assertEquals("Bob Martin", targets.first().name)
        assertEquals(listOf("Portable", "Bureau", "Tablette"), targets.takeLast(3).map { it.name })
        assertFalse(targets.any { it.name in setOf("Codes", "Bilan", "Terminal", "Alice") })
    }

    @Test
    fun messagesLeaveFromTheOldestToTheNewest() {
        assertEquals(listOf("m1", "m2", "m3"), forwardOrder(history).map { it.msgId })
        assertEquals(listOf("a", "b"), forwardOrder(listOf(item("b", 5), item("a", 5))).map { it.msgId })
        assertEquals(emptyList<Received>(), forwardOrder(emptyList()))
    }

    @Test
    fun aSinglePhotoLeavesWithoutTheTextOfItsMessage() {
        val part = forwardParts(listOf(ForwardItem("m2", listOf("b"))), history).single()
        assertEquals(listOf("b"), part.blobIds)
        assertNull(part.text)
        assertEquals("b.jpg", part.name)
        assertEquals("Les photos", forwardParts(listOf(ForwardItem("m2")), history).single().text)
    }

    @Test
    fun aLoneFileDoesNotSendItsNameAsText() {
        val old = item("m9", 1, "a.jpg").copy(file = file("a"))
        val part = forwardParts(listOf(ForwardItem("m9")), listOf(old)).single()
        assertNull(part.text)
        assertEquals(listOf("a"), part.blobIds)
    }

    @Test
    fun myOwnFilesLeaveFromTheirOriginals() {
        val mine = item("m9", 1, files = listOf(file("a", "content://a"), file("b", "content://b")), outgoing = true)
        assertEquals(listOf("content://a", "content://b"), forwardParts(listOf(ForwardItem("m9")), listOf(mine)).single().uris)
        val received = mine.copy(outgoing = false)
        assertEquals(emptyList<String>(), forwardParts(listOf(ForwardItem("m9")), listOf(received)).single().uris)
    }

    @Test
    fun recipientsAreServedOneAfterTheOtherAndFilesFetchedOnce() = runBlocking {
        val port = Port()
        runForward(plan("m3", "m2", "m1", note = " Regarde "), port)
        assertEquals(
            listOf(
                "$ALICE text avant",
                "copy a",
                "copy b",
                "$ALICE files content://a,content://b Les photos",
                "$ALICE text après",
                "$ALICE text Regarde",
                "$LAPTOP text avant",
                "$LAPTOP files content://a,content://b Les photos",
                "$LAPTOP text après",
                "$LAPTOP text Regarde",
            ),
            port.log,
        )
        assertEquals(listOf("$ALICE 2 photos", "$LAPTOP 2 photos"), port.queued)
        assertTrue(port.failures.isEmpty())
    }

    @Test
    fun aMessageThatFailsIsShownForEachRecipientAndTheOthersLeave() = runBlocking {
        val port = Port(broken = setOf("b"))
        runForward(plan("m1", "m2", "m3"), port)
        assertEquals(1, port.log.count { it == "copy b" })
        assertEquals(
            listOf("$ALICE text avant", "$ALICE text après", "$LAPTOP text avant", "$LAPTOP text après"),
            port.log.filter { !it.startsWith("copy") },
        )
        assertEquals(listOf(ALICE, LAPTOP), port.failures.map { it.first.channel })
        assertTrue(port.failures.all { it.second == ErrorKind.FILE_EXPIRED && it.first.blobIds == listOf("a", "b") })
    }

    @Test
    fun aRefusedTextDoesNotStopTheRest() = runBlocking {
        val port = Port(refused = setOf("avant"))
        runForward(plan("m1", "m3", channels = listOf(ALICE)), port)
        assertEquals(listOf("$ALICE text avant", "$ALICE text après"), port.log)
        assertEquals(listOf("avant" to ErrorKind.OFFLINE), port.failures.map { it.first.text to it.second })
    }

    @Test
    fun aMessageGoneFromTheHistoryIsReported() = runBlocking {
        val port = Port()
        runForward(plan("m0", "m1", channels = listOf(ALICE)), port)
        assertEquals(listOf("$ALICE text avant"), port.log)
        assertEquals(listOf("m0" to ErrorKind.FILE_UNREADABLE), port.failures.map { it.first.msgId to it.second })
    }

    @Test
    fun anInterruptedForwardReportsWhatDidNotLeave() = runBlocking {
        val reached = CompletableDeferred<Unit>()
        val port = Port(onSend = {
            reached.complete(Unit)
            CompletableDeferred<Unit>().await()
        })
        val job = launch { runForward(plan("m1", "m3"), port) }
        reached.await()
        job.cancelAndJoin()
        assertEquals(listOf("après", "avant", "après"), port.failures.map { it.first.text })
        assertTrue(port.failures.all { it.second == ErrorKind.INTERRUPTED })
    }

    @Test
    fun aDownloadAlreadyRunningIsAwaitedNotRepeated() = runBlocking {
        val claims = TransferClaims()
        var saved: String? = null
        var fetched = 0
        claims.claim(listOf("m2/a"))
        val copy = async(start = CoroutineStart.UNDISPATCHED) {
            fetchOnce(claims, "m2/a", { saved }, { null }) {
                fetched++
                null
            }
        }
        yield()
        assertFalse(copy.isCompleted)
        saved = "content://a"
        claims.release("m2/a")
        assertEquals(LocalCopy.Ready("content://a"), copy.await())
        assertEquals(0, fetched)
    }

    @Test
    fun theFailureOfARunningDownloadIsTheAnswer() = runBlocking {
        val claims = TransferClaims()
        val offline = Failure(ErrorKind.OFFLINE)
        claims.claim(listOf("m2/a"))
        val copy = async(start = CoroutineStart.UNDISPATCHED) { fetchOnce(claims, "m2/a", { null }, { offline }) { null } }
        claims.release("m2/a")
        assertEquals(LocalCopy.Missing(offline), copy.await())
    }

    @Test
    fun aDroppedDownloadIsTakenOverAndTheClaimGivenBack() = runBlocking {
        val claims = TransferClaims()
        var saved: String? = null
        claims.claim(listOf("m2/a"))
        val copy = async(start = CoroutineStart.UNDISPATCHED) {
            fetchOnce(claims, "m2/a", { saved }, { null }) {
                assertTrue(claims.isActive("m2/a"))
                saved = "content://a"
                null
            }
        }
        claims.release("m2/a")
        assertEquals(LocalCopy.Ready("content://a"), copy.await())
        assertFalse(claims.isActive("m2/a"))
    }

    @Test
    fun theSameSourceNeverLeavesTwiceAtOnce() = runBlocking {
        val sources = TransferClaims()
        val gate = CompletableDeferred<Unit>()
        val log = mutableListOf<String>()
        val first = launch(start = CoroutineStart.UNDISPATCHED) {
            sources.holding(listOf("a", "b")) {
                gate.await()
                log += "first"
            }
        }
        val second = launch(start = CoroutineStart.UNDISPATCHED) { sources.holding(listOf("b", "c")) { log += "second" } }
        val other = launch(start = CoroutineStart.UNDISPATCHED) { sources.holding(listOf("d")) { log += "other" } }
        other.join()
        gate.complete(Unit)
        first.join()
        second.join()
        assertEquals(listOf("other", "first", "second"), log)
        assertTrue(listOf("a", "b", "c", "d").none(sources::isActive))
    }

    @Test
    fun onlyMyOwnOriginalsAreKept() {
        val mine = item("m1", 1, files = listOf(file("a", "content://a"), file("b")), outgoing = true)
        val received = item("m2", 2, files = listOf(file("c", "content://c")))
        assertEquals(setOf("content://a"), originalsOf(listOf(mine, received)))
    }

    @Test
    fun anAccessIsGivenBackOnceOutOfTheHistory() {
        val now = 10 * DRAFT_ACCESS_MS
        val held = listOf(HeldAccess("kept", 0), HeldAccess("gone", 1), HeldAccess("sending", 2), HeldAccess("draft", now - 1))
        assertEquals(listOf("gone"), accessToRelease(held, sending = setOf("sending"), inHistory = setOf("kept"), nowMs = now))
    }

    @Test
    fun beyondTheLimitTheOldestAccessGoesFirstButNeverOneBeingSent() {
        val held = listOf(HeldAccess("new", 40), HeldAccess("old", 20), HeldAccess("oldest", 10), HeldAccess("sending", 5))
        val history = setOf("new", "old", "oldest")
        assertEquals(listOf("oldest"), accessToRelease(held, setOf("sending"), history, nowMs = 50, room = 3))
        assertEquals(listOf("oldest", "old", "new"), accessToRelease(held, setOf("sending"), history, nowMs = 50, room = 0))
        assertEquals(emptyList<String>(), accessToRelease(held, setOf("sending"), history, nowMs = 50, room = 4))
    }

    @Test
    fun everyScreenSurvivesARotation() {
        val screens = listOf(
            Screen.Settings,
            Screen.AddDevice,
            Screen.Conversation(ALICE, "un\nbrouillon"),
            Screen.MyDevices,
            Screen.Admin,
            Screen.Invite,
            Screen.Person("u-alice"),
            Screen.AddService,
            Screen.Updates,
            Screen.Forward(listOf(ForwardItem("m1"), ForwardItem("m2", listOf("a", "b")))),
        )
        assertEquals(screens, screens.map { screenFromStrings(screenToStrings(it)) })
        assertNull(screenFromStrings(emptyList()))
    }

    @Test
    fun anItemKeepsWhetherItIsWhole() {
        for (item in listOf(ForwardItem("m1"), ForwardItem("m1", emptyList()), ForwardItem("m1", listOf("a")))) {
            assertEquals(item, forwardFromString(forwardToString(item)))
        }
    }

    @Test
    fun theBriefNamesASingleRecipient() {
        assertEquals("Transféré à Alice", forwardedText(listOf("Alice")))
        assertEquals("Transféré à 3 conversations", forwardedText(listOf("Alice", "Bob", "Portable")))
    }
}
