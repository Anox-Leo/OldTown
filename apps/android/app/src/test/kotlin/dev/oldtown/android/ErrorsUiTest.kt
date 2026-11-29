package dev.oldtown.android

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.oldtown.android.ui.BRIEF_MS
import dev.oldtown.android.ui.ErrorAction
import dev.oldtown.android.ui.ErrorContext
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.ErrorPlace
import dev.oldtown.android.ui.ThisDevice
import dev.oldtown.android.ui.components.BriefHost
import dev.oldtown.android.ui.components.BriefState
import dev.oldtown.android.ui.components.ErrorBanner
import dev.oldtown.android.ui.components.ErrorState
import dev.oldtown.android.ui.theme.OldTownTheme
import dev.oldtown.android.ui.userError
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ErrorsUiTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun bannerButtonDoesTheGesture() {
        val acted = mutableListOf<ErrorAction>()
        val error = userError(ErrorKind.DEVICE_REVOKED, ErrorContext(ErrorPlace.CONNECTION, admin = false, device = ThisDevice.PHONE))
        compose.setContent { OldTownTheme(dark = true) { ErrorBanner(error, onAction = { acted += it }) } }
        compose.onNodeWithText("Ce téléphone n'a plus accès à OldTown.").assertIsDisplayed()
        compose.onNodeWithText("Le réinstaller").performClick()
        assertEquals(listOf(ErrorAction.REINSTALL), acted)
    }

    @Test
    fun adminDetailsUnfoldTheTechnicalText() {
        val error = userError(ErrorKind.INTERRUPTED, ErrorContext(ErrorPlace.SEND_FILE, admin = true), "transfert : relais injoignable")
        compose.setContent { OldTownTheme(dark = true) { ErrorState(error, onAction = {}) } }
        compose.onNodeWithText("Envoi interrompu").assertIsDisplayed()
        compose.onNodeWithText("transfert : relais injoignable").assertDoesNotExist()
        compose.onNodeWithText("Détails").performClick()
        compose.onNodeWithText("transfert : relais injoignable").assertIsDisplayed()
    }

    @Test
    fun briefMessageGoesAwayAfterFourSeconds() {
        val state = BriefState()
        state.show(userError(ErrorKind.COPY_FAILED, ErrorContext(ErrorPlace.COPY, admin = false)))
        compose.mainClock.autoAdvance = false
        compose.setContent { OldTownTheme(dark = true) { BriefHost(state) } }
        compose.mainClock.advanceTimeByFrame()
        compose.onNodeWithText("Copie impossible.").assertIsDisplayed()
        compose.mainClock.advanceTimeBy(BRIEF_MS - 100)
        compose.onNodeWithText("Copie impossible.").assertIsDisplayed()
        compose.mainClock.advanceTimeBy(200)
        compose.onNodeWithText("Copie impossible.").assertDoesNotExist()
        assertNull(state.current)
    }

    @Test
    fun briefShowsNothingWhenTheRuleShowsNothing() {
        val state = BriefState()
        state.show(userError(ErrorKind.STORAGE, ErrorContext(ErrorPlace.RECEIVE, admin = false)))
        assertNull(state.current)
    }
}
