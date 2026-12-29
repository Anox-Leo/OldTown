package dev.oldtown.android

import dev.oldtown.android.ui.DOUBLE_TAP_ZOOM
import dev.oldtown.android.ui.FITTED
import dev.oldtown.android.ui.ImageSize
import dev.oldtown.android.ui.PanBounds
import dev.oldtown.android.ui.VIEWER_MAX_ZOOM
import dev.oldtown.android.ui.Zoom
import dev.oldtown.android.ui.between
import dev.oldtown.android.ui.clampPan
import dev.oldtown.android.ui.doubleTapped
import dev.oldtown.android.ui.fittedSize
import dev.oldtown.android.ui.panBounds
import dev.oldtown.android.ui.settled
import dev.oldtown.android.ui.zoomAt
import org.junit.Assert.assertEquals
import org.junit.Test

class ZoomTest {
    private val screen = ImageSize(1000f, 2000f)
    private val wide = ImageSize(4000f, 2000f)
    private val tall = ImageSize(1000f, 4000f)

    private fun contentUnder(zoom: Zoom, x: Float, y: Float): Pair<Float, Float> =
        (x - screen.width / 2 - zoom.x) / zoom.scale to (y - screen.height / 2 - zoom.y) / zoom.scale

    private fun assertStaysUnderTheFinger(from: Zoom, scale: Float, x: Float, y: Float) {
        val before = contentUnder(from, x, y)
        val after = contentUnder(zoomAt(screen, from, scale, x, y), x, y)
        assertEquals(before.first, after.first, 0.01f)
        assertEquals(before.second, after.second, 0.01f)
    }

    @Test
    fun theImageIsFittedWithBandsOnOneAxis() {
        assertEquals(ImageSize(1000f, 500f), fittedSize(wide, screen))
        assertEquals(ImageSize(500f, 2000f), fittedSize(tall, screen))
    }

    @Test
    fun theTouchedPointStaysUnderTheFinger() {
        val center = 500f to 1000f
        val imageCorner = 0f to 750f
        val screenCorner = 1000f to 2000f
        val band = 300f to 200f
        for ((x, y) in listOf(center, imageCorner, screenCorner, band)) {
            assertStaysUnderTheFinger(FITTED, DOUBLE_TAP_ZOOM, x, y)
            assertStaysUnderTheFinger(Zoom(2f, 120f, -80f), 4f, x, y)
            assertStaysUnderTheFinger(Zoom(4f, 120f, -80f), 1.5f, x, y)
        }
        assertEquals(Zoom(2.5f, 0f, 0f), zoomAt(screen, FITTED, 2.5f, 500f, 1000f))
    }

    @Test
    fun theScaleIsKeptBetweenOneAndTheMaximumWithoutMovingThePoint() {
        assertEquals(VIEWER_MAX_ZOOM, zoomAt(screen, FITTED, 40f, 0f, 0f).scale)
        assertEquals(1f, zoomAt(screen, Zoom(2f, 0f, 0f), 0.1f, 0f, 0f).scale)
        assertStaysUnderTheFinger(Zoom(3f, 50f, 60f), 40f, 200f, 700f)
    }

    @Test
    fun aWideImageMovesSidewaysBeforeItMovesUpAndDown() {
        assertEquals(PanBounds(0f, 0f), panBounds(wide, screen, 1f))
        assertEquals(PanBounds(750f, 0f), panBounds(wide, screen, 2.5f))
        assertEquals(PanBounds(2000f, 250f), panBounds(wide, screen, 5f))
    }

    @Test
    fun aTallImageMovesUpAndDownBeforeItMovesSideways() {
        assertEquals(PanBounds(0f, 500f), panBounds(tall, screen, 1.5f))
        assertEquals(PanBounds(125f, 1500f), panBounds(tall, screen, 2.5f))
    }

    @Test
    fun thePanStopsAtTheEdgesOfTheImage() {
        assertEquals(Zoom(2.5f, 750f, 0f), clampPan(wide, screen, Zoom(2.5f, 9000f, 9000f)))
        assertEquals(Zoom(2.5f, -125f, -1500f), clampPan(tall, screen, Zoom(2.5f, -9000f, -9000f)))
        assertEquals(Zoom(2.5f, 40f, 60f), clampPan(tall, screen, Zoom(2.5f, 40f, 60f)))
        assertEquals(FITTED, clampPan(tall, screen, Zoom(1f, 40f, 60f)))
    }

    @Test
    fun aDoubleTapInABandShowsTheNearestEdge() {
        val square = ImageSize(1000f, 1000f)
        assertEquals(Zoom(2.5f, 0f, 250f), doubleTapped(square, screen, FITTED, 500f, 100f))
        assertEquals(Zoom(2.5f, 750f, -250f), doubleTapped(square, screen, FITTED, 0f, 1950f))
    }

    @Test
    fun aSecondDoubleTapComesBackToTheFittedImage() {
        val near = doubleTapped(tall, screen, FITTED, 400f, 700f)
        assertEquals(DOUBLE_TAP_ZOOM, near.scale)
        assertEquals(FITTED, doubleTapped(tall, screen, near, 900f, 100f))
        assertEquals(FITTED, doubleTapped(tall, screen, Zoom(1.3f, 0f, 0f), 900f, 100f))
    }

    @Test
    fun aBarelyEnlargedImageSettlesBackToFitted() {
        assertEquals(FITTED, settled(Zoom(1.05f, 10f, 0f)))
        assertEquals(Zoom(1.2f, 10f, 0f), settled(Zoom(1.2f, 10f, 0f)))
    }

    @Test
    fun thePointStaysUnderTheFingerAllAlongTheAnimation() {
        val target = zoomAt(screen, FITTED, DOUBLE_TAP_ZOOM, 200f, 1700f)
        val expected = contentUnder(FITTED, 200f, 1700f)
        for (step in 0..10) {
            val seen = contentUnder(between(FITTED, target, step / 10f), 200f, 1700f)
            assertEquals(expected.first, seen.first, 0.01f)
            assertEquals(expected.second, seen.second, 0.01f)
        }
        assertEquals(target, between(FITTED, target, 1f))
    }
}
