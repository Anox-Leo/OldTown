package dev.oldtown.android.screens

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import androidx.core.graphics.createBitmap
import dev.oldtown.android.files.ProfilePhoto
import dev.oldtown.android.ui.ImageSize
import dev.oldtown.android.ui.centered
import dev.oldtown.core.ProfilePhotos

object SamplePhotos {
    fun portrait(width: Int, height: Int, sky: Int, ground: Int, skin: Int, shirt: Int): Bitmap {
        val bitmap = createBitmap(width, height)
        val canvas = Canvas(bitmap)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.shader = LinearGradient(0f, 0f, 0f, height.toFloat(), sky, ground, Shader.TileMode.CLAMP)
        canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), paint)
        paint.shader = null
        val cx = width / 2f
        val side = minOf(width, height).toFloat()
        paint.color = shirt
        canvas.drawCircle(cx, height / 2f + side * 0.55f, side * 0.38f, paint)
        paint.color = skin
        canvas.drawCircle(cx, height / 2f - side * 0.04f, side * 0.2f, paint)
        return bitmap
    }

    private fun encoded(bitmap: Bitmap): ByteArray {
        val size = ImageSize(bitmap.width.toFloat(), bitmap.height.toFloat())
        return checkNotNull(ProfilePhoto.encode(bitmap, centered(size))) { "portrait encodé en WebP" }
    }

    val alice by lazy { encoded(portrait(900, 1200, 0xFF6FA8DC.toInt(), 0xFF2F5F8A.toInt(), 0xFFF1C27D.toInt(), 0xFFB04A5A.toInt())) }

    val bob by lazy { encoded(portrait(1200, 900, 0xFFE8B76A.toInt(), 0xFF7A5A2E.toInt(), 0xFF8D5524.toInt(), 0xFF2E6B4F.toInt())) }

    val photos by lazy { ProfilePhotos(alice, mapOf(Sample.BOB to bob)) }
}
