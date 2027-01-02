package dev.oldtown.android.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.captureScreenRoboImage
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.ui.AddDeviceScreen
import dev.oldtown.android.files.LocalMediaLibrary
import dev.oldtown.android.ui.Composer
import dev.oldtown.android.ui.ConversationScreen
import dev.oldtown.android.ui.components.rememberBriefState
import dev.oldtown.android.ui.quoteOf
import dev.oldtown.android.ui.LocalPhotoDecoder
import dev.oldtown.android.ui.LocalPostThumbs
import dev.oldtown.android.ui.PhotoViewer
import dev.oldtown.android.ui.viewsOf
import dev.oldtown.android.ui.GalleryStop
import dev.oldtown.android.ui.MediaAccess
import dev.oldtown.android.ui.HomeScreen
import dev.oldtown.android.ui.ItemSheet
import dev.oldtown.android.ui.LocalPresence
import dev.oldtown.android.ui.LocalThumbnails
import dev.oldtown.android.ui.MyDevicesScreen
import dev.oldtown.android.ui.SettingsScreen
import dev.oldtown.android.ui.ErrorContext
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.ErrorPlace
import dev.oldtown.android.ui.MyPhoto
import dev.oldtown.android.ui.PhotoCrop
import dev.oldtown.android.ui.PhotoDecoder
import dev.oldtown.android.ui.userError
import dev.oldtown.android.ui.admin.UpdateStep
import dev.oldtown.android.ui.admin.UpdatesContent
import dev.oldtown.android.update.trackedDevices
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
class ScreensCaptureTest(private val theme: String) {
    @get:Rule
    val compose = createComposeRule()

    private fun captureScreen(screen: String, content: @Composable () -> Unit) {
        compose.setContent {
            OldTownTheme(dark = theme == NIGHT) {
                CompositionLocalProvider(LocalPresence provides { null }) {
                    Box(Modifier.fillMaxSize().background(Ot.colors.screen)) { content() }
                }
            }
        }
        compose.waitForIdle()
        captureScreenRoboImage("build/outputs/roborazzi/$screen-$theme.png")
    }

    private fun capture(screen: String, presence: Map<String, Boolean>? = null, content: @Composable () -> Unit) {
        compose.setContent {
            OldTownTheme(dark = theme == NIGHT) {
                CompositionLocalProvider(LocalPresence provides { presence }) {
                    Box(Modifier.fillMaxSize().background(Ot.colors.screen)) { content() }
                }
            }
        }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$screen-$theme.png")
    }

    @Test
    fun home() = capture("accueil") {
        HomeScreen(Sample.hub, open = {})
    }

    @Test
    fun homeWithPresence() = capture("accueil-en-ligne", Sample.presence) {
        HomeScreen(Sample.newcomer, open = {})
    }

    @Test
    fun conversationWithPresence() = capture("conversation-en-ligne", Sample.presence) {
        ConversationScreen(Sample.hub, Sample.bobChannel, onBack = {}, onOpened = {})
    }

    @Test
    fun homeUpdateReady() = capture("accueil-mise-a-jour") {
        HomeScreen(Sample.updateReady, open = {})
    }

    @Test
    fun homeUpdateProgress() = capture("accueil-mise-a-jour-en-cours") {
        HomeScreen(Sample.updateProgress, open = {})
    }

    @Test
    fun homeUpdateConfirm() = capture("accueil-mise-a-jour-accord") {
        HomeScreen(Sample.updateConfirm, open = {})
    }

    @Test
    fun homeUpdateFailed() = capture("accueil-mise-a-jour-echec") {
        HomeScreen(Sample.updateFailed, open = {})
    }

    @Test
    fun adminUpdates() = capture("admin-mises-a-jour") {
        UpdatesContent(
            latest = Sample.latestRelease,
            proposal = Sample.updateOffer,
            tracked = trackedDevices(Sample.updateUsers, Sample.ALICE, 10300),
            step = UpdateStep.Idle,
            now = System.currentTimeMillis(),
            onCheck = {},
            onPropose = {},
            onAgain = {},
            onDismiss = {},
        )
    }

