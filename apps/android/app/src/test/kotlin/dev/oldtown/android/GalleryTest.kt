package dev.oldtown.android

import dev.oldtown.android.ui.MAX_POST_FILES
import dev.oldtown.android.ui.MEDIA_PAGE
import dev.oldtown.android.ui.MediaAccess
import dev.oldtown.android.ui.PendingFile
import dev.oldtown.android.ui.SheetHeights
import dev.oldtown.android.ui.canCheck
import dev.oldtown.android.ui.chosenLabel
import dev.oldtown.android.ui.isChecked
import dev.oldtown.android.ui.mediaAccess
import dev.oldtown.android.ui.needsMore
import dev.oldtown.android.ui.sheetHeights
import dev.oldtown.android.ui.togglePending
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GalleryTest {
    private fun photo(n: Int) = PendingFile("content://media/external/images/media/$n", "IMG_$n.jpg", "image/jpeg", 1_000L)

    @Test
    fun theSheetTakesTheKeyboardHeightThenEightyFivePercent() {
        assertEquals(SheetHeights(low = 800f, high = 1700f), sheetHeights(2000f, 800f))
    }

    @Test
    fun withoutAKnownKeyboardTheSheetTakesThirtyFivePercent() {
        assertEquals(SheetHeights(low = 700f, high = 1700f), sheetHeights(2000f, null))
    }

    @Test
    fun anImplausibleKeyboardHeightIsIgnored() {
        assertEquals(700f, sheetHeights(2000f, 120f).low)
        assertEquals(700f, sheetHeights(2000f, 1500f).low)
    }

    @Test
    fun accessIsFullPartialOrNone() {
        assertEquals(MediaAccess.FULL, mediaAccess(images = true, videos = true, userSelected = false))
        assertEquals(MediaAccess.FULL, mediaAccess(images = true, videos = false, userSelected = true))
        assertEquals(MediaAccess.PARTIAL, mediaAccess(images = false, videos = false, userSelected = true))
        assertEquals(MediaAccess.NONE, mediaAccess(images = false, videos = false, userSelected = false))
    }

    @Test
    fun theNextPageLoadsNearTheEndOfWhatIsLoaded() {
        assertFalse(needsMore(lastVisible = 10, loaded = MEDIA_PAGE, exhausted = false))
        assertTrue(needsMore(lastVisible = MEDIA_PAGE - 10, loaded = MEDIA_PAGE, exhausted = false))
        assertFalse(needsMore(lastVisible = MEDIA_PAGE - 1, loaded = MEDIA_PAGE, exhausted = true))
        assertFalse(needsMore(lastVisible = 0, loaded = 0, exhausted = false))
    }

    @Test
    fun aCheckedCellIsAnAttachedFileAndUncheckingRemovesIt() {
        val attached = togglePending(listOf(photo(1)), photo(2))
        assertTrue(isChecked(attached, photo(2).uri))
        val after = togglePending(attached, photo(1))
        assertFalse(isChecked(after, photo(1).uri))
        assertEquals(listOf(photo(2)), after)
    }

    @Test
    fun aFullPostRefusesANewCellButStillUnchecks() {
        val full = (1..MAX_POST_FILES).map(::photo)
        assertFalse(canCheck(full, photo(99).uri))
        assertTrue(canCheck(full, photo(3).uri))
        assertTrue(canCheck(full.drop(1), photo(99).uri))
    }

    @Test
    fun theRaisedSheetSaysHowManyAreChosen() {
        assertNull(chosenLabel(0))
        assertEquals("1 choisi", chosenLabel(1))
        assertEquals("3 choisis", chosenLabel(3))
    }
}
