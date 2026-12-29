package dev.oldtown.android

import android.graphics.Bitmap
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.test.TouchInjectionScope
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pinch
import androidx.compose.ui.test.swipeLeft
import androidx.core.graphics.createBitmap
import androidx.test.espresso.Espresso
import dev.oldtown.android.ui.DecodedPhoto
import dev.oldtown.android.ui.FileState
import dev.oldtown.android.ui.FileView
import dev.oldtown.android.ui.LocalPhotoDecoder
import dev.oldtown.android.ui.LocalThumbnails
import dev.oldtown.android.ui.PhotoDecoder
import dev.oldtown.android.ui.PhotoViewer
import dev.oldtown.android.ui.ThumbnailLoader
import dev.oldtown.android.ui.VIEWER_FINE_PX
import dev.oldtown.android.ui.VIEWER_PX
import dev.oldtown.android.ui.theme.OldTownTheme
import dev.oldtown.core.FileItem
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "fr-rFR-w411dp-h891dp-xhdpi")
class PhotoViewerTest {
    @get:Rule
    val compose = createComposeRule()

    private data class Decoding(val uri: String, val side: Int, val bitmap: Bitmap)

    private val decodings = CopyOnWriteArrayList<Decoding>()
    private var reduced = true
    private var dismissed = 0
    private var slow: CountDownLatch? = null

    private val decoder = PhotoDecoder { _, uri, side ->
        val bitmap = createBitmap(side / 16, side / 32)
        decodings += Decoding(uri, side, bitmap)
        if (side == VIEWER_FINE_PX) slow?.await()
        DecodedPhoto(bitmap, reduced)
    }

    private fun photo(n: Int) = FileView(
        FileItem("b$n", "photo-$n.jpg", "image/jpeg", 10u, "content://media/external/images/media/$n"),
        FileState.SAVED,
        null,
    )

    private fun open(count: Int = 3) {
        compose.setContent {
            OldTownTheme(dark = true) {
                CompositionLocalProvider(LocalPhotoDecoder provides decoder, LocalThumbnails provides ThumbnailLoader { _, _, _ -> null }) {
                    PhotoViewer((1..count).map(::photo), 0, {}, { dismissed++ }) { Text("action ${it.file.name}") }
                }
            }
        }
        waitForDecoding(VIEWER_PX)
    }

    private fun waitForDecoding(side: Int) {
        compose.waitUntil(5_000) { decodings.any { it.side == side } }
        compose.waitForIdle()
    }

    private fun touch(block: TouchInjectionScope.() -> Unit) {
        compose.onNodeWithTag("viewer").performTouchInput(block)
        compose.waitForIdle()
    }

    private fun bounds(n: Int = 1): Rect {
        val coordinates = compose.onNodeWithContentDescription("photo-$n.jpg").fetchSemanticsNode().layoutInfo.coordinates
        return coordinates.findRootCoordinates().localBoundingBoxOf(coordinates, clipBounds = false)
    }

    private fun drag(from: Offset, by: Offset) = touch {
        down(from)
        repeat(10) { moveBy(by / 10f) }
        up()
    }

    @Test
    fun fittedASwipeChangesPhoto() {
        open()
        compose.onNodeWithText("1 / 3").assertIsDisplayed()
        touch { swipeLeft() }
        compose.onNodeWithText("2 / 3").assertIsDisplayed()
        compose.onNodeWithText("action photo-2.jpg").assertIsDisplayed()
    }

    @Test
    fun enlargedADragMovesThePhotoAndKeepsThePage() {
        open()
        val fitted = bounds()
        touch { doubleClick(center) }
        val near = bounds()
        assertEquals(fitted.width * 2.5f, near.width, 1f)
        drag(Offset(600f, 800f), Offset(-200f, 0f))
        compose.onNodeWithText("1 / 3").assertIsDisplayed()
        assertTrue(bounds().left < near.left - 100f)
        repeat(4) { touch { swipeLeft() } }
        compose.onNodeWithText("1 / 3").assertIsDisplayed()
        assertEquals(fitted.right, bounds().right, 1f)
    }

    @Test
    fun aSecondDoubleTapGivesTheSwipeBackToThePager() {
        open()
        val fitted = bounds()
        touch { doubleClick(center) }
        touch { advanceEventTime(1_000); doubleClick(center) }
        assertEquals(fitted, bounds())
        touch { swipeLeft() }
        compose.onNodeWithText("2 / 3").assertIsDisplayed()
    }

    @Test
    fun pinchingEnlargesWithoutChangingPhoto() {
        open()
        val fitted = bounds()
        touch { pinch(center - Offset(60f, 0f), center - Offset(200f, 0f), center + Offset(60f, 0f), center + Offset(200f, 0f)) }
        assertTrue(bounds().width > fitted.width * 1.5f)
        compose.onNodeWithText("1 / 3").assertIsDisplayed()
        touch { pinch(center - Offset(300f, 0f), center - Offset(30f, 0f), center + Offset(300f, 0f), center + Offset(30f, 0f)) }
        assertEquals(fitted, bounds())
    }

    @Test
    fun aSecondFingerDuringASwipeLeavesThePagerOnAWholePage() {
        open()
        touch {
            down(0, Offset(600f, 800f))
            repeat(5) { moveBy(0, Offset(-20f, 0f)) }
            down(1, Offset(200f, 800f))
            repeat(5) {
                updatePointerBy(0, Offset(20f, 0f))
                updatePointerBy(1, Offset(-20f, 0f))
                move()
            }
            up(0)
            up(1)
        }
        compose.onNodeWithText("1 / 3").assertIsDisplayed()
        val shown = bounds()
        assertTrue(shown.left <= 0f && shown.right >= 822f)
    }

    @Test
    fun theFineImageIsDecodedOnceEnlargedAndReleasedWhenFitted() {
        open()
        assertTrue(decodings.none { it.side == VIEWER_FINE_PX })
        touch { doubleClick(center) }
        waitForDecoding(VIEWER_FINE_PX)
        val fine = decodings.single { it.side == VIEWER_FINE_PX }.bitmap
        assertFalse(fine.isRecycled)
        touch { advanceEventTime(1_000); doubleClick(center) }
        compose.waitUntil(5_000) { fine.isRecycled }
        assertEquals(listOf(VIEWER_PX, VIEWER_FINE_PX), decodings.map { it.side })
        assertFalse(decodings.first().bitmap.isRecycled)
    }

    @Test
    fun aFineImageThatComesTooLateIsReleased() {
        val gate = CountDownLatch(1).also { slow = it }
        open()
        touch { doubleClick(center) }
        waitForDecoding(VIEWER_FINE_PX)
        touch { advanceEventTime(1_000); doubleClick(center) }
        gate.countDown()
        compose.waitUntil(5_000) { decodings.single { it.side == VIEWER_FINE_PX }.bitmap.isRecycled }
    }

    @Test
    fun aPhotoShownWholeIsNotDecodedAgain() {
        reduced = false
        open()
        touch { doubleClick(center) }
        assertEquals(listOf(VIEWER_PX), decodings.map { it.side })
    }

    @Test
    fun backAndTheCrossCloseTheViewer() {
        open(count = 1)
        touch { doubleClick(center) }
        Espresso.pressBack()
        compose.waitForIdle()
        assertEquals(1, dismissed)
        compose.onNodeWithContentDescription("Fermer").performClick()
        assertEquals(2, dismissed)
    }
}
