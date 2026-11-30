package dev.oldtown.android.share

import android.content.Intent
import dev.oldtown.android.files.sharedUris
import dev.oldtown.android.ui.MAX_POST_FILES

sealed interface SharedContent {
    data class Text(val text: String) : SharedContent
    data class Files(val uris: List<String>, val text: String? = null) : SharedContent
    data object Empty : SharedContent
}

fun readShare(
    action: String?,
    type: String?,
    text: CharSequence?,
    streams: List<String> = emptyList(),
): SharedContent {
    if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return SharedContent.Empty
    val files = sharedUris(streams)
    return when {
        files.isNotEmpty() -> SharedContent.Files(files, text?.toString()?.trim()?.takeIf { it.isNotEmpty() })
        type != null && type.startsWith("text/") && !text.isNullOrBlank() -> SharedContent.Text(text.toString())
        else -> SharedContent.Empty
    }
}

fun postBatches(uris: List<String>, text: String?): List<Pair<String, List<String>>> =
    uris.chunked(MAX_POST_FILES).mapIndexed { i, batch -> (if (i == 0) text.orEmpty() else "") to batch }
