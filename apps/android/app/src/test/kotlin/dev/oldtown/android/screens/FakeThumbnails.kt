package dev.oldtown.android.screens

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import dev.oldtown.android.ui.ThumbnailLoader

private val SKIES = listOf(
    Color(0xFF3B5B8C) to Color(0xFFE8B86B),
    Color(0xFF2F6B5A) to Color(0xFFB9D88A),
    Color(0xFF6B3F6E) to Color(0xFFF0A07A),
    Color(0xFF8A5A2B) to Color(0xFFF3D9A4),
)

fun fakePhoto(seed: Int, px: Int = 128): ImageBitmap {
    val bitmap = ImageBitmap(px, px)
    val (top, bottom) = SKIES[Math.floorMod(seed, SKIES.size)]
    CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, Canvas(bitmap), Size(px.toFloat(), px.toFloat())) {
        drawRect(Brush.verticalGradient(listOf(top, bottom)))
        drawCircle(Color(0xCCFFFFFF), radius = px / 8f, center = Offset(px * 0.72f, px * 0.3f))
        drawRect(bottom.copy(alpha = 0.7f), topLeft = Offset(0f, px * 0.7f), size = Size(px.toFloat(), px * 0.3f))
    }
    return bitmap
}

val FakeThumbnails = ThumbnailLoader { _, file -> if (file.isVisual) fakePhoto(file.uri.hashCode()) else null }
