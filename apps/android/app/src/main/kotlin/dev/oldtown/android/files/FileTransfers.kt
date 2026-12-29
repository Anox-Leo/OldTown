package dev.oldtown.android.files

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.util.Log
import androidx.core.net.toUri
import dev.oldtown.android.OldTownApp
import dev.oldtown.android.notify.Notifications
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.relay.TransferStep
import dev.oldtown.android.relay.afterFailure
import dev.oldtown.android.relay.failure
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.ChannelTarget
import dev.oldtown.android.ui.FileState
import dev.oldtown.android.ui.blobTransferId
import dev.oldtown.android.ui.fileState
import dev.oldtown.android.ui.filesOf
import dev.oldtown.android.ui.isReadable
import dev.oldtown.android.ui.kind
import dev.oldtown.android.ui.PendingFile
import dev.oldtown.android.ui.PostProgress
import dev.oldtown.android.ui.postLabel
import dev.oldtown.android.ui.parseChannel
import dev.oldtown.android.ui.recipientsOf
import dev.oldtown.core.FileItem
import dev.oldtown.core.FileSink
import dev.oldtown.core.OtClient
import dev.oldtown.core.OtException
import dev.oldtown.core.PostAttachment
import dev.oldtown.core.Quote
import dev.oldtown.core.Received
import dev.oldtown.core.StoreException
import dev.oldtown.core.TransferListener
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.IOException
import java.util.UUID

object FileTransfers {
    private const val TAG = "OldTown"

    private val claims = TransferClaims()

    private val sources = TransferClaims()

    fun isUnmetered(context: Context): Boolean {
        val cm = context.getSystemService(ConnectivityManager::class.java)
        val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
    }

    private class Progress(
        private val context: Context,
        private val transfer: Transfer,
    ) : TransferListener {
        override fun onProgress(done: ULong, total: ULong) {
            val t = transfer.copy(done = done.toLong(), total = total.toLong())
            if (RelayHub.progress(t)) Notifications.transferProgress(context, t)
        }
    }

    class CancellableSink(private val id: String, private val sink: FileSink) : FileSink by sink {
        override fun writeAt(offset: ULong, data: ByteArray) {
            checkWanted()
            sink.writeAt(offset, data)
        }

        override fun finish(): String {
            checkWanted()
            return sink.finish()
        }

        private fun checkWanted() {
            if (RelayHub.transfer(id) == null) throw StoreException.Failed("téléchargement annulé")
        }
    }

