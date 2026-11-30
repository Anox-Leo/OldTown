package dev.oldtown.android.files

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.pdf.PdfRenderer
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.util.Log
import androidx.core.graphics.createBitmap
import androidx.core.graphics.scale
import java.io.ByteArrayOutputStream
import java.io.IOException

object Thumbs {
    private const val TAG = "OldTown"

    fun make(context: Context, uri: Uri, mime: String): ByteArray? {
        val bitmap = try {
            when {
                mime.startsWith("image/") -> image(context, uri)
                mime.startsWith("video/") -> videoFrame(context, uri)
                mime == "application/pdf" -> pdfPage(context, uri)
                else -> null
            }
        } catch (e: IOException) {
            skipped(e)
        } catch (e: SecurityException) {
            skipped(e)
        } catch (e: RuntimeException) {
            skipped(e)
        } ?: return null
        try {
            return firstThatFits { side, quality -> webp(bitmap, side, quality) }
        } finally {
            bitmap.recycle()
        }
    }

    fun videoDuration(context: Context, uri: Uri): UInt? = try {
        MediaMetadataRetriever().use { r ->
            r.setDataSource(context, uri)
            durationOf(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull())
        }
    } catch (e: RuntimeException) {
        skipped(e)
    } catch (e: IOException) {
        skipped(e)
    }

    private fun skipped(e: Exception): Nothing? {
        Log.w(TAG, "vignette impossible : ${e.javaClass.simpleName}")
        return null
    }

    private fun image(context: Context, uri: Uri): Bitmap =
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
            val (w, h) = scaledSize(info.size.width, info.size.height)
            decoder.setTargetSize(w, h)
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }

    private fun videoFrame(context: Context, uri: Uri): Bitmap? = MediaMetadataRetriever().use { r ->
        r.setDataSource(context, uri)
        r.getScaledFrameAtTime(-1, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, THUMB_PX, THUMB_PX)
    }

    private fun pdfPage(context: Context, uri: Uri): Bitmap? {
        val pfd = context.contentResolver.openFileDescriptor(uri, "r") ?: return null
        return PdfRenderer(pfd).use { pdf ->
            if (pdf.pageCount == 0) return@use null
            pdf.openPage(0).use { page ->
                val (w, h) = scaledSize(page.width, page.height)
                createBitmap(w, h).also {
                    it.eraseColor(Color.WHITE)
                    page.render(it, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                }
            }
        }
    }

    private fun webp(bitmap: Bitmap, side: Int, quality: Int): ByteArray? {
        val (w, h) = scaledSize(bitmap.width, bitmap.height, side)
        val scaled = if (w == bitmap.width && h == bitmap.height) bitmap else bitmap.scale(w, h)
        return try {
            ByteArrayOutputStream().use { out ->
                if (scaled.compress(Bitmap.CompressFormat.WEBP_LOSSY, quality, out)) out.toByteArray() else null
            }
        } finally {
            if (scaled !== bitmap) scaled.recycle()
        }
    }
}
