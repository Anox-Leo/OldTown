package dev.oldtown.android

import android.app.Application
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.StateRestorationTester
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
import androidx.compose.ui.test.swipeLeft
import dev.oldtown.android.files.ForwardItem
import dev.oldtown.android.relay.Connection
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.relay.RelayService
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.screens.FakePostThumbs
import dev.oldtown.android.screens.FakeThumbnails
import dev.oldtown.android.screens.Sample
import dev.oldtown.android.ui.ConversationScreen
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.LocalPhotoDecoder
import dev.oldtown.android.ui.LocalPostThumbs
import dev.oldtown.android.ui.LocalPresence
import dev.oldtown.android.ui.LocalThumbnails
import dev.oldtown.android.ui.PendingFile
import dev.oldtown.android.ui.PhotoDecoder
import dev.oldtown.android.ui.quoteFromStrings
import dev.oldtown.android.ui.theme.OldTownTheme
import dev.oldtown.core.FileItem
import dev.oldtown.core.OtException
import dev.oldtown.core.Quote
import dev.oldtown.core.Received
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "fr-rFR-w411dp-h891dp-xxhdpi")
class ReplyFlowTest {
    @get:Rule
    val compose = createComposeRule()

    private val app: Application = RuntimeEnvironment.getApplication()
    private val client = FakeClient()
    private var hub by mutableStateOf(Sample.hub)
    private val forwards = mutableListOf<List<ForwardItem>>()
    private val deletions = mutableListOf<Pair<List<String>, Boolean>>()
    private var refusal: OtException? = null

    private val question = "Tu passes à quelle heure demain ?"
    private val quote = Quote("b5", Sample.BOB_PHONE, question)

    @Before
    fun setUp() = RelayHub.attach(client)

    @After
    fun tearDown() = RelayHub.detach()

    @Composable
    private fun Conversation(channel: String, attached: List<PendingFile> = emptyList()) = OldTownTheme(dark = true) {
        CompositionLocalProvider(
            LocalPresence provides { null },
            LocalPostThumbs provides FakePostThumbs,
            LocalPhotoDecoder provides PhotoDecoder { _, _, _ -> null },
            LocalThumbnails provides FakeThumbnails,
        ) {
            ConversationScreen(
                hub,
                channel,
                onBack = {},
                onOpened = {},
                initialAttachments = attached,
                onForward = { forwards += it },
                onDelete = { ids, everyone ->
                    deletions += ids to everyone
                    refusal?.let { throw it }
                },
            )
        }
    }

    private fun show(channel: String = Sample.bobChannel, attached: List<PendingFile> = emptyList()) =
        compose.setContent { Conversation(channel, attached) }

    private fun answer(text: String = question) {
        compose.onNodeWithText(text).performTouchInput { longClick() }
        compose.onNodeWithContentDescription("Répondre").performClick()
    }

    private fun type(text: String) = compose.onNodeWithTag("message-field").performTextInput(text)

    private fun send() = compose.onNodeWithTag("send").performClick()

    private fun assertReplying(text: String) =
        compose.onNode(hasText(text) and hasAnyAncestor(hasTestTag("reply-bar"))).assertIsDisplayed()

    private fun assertNotReplying() = compose.onNodeWithTag("reply-bar").assertDoesNotExist()

    @Test
    fun aReplyLeavesWithItsTextAndTheBarGoesAway() {
        show()
        answer()
        assertReplying("Bob Martin")
        assertReplying(question)
        type("Vers 8 h")
        send()
        assertEquals(listOf(FakeClient.Sent("Vers 8 h", emptyList(), Sample.BOB, quote)), client.sent)
        assertNotReplying()
        type("Et toi ?")
        send()
        assertNull(client.sent.last().reply)
    }

    @Test
    fun aReplyLeavesWithFiles() {
        val photo = PendingFile("content://media/external/images/1", "IMG_1.jpg", "image/jpeg", 10)
        show(attached = listOf(photo))
        answer()
        send()
        val asked = generateSequence { shadowOf(app).nextStartedService }.last { it.action == RelayService.ACTION_SEND_POST }
        assertEquals(quote, quoteOf(asked))
        assertNotReplying()
    }

    private fun quoteOf(intent: Intent) = quoteFromStrings(intent.getStringArrayListExtra(RelayService.EXTRA_REPLY))

    @Test
    fun theCrossCancelsTheReplyAndKeepsTheText() {
        show()
        answer()
        type("Vers 8 h")
        compose.onNodeWithContentDescription("Annuler la réponse").performClick()
        assertNotReplying()
        compose.onNodeWithTag("message-field").assertTextEquals("Vers 8 h")
    }

    @Test
    fun aReplyBeingWrittenSurvivesARotation() {
        val restoration = StateRestorationTester(compose)
        restoration.setContent { Conversation(Sample.bobChannel) }
        answer()
        restoration.emulateSavedInstanceStateRestore()
        assertReplying(question)
    }

