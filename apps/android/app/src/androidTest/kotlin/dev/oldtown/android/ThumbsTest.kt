package dev.oldtown.android

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.oldtown.android.files.MAX_THUMB_BYTES
import dev.oldtown.android.files.Thumbs
import dev.oldtown.android.files.isWebp
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import kotlin.random.Random

@RunWith(AndroidJUnit4::class)
class ThumbsTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val dir = File(context.cacheDir, "thumbs-test").apply { mkdirs() }

    @After
    fun clean() {
        dir.deleteRecursively()
    }

    private fun check(bytes: ByteArray?, longest: Int = 256) {
        assertNotNull(bytes)
        bytes!!
        assertTrue("${bytes.size} octets", bytes.size <= MAX_THUMB_BYTES)
        assertTrue(isWebp(bytes))
        val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        assertTrue(maxOf(decoded.width, decoded.height) <= longest)
    }

    @Test
    fun aLargeNoisyPhotoFitsTheCoreLimit() {
        val random = Random(7)
        val bitmap = Bitmap.createBitmap(3000, 2000, Bitmap.Config.ARGB_8888)
        for (y in 0 until 2000 step 4) for (x in 0 until 3000 step 4) {
            bitmap.setPixel(x, y, Color.rgb(random.nextInt(256), random.nextInt(256), random.nextInt(256)))
        }
        val file = File(dir, "photo.png")
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        check(Thumbs.make(context, Uri.fromFile(file), "image/png"))
    }

    @Test
    fun aPdfShowsItsFirstPage() {
        val file = File(dir, "devis.pdf")
        PdfDocument().apply {
            val page = startPage(PdfDocument.PageInfo.Builder(595, 842, 1).create())
            page.canvas.drawText("Devis cuisine", 72f, 96f, Paint().apply { textSize = 28f })
            finishPage(page)
            file.outputStream().use { writeTo(it) }
            close()
        }
        val bytes = Thumbs.make(context, Uri.fromFile(file), "application/pdf")
        check(bytes)
        val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes!!.size)
        assertEquals(256, decoded.height)
        assertTrue(decoded.width < decoded.height)
    }

    @Test
    fun anUnreadableFileHasNoThumbnail() {
        val file = File(dir, "faux.jpg").apply { writeText("pas une image") }
        assertNull(Thumbs.make(context, Uri.fromFile(file), "image/jpeg"))
        assertNull(Thumbs.videoDuration(context, Uri.fromFile(file)))
    }
}
