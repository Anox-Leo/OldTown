package dev.oldtown.android.files

import android.Manifest
import android.content.ContentResolver
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import androidx.compose.runtime.compositionLocalOf
import dev.oldtown.android.ui.MediaAccess
import dev.oldtown.android.ui.PendingFile
import dev.oldtown.android.ui.mediaAccess
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

interface MediaLibrary {
    fun access(context: Context): MediaAccess

    suspend fun page(context: Context, offset: Int, limit: Int): List<PendingFile>
}

object SystemMediaLibrary : MediaLibrary {
    private val PROJECTION = arrayOf(
        MediaStore.Files.FileColumns._ID,
        MediaStore.Files.FileColumns.MEDIA_TYPE,
        MediaStore.MediaColumns.DISPLAY_NAME,
        MediaStore.MediaColumns.MIME_TYPE,
        MediaStore.MediaColumns.SIZE,
        MediaStore.MediaColumns.DURATION,
    )

    private val VISUAL = "${MediaStore.Files.FileColumns.MEDIA_TYPE} IN (" +
        "${MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE}, ${MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO})"

    override fun access(context: Context): MediaAccess {
        fun granted(permission: String) = context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
        return mediaAccess(
            images = granted(Manifest.permission.READ_MEDIA_IMAGES),
            videos = granted(Manifest.permission.READ_MEDIA_VIDEO),
            userSelected = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
                granted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED),
        )
    }

    override suspend fun page(context: Context, offset: Int, limit: Int): List<PendingFile> = withContext(Dispatchers.IO) {
        val args = Bundle().apply {
            putString(ContentResolver.QUERY_ARG_SQL_SELECTION, VISUAL)
            putStringArray(ContentResolver.QUERY_ARG_SORT_COLUMNS, arrayOf(MediaStore.MediaColumns.DATE_ADDED))
            putInt(ContentResolver.QUERY_ARG_SORT_DIRECTION, ContentResolver.QUERY_SORT_DIRECTION_DESCENDING)
            putInt(ContentResolver.QUERY_ARG_LIMIT, limit)
            putInt(ContentResolver.QUERY_ARG_OFFSET, offset)
        }
        val files = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL)
        context.contentResolver.query(files, PROJECTION, args, null)?.use { c ->
            val id = c.getColumnIndexOrThrow(MediaStore.Files.FileColumns._ID)
            val type = c.getColumnIndexOrThrow(MediaStore.Files.FileColumns.MEDIA_TYPE)
            val name = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME)
            val mime = c.getColumnIndexOrThrow(MediaStore.MediaColumns.MIME_TYPE)
            val size = c.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
            val duration = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DURATION)
            buildList {
                while (c.moveToNext()) {
                    val video = c.getInt(type) == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO
                    val base = if (video) {
                        MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                    } else {
                        MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                    }
                    val uri = ContentUris.withAppendedId(base, c.getLong(id))
                    add(
                        PendingFile(
                            uri = uri.toString(),
                            name = c.getString(name) ?: uri.lastPathSegment.orEmpty(),
                            mime = c.getString(mime) ?: if (video) "video/mp4" else "image/jpeg",
                            size = if (c.isNull(size)) -1L else c.getLong(size),
                            durationMs = if (video && !c.isNull(duration)) c.getLong(duration) else null,
                        ),
                    )
                }
            }
        } ?: emptyList()
    }
}

val LocalMediaLibrary = compositionLocalOf<MediaLibrary> { SystemMediaLibrary }

fun newCameraPhoto(context: Context, now: Date = Date()): Uri? {
    val stamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.ROOT).format(now)
    val values = ContentValues().apply {
        put(MediaStore.MediaColumns.DISPLAY_NAME, "IMG_$stamp.jpg")
        put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg")
        put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/OldTown")
    }
    return context.contentResolver.insert(MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values)
}

fun dropCameraPhoto(context: Context, uri: Uri) {
    context.contentResolver.delete(uri, null, null)
}
