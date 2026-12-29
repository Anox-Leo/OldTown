package dev.oldtown.android.screens

import android.content.Intent
import android.os.Looper
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.captureScreenRoboImage
import dev.oldtown.android.ui.AddDeviceScreen
import dev.oldtown.android.ui.LocalPresence
import dev.oldtown.android.ui.MyDevicesScreen
import dev.oldtown.android.ui.PairingCode
import dev.oldtown.android.ui.addressToCopy
import dev.oldtown.android.ui.admin.InvitationCard
import dev.oldtown.android.ui.theme.OldTownTheme
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.core.Invitation
import dev.oldtown.core.PersonInvite
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "fr-rFR-w411dp-h891dp-xxhdpi")
class InviteCaptureTest(private val theme: String) {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val invite = PersonInvite(
        userId = Sample.BOB,
        code = CODE,
        uri = "oldtown://invite?s=wss%3A%2F%2Frelais.example&c=$CODE",
        link = LINK,
        expiresAtMs = EXPIRES,
    )

    private val pairing = Invitation(code = "ot1-exemple", uri = "oldtown://pair?s=wss%3A%2F%2Frelais.example&c=ot1-exemple", expiresAtMs = EXPIRES)

    private fun show(content: @Composable () -> Unit) {
        compose.setContent {
            OldTownTheme(dark = theme == ScreensCaptureTest.NIGHT) {
                CompositionLocalProvider(LocalPresence provides { null }) {
                    Box(Modifier.fillMaxSize().background(Ot.colors.screen)) { content() }
                }
            }
        }
    }

    private fun showInvitation() = show {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { InvitationCard(invite, "Bob") }
    }

    private fun capture(name: String) {
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name-$theme.png")
    }

    private fun brightness() = compose.activity.window.attributes.screenBrightness

    @Test
    fun theInvitationNeverShowsItsCode() {
        showInvitation()
        compose.onNodeWithText("Invitation pour Bob").assertExists()
        compose.onNodeWithText("Ce lien marche une seule fois. Ne l'envoyez qu'à Bob.").assertExists()
        compose.onNodeWithText(CODE, substring = true).assertDoesNotExist()
        capture("invitation")
    }

    @Test
    fun sendingSharesTheSentenceAndTheWebLink() {
        showInvitation()
        compose.onNodeWithTag("invite-send").performClick()
        val chooser = shadowOf(compose.activity).nextStartedActivity
        val send = chooser.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
        assertEquals(
            "Je t'invite sur OldTown. Clique sur ce lien depuis ton téléphone : $LINK",
            send?.getStringExtra(Intent.EXTRA_TEXT),
        )
    }

    @Test
    fun theInvitationQrCodeOpensOnDemand() {
        showInvitation()
        compose.onNodeWithTag("invite-qr").assertDoesNotExist()
        compose.onNodeWithText("Montrer un QR code").performClick()
        compose.onNodeWithTag("invite-qr").assertExists()
        assertEquals(WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_FULL, brightness())
        capture("invitation-qr")
    }

    @Test
    fun theScreenIsBrightOnlyWhileTheQrCodeIsShown() {
        var shown by mutableStateOf(false)
        val before = 0.3f
        compose.activity.window.attributes = compose.activity.window.attributes.apply { screenBrightness = before }
        show { if (shown) Column { PairingCode(pairing) } }
        assertEquals(before, brightness())
        shown = true
        compose.waitForIdle()
        assertEquals(WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_FULL, brightness())
        shown = false
        compose.waitForIdle()
        assertEquals(before, brightness())
    }

    @Test
    fun pairingCode() {
        show { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { PairingCode(pairing) } }
        compose.onNodeWithText("Scannez ce QR code avec le nouvel appareil.").assertExists()
        capture("ajouter-qr")
    }

    @Test
    fun scanningShowsTheAddressToCopy() {
        show { AddDeviceScreen(admin = false, serverUrl = "wss://relais.exemple.net:7878", onBack = {}) }
        compose.onNodeWithText("Scanner le nouvel appareil").performClick()
        compose.onNodeWithTag("relay-address").assertTextEquals("relais.exemple.net:7878")
        capture("ajouter-scanner")
    }

    @Test
    fun theAddressLosesOnlyWhatTheComputerAddsBack() {
        assertEquals("relais.exemple.net", addressToCopy("wss://relais.exemple.net"))
        assertEquals("relais.exemple.net:7878", addressToCopy("wss://relais.exemple.net:7878/"))
        assertEquals("relais.exemple.net", addressToCopy("https://relais.exemple.net"))
        assertEquals("ws://localhost:7878", addressToCopy("ws://localhost:7878"))
    }

    @Test
    fun renamingOffersTheFourCategories() {
        compose.mainClock.autoAdvance = false
        show { MyDevicesScreen(Sample.hub, onBack = {}, open = {}) }
        settle()
        compose.onNodeWithContentDescription("Renommer Tablette").performClick()
        settle()
        compose.onNodeWithTag("category-tablet").assertIsSelected()
        compose.onNodeWithText("Enregistrer").assertIsNotEnabled()
        compose.onNodeWithText("Ordinateur portable").performClick()
        settle()
        compose.onNodeWithTag("category-laptop").assertIsSelected()
        compose.onNodeWithText("Enregistrer").assertIsEnabled()
        captureScreenRoboImage("build/outputs/roborazzi/renommer-$theme.png")
        compose.onNodeWithTag("rename-field").performTextReplacement(" ")
        settle()
        compose.onNodeWithText("Enregistrer").assertIsNotEnabled()
    }

    private fun settle() = repeat(30) {
        compose.mainClock.advanceTimeByFrame()
        shadowOf(Looper.getMainLooper()).idle()
    }

    companion object {
        private const val CODE = "ot2-exemple"
        private const val LINK = "https://exemple.net/i/#s=wss%3A%2F%2Frelais.example&c=$CODE&h=Alice&g=Bob"
        private const val EXPIRES = 1_798_212_600_000

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun themes() = listOf(ScreensCaptureTest.NIGHT, ScreensCaptureTest.PARCHMENT)
    }
}
