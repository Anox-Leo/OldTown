package dev.oldtown.android.ui

import android.content.Context
import android.graphics.ImageDecoder
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.net.toUri
import androidx.compose.material3.MaterialTheme
import dev.oldtown.android.ui.components.ButtonKind
import dev.oldtown.android.ui.components.GhostIcon
import dev.oldtown.android.ui.components.OtButton
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtTokens
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException

private const val VIEWER_PX = 2048

private suspend fun fullImage(context: Context, uri: String): ImageBitmap? = withContext(Dispatchers.IO) {
    try {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri.toUri())) { decoder, info, _ ->
            val longest = maxOf(info.size.width, info.size.height)
            if (longest > VIEWER_PX) {
                val scale = VIEWER_PX.toDouble() / longest
                decoder.setTargetSize((info.size.width * scale).toInt().coerceAtLeast(1), (info.size.height * scale).toInt().coerceAtLeast(1))
            }
        }.asImageBitmap()
    } catch (_: IOException) {
        null
    } catch (_: SecurityException) {
        null
    }
}

@Composable
fun PhotoViewer(photos: List<FileView>, start: Int, onDownload: (FileView) -> Unit, onDismiss: () -> Unit) {
    val pager = rememberPagerState(initialPage = start.coerceIn(0, (photos.size - 1).coerceAtLeast(0))) { photos.size }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(Ot.colors.screen).safeDrawingPadding().testTag("viewer")) {
            HorizontalPager(pager, Modifier.fillMaxSize()) { page -> ViewerPage(photos[page], onDownload) }
            Row(
                Modifier.fillMaxWidth().height(56.dp).padding(horizontal = OtTokens.Space.sm),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                GhostIcon(OtIcons.X, "Fermer", onDismiss)
                if (photos.size > 1) {
                    Text(
                        "${pager.currentPage + 1} / ${photos.size}",
                        style = MaterialTheme.typography.titleSmall,
                        color = Ot.colors.foreground,
                        modifier = Modifier.padding(start = OtTokens.Space.sm),
                    )
                }
            }
        }
    }
}

@Composable
private fun ViewerPage(view: FileView, onDownload: (FileView) -> Unit) {
    val context = LocalContext.current
    val saved = view.file.savedUri
    val full by produceState<ImageBitmap?>(null, saved) { value = saved?.let { fullImage(context, it) } }
    val small = rememberFileImage(view.file)
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        val image = full ?: small
        if (image != null) {
            Image(image, contentDescription = view.file.name, contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize())
        }
        if (full == null && view.state == FileState.AVAILABLE && view.transfer == null) {
            OtButton("Télécharger", { onDownload(view) }, kind = ButtonKind.Primary, icon = OtIcons.Download)
        }
    }
}
