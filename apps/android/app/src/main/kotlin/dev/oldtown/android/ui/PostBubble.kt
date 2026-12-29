package dev.oldtown.android.ui

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtTokens
import dev.oldtown.core.FileItem
import dev.oldtown.core.Received

fun interface PostThumbs {
    fun decode(file: FileItem): ImageBitmap?
}

val WebpThumbs = PostThumbs { file ->
    file.thumb?.let { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() }
}

val LocalPostThumbs = compositionLocalOf { WebpThumbs }

@Composable
fun rememberFileImage(file: FileItem): ImageBitmap? {
    val thumbs = LocalPostThumbs.current
    val embedded = remember(file.blobId, file.thumb, thumbs) { thumbs.decode(file) }
    val saved = file.savedUri
    val local = rememberThumbnail(
        if (saved != null) {
            PendingFile(saved, file.name, file.mime, file.size.toLong())
        } else {
            PendingFile(file.blobId, file.name, "", 0)
        },
        TILE_PX,
    )
    return local ?: embedded
}

private const val TILE_PX = 768

private val MOSAIC = 268.dp
val POST_WIDTH = MOSAIC
private val GAP = OtTokens.Space.xs
private val HALF = (MOSAIC - GAP) / 2
private const val MIN_RATIO = 0.75f
private const val MAX_RATIO = 1.6f
private const val VIDEO_RATIO = 16f / 9f

data class FileView(val file: FileItem, val state: FileState, val transfer: Transfer?, val failure: Failure? = null) {
    val idle: Boolean get() = transfer == null && failure == null
}

fun canDownload(view: FileView): Boolean = view.state == FileState.AVAILABLE && view.idle

fun downloadAllEnabled(views: List<FileView>): Boolean = views.none { it.transfer != null } && views.any(::canDownload)

fun viewsOf(item: Received, transfers: List<Transfer>, nowMs: Long): List<FileView> =
    filesOf(item).map { file ->
        val id = if (item.files.isEmpty()) item.msgId else blobTransferId(item.msgId, file.blobId)
        val t = transfers.firstOrNull { !it.upload && it.id == id }
        val state = fileState(file, item.outgoing, item.createdAtMs, nowMs)
        val expired = t?.error?.kind == ErrorKind.FILE_EXPIRED && state == FileState.AVAILABLE
        FileView(
            file,
            if (expired) FileState.EXPIRED else state,
            t?.takeIf { it.error == null },
            t?.error?.takeIf { !expired && state == FileState.AVAILABLE },
        )
    }

fun failedViews(views: List<FileView>): List<FileView> = views.filter { it.failure != null }

fun transferIdOf(item: Received, view: FileView): String =
    if (item.files.isEmpty()) item.msgId else blobTransferId(item.msgId, view.file.blobId)

@Composable
fun PostContent(
    files: List<FileView>,
    onFile: (FileView) -> Unit,
    onDownload: (FileView) -> Unit,
    timeOver: (@Composable () -> Unit)?,
    onSelect: (() -> Unit)? = null,
) {
    val layout = remember(files) { postLayout(files.map { it.file }) }
    val views = files.associateBy { it.file.blobId }
    Column(verticalArrangement = Arrangement.spacedBy(OtTokens.Space.xs)) {
        if (layout.tiles.isNotEmpty()) {
            Box {
                Mosaic(layout.tiles.mapNotNull { views[it.blobId] }, layout.more, onFile, onSelect)
                if (timeOver != null) Box(Modifier.align(Alignment.BottomEnd).padding(6.dp)) { timeOver() }
            }
        }
        for (doc in layout.documents) {
            val view = views[doc.blobId] ?: continue
            if (doc.isPdf()) PdfPreview(view, onFile, onSelect)
            DocumentRow(view, onFile, onDownload, onSelect)
        }
    }
}

