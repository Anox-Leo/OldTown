package dev.oldtown.android.ui

import dev.oldtown.android.files.humanSize
import dev.oldtown.android.files.isExpired
import dev.oldtown.android.files.shouldAutoDownload
import dev.oldtown.core.FileItem
import dev.oldtown.core.Received

const val MOSAIC_TILES = 4

fun FileItem.isPhoto(): Boolean = mime.startsWith("image/")

fun FileItem.isVideo(): Boolean = mime.startsWith("video/")

fun FileItem.isVisual(): Boolean = isPhoto() || isVideo()

fun FileItem.isPdf(): Boolean = mime == "application/pdf"

fun filesOf(item: Received): List<FileItem> = item.files.ifEmpty { listOfNotNull(item.file) }

fun withOnlyFile(item: Received, blobId: String): Received = item.copy(files = item.files.filter { it.blobId == blobId })

data class PostLayout(val tiles: List<FileItem>, val more: Int, val documents: List<FileItem>)

fun postLayout(files: List<FileItem>): PostLayout {
    val (visual, documents) = files.partition { it.isVisual() }
    val tiles = visual.take(MOSAIC_TILES)
    return PostLayout(tiles, visual.size - tiles.size, documents)
}

enum class FileState { SENT, SAVED, AVAILABLE, EXPIRED }

fun fileState(file: FileItem, outgoing: Boolean, createdAtMs: Long, nowMs: Long): FileState = when {
    outgoing -> FileState.SENT
    file.savedUri != null -> FileState.SAVED
    isExpired(createdAtMs, nowMs) -> FileState.EXPIRED
    else -> FileState.AVAILABLE
}

fun showsPreview(state: FileState): Boolean = state != FileState.EXPIRED

fun toDownload(item: Received, nowMs: Long): List<FileItem> =
    filesOf(item).filter { fileState(it, item.outgoing, item.createdAtMs, nowMs) == FileState.AVAILABLE }

fun offersDownloadAll(item: Received, nowMs: Long): Boolean = item.files.size > 1 && toDownload(item, nowMs).size > 1

fun autoDownloads(item: Received, unmetered: Boolean, alerted: Boolean): List<FileItem> =
    filesOf(item).filter { it.savedUri == null && shouldAutoDownload(it.size, unmetered, alerted) }

fun viewerPhotos(files: List<FileItem>): List<FileItem> = files.filter { it.isPhoto() }

enum class FileIcon { IMAGE, VIDEO, TEXT, FILE }

private val TEXT_LIKE = setOf(
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.oasis.opendocument.text",
    "application/rtf",
)

fun fileIcon(mime: String): FileIcon = when {
    mime.startsWith("image/") -> FileIcon.IMAGE
    mime.startsWith("video/") -> FileIcon.VIDEO
    mime.startsWith("text/") || mime in TEXT_LIKE -> FileIcon.TEXT
    else -> FileIcon.FILE
}

fun fileMeta(file: FileItem): String {
    val size = humanSize(file.size.toLong())
    return if (file.isPdf()) "PDF · $size" else size
}

fun blobTransferId(msgId: String, blobId: String): String = "$msgId/$blobId"