    @Test
    fun homeAllRead() = capture("accueil-tout-lu") {
        HomeScreen(Sample.allRead, open = {})
    }

    @Test
    fun homeWithATransfer() = capture("accueil-envoi") {
        HomeScreen(Sample.sending, open = {})
    }

    @Test
    fun conversation() = capture("conversation") {
        ConversationScreen(Sample.hub, Sample.bobChannel, onBack = {}, onOpened = {})
    }

    @Test
    fun conversationWithAttachments() = capture("conversation-pieces") {
        CompositionLocalProvider(LocalThumbnails provides FakeThumbnails) {
            ConversationScreen(Sample.hub, Sample.bobChannel, onBack = {}, onOpened = {}, initialAttachments = Sample.attachments)
        }
    }

    @Test
    fun galleryAtKeyboardHeight() = capture("galerie") {
        CompositionLocalProvider(LocalThumbnails provides FakeThumbnails, LocalMediaLibrary provides FakeMedia(MediaAccess.FULL)) {
            ConversationScreen(
                Sample.hub,
                Sample.bobChannel,
                onBack = {},
                onOpened = {},
                initialAttachments = listOf(FakeMedia.item(0), FakeMedia.item(1)),
                initialGallery = GalleryStop.LOW,
            )
        }
    }

    @Test
    fun galleryRaised() = capture("galerie-haute") {
        CompositionLocalProvider(LocalThumbnails provides FakeThumbnails, LocalMediaLibrary provides FakeMedia(MediaAccess.FULL)) {
            ConversationScreen(
                Sample.hub,
                Sample.bobChannel,
                onBack = {},
                onOpened = {},
                initialAttachments = listOf(FakeMedia.item(0), FakeMedia.item(1), FakeMedia.item(2)),
                initialGallery = GalleryStop.HIGH,
            )
        }
    }

    @Test
    fun galleryWithSomePhotos() = capture("galerie-partielle") {
        CompositionLocalProvider(LocalThumbnails provides FakeThumbnails, LocalMediaLibrary provides FakeMedia(MediaAccess.PARTIAL, count = 4)) {
            ConversationScreen(Sample.hub, Sample.bobChannel, onBack = {}, onOpened = {}, initialGallery = GalleryStop.LOW)
        }
    }

    @Test
    fun galleryWithoutAccess() = capture("galerie-refusee") {
        CompositionLocalProvider(LocalMediaLibrary provides FakeMedia(MediaAccess.NONE)) {
            ConversationScreen(Sample.hub, Sample.bobChannel, onBack = {}, onOpened = {}, initialGallery = GalleryStop.LOW)
        }
    }

    @Test
    fun postMosaics() = capture("envois-mosaiques") {
        CompositionLocalProvider(LocalPostThumbs provides FakePostThumbs, LocalThumbnails provides FakeThumbnails) {
            ConversationScreen(Sample.mosaics, Sample.davidChannel, onBack = {}, onOpened = {})
        }
    }

    @Test
    fun postsBeingDownloaded() = capture("envois-en-cours") {
        CompositionLocalProvider(LocalPostThumbs provides FakePostThumbs, LocalThumbnails provides FakeThumbnails) {
            ConversationScreen(Sample.downloading, Sample.davidChannel, onBack = {}, onOpened = {})
        }
    }

    @Test
    fun expiredPosts() = capture("envois-expires") {
        CompositionLocalProvider(LocalPostThumbs provides FakePostThumbs, LocalThumbnails provides FakeThumbnails) {
            ConversationScreen(Sample.expired, Sample.davidChannel, onBack = {}, onOpened = {})
        }
    }

    @Test
    fun postDocuments() = capture("envois-fichiers") {
        CompositionLocalProvider(LocalPostThumbs provides FakePostThumbs, LocalThumbnails provides FakeThumbnails) {
            ConversationScreen(Sample.documents, Sample.davidChannel, onBack = {}, onOpened = {})
        }
    }