    @Test
    fun aRefusedReplyComesBackWithItsTextAndSurvivesARotation() {
        val restoration = StateRestorationTester(compose)
        restoration.setContent { Conversation(Sample.bobChannel) }
        client.refusal = OtException.Internal("refusé")
        answer()
        type("Vers 8 h")
        send()
        compose.onNodeWithTag("send-error").assertIsDisplayed()
        compose.onNodeWithTag("message-field").assertTextEquals("Vers 8 h")
        assertReplying(question)
        restoration.emulateSavedInstanceStateRestore()
        assertReplying(question)
        client.refusal = null
        send()
        assertEquals(listOf(quote, quote), client.sent.map { it.reply })
        assertNotReplying()
    }

    @Test
    fun aReplyThatWaitsForTheNetworkLeavesWithItsQuote() {
        hub = Sample.hub.copy(connection = Connection.Reconnecting("coupé", 1))
        client.refusal = OtException.Offline("coupé")
        show()
        answer()
        type("Vers 8 h")
        send()
        compose.onNodeWithTag("send-waiting").assertIsDisplayed()
        assertNotReplying()
        client.refusal = null
        hub = hub.copy(connection = Connection.Connected(0u))
        compose.waitForIdle()
        assertEquals(listOf(quote, quote), client.sent.map { it.reply })
        compose.onNodeWithTag("send-waiting").assertDoesNotExist()
    }

    @Test
    fun theReplyFallsWhenItsOriginalIsDeleted() {
        show()
        answer()
        type("Vers 8 h")
        hub = hub.copy(history = hub.history.filter { it.msgId != "b5" })
        compose.waitForIdle()
        assertNotReplying()
        send()
        assertEquals(listOf(FakeClient.Sent("Vers 8 h", emptyList(), Sample.BOB, null)), client.sent)
    }

    private val base = Sample.history.first { it.msgId == "b1" }

    private fun numbered(n: Int, reply: Quote? = null): Received =
        base.copy(msgId = "n$n", body = "Message $n", createdAtMs = base.createdAtMs + n * 1_000L, reply = reply)

    private fun long(reply: Quote) =
        Sample.hub.copy(history = (40 downTo 1).map { numbered(it, reply.takeIf { _ -> it == 40 }) })

    @Test
    fun aTapOnAQuoteShowsTheOriginal() {
        hub = long(Quote("n3", Sample.BOB_PHONE, "Message 3"))
        show()
        compose.onNodeWithTag("quote").assertIsDisplayed().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Message 3").assertIsDisplayed()
        compose.onNodeWithText("Message 40").assertDoesNotExist()
    }

    @Test
    fun aTapOnTheQuoteOfADeletedMessageDoesNothing() {
        hub = long(Quote("parti", Sample.BOB_PHONE, ""))
        show()
        compose.onNodeWithText("Message supprimé", useUnmergedTree = true).assertIsDisplayed()
        val block = compose.onNodeWithTag("quote", useUnmergedTree = true).assertHasNoClickAction()
        block.performTouchInput { click() }
        compose.onNodeWithText("Message 40").assertIsDisplayed()
        compose.onNodeWithText("Copier").assertDoesNotExist()
    }

    @Test
    fun whileSelectingATapOnAQuoteTicksTheLine() {
        hub = long(Quote("n3", Sample.BOB_PHONE, "Message 3"))
        show()
        val at = compose.onNodeWithTag("quote").fetchSemanticsNode().boundsInRoot.center
        compose.onNodeWithText("Message 39").performTouchInput { longClick() }
        compose.onNodeWithTag("line:n40").assertIsOff()
        compose.onRoot().performTouchInput { click(at) }
        compose.onNodeWithTag("line:n40").assertIsOn()
        compose.onNodeWithText("Message 3").assertDoesNotExist()
    }

    @Test
    fun aLongPressOnAQuoteSelectsTheMessage() {
        hub = long(Quote("n3", Sample.BOB_PHONE, "Message 3"))
        show()
        compose.onNodeWithTag("quote").performTouchInput { longClick() }
        compose.onNodeWithTag("line:n40").assertIsOn()
    }

    private fun openPhoto(name: String) {
        compose.onNodeWithContentDescription(name).performClick()
        compose.onNodeWithTag("viewer").assertIsDisplayed()
    }

    private fun tapInViewer(description: String) =
        compose.onNode(hasContentDescription(description) and hasAnyAncestor(hasTestTag("viewer-bar"))).performClick()

    @Test
    fun theViewerRepliesToTheWholePost() {
        hub = Sample.mosaics
        show(Sample.davidChannel)
        openPhoto("IMG_3011.jpg")
        tapInViewer("Répondre")
        compose.onNodeWithTag("viewer").assertDoesNotExist()
        assertReplying("David")
        assertReplying("Les photos du chantier")
    }