@Composable
private fun Mosaic(tiles: List<FileView>, more: Int, onFile: (FileView) -> Unit, onSelect: (() -> Unit)?) {
    val last = tiles.lastIndex
    fun extra(i: Int) = if (i == last && more > 0) more else 0
    Column(Modifier.width(MOSAIC).testTag("mosaic"), verticalArrangement = Arrangement.spacedBy(GAP)) {
        when (tiles.size) {
            1 -> {
                val image = rememberFileImage(tiles[0].file)
                val ratio = when {
                    image != null -> (image.width.toFloat() / image.height).coerceIn(MIN_RATIO, MAX_RATIO)
                    tiles[0].file.isVideo() -> VIDEO_RATIO
                    else -> 1f
                }
                Tile(tiles[0], MOSAIC, MOSAIC / ratio, 0, onFile, onSelect)
            }
            2 -> Row(horizontalArrangement = Arrangement.spacedBy(GAP)) {
                Tile(tiles[0], HALF, HALF, 0, onFile, onSelect)
                Tile(tiles[1], HALF, HALF, extra(1), onFile, onSelect)
            }
            3 -> {
                Tile(tiles[0], MOSAIC, HALF, 0, onFile, onSelect)
                Row(horizontalArrangement = Arrangement.spacedBy(GAP)) {
                    Tile(tiles[1], HALF, HALF, 0, onFile, onSelect)
                    Tile(tiles[2], HALF, HALF, extra(2), onFile, onSelect)
                }
            }
            else -> for (row in tiles.chunked(2).withIndex()) {
                Row(horizontalArrangement = Arrangement.spacedBy(GAP)) {
                    row.value.forEachIndexed { j, view -> Tile(view, HALF, HALF, extra(row.index * 2 + j), onFile, onSelect) }
                }
            }
        }
    }
}

@Composable
private fun Tile(view: FileView, width: Dp, height: Dp, more: Int, onFile: (FileView) -> Unit, onSelect: (() -> Unit)?) {
    val c = Ot.colors
    val file = view.file
    val preview = showsPreview(view.state)
    val image = rememberFileImage(file)?.takeIf { preview }
    Box(
        Modifier
            .size(width, height)
            .clip(RoundedCornerShape(OtTokens.Radius.control))
            .background(if (preview) c.tile else c.screen.copy(alpha = 0.6f))
            .clickable(enabled = preview && view.transfer == null, role = Role.Image) { onFile(view) }
            .semantics { contentDescription = file.name }
            .selectAction(onSelect)
            .testTag("tile"),
        contentAlignment = Alignment.Center,
    ) {
        when {
            !preview -> ExpiredMark()
            image != null ->
                Image(image, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
            else -> Icon(if (file.isVideo()) OtIcons.Video else OtIcons.Image, null, tint = c.muted, modifier = Modifier.size(28.dp))
        }
        if (preview && file.isVideo() && more == 0) {
            Box(
                Modifier.size(40.dp).clip(CircleShape).background(c.backdrop),
                contentAlignment = Alignment.Center,
            ) {
                Icon(OtIcons.Play, "Lire", tint = c.onAvatar, modifier = Modifier.size(18.dp))
            }
            file.durationMs?.let { DurationPill(it.toLong(), Modifier.align(Alignment.BottomStart).padding(6.dp)) }
        }
        if (view.state == FileState.AVAILABLE && view.idle && more == 0) {
            Box(
                Modifier.align(Alignment.TopEnd).padding(6.dp).size(28.dp).clip(CircleShape).background(c.backdrop),
                contentAlignment = Alignment.Center,
            ) {
                Icon(OtIcons.Download, null, tint = c.onAvatar, modifier = Modifier.size(16.dp))
            }
        }
        if (view.transfer != null) Progress(view.transfer)
        if (more > 0) {
            Box(Modifier.matchParentSize().background(c.backdrop), contentAlignment = Alignment.Center) {
                Text(
                    "+$more",
                    style = MaterialTheme.typography.headlineSmall.copy(fontWeight = FontWeight.SemiBold),
                    color = c.onAvatar,
                    modifier = Modifier.testTag("more"),
                )
            }
        }
    }
}

@Composable
private fun ExpiredMark() {
    val c = Ot.colors
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
        modifier = Modifier.testTag("expired"),
    ) {
        Icon(OtIcons.Clock, null, tint = c.muted, modifier = Modifier.size(20.dp))
        Text("Expiré", style = MaterialTheme.typography.bodySmall, color = c.muted)
    }
}