    fun keepAccess(context: Context, uris: List<Uri>) {
        releaseUnusedAccess(context, coming = uris.size)
        for (uri in uris) {
            runCatching {
                context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
        }
    }

    fun releaseUnusedAccess(context: Context, coming: Int = 0) {
        val held = context.contentResolver.persistedUriPermissions
            .filter { it.isReadPermission }
            .map { HeldAccess(it.uri.toString(), it.persistedTime) }
        val room = (MAX_KEPT_ACCESS - coming).coerceAtLeast(0)
        val gone = accessToRelease(held, urisBeingSent(), urisInHistory(), System.currentTimeMillis(), room)
        for (uri in gone) releaseHeld(context, uri.toUri())
    }

    fun releaseAccessOf(context: Context, removed: List<Received>) = release(context, originalsOf(removed))

    private fun release(context: Context, uris: Collection<String>) {
        val held = context.contentResolver.persistedUriPermissions.filter { it.isReadPermission }.map { it.uri.toString() }
        val needed = urisBeingSent() + urisInHistory()
        for (uri in uris) if (uri in held && uri !in needed) releaseHeld(context, uri.toUri())
    }

    private fun releaseHeld(context: Context, uri: Uri) {
        runCatching {
            context.contentResolver.releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    }

    private fun urisBeingSent(): Set<String> = RelayHub.state.value.transfers.flatMapTo(mutableSetOf()) { it.uris }

    private fun urisInHistory(): Set<String> = originalsOf(RelayHub.state.value.history)

    suspend fun abandonUpload(context: Context, client: OtClient?, uris: List<String>) {
        for (uri in uris) {
            try {
                sources.holding(listOf(uri)) {
                    if (uri !in urisBeingSent()) client?.cancelUpload(uri)
                }
            } catch (e: OtException) {
                Log.w(TAG, "envoi non annulé : ${e.kind.wire}")
            }
        }
        release(context, uris)
    }

    private class PostListener(
        private val context: Context,
        private val transfer: Transfer,
        sizes: List<Long>,
    ) : TransferListener {
        private val progress = PostProgress(sizes)

        override fun onProgress(done: ULong, total: ULong) {
            val t = transfer.copy(done = progress.update(done.toLong(), total.toLong()), total = progress.total)
            if (RelayHub.progress(t)) Notifications.transferProgress(context, t)
        }
    }

    private fun attachmentsOf(context: Context, files: List<SharedFile>): List<PostAttachment> {
        val thumbed = thumbIndices(files.map { it.mime })
        return files.mapIndexed { i, f ->
            PostAttachment(
                sourceId = f.uri.toString(),
                name = f.name,
                mime = f.mime,
                thumb = if (i in thumbed) Thumbs.make(context, f.uri, f.mime) else null,
                durationMs = if (f.mime.startsWith("video/")) Thumbs.videoDuration(context, f.uri) else null,
            )
        }
    }

    suspend fun sendPost(
        context: Context,
        client: suspend () -> OtClient,
        text: String?,
        uris: List<Uri>,
        channel: String,
        id: String = "post:" + UUID.randomUUID(),
        reply: Quote? = null,
    ) {
        val known = RelayHub.transfer(id)
        var start = Transfer(
            id,
            known?.name.orEmpty(),
            upload = true,
            done = 0,
            total = 0,
            channel = channel,
            text = text,
            uris = uris.map { it.toString() },
            attempts = known?.attempts ?: 0,
            reply = reply,
        )
        val opened = mutableListOf<UriSource>()
        try {
            val files = uris.map { describe(context, it) }
            val pending = files.map { PendingFile(it.uri.toString(), it.name, it.mime, it.size) }
            start = start.copy(name = postLabel(pending), total = files.sumOf { it.size.coerceAtLeast(0) })
            RelayHub.setTransfer(start)
            val c = client()
            sources.holding(start.uris) {
                for (f in files) opened += UriSource.open(context, f)
                val attachments = attachmentsOf(context, files)
                val listener = PostListener(context, start, opened.map { it.size().toLong() })
                val body = text?.takeIf { it.isNotBlank() }
                when (val t = parseChannel(channel)) {
                    is ChannelTarget.Mine -> c.sendPost(body, opened, attachments, recipientsOf(t.device), null, listener, reply)
                    is ChannelTarget.Person -> c.sendPost(body, opened, attachments, emptyList(), t.user, listener, reply)
                }
            }
            RelayHub.removeTransfer(id)
            Notifications.transferEnd(context, id)
        } catch (e: OtException) {
            failed(context, start, e.failure())
        } catch (e: IOException) {
            failed(context, start, Failure(ErrorKind.FILE_UNREADABLE, e.message))
        } catch (e: SecurityException) {
            failed(context, start, Failure(ErrorKind.FILE_UNREADABLE, e.message))
        } catch (e: TimeoutCancellationException) {
            failed(context, start, Failure(ErrorKind.UNAVAILABLE, e.message))
        } finally {
            for (source in opened) source.close()
        }
    }

    private fun startOf(id: String, msgId: String, file: FileItem, blobIds: List<String>, auto: Boolean) = Transfer(
        id,
        file.name,
        upload = false,
        done = 0,
        total = file.size.toLong(),
        msgId = msgId,
        blobIds = blobIds,
        attempts = RelayHub.transfer(id)?.attempts ?: 0,
        auto = auto,
    )

    private suspend fun receive(
        context: Context,
        client: suspend () -> OtClient,
        start: Transfer,
        mime: String,
        onFailure: (Failure) -> Unit = { failed(context, start, it) },
        fetch: suspend (OtClient, FileSink) -> FileItem,
    ): FileItem? {
        RelayHub.setTransfer(start)
        return try {
            val c = client()
            val saved = fetch(c, CancellableSink(start.id, DownloadSink.create(context, start.name, mime)))
            RelayHub.removeTransfer(start.id)
            Notifications.transferEnd(context, start.id)
            saved
        } catch (e: OtException) {
            onFailure(e.failure())
            null
        } catch (e: IOException) {
            onFailure(Failure(ErrorKind.SAVE_FAILED, e.message))
            null
        } catch (e: TimeoutCancellationException) {
            onFailure(Failure(ErrorKind.UNAVAILABLE, e.message))
            null
        }
    }

    suspend fun download(context: Context, client: suspend () -> OtClient, item: Received, auto: Boolean): Received? {
        val file = item.file ?: return null
        if (file.savedUri != null) return item
        if (claims.claim(listOf(item.msgId)).isEmpty()) return null
        try {
            val start = startOf(item.msgId, item.msgId, file, emptyList(), auto)
            val saved = receive(context, client, start, file.mime) { c, sink ->
                c.download(item.msgId, sink, Progress(context, start))
            } ?: return null
            val updated = item.copy(file = saved)
            RelayHub.replace(updated)
            return updated
        } finally {
            claims.release(item.msgId)
        }
    }

    suspend fun downloadBlobs(
        context: Context,
        client: suspend () -> OtClient,
        msgId: String,
        blobIds: List<String>,
        auto: Boolean,
    ): Received? {
        val first = RelayHub.state.value.history.firstOrNull { it.msgId == msgId } ?: return null
        val wanted = first.files.filter { it.blobId in blobIds && it.savedUri == null }
        val mine = claims.claim(wanted.map { blobTransferId(msgId, it.blobId) }).toSet()
        val queued = wanted.filter { blobTransferId(msgId, it.blobId) in mine }
        val waiting = queued.mapTo(mutableSetOf()) { blobTransferId(msgId, it.blobId) }
        for (file in queued) RelayHub.setTransfer(startOf(blobTransferId(msgId, file.blobId), msgId, file, listOf(file.blobId), auto))
        var last: Received? = null
        try {
            for (queuedFile in queued) {
                val blobId = queuedFile.blobId
                val id = blobTransferId(msgId, blobId)
                waiting.remove(id)
                try {
                    val item = RelayHub.state.value.history.firstOrNull { it.msgId == msgId }
                    val file = item?.files?.firstOrNull { it.blobId == blobId }
                    if (item == null || file == null || file.savedUri != null) {
                        RelayHub.removeTransfer(id)
                        continue
                    }
                    val start = startOf(id, msgId, file, listOf(blobId), auto)
                    val saved = receive(context, client, start, file.mime) { c, sink ->
                        c.downloadBlob(msgId, blobId, sink, Progress(context, start))
                    } ?: continue
                    val current = RelayHub.state.value.history.firstOrNull { it.msgId == msgId } ?: item
                    val updated = withSaved(current, saved)
                    RelayHub.replace(updated)
                    last = updated
                } finally {
                    claims.release(id)
                }
            }
        } finally {
            for (id in waiting) {
                RelayHub.removeTransfer(id)
                claims.release(id)
            }
        }
        return last
    }

    suspend fun localCopy(context: Context, client: suspend () -> OtClient, msgId: String, blobId: String): LocalCopy {
        fun now(): Received? = RelayHub.state.value.history.firstOrNull { it.msgId == msgId }
        fun fileOf(item: Received?): FileItem? = item?.let(::filesOf)?.firstOrNull { it.blobId == blobId }
        val item = now()
        val file = fileOf(item)
        if (item == null || file == null) return LocalCopy.Missing(Failure(ErrorKind.FILE_UNREADABLE))
        val id = if (item.files.isEmpty()) msgId else blobTransferId(msgId, blobId)
        return fetchOnce(
            claims,
            id,
            ready = { fileOf(now())?.savedUri?.takeIf { isReadable(context, it) } },
            failure = { RelayHub.transfer(id)?.error },
        ) {
            if (item.outgoing) return@fetchOnce Failure(ErrorKind.FILE_UNREADABLE)
            if (fileState(file, outgoing = false, item.createdAtMs, System.currentTimeMillis()) == FileState.EXPIRED) {
                return@fetchOnce Failure(ErrorKind.FILE_EXPIRED)
            }
            val start = startOf(id, msgId, file, if (item.files.isEmpty()) emptyList() else listOf(blobId), auto = true)
            var failure: Failure? = null
            val saved = receive(
                context,
                client,
                start,
                file.mime,
                onFailure = {
                    failure = it
                    if (it.kind == ErrorKind.FILE_EXPIRED) {
                        failed(context, start, it)
                    } else {
                        RelayHub.removeTransfer(id)
                        Notifications.transferEnd(context, id)
                    }
                },
            ) { c, sink -> c.downloadBlob(msgId, blobId, sink, Progress(context, start)) }
            if (saved != null) RelayHub.replace(withSaved(now() ?: item, saved))
            failure
        }
    }

    private fun withSaved(item: Received, saved: FileItem): Received =
        if (item.files.isEmpty()) item.copy(file = saved)
        else item.copy(files = item.files.map { if (it.blobId == saved.blobId) saved else it })

    internal fun failed(context: Context, attempted: Transfer, failure: Failure) {
        val known = RelayHub.transfer(attempted.id)
        if (!attempted.upload && known == null) return Notifications.transferEnd(context, attempted.id)
        val transfer = attempted.copy(reply = known?.reply ?: attempted.reply)
        Log.w(TAG, "transfert en échec : ${failure.kind.wire}")
        when (val step = afterFailure(failure.kind, transfer.upload, transfer.auto, transfer.attempts)) {
            is TransferStep.RetryLater -> {
                RelayHub.setTransfer(transfer.copy(error = failure))
                Notifications.transferEnd(context, transfer.id)
                OldTownApp.scope.launch {
                    delay(step.delayMs)
                    val now = RelayHub.transfer(transfer.id)
                    if (now?.error == failure) RelayHub.retryTransfer(context, transfer.id, attempts = transfer.attempts + 1)
                }
            }
            TransferStep.Drop -> {
                RelayHub.removeTransfer(transfer.id)
                Notifications.transferEnd(context, transfer.id)
            }
            is TransferStep.Show -> {
                val t = transfer.copy(error = failure.copy(kind = step.kind))
                RelayHub.setTransfer(t)
                if (step.notify) Notifications.transferFailed(context, t) else Notifications.transferEnd(context, t.id)
            }
        }
    }

    fun openIntent(savedUri: String, mime: String): Intent =
        Intent(Intent.ACTION_VIEW)
            .setDataAndType(savedUri.toUri(), mime)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)

    fun shareIntent(savedUri: String, mime: String): Intent {
        val uri = savedUri.toUri()
        val send = Intent(Intent.ACTION_SEND)
            .setType(mime)
            .putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        send.clipData = ClipData.newRawUri(null, uri)
        return Intent.createChooser(send, null)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
}
