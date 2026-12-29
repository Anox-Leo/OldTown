package dev.oldtown.android.screens

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.core.net.toUri
import com.github.takahirom.roborazzi.captureScreenRoboImage
import dev.oldtown.android.ui.FileState
import dev.oldtown.android.ui.FileView
import dev.oldtown.android.ui.LocalPhotoDecoder
import dev.oldtown.android.ui.LocalThumbnails
import dev.oldtown.android.ui.PhotoDecoder
import dev.oldtown.android.ui.PhotoViewer
import dev.oldtown.android.ui.SystemPhotos
import dev.oldtown.android.ui.VIEWER_FINE_PX
import dev.oldtown.android.ui.VIEWER_PX
import dev.oldtown.android.ui.components.GhostIcon
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.theme.OldTownTheme
import dev.oldtown.core.FileItem
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "fr-rFR-w411dp-h891dp-xxhdpi")
class PhotoViewerCaptureTest(private val theme: String) {
    @get:Rule
    val compose = createComposeRule()

    @get:Rule
    val folder = TemporaryFolder()

    private val longestSides = CopyOnWriteArrayList<Int>()

    private val decoder = PhotoDecoder { context, uri, side ->
        SystemPhotos.decode(context, uri, side)?.also { longestSides += maxOf(it.bitmap.width, it.bitmap.height) }
    }

    private fun photoFile(): File {
        val bitmap = SamplePhotos.portrait(3600, 4800, 0xFFF4F1E8.toInt(), 0xFF2F5F8A.toInt(), 0xFFF1C27D.toInt(), 0xFFB04A5A.toInt())
        val canvas = Canvas(bitmap)
        val line = Paint().apply { color = Color.BLACK; strokeWidth = 3f }
        for (x in 0..3600 step 12) canvas.drawLine(x.toFloat(), 0f, x.toFloat(), 900f, line)
        return folder.newFile("photo.jpg").also { file ->
            file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 92, it) }
            bitmap.recycle()
        }
    }

    private fun open() {
        val uri = photoFile().toUri().toString()
        val photos = (1..5).map { FileView(FileItem("b$it", "photo-$it.jpg", "image/jpeg", 10u, uri), FileState.SAVED, null) }
        compose.setContent {
            OldTownTheme(dark = theme == ScreensCaptureTest.NIGHT) {
                CompositionLocalProvider(LocalPhotoDecoder provides decoder, LocalThumbnails provides FakeThumbnails) {
                    PhotoViewer(photos, start = 1, onDownload = {}, onDismiss = {}) {
                        GhostIcon(OtIcons.Send, "Action d'essai", {})
                        GhostIcon(OtIcons.Trash, "Autre action d'essai", {})
                    }
                }
            }
        }
        compose.waitUntil(20_000) { longestSides.isNotEmpty() }
        compose.waitForIdle()
    }

    private fun record(name: String) = captureScreenRoboImage("build/outputs/roborazzi/$name-$theme.png")

    @Test
    fun fitted() {
        open()
        record("visionneuse-ajustee")
        assertEquals(listOf(VIEWER_PX), longestSides)
    }

    @Test
    fun enlarged() {
        open()
        compose.onNodeWithTag("viewer").performTouchInput { doubleClick(Offset(width * 0.3f, height * 0.25f)) }
        compose.waitUntil(20_000) { longestSides.size == 2 }
        compose.waitForIdle()
        record("visionneuse-agrandie")
        assertEquals(listOf(VIEWER_PX, VIEWER_FINE_PX), longestSides)
    }

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun themes() = listOf(ScreensCaptureTest.NIGHT, ScreensCaptureTest.PARCHMENT)
    }
}
