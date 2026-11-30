package dev.oldtown.android.screens

import android.content.Context
import dev.oldtown.android.files.MediaLibrary
import dev.oldtown.android.ui.MediaAccess
import dev.oldtown.android.ui.PendingFile

class FakeMedia(private val access: MediaAccess, private val count: Int = 40) : MediaLibrary {
    override fun access(context: Context): MediaAccess = access

    override suspend fun page(context: Context, offset: Int, limit: Int): List<PendingFile> =
        (offset until minOf(count, offset + limit)).map(::item)

    companion object {
        private val VIDEOS = mapOf(2 to 42_000L, 7 to 128_000L, 12 to 17_000L)

        fun item(n: Int): PendingFile {
            val duration = VIDEOS[n]
            return if (duration != null) {
                PendingFile("content://media/external/video/media/$n", "VID_$n.mp4", "video/mp4", 12_000_000, duration)
            } else {
                PendingFile("content://media/external/images/media/$n", "IMG_$n.jpg", "image/jpeg", 2_400_000)
            }
        }
    }
}
