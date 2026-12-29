package dev.oldtown.android.files

const val AUTO_DOWNLOAD_MAX: Long = 20L * 1024 * 1024

const val FILE_TTL_MS: Long = 48L * 60 * 60 * 1000

fun shouldAutoDownload(size: ULong, unmetered: Boolean, alerted: Boolean): Boolean =
    alerted && unmetered && size <= AUTO_DOWNLOAD_MAX.toULong()

fun isExpired(createdAtMs: Long, nowMs: Long): Boolean = nowMs - createdAtMs >= FILE_TTL_MS

enum class FileAction { DOWNLOAD, OPEN, SHARE }

fun fileActions(saved: Boolean, expired: Boolean = false): List<FileAction> = when {
    saved -> listOf(FileAction.OPEN, FileAction.SHARE)
    expired -> emptyList()
    else -> listOf(FileAction.DOWNLOAD)
}

fun humanSize(bytes: Long): String {
    val units = listOf("o", "Ko", "Mo", "Go")
    var v = bytes.toDouble()
    var u = 0
    while (v >= 1024 && u < units.size - 1) {
        v /= 1024
        u++
    }
    return if (u == 0) "$bytes o" else String.format(java.util.Locale.FRANCE, "%.1f %s", v, units[u])
}

fun sharedUris(uris: List<String>): List<String> =
    uris.filter { it.startsWith("content://", ignoreCase = true) }

data class HeldAccess(val uri: String, val takenAtMs: Long)

const val MAX_KEPT_ACCESS = 500

const val DRAFT_ACCESS_MS: Long = 24L * 60 * 60 * 1000

fun accessToRelease(
    held: List<HeldAccess>,
    sending: Set<String>,
    inHistory: Set<String>,
    nowMs: Long,
    room: Int = MAX_KEPT_ACCESS,
): List<String> {
    val oldestFirst = held.sortedBy { it.takenAtMs }
    val (unused, rest) = oldestFirst.partition {
        it.uri !in sending && it.uri !in inHistory && nowMs - it.takenAtMs >= DRAFT_ACCESS_MS
    }
    val excess = (rest.size - room).coerceAtLeast(0)
    return (unused + rest.filter { it.uri !in sending }.take(excess)).map { it.uri }
}
