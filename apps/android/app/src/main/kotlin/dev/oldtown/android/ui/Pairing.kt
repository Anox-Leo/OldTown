package dev.oldtown.android.ui

import android.Manifest
import android.os.Build
import dev.oldtown.core.QrKind

val JOIN_KINDS = listOf("phone" to "Téléphone", "tablet" to "Tablette")

sealed interface CodeEntry {
    data class Join(val server: String, val code: String) : CodeEntry
    data class Invite(val server: String, val code: String, val host: String? = null) : CodeEntry
    data class NeedsServer(val code: String) : CodeEntry
    data object Invalid : CodeEntry
}

private val SERVER = Regex("""^(wss?|https?)://\S{3,}$""")

fun readCode(text: String, server: String, classify: (String) -> QrKind): CodeEntry {
    val t = text.trim()
    if (t.isEmpty()) return CodeEntry.Invalid
    return when (val k = classify(t)) {
        is QrKind.Join -> CodeEntry.Join(k.serverUrl, k.code)
        is QrKind.Invite -> CodeEntry.Invite(k.serverUrl, k.code, k.host)
        QrKind.Unknown -> when {
            t.contains("://") || t.any { it.isWhitespace() } -> CodeEntry.Invalid
            SERVER.matches(server.trim()) -> CodeEntry.Join(server.trim(), t)
            else -> CodeEntry.NeedsServer(t)
        }
        else -> CodeEntry.Invalid
    }
}

fun permissionsToAsk(sdk: Int): List<String> = buildList {
    add(Manifest.permission.POST_NOTIFICATIONS)
    add(Manifest.permission.READ_MEDIA_IMAGES)
    add(Manifest.permission.READ_MEDIA_VIDEO)
    if (sdk >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) add(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
}