@Composable
private fun Progress(transfer: Transfer) {
    val c = Ot.colors
    Box(Modifier.size(44.dp).clip(CircleShape).background(c.backdrop), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(
            progress = { if (transfer.total > 0) transfer.done.toFloat() / transfer.total else 0f },
            modifier = Modifier.size(30.dp),
            color = c.onAvatar,
            trackColor = c.onAvatar.copy(alpha = 0.25f),
            strokeWidth = 3.dp,
        )
    }
}

@Composable
private fun PdfPreview(view: FileView, onFile: (FileView) -> Unit, onSelect: (() -> Unit)?) {
    val image = rememberFileImage(view.file)?.takeIf { showsPreview(view.state) } ?: return
    Image(
        image,
        contentDescription = null,
        contentScale = ContentScale.Crop,
        alignment = Alignment.TopCenter,
        modifier = Modifier
            .width(MOSAIC)
            .height(120.dp)
            .clip(RoundedCornerShape(OtTokens.Radius.control))
            .background(Ot.colors.onAvatar)
            .clickable { onFile(view) }
            .selectAction(onSelect)
            .testTag("pdf-preview"),
    )
}

private fun FileIcon.vector(): ImageVector = when (this) {
    FileIcon.IMAGE -> OtIcons.Image
    FileIcon.VIDEO -> OtIcons.Video
    FileIcon.TEXT -> OtIcons.FileText
    FileIcon.FILE -> OtIcons.File
}

@Composable
private fun DocumentRow(
    view: FileView,
    onFile: (FileView) -> Unit,
    onDownload: (FileView) -> Unit,
    onSelect: (() -> Unit)?,
) {
    val c = Ot.colors
    val file = view.file
    val expired = view.state == FileState.EXPIRED
    Row(
        Modifier
            .width(MOSAIC)
            .alpha(if (expired) 0.55f else 1f)
            .clip(RoundedCornerShape(OtTokens.Radius.control))
            .clickable(enabled = view.state == FileState.SAVED) { onFile(view) }
            .selectAction(onSelect)
            .padding(horizontal = OtTokens.Space.sm, vertical = 6.dp)
            .testTag("document"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(40.dp).clip(RoundedCornerShape(OtTokens.Radius.control)).background(c.screen.copy(alpha = 0.6f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(fileIcon(file.mime).vector(), null, tint = c.primaryText, modifier = Modifier.size(20.dp))
        }
        Spacer(Modifier.width(OtTokens.Space.md))
        Column(Modifier.weight(1f)) {
            Text(
                file.name,
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
                color = c.foreground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (expired) {
                    Icon(OtIcons.Clock, null, tint = c.muted, modifier = Modifier.size(12.dp))
                    Spacer(Modifier.width(4.dp))
                }
                Text(
                    if (expired) "Expiré" else fileMeta(file),
                    style = MaterialTheme.typography.bodySmall,
                    color = c.muted,
                )
            }
        }
        when {
            view.transfer != null -> CircularProgressIndicator(
                progress = { if (view.transfer.total > 0) view.transfer.done.toFloat() / view.transfer.total else 0f },
                modifier = Modifier.size(24.dp),
                color = c.primary,
                trackColor = c.border,
                strokeWidth = 3.dp,
            )
            canDownload(view) -> Box(
                Modifier
                    .size(36.dp)
                    .clip(CircleShape)
                    .background(c.primary)
                    .clickable(role = Role.Button) { onDownload(view) }
                    .testTag("download"),
                contentAlignment = Alignment.Center,
            ) {
                Icon(OtIcons.Download, "Télécharger", tint = c.onPrimary, modifier = Modifier.size(18.dp))
            }
        }
    }
}

@Composable
fun DownloadAll(enabled: Boolean, onClick: () -> Unit) {
    val c = Ot.colors
    Row(
        Modifier
            .clip(RoundedCornerShape(OtTokens.Radius.control))
            .alpha(if (enabled) 1f else 0.4f)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = OtTokens.Space.sm, vertical = 6.dp)
            .testTag("download-all"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(OtIcons.Download, null, tint = c.primaryText, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(6.dp))
        Text(
            "Tout télécharger",
            style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold),
            color = c.primaryText,
        )
    }
}
