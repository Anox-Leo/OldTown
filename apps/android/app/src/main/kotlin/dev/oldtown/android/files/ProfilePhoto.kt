package dev.oldtown.android.files

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.net.Uri
import androidx.core.graphics.createBitmap
import dev.oldtown.android.ui.Crop
import dev.oldtown.android.ui.ImageSize
import dev.oldtown.android.ui.PHOTO_SIDE
import dev.oldtown.android.ui.decodeSize
import dev.oldtown.android.ui.photoThatFits
import dev.oldtown.android.ui.square
import java.io.ByteArrayOutputStream
import java.io.IOException

object ProfilePhoto {
    fun decode(context: Context, uri: Uri): Bitmap? = try {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
            val (w, h) = decodeSize(info.size.width, info.size.height)
            decoder.setTargetSize(w, h)
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
    } catch (_: IOException) {
        null
    } catch (_: SecurityException) {
        null
    } catch (_: RuntimeException) {
        null
    }

    fun encode(image: Bitmap, crop: Crop): ByteArray? {
        val (sx, sy, side) = square(ImageSize(image.width.toFloat(), image.height.toFloat()), crop)
        val out = createBitmap(PHOTO_SIDE, PHOTO_SIDE)
        try {
            Canvas(out).drawBitmap(
                image,
                Rect(sx.toInt(), sy.toInt(), (sx + side).toInt(), (sy + side).toInt()),
                RectF(0f, 0f, PHOTO_SIDE.toFloat(), PHOTO_SIDE.toFloat()),
                Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG),
            )
            return photoThatFits { quality ->
                ByteArrayOutputStream().use { bytes ->
                    if (out.compress(Bitmap.CompressFormat.WEBP_LOSSY, quality, bytes)) bytes.toByteArray() else null
                }
            }
        } finally {
            out.recycle()
        }
    }
}
