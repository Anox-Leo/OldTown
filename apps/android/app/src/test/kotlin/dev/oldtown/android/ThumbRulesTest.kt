package dev.oldtown.android

import dev.oldtown.android.files.MAX_THUMB_BYTES
import dev.oldtown.android.files.durationOf
import dev.oldtown.android.files.firstThatFits
import dev.oldtown.android.files.isWebp
import dev.oldtown.android.files.scaledSize
import dev.oldtown.android.files.thumbIndices
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ThumbRulesTest {
    private fun webp(size: Int) = "RIFF".toByteArray() + ByteArray(4) + "WEBP".toByteArray() + ByteArray(size - 12)

    @Test
    fun theFirstFourVisualFilesGetAThumbnailWhereverTheyAre() {
        val mimes = listOf(
            "application/zip", "image/jpeg", "video/mp4", "text/plain",
            "application/pdf", "image/png", "image/webp",
        )
        assertEquals(setOf(1, 2, 4, 5), thumbIndices(mimes))
    }

    @Test
    fun aDocumentOtherThanAPdfHasNoThumbnail() {
        assertEquals(emptySet<Int>(), thumbIndices(listOf("application/zip", "application/msword")))
    }

    @Test
    fun theLongestSideIsBroughtToTheLimitWithoutEnlarging() {
        assertEquals(256 to 192, scaledSize(4000, 3000))
        assertEquals(144 to 256, scaledSize(1080, 1920))
        assertEquals(100 to 50, scaledSize(100, 50))
        assertEquals(128 to 1, scaledSize(10_000, 10, 128))
    }

    @Test
    fun theCoreAcceptsOnlyWebp() {
        assertTrue(isWebp(webp(40)))
        assertFalse(isWebp("RIFF\u0000\u0000\u0000\u0000WAVEfmt ".toByteArray()))
        assertFalse(isWebp(ByteArray(8)))
    }

    @Test
    fun qualityThenSizeDropUntilTheThumbnailFits() {
        val tried = mutableListOf<Pair<Int, Int>>()
        val bytes = firstThatFits { side, quality ->
            tried += side to quality
            webp(if (side == 192 && quality == 55) MAX_THUMB_BYTES else MAX_THUMB_BYTES + 1)
        }
        assertEquals(MAX_THUMB_BYTES, bytes?.size)
        assertEquals(listOf(256 to 70, 256 to 55, 256 to 40, 256 to 25, 256 to 10, 192 to 70, 192 to 55), tried)
    }

    @Test
    fun aThumbnailThatNeverFitsIsLeftOut() {
        assertNull(firstThatFits { _, _ -> webp(MAX_THUMB_BYTES + 1) })
        assertNull(firstThatFits { _, _ -> null })
    }

    @Test
    fun aDurationIsAnUnsignedMillisecondCount() {
        assertEquals(42_000u, durationOf(42_000))
        assertEquals(UInt.MAX_VALUE, durationOf(Long.MAX_VALUE))
        assertNull(durationOf(-1))
        assertNull(durationOf(null))
    }
}
