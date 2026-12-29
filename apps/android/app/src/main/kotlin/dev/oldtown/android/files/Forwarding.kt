package dev.oldtown.android.files

import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import dev.oldtown.android.notify.Notifications
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.Notice
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.relay.RelayService
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.relay.failure
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.PendingFile
import dev.oldtown.android.ui.filesOf
import dev.oldtown.android.ui.forwardTargets
import dev.oldtown.android.ui.postLabel
import dev.oldtown.core.OtClient
import dev.oldtown.core.OtException
import dev.oldtown.core.Received
import kotlinx.coroutines.TimeoutCancellationException
import java.util.UUID

data class ForwardItem(val msgId: String, val blobIds: List<String>? = null)

fun forwardToString(item: ForwardItem): String =
    (listOf(item.msgId) + if (item.blobIds == null) emptyList() else listOf(ONLY) + item.blobIds).joinToString(" ")

fun forwardFromString(text: String): ForwardItem {
    val words = text.split(" ")
    return ForwardItem(words.first(), if (words.size > 1) words.drop(2) else null)
}

private const val ONLY = "only"

private const val MESSAGE = "Message"

fun forwardOrder(items: List<Received>): List<Received> =
    items.sortedWith(compareBy<Received> { it.createdAtMs }.thenBy { it.msgId })

fun originalsOf(items: List<Received>): Set<String> =
    items.filter { it.outgoing }.flatMap(::filesOf).mapNotNullTo(mutableSetOf()) { it.savedUri }

data class ForwardPart(
    val msgId: String,
    val name: String,
    val text: String? = null,
    val size: Long = 0,
    val blobIds: List<String> = emptyList(),
    val uris: List<String> = emptyList(),
)

private fun partOf(item: Received, only: List<String>?): ForwardPart {
    val files = filesOf(item).filter { only == null || it.blobId in only }
    val text = item.body.takeIf { only == null && item.file == null && it.isNotBlank() }
    val blobIds = only ?: files.map { it.blobId }
    if (files.isEmpty()) return ForwardPart(item.msgId, MESSAGE, text, blobIds = blobIds)
    return ForwardPart(
        msgId = item.msgId,
        name = postLabel(files.map { PendingFile(it.blobId, it.name, it.mime, it.size.toLong()) }),
        text = text,
        size = files.sumOf { it.size.toLong() },
        blobIds = blobIds,
        uris = files.mapNotNull { it.savedUri }.takeIf { item.outgoing && it.size == blobIds.size }.orEmpty(),
    )
}

fun forwardParts(items: List<ForwardItem>, history: List<Received>): List<ForwardPart> {
    val wanted = items.associate { it.msgId to it.blobIds }
    val found = history.filter { it.msgId in wanted }
    val lost = wanted.keys - found.map { it.msgId }.toSet()
    return lost.map { ForwardPart(it, MESSAGE) } + forwardOrder(found).map { partOf(it, wanted[it.msgId]) }
}

fun forwardPlan(
    parts: List<ForwardPart>,
    channels: List<String>,
    note: String,
    newId: () -> String = { "forward:" + UUID.randomUUID() },
): List<Transfer> = channels.distinct().flatMap { channel ->
    val messages = parts.map { p ->
        Transfer(
            newId(),
            p.name,
            upload = true,
            done = 0,
            total = p.size,
            channel = channel,
            text = p.text,
            uris = p.uris,
            msgId = p.msgId,
            blobIds = p.blobIds,
        )
    }
    val last = note.trim().takeIf { it.isNotEmpty() }
        ?.let { Transfer(newId(), MESSAGE, upload = true, done = 0, total = 0, channel = channel, text = it) }
    messages + listOfNotNull(last)
}

sealed interface LocalCopy {
    data class Ready(val uri: String) : LocalCopy
    data class Missing(val failure: Failure) : LocalCopy
}

suspend fun fetchOnce(
    claims: TransferClaims,
    id: String,
    ready: () -> String?,
    failure: () -> Failure?,
    fetch: suspend () -> Failure?,
): LocalCopy {
    while (true) {
        ready()?.let { return LocalCopy.Ready(it) }
        if (claims.claim(listOf(id)).isNotEmpty()) {
            val failed = try {
                if (ready() == null) fetch() else null
            } finally {
                claims.release(id)
            }
            if (failed != null) return LocalCopy.Missing(failed)
            return ready()?.let { LocalCopy.Ready(it) } ?: LocalCopy.Missing(Failure(ErrorKind.FILE_UNREADABLE))
        }
        claims.awaitRelease(id)
        val theirs = failure()
        if (theirs != null && ready() == null) return LocalCopy.Missing(theirs)
    }
}