    @Test
    fun photoViewer() = captureScreen("visionneuse") {
        CompositionLocalProvider(LocalPostThumbs provides FakePostThumbs, LocalThumbnails provides FakeThumbnails) {
            val item = Sample.mosaics.history.first { it.msgId == "dm2" }
            PhotoViewer(viewsOf(item, emptyList(), System.currentTimeMillis()), start = 1, onDownload = {}, onDismiss = {})
        }
    }

    @Test
    fun photoViewerWithItsActions() = captureSelection("visionneuse-actions", Sample.mosaics, Sample.davidChannel) {
        compose.onNodeWithContentDescription("IMG_3012.jpg").performClick()
    }

    @Test
    fun photoViewerWithAPhotoThatIsGone() = captureSelection("visionneuse-indisponible", Sample.mosaics, Sample.davidChannel) {
        compose.onNodeWithContentDescription("IMG_304.jpg").performClick()
        compose.onNodeWithContentDescription("Transférer").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("brief").fetchSemanticsNodes().isNotEmpty() }
    }

    @Test
    fun photoViewerDeleting() = captureSelection("visionneuse-supprimer", Sample.mosaics, Sample.davidChannel) {
        compose.onNodeWithContentDescription("IMG_3012.jpg").performClick()
        compose.onNodeWithContentDescription("Supprimer").performClick()
    }

    @Test
    fun conversationWithQuotes() = captureSelection("citations", Sample.quotes, Sample.davidChannel)

    @Test
    fun quotedMessageShown() = captureSelection("citation-montree", Sample.quotes, Sample.davidChannel) {
        compose.onAllNodesWithTag("quote")[0].performClick()
    }

    @Test
    fun replyToAMessage() = captureSelection("repondre", Sample.quotes, Sample.davidChannel, "Oui") {
        compose.onNodeWithContentDescription("Répondre").performClick()
        compose.onNodeWithTag("message-field").performTextInput("Et pour le retour ?")
    }

    @Test
    fun replyWithAttachments() = capture("repondre-pieces") {
        CompositionLocalProvider(LocalThumbnails provides FakeThumbnails) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
                Composer(
                    Sample.hub,
                    Sample.bobChannel,
                    name = "Bob Martin",
                    briefs = rememberBriefState(),
                    attached = Sample.attachments,
                    onAttached = {},
                    galleryOpen = false,
                    onClip = {},
                    focus = remember { FocusRequester() },
                    reply = quoteOf(Sample.history.first { it.msgId == "b1" }),
                )
            }
        }
    }

    private fun captureSelection(screen: String, hub: HubState, channel: String, first: String? = null, vararg then: String, last: () -> Unit = {}) {
        compose.setContent {
            OldTownTheme(dark = theme == NIGHT) {
                CompositionLocalProvider(
                    LocalPresence provides { null },
                    LocalPostThumbs provides FakePostThumbs,
                    LocalPhotoDecoder provides PhotoDecoder { _, _, _ -> null },
                    LocalThumbnails provides FakeThumbnails,
                ) {
                    Box(Modifier.fillMaxSize().background(Ot.colors.screen)) {
                        ConversationScreen(hub, channel, onBack = {}, onOpened = {})
                    }
                }
            }
        }
        if (first != null) compose.onNodeWithText(first).performTouchInput { longClick() }
        for (id in then) compose.onNodeWithTag("line:$id").performClick()
        last()
        compose.waitForIdle()
        captureScreenRoboImage("build/outputs/roborazzi/$screen-$theme.png")
    }

    @Test
    fun selectionOfOneMessage() = captureSelection("selection", Sample.hub, Sample.bobChannel, "Parfait, merci !")

    @Test
    fun selectionOfSeveralMessages() =
        captureSelection("selection-plusieurs", Sample.hub, Sample.bobChannel, "Parfait, merci !", "b5", "p1", "b3")

    @Test
    fun selectionOfAFileThatIsGone() = captureSelection("selection-indisponible", Sample.mosaics, Sample.davidChannel, "Les voilà !") {
        compose.onNodeWithContentDescription("Transférer").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("brief").fetchSemanticsNodes().isNotEmpty() }
    }

    @Test
    fun deleteMyMessage() = captureSelection("supprimer", Sample.hub, Sample.bobChannel, "Parfait, merci !") {
        compose.onNodeWithContentDescription("Supprimer").performClick()
    }

    @Test
    fun clearADiscussion() {
        compose.setContent {
            OldTownTheme(dark = theme == NIGHT) {
                CompositionLocalProvider(LocalPresence provides { null }) {
                    Box(Modifier.fillMaxSize().background(Ot.colors.screen)) { HomeScreen(Sample.hub, open = {}) }
                }
            }
        }
        compose.onNodeWithText("Bob Martin").performTouchInput { longClick() }
        compose.waitForIdle()
        captureScreenRoboImage("build/outputs/roborazzi/supprimer-discussion-$theme.png")
    }

    @Test
    fun deleteAPost() = captureSelection("supprimer-envoi", Sample.mosaics, Sample.davidChannel, "Les photos du chantier") {
        compose.onNodeWithContentDescription("Supprimer").performClick()
    }

    @Test
    fun deleteBetweenMyDevices() =
        captureSelection("supprimer-appareil", Sample.hub, Sample.LAPTOP, "Liste de courses : pain, œufs, café", "m1") {
            compose.onNodeWithContentDescription("Supprimer").performClick()
        }

    @Test
    fun conversationBetweenMyDevices() = capture("conversation-portable") {
        ConversationScreen(Sample.hub, Sample.LAPTOP, onBack = {}, onOpened = {})
    }

    @Test
    fun linkSheet() = captureScreen("feuille-lien") {
        ItemSheet(Sample.history.first { it.msgId == "b3" }, onDismiss = {})
    }

    @Test
    fun myDevices() = capture("mes-appareils") {
        MyDevicesScreen(Sample.hub, onBack = {}, open = {})
    }

    @Test
    fun myDevicesAsAdmin() = capture("mes-appareils-admin") {
        MyDevicesScreen(Sample.admin, onBack = {}, open = {})
    }

    @Test
    fun settingsAsAdmin() = capture("reglages-admin") {
        SettingsScreen(Sample.admin, onBack = {})
    }

    @Test
    fun addDevice() = capture("ajouter-un-appareil") {
        AddDeviceScreen(admin = false, onBack = {})
    }

    @Test
    fun settings() = capture("reglages") {
        SettingsScreen(Sample.hub, onBack = {})
    }

    @Test
    fun settingsWithMyPhoto() = capture("reglages-photo") {
        SettingsScreen(Sample.hub.copy(photos = SamplePhotos.photos), onBack = {})
    }

    @Test
    fun myPhotoNotSaved() = capture("photo-erreur") {
        Column(Modifier.padding(16.dp)) {
            MyPhoto(
                Sample.hub.copy(photos = SamplePhotos.photos),
                initialError = userError(ErrorKind.INTERNAL, ErrorContext(ErrorPlace.PHOTO, admin = false)),
            )
        }
    }

    @Test
    fun photoCrop() = capture("recadrage") {
        PhotoCrop(
            SamplePhotos.portrait(1200, 900, 0xFFE8B76A.toInt(), 0xFF7A5A2E.toInt(), 0xFF8D5524.toInt(), 0xFF2E6B4F.toInt()),
            busy = false,
            onCancel = {},
            onSave = {},
        )
    }

    @Test
    fun homeWithPhotos() = capture("accueil-photos") {
        HomeScreen(Sample.hub.copy(photos = SamplePhotos.photos), open = {})
    }

    @Test
    fun conversationWithPhoto() = capture("conversation-photo") {
        ConversationScreen(Sample.hub.copy(photos = SamplePhotos.photos), Sample.bobChannel, onBack = {}, onOpened = {})
    }

    companion object {
        const val NIGHT = "nuit"
        const val PARCHMENT = "parchemin"

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun themes() = listOf(NIGHT, PARCHMENT)
    }
}
