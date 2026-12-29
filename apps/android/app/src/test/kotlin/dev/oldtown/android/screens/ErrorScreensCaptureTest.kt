package dev.oldtown.android.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.github.takahirom.roborazzi.captureRoboImage
import dev.oldtown.android.ui.ConversationScreen
import dev.oldtown.android.ui.HomeScreen
import dev.oldtown.android.ui.LocalPostThumbs
import dev.oldtown.android.ui.LocalPresence
import dev.oldtown.android.ui.LocalThumbnails
import dev.oldtown.android.ui.onboarding.OnboardingScreen
import dev.oldtown.android.ui.onboarding.Step
import dev.oldtown.android.ui.SettingsScreen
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
class ErrorScreensCaptureTest(private val theme: String) {
    @get:Rule
    val compose = createComposeRule()

    private fun show(content: @Composable () -> Unit) {
        compose.setContent {
            OldTownTheme(dark = theme == ScreensCaptureTest.NIGHT) {
                CompositionLocalProvider(
                    LocalPresence provides { null },
                    LocalPostThumbs provides FakePostThumbs,
                    LocalThumbnails provides FakeThumbnails,
                ) {
                    Box(Modifier.fillMaxSize().background(Ot.colors.screen)) { content() }
                }
            }
        }
    }

    private fun capture(name: String) {
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/erreur-$name-$theme.png")
    }

    @Test
    fun shortOutageShowsNothing() {
        show { HomeScreen(Sample.shortOutage, open = {}) }
        compose.onNodeWithTag("connection-banner").assertDoesNotExist()
        capture("coupure-courte")
    }

    @Test
    fun longOutage() {
        show { HomeScreen(Sample.outage, open = {}) }
        compose.onNodeWithText("Pas de connexion. Vos messages partiront dès son retour.").assertExists()
        compose.onNodeWithText("Détails").assertDoesNotExist()
        capture("coupure")
    }

    @Test
    fun longOutageForTheAdmin() {
        show { HomeScreen(Sample.outageAdmin, open = {}) }
        compose.onNodeWithText("Détails").performClick()
        capture("coupure-admin")
    }

    @Test
    fun revoked() {
        show { HomeScreen(Sample.revoked, open = {}) }
        compose.onNodeWithText("Ce téléphone n'a plus accès à OldTown.").assertExists()
        capture("retire")
    }

    @Test
    fun reinstallAsksFirst() {
        show { HomeScreen(Sample.revoked, open = {}) }
        compose.onNodeWithText("Le réinstaller").performClick()
        compose.onNodeWithText("Effacer OldTown de ce téléphone pour l'ajouter de nouveau ?").assertExists()
        capture("retire-confirmer")
    }

    @Test
    fun userRevoked() {
        show { HomeScreen(Sample.userRevoked, open = {}) }
        compose.onNodeWithText("Votre accès à OldTown a été retiré.").assertExists()
        capture("acces-retire")
    }

    @Test
    fun lostItems() {
        show { HomeScreen(Sample.lost, open = {}) }
        compose.onNodeWithTag("lost-items").assertExists()
        capture("perdus")
    }

    @Test
    fun adminHomeKeepsAlertsInSettings() {
        show { HomeScreen(Sample.adminTrouble, open = {}) }
        compose.onNodeWithTag("settings-dot").assertExists()
        compose.onNodeWithTag("lost-items").assertDoesNotExist()
        capture("perdus-admin")
    }

    @Test
    fun adminSettings() {
        show { SettingsScreen(Sample.adminTrouble, onBack = {}) }
        compose.onNodeWithTag("lost-count").assertExists()
        capture("reglages-admin")
    }

    @Test
    fun pairingFailed() {
        show { HomeScreen(Sample.pairingFailed, open = {}) }
        compose.onNodeWithText("L'ajout de ce téléphone n'a pas abouti.").assertExists()
        capture("appairage-echec")
    }

    @Test
    fun fileErrors() {
        show { ConversationScreen(Sample.fileErrors, Sample.davidChannel, onBack = {}, onOpened = {}) }
        compose.onNodeWithText("Envoi interrompu").assertExists()
        compose.onNodeWithText("En attente").assertExists()
        capture("fichiers")
    }

    @Test
    fun fileErrorsForTheAdmin() {
        show { ConversationScreen(Sample.fileErrorsAdmin, Sample.davidChannel, onBack = {}, onOpened = {}) }
        capture("fichiers-admin")
    }

    @Test
    fun badCodeAtPairing() {
        show { OnboardingScreen(start = Step.PASTE_CODE) }
        compose.onNodeWithTag("pasted").performTextInput("pas un code")
        compose.onNodeWithTag("read").performClick()
        compose.onNodeWithTag("join-error").assertExists()
        capture("appairage")
    }

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun themes() = listOf(ScreensCaptureTest.NIGHT, ScreensCaptureTest.PARCHMENT)
    }
}
