package dev.oldtown.android.ui

import java.util.Locale

const val MAX_POST_FILES = 32

data class PendingFile(val uri: String, val name: String, val mime: String, val size: Long, val durationMs: Long? = null) {
    val isPhoto: Boolean get() = mime.startsWith("image/")
    val isVideo: Boolean get() = mime.startsWith("video/")
    val isVisual: Boolean get() = isPhoto || isVideo
}

fun addPending(current: List<PendingFile>, added: List<PendingFile>): List<PendingFile> {
    val known = current.map { it.uri }.toMutableSet()
    val fresh = added.filter { known.add(it.uri) }
    return (current + fresh).take(MAX_POST_FILES)
}

fun removePending(current: List<PendingFile>, uri: String): List<PendingFile> = current.filterNot { it.uri == uri }

fun togglePending(current: List<PendingFile>, file: PendingFile): List<PendingFile> =
    if (current.any { it.uri == file.uri }) removePending(current, file.uri) else addPending(current, listOf(file))

private val FORMATS = mapOf(
    "application/pdf" to "PDF",
    "application/zip" to "ZIP",
    "text/plain" to "TXT",
    "application/msword" to "DOC",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document" to "DOC",
    "application/vnd.oasis.opendocument.text" to "ODT",
    "application/vnd.ms-excel" to "XLS",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" to "XLS",
    "application/vnd.oasis.opendocument.spreadsheet" to "ODS",
)

private const val MAX_EXTENSION = 4

fun formatLabel(name: String, mime: String): String {
    FORMATS[mime]?.let { return it }
    val ext = name.substringAfterLast('.', "")
    return if (ext.isNotEmpty() && ext.length <= MAX_EXTENSION && ext != name) ext.uppercase(Locale.ROOT) else "FICHIER"
}

fun postLabel(files: List<PendingFile>): String {
    val n = files.size
    val one = files.singleOrNull()
    return when {
        one != null -> one.name
        files.all { it.isPhoto } -> "$n photos"
        files.all { it.isVideo } -> "$n vidéos"
        files.all { it.isVisual } -> "$n photos et vidéos"
        else -> "$n fichiers"
    }
}

class PostProgress(private val sizes: List<Long>) {
    private var index = 0
    private var lastDone = -1L
    private var lastTotal = -1L

    val total: Long get() = sizes.sum()

    fun update(done: Long, total: Long): Long {
        val moved = lastDone >= 0 && (done < lastDone || total != lastTotal)
        if (moved && index < sizes.lastIndex) index++
        lastDone = done
        lastTotal = total
        return sizes.take(index).sum() + done.coerceAtMost(sizes.getOrElse(index) { done })
    }
}

fun pendingToStrings(files: List<PendingFile>): List<String> =
    files.flatMap { listOf(it.uri, it.name, it.mime, it.size.toString(), it.durationMs?.toString().orEmpty()) }

fun pendingFromStrings(flat: List<String>): List<PendingFile> =
    flat.chunked(PENDING_FIELDS).filter { it.size == PENDING_FIELDS }.map { (uri, name, mime, size, duration) ->
        PendingFile(uri, name, mime, size.toLongOrNull() ?: -1L, duration.toLongOrNull())
    }

private const val PENDING_FIELDS = 5