interface ForwardPort {
    fun queued(transfer: Transfer)
    suspend fun copy(msgId: String, blobId: String): LocalCopy
    suspend fun sendText(transfer: Transfer, text: String)
    suspend fun sendFiles(transfer: Transfer, uris: List<String>)
    fun failed(transfer: Transfer, failure: Failure)
}

suspend fun runForward(plan: List<Transfer>, port: ForwardPort) {
    val copies = HashMap<Pair<String, String>, LocalCopy>()
    val left = ArrayDeque(plan)
    plan.filter { it.blobIds.isNotEmpty() }.forEach(port::queued)
    try {
        while (left.isNotEmpty()) {
            val t = left.first()
            val text = t.text
            val found = if (t.uris.isNotEmpty()) {
                t.uris.map { LocalCopy.Ready(it) }
            } else {
                t.blobIds.map { blob -> copies.getOrPut(t.msgId to blob) { port.copy(t.msgId, blob) } }
            }
            val missing = found.filterIsInstance<LocalCopy.Missing>().firstOrNull()
            left.removeFirst()
            when {
                missing != null -> port.failed(t, missing.failure)
                found.isNotEmpty() -> port.sendFiles(t, found.filterIsInstance<LocalCopy.Ready>().map { it.uri })
                !text.isNullOrBlank() -> port.sendText(t, text)
                else -> port.failed(t, Failure(ErrorKind.FILE_UNREADABLE))
            }
        }
    } finally {
        for (t in left) port.failed(t, Failure(ErrorKind.INTERRUPTED))
    }
}

private class ServicePort(private val context: Context, private val client: suspend () -> OtClient) : ForwardPort {
    override fun queued(transfer: Transfer) = RelayHub.setTransfer(transfer)

    override suspend fun copy(msgId: String, blobId: String) = FileTransfers.localCopy(context, client, msgId, blobId)

    override suspend fun sendText(transfer: Transfer, text: String) {
        RelayHub.removeTransfer(transfer.id)
        try {
            RelayHub.send(context, text, transfer.channel)
            Notifications.transferEnd(context, transfer.id)
        } catch (e: OtException) {
            failed(transfer, e.failure())
        } catch (e: TimeoutCancellationException) {
            failed(transfer, Failure(ErrorKind.UNAVAILABLE, e.message))
        }
    }

    override suspend fun sendFiles(transfer: Transfer, uris: List<String>) =
        FileTransfers.sendPost(context, client, transfer.text, uris.map { it.toUri() }, transfer.channel, transfer.id)

    override fun failed(transfer: Transfer, failure: Failure) = FileTransfers.failed(context, transfer, failure)
}

suspend fun forwardFrom(intent: Intent, context: Context, client: suspend () -> OtClient) {
    val state = RelayHub.state.value
    val again = intent.getStringExtra(RelayService.EXTRA_TRANSFER_ID)
    val plan = if (again != null) {
        listOfNotNull(RelayHub.transfer(again))
    } else {
        val items = intent.getStringArrayListExtra(RelayService.EXTRA_FORWARD_ITEMS).orEmpty().map(::forwardFromString)
        val channels = intent.getStringArrayListExtra(RelayService.EXTRA_CHANNELS).orEmpty()
        forwardPlan(forwardParts(items, state.history), channels, intent.getStringExtra(RelayService.EXTRA_TEXT).orEmpty())
    }
    runForward(plan, ServicePort(context, client))
}

fun forwardedText(names: List<String>): String =
    if (names.size == 1) "Transféré à ${names.single()}" else "Transféré à ${names.size} conversations"

fun RelayHub.forward(context: Context, items: List<ForwardItem>, channels: List<String>, note: String) {
    if (items.isEmpty() || channels.isEmpty()) return
    val intent = Intent(context, RelayService::class.java)
        .setAction(RelayService.ACTION_FORWARD)
        .putStringArrayListExtra(RelayService.EXTRA_FORWARD_ITEMS, ArrayList(items.map(::forwardToString)))
        .putStringArrayListExtra(RelayService.EXTRA_CHANNELS, ArrayList(channels))
        .putExtra(RelayService.EXTRA_TEXT, note)
    ContextCompat.startForegroundService(context, intent)
    val s = state.value
    val names = forwardTargets(s.group?.members.orEmpty(), s.history, s.device?.deviceId, s.people)
        .filter { it.channel in channels }
        .map { it.name }
    notify(Notice.Forwarded(names))
}

fun RelayHub.retryForward(context: Context, id: String) {
    val intent = Intent(context, RelayService::class.java)
        .setAction(RelayService.ACTION_FORWARD)
        .putExtra(RelayService.EXTRA_TRANSFER_ID, id)
    ContextCompat.startForegroundService(context, intent)
}
