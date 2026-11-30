package dev.oldtown.android

import android.content.Context
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeUp
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.oldtown.android.files.LocalMediaLibrary
import dev.oldtown.android.files.MediaLibrary
import dev.oldtown.android.ui.GallerySheet
import dev.oldtown.android.ui.GalleryState
import dev.oldtown.android.ui.GalleryStop
import dev.oldtown.android.ui.MediaAccess
import dev.oldtown.android.ui.PendingFile
import dev.oldtown.android.ui.theme.OldTownTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class GallerySheetTest {
    @get:Rule val compose = createComposeRule()

    private class Library(private val access: MediaAccess) : MediaLibrary {
        override fun access(context: Context) = access

        override suspend fun page(context: Context, offset: Int, limit: Int): List<PendingFile> =
            (offset until minOf(TOTAL, offset + limit)).map {
                PendingFile("content://media/external/images/media/$it", "IMG_$it.jpg", "image/jpeg", 1_000L)
            }
    }

    private lateinit var state: GalleryState
    private var attached = emptyList<PendingFile>()
    private var closed = false
    private var confirmed = false

    private fun show(access: MediaAccess = MediaAccess.FULL) {
        compose.setContent {
            OldTownTheme {
                CompositionLocalProvider(LocalMediaLibrary provides Library(access)) {
                    var chosen by remember { mutableStateOf(emptyList<PendingFile>()) }
                    state = remember { GalleryState(GalleryStop.HIDDEN) }
                    Box(Modifier.fillMaxSize()) {
                        GallerySheet(
                            state = state,
                            low = LOW,
                            high = HIGH,
                            snapOpen = false,
                            imeAbove = { 0 },
                            attached = chosen,
                            onAttached = {
                                chosen = it
                                attached = it
                            },
                            onConfirm = { confirmed = true },
                            onClose = { closed = true },
                        )
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun sheetHeight() = compose.onNodeWithTag("gallery-sheet").fetchSemanticsNode().size.height.toFloat()

    @Test
    fun opensAtTheKeyboardHeight() {
        show()
        assertEquals(GalleryStop.LOW, state.stop)
        assertEquals(LOW, sheetHeight(), 1f)
        compose.onNodeWithTag("camera").assertExists()
        compose.onNodeWithTag("gallery-confirm").assertDoesNotExist()
    }

    @Test
    fun aTappedCellIsAttachedAndTheCheckShowsTheCount() {
        show()
        compose.onAllNodesWithTag("media")[0].performClick()
        compose.onAllNodesWithTag("media")[2].performClick()
        assertEquals(listOf(0, 2).map { "content://media/external/images/media/$it" }, attached.map { it.uri })
        compose.onNode(hasTestTag("gallery-count"), useUnmergedTree = true).assertExists()
        compose.onNodeWithTag("gallery-confirm").performClick()
        assertTrue(confirmed)
        compose.onAllNodesWithTag("media")[0].performClick()
        assertEquals(listOf("content://media/external/images/media/2"), attached.map { it.uri })
    }

    @Test
    fun scrollingUpRaisesTheSheetAndTheVeilLowersIt() {
        show()
        compose.onNodeWithTag("gallery-grid").performTouchInput { swipeUp() }
        compose.waitForIdle()
        assertEquals(GalleryStop.HIGH, state.stop)
        assertEquals(HIGH, sheetHeight(), 1f)
        compose.onNodeWithTag("gallery-scrim").performTouchInput { click(Offset(centerX, 20f)) }
        compose.waitForIdle()
        assertEquals(GalleryStop.LOW, state.stop)
    }

    @Test
    fun draggingDownClosesTheSheet() {
        show()
        compose.onNodeWithTag("gallery-sheet").performTouchInput { swipeDown() }
        compose.waitForIdle()
        assertTrue(closed)
    }

    @Test
    fun withoutAccessTheSheetOffersToAllowIt() {
        show(MediaAccess.NONE)
        compose.onNodeWithTag("allow-media").assertExists()
        compose.onAllNodesWithTag("media").assertCountEquals(0)
        compose.onNodeWithTag("tool-photos").assertExists()
        compose.onNodeWithTag("tool-documents").assertExists()
    }

    @Test
    fun partialAccessOffersToChooseMore() {
        show(MediaAccess.PARTIAL)
        compose.onNodeWithTag("more").assertExists()
    }

    private companion object {
        const val TOTAL = 90
        const val LOW = 700f
        const val HIGH = 1600f
    }
}