    @Test
    fun theViewerForwardsOnlyThePhotoShown() {
        hub = Sample.mosaics
        show(Sample.davidChannel)
        openPhoto("IMG_3012.jpg")
        tapInViewer("Transférer")
        compose.waitUntil(5_000) { forwards.isNotEmpty() }
        assertEquals(listOf(listOf(ForwardItem("dm2", listOf("blob-s12")))), forwards)
        compose.onNodeWithTag("viewer").assertDoesNotExist()
    }

    @Test
    fun theViewerForwardsThePhotoOfAnOldMessage() {
        val photo = FileItem("blob-old", "IMG_1.jpg", "image/jpeg", 10u, null)
        hub = Sample.hub.copy(history = listOf(base.copy(msgId = "old", body = "IMG_1.jpg", file = photo, createdAtMs = System.currentTimeMillis())))
        show()
        openPhoto("IMG_1.jpg")
        tapInViewer("Transférer")
        compose.waitUntil(5_000) { forwards.isNotEmpty() }
        assertEquals(listOf(listOf(ForwardItem("old", listOf("blob-old")))), forwards)
    }

    @Test
    fun theViewerSaysThatAPhotoIsGone() {
        hub = Sample.mosaics
        show(Sample.davidChannel)
        openPhoto("IMG_304.jpg")
        tapInViewer("Transférer")
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("brief").fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(hasTestTag("brief") and hasAnyAncestor(hasTestTag("viewer"))).assertIsDisplayed()
        compose.onNodeWithText("Ce fichier n'est plus disponible.").assertIsDisplayed()
        assertEquals(emptyList<List<ForwardItem>>(), forwards)
    }

    @Test
    fun theViewerDeletesTheWholePostAndClosesWithIt() {
        hub = Sample.mosaics
        show(Sample.davidChannel)
        openPhoto("IMG_3011.jpg")
        tapInViewer("Supprimer")
        compose.onNodeWithText("Supprimer cet envoi de 7 photos ?").assertIsDisplayed()
        compose.onNodeWithTag("viewer").assertIsDisplayed()
        compose.onNodeWithText("Pour moi").performClick()
        assertEquals(listOf(listOf("dm2") to false), deletions)
        hub = hub.copy(history = hub.history.filter { it.msgId != "dm2" })
        compose.waitForIdle()
        compose.onNodeWithTag("viewer").assertDoesNotExist()
    }

    @Test
    fun theViewerKeepsItsPhotoAndItsDialogThroughARotation() {
        hub = Sample.mosaics
        val restoration = StateRestorationTester(compose)
        restoration.setContent { Conversation(Sample.davidChannel) }
        openPhoto("IMG_3011.jpg")
        compose.onNodeWithTag("viewer").performTouchInput { swipeLeft() }
        compose.onNodeWithText("2 / 7").assertIsDisplayed()
        tapInViewer("Supprimer")
        restoration.emulateSavedInstanceStateRestore()
        compose.onNodeWithText("2 / 7").assertIsDisplayed()
        compose.onNodeWithText("Supprimer cet envoi de 7 photos ?").assertIsDisplayed()
    }

    @Test
    fun aRefusalForEveryoneIsToldInTheViewer() {
        hub = Sample.mosaics
        refusal = OtException.RecipientOutdated("aucun appareil à jour")
        show(Sample.davidChannel)
        openPhoto("IMG_301.jpg")
        tapInViewer("Supprimer")
        compose.onNodeWithText("Pour tous").performClick()
        assertEquals(listOf(listOf("dm3") to true), deletions)
        compose.onNodeWithText("David doit d'abord mettre OldTown à jour.").assertIsDisplayed()
        compose.onNodeWithTag("viewer").assertIsDisplayed()
    }

    private fun failedUpload(uris: List<String>) = Sample.hub.copy(
        transfers = listOf(
            Transfer(
                "forward:1",
                "Message",
                upload = true,
                done = 0,
                total = 0,
                error = Failure(ErrorKind.INTERRUPTED),
                channel = Sample.bobChannel,
                text = "Salut",
                uris = uris,
                reply = quote,
            ),
        ),
    )

    @Test
    fun aTextThatFailedShowsItsQuoteAndNoPaperclip() {
        hub = failedUpload(uris = emptyList())
        show()
        compose.onNodeWithTag("upload").assertIsDisplayed()
        compose.onNodeWithTag("quote").assertIsDisplayed()
        compose.onNodeWithTag("clip-mark").assertDoesNotExist()
    }

    @Test
    fun aFileThatFailedShowsThePaperclip() {
        hub = failedUpload(uris = listOf("content://documents/1"))
        show()
        compose.onNodeWithTag("clip-mark").assertIsDisplayed()
    }
}
