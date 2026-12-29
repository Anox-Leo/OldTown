package dev.oldtown.android.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.github.takahirom.roborazzi.captureRoboImage
import dev.oldtown.android.files.ForwardItem
import dev.oldtown.android.ui.ForwardScreen
import dev.oldtown.android.ui.theme.OldTownTheme
import dev.oldtown.android.ui.theme.Ot
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "fr-rFR-w411dp-h891dp-xxhdpi")
class ForwardCaptureTest(private val theme: String) {
    @get:Rule
    val compose = createComposeRule()

    private fun show(): StateRestorationTester {
        val tester = StateRestorationTester(compose)
        tester.setContent {
            OldTownTheme(dark = theme == ScreensCaptureTest.NIGHT) {
                Box(Modifier.fillMaxSize().background(Ot.colors.screen)) {
                    ForwardScreen(Sample.hub, listOf(ForwardItem("b1")), onBack = {}, onSent = {})
                }
            }
        }
        return tester
    }

    private fun capture(name: String) = compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name-$theme.png")

    @Test
    fun nothingChosen() {
        show()
        compose.onNodeWithTag("forward-send").assertDoesNotExist()
        capture("transferer")
    }

    @Test
    fun twoChosenWithAMessage() {
        val tester = show()
        compose.onNodeWithText("Bob Martin").performClick()
        compose.onNodeWithText("Portable").performClick()
        compose.onNodeWithTag("forward-note").performTextInput("Pour samedi")
        tester.emulateSavedInstanceStateRestore()
        compose.onNodeWithText("Bob Martin").assertIsOn()
        compose.onNodeWithText("Portable").assertIsOn()
        compose.onNodeWithText("Pour samedi").assertExists()
        capture("transferer-choix")
        compose.onNodeWithText("Bob Martin").performClick()
        compose.onNodeWithText("Bob Martin").assertIsOff()
        compose.onNodeWithText("Portable").performClick()
        compose.onNodeWithTag("forward-send").assertDoesNotExist()
    }

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun themes() = listOf(ScreensCaptureTest.NIGHT, ScreensCaptureTest.PARCHMENT)
    }
}
