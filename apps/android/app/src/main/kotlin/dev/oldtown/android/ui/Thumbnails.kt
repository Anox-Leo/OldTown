package dev.oldtown.android.ui

import android.content.Context
import android.util.Size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.core.net.toUri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException

private const val PREVIEW_PX = 256

fun interface ThumbnailLoader {
    suspend fun load(context: Context, file: PendingFile): ImageBitmap?
}

val SystemThumbnails = ThumbnailLoader { context, file ->
    if (!file.isVisual) return@ThumbnailLoader null
    withContext(Dispatchers.IO) {
        try {
            context.contentResolver.loadThumbnail(file.uri.toUri(), Size(PREVIEW_PX, PREVIEW_PX), null).asImageBitmap()
        } catch (_: IOException) {
            null
        } catch (_: SecurityException) {
            null
        }
    }
}

val LocalThumbnails = compositionLocalOf { SystemThumbnails }

@Composable
fun rememberThumbnail(file: PendingFile): ImageBitmap? {
    val context = LocalContext.current
    val loader = LocalThumbnails.current
    val bitmap by produceState<ImageBitmap?>(null, file.uri, loader) { value = loader.load(context, file) }
    return bitmap
}
