package dev.oldtown.android

import dev.oldtown.android.ui.Crop
import dev.oldtown.android.ui.ImageSize
import dev.oldtown.android.ui.MAX_PHOTO_BYTES
import dev.oldtown.android.ui.MAX_ZOOM
import dev.oldtown.android.ui.PHOTO_QUALITIES
import dev.oldtown.android.ui.Square
import dev.oldtown.android.ui.centered
import dev.oldtown.android.ui.clampCrop
import dev.oldtown.android.ui.cropSide
import dev.oldtown.android.ui.decodeSize
import dev.oldtown.android.ui.dragged
import dev.oldtown.android.ui.photoThatFits
import dev.oldtown.android.ui.square
import dev.oldtown.android.ui.zoomed
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CropTest {
    private val wide = ImageSize(400f, 200f)
    private val tall = ImageSize(300f, 900f)

    @Test
    fun startsFromTheLargestCenteredSquare() {
        assertEquals(Square(100f, 0f, 200f), square(wide, centered(wide)))
        assertEquals(Square(0f, 300f, 300f), square(tall, centered(tall)))
    }

    @Test
    fun zoomShrinksTheSquareBetweenOneAndTheMaximum() {
        assertEquals(100f, cropSide(wide, 2f))
        assertEquals(MAX_ZOOM, zoomed(wide, centered(wide), 10f).zoom)
        assertEquals(1f, zoomed(wide, centered(wide), 0.2f).zoom)
    }

    @Test
    fun draggingMovesTheImageUnderTheFrameWithoutLeavingIt() {
        val start = centered(wide)
        assertEquals(Square(0f, 0f, 200f), square(wide, dragged(wide, start, 50f, 0f, 100f)))
        assertEquals(Square(200f, 0f, 200f), square(wide, dragged(wide, start, -500f, 0f, 100f)))
        val near = zoomed(wide, start, 2f)
        assertEquals(Square(150f, 30f, 100f), square(wide, dragged(wide, near, 0f, 20f, 100f)))
    }

    @Test
    fun zoomingOutBringsTheFrameBackIntoTheImage() {
        val corner = clampCrop(wide, Crop(4f, 0f, 0f))
        assertEquals(Crop(4f, 25f, 25f), corner)
        assertEquals(Crop(1f, 100f, 100f), zoomed(wide, corner, 1f))
    }

    @Test
    fun aLargePhotoIsDecodedWithItsShortSideAtFourTimesTheAvatar() {
        assertEquals(4000 to 1024, decodeSize(16000, 4096))
        assertEquals(1024 to 1365, decodeSize(3000, 4000))
        assertEquals(800 to 600, decodeSize(800, 600))
    }

    @Test
    fun theFirstQualityThatFitsIsKept() {
        val webp = { size: Int -> "RIFF\u0000\u0000\u0000\u0000WEBP".toByteArray() + ByteArray(size) }
        val tried = mutableListOf<Int>()
        val fits = photoThatFits { q -> tried += q; webp(if (q > 60) MAX_PHOTO_BYTES else 100) }
        assertArrayEquals(webp(100), fits)
        assertEquals(listOf(85, 75, 60), tried)
        assertNull(photoThatFits { webp(MAX_PHOTO_BYTES) })
        assertNull(photoThatFits { null })
        assertNull(photoThatFits { ByteArray(10) })
        assertEquals(6, PHOTO_QUALITIES.size)
    }
}
