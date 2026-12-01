package dev.oldtown.android.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import dev.oldtown.android.ui.ErrorContext
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.ErrorPlace
import dev.oldtown.android.ui.components.BriefHost
import dev.oldtown.android.ui.components.ErrorBanner
import dev.oldtown.android.ui.components.ErrorState
import dev.oldtown.android.ui.components.rememberBriefState
import dev.oldtown.android.ui.theme.OldTownTheme
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.userError
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "fr-rFR-w411dp-h891dp-xxhdpi")
class ErrorsCaptureTest(private val theme: String) {
    @get:Rule
    val compose = createComposeRule()

    @Composable
    private fun Label(text: String) {
        Text(text, style = MaterialTheme.typography.labelMedium, color = Ot.colors.muted)
    }

    @Test
    fun errors() {
        val user = ErrorContext(ErrorPlace.CONNECTION, admin = false)
        compose.setContent {
            OldTownTheme(dark = theme == ScreensCaptureTest.NIGHT) {
                val briefs = rememberBriefState()
                LaunchedEffect(Unit) {
                    briefs.show(userError(ErrorKind.NO_APP, ErrorContext(ErrorPlace.OPEN_FILE, admin = false)))
                }
                Box(Modifier.fillMaxSize().background(Ot.colors.screen)) {
                    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Label("Bannières")
                        ErrorBanner(userError(ErrorKind.NOTIFICATIONS_OFF, user), onAction = {}, onDismiss = {})
                        ErrorBanner(userError(ErrorKind.DEVICE_REVOKED, user), onAction = {}, onDismiss = {})
                        ErrorBanner(
                            userError(ErrorKind.OFFLINE, user.copy(longOutage = true)),
                            onAction = {},
                            onDismiss = {},
                        )
                        Label("Sur l'objet")
                        ErrorState(userError(ErrorKind.INTERRUPTED, ErrorContext(ErrorPlace.SEND_FILE, admin = false)), onAction = {}, onDismiss = {})
                        ErrorState(userError(ErrorKind.OFFLINE, ErrorContext(ErrorPlace.SEND, admin = false)), onAction = {}, onDismiss = {})
                        ErrorState(userError(ErrorKind.FILE_EXPIRED, ErrorContext(ErrorPlace.DOWNLOAD, admin = false)), onAction = {}, onDismiss = {})
                        ErrorState(
                            userError(ErrorKind.NOT_LINKED, ErrorContext(ErrorPlace.SEND, admin = false, name = "Bob")),
                            onAction = {},
                            onDismiss = {},
                        )
                        Label("Admin, avec Détails")
                        ErrorState(
                            userError(
                                ErrorKind.QUOTA,
                                ErrorContext(ErrorPlace.SEND, admin = true, name = "Bob"),
                                "refusé par le serveur (QuotaExceeded) : quota atteint : 1000 messages",
                            ),
                            onAction = {},
                            onDismiss = {},
                        )
                    }
                    BriefHost(briefs, Modifier.align(Alignment.BottomCenter))
                }
            }
        }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/erreurs-$theme.png")
    }

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun themes() = listOf(ScreensCaptureTest.NIGHT, ScreensCaptureTest.PARCHMENT)
    }
}
