package dev.oldtown.android

import android.app.Application
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeRight
import dev.oldtown.android.files.ForwardItem
import dev.oldtown.android.screens.FakePostThumbs
import dev.oldtown.android.screens.FakeThumbnails
import dev.oldtown.android.screens.Sample
import dev.oldtown.android.ui.ConversationScreen
import dev.oldtown.android.ui.LocalPostThumbs
import dev.oldtown.android.ui.LocalPresence
import dev.oldtown.android.ui.LocalThumbnails
import dev.oldtown.android.ui.theme.OldTownTheme
import dev.oldtown.core.OtException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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
class SelectionFlowTest {
    @get:Rule
    val compose = createComposeRule()

    private val app: Application = RuntimeEnvironment.getApplication()
    private var hub by mutableStateOf(Sample.hub)
    private var left = 0
    private var back: OnBackPressedDispatcher? = null
    private val forwards = mutableListOf<List<ForwardItem>>()
    private val deletions = mutableListOf<Pair<List<String>, Boolean>>()
    private var refusal: OtException? = null

    @Composable
    private fun Conversation(channel: String) = OldTownTheme(dark = true) {
        back = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
        BackHandler { left += 1 }
        CompositionLocalProvider(
            LocalPresence provides { null },
            LocalPostThumbs provides FakePostThumbs,
            LocalThumbnails provides FakeThumbnails,
        ) {
            ConversationScreen(
                hub,
                channel,
                onBack = { left += 1 },
                onOpened = {},
                onForward = { forwards += it },
                onDelete = { ids, everyone ->
                    deletions += ids to everyone
                    refusal?.let { throw it }
                },
            )
        }
    }

    private fun show(channel: String = Sample.bobChannel) = compose.setContent { Conversation(channel) }

    private fun hold(text: String) = compose.onNodeWithText(text).performTouchInput { longClick() }

    private fun tapLine(id: String) = compose.onNodeWithTag("line:$id").performClick()

    private fun tapIcon(description: String) = compose.onNodeWithContentDescription(description).performClick()

    private fun assertCount(n: Int) = compose.onNodeWithTag("selection-count").assertTextEquals("$n")

    private fun assertNoSelection() {
        compose.onNodeWithTag("selection-bar").assertDoesNotExist()
        compose.onNodeWithTag("conversation-title").assertIsDisplayed()
    }

    private fun assertNothingOpened() {
        compose.onNodeWithTag("viewer").assertDoesNotExist()
        assertNull(shadowOf(app).nextStartedActivity)
        assertNull(shadowOf(app).nextStartedService)
    }

    private fun goBack() = compose.runOnUiThread { back!!.onBackPressed() }

    @Test
    fun aLongPressSelectsThenTapsAddAndRemove() {
        show()
        hold("Parfait, merci !")
        assertCount(1)
        compose.onNodeWithTag("conversation-title").assertDoesNotExist()
        compose.onNodeWithTag("line:b4").assertIsOn()
        compose.onNodeWithTag("line:b5").assertIsOff()
        tapLine("b5")
        assertCount(2)
        tapLine("b4")
        assertCount(1)
        tapLine("b5")
        assertNoSelection()
    }

    @Test
    fun theLongPressIsAlsoAnAccessibilityAction() {
        show()
        compose.onNodeWithText("Parfait, merci !").performSemanticsAction(SemanticsActions.OnLongClick)
        assertCount(1)
    }

    @Test
    fun backLeavesTheSelectionBeforeTheScreen() {
        show()
        hold("Parfait, merci !")
        goBack()
        assertNoSelection()
        assertEquals(0, left)
        goBack()
        assertEquals(1, left)
    }

    @Test
    fun theSideSwipeLeavesTheSelectionBeforeTheScreen() {
        show()
        hold("Parfait, merci !")
        compose.onNodeWithTag("messages").performTouchInput { swipeRight() }
        assertNoSelection()
        assertEquals(0, left)
        compose.onNodeWithTag("messages").performTouchInput { swipeRight() }
        assertEquals(1, left)
    }

    @Test
    fun theCrossLeavesTheSelection() {
        show()
        hold("Parfait, merci !")
        tapIcon("Quitter la sélection")
        assertNoSelection()
        assertEquals(0, left)
    }

    @Test
    fun aPhotoIsSelectedByALongPressAndNeverOpensWhileSelecting() {
        hub = Sample.mosaics
        show(Sample.davidChannel)
        val tile = compose.onNodeWithContentDescription("IMG_3011.jpg")
        val at = tile.fetchSemanticsNode().boundsInRoot.center
        tile.performTouchInput { longClick() }
        assertCount(1)
        assertNothingOpened()
        tapLine("dm1")
        assertCount(2)
        compose.onRoot().performTouchInput { click(Offset(at.x, at.y)) }
        assertCount(1)
        assertNothingOpened()
    }

    @Test
    fun aPdfAndADocumentAreSelectedByALongPressWithoutDownloading() {
        hub = Sample.documents
        show(Sample.davidChannel)
        compose.onNodeWithTag("pdf-preview").performTouchInput { longClick() }
        assertCount(1)
        tapIcon("Quitter la sélection")
        compose.onNodeWithText("Factures-2026.zip").performTouchInput { longClick() }
        assertCount(1)
        tapIcon("Quitter la sélection")
        compose.onAllNodesWithTag("download").onFirst().performTouchInput { longClick() }
        assertCount(1)
        assertNothingOpened()
    }

    @Test
    fun aTapStillOpensAPhotoOutsideTheSelection() {
        hub = Sample.mosaics
        show(Sample.davidChannel)
        compose.onNodeWithContentDescription("IMG_3011.jpg").performClick()
        compose.onNodeWithTag("viewer").assertIsDisplayed()
    }

    @Test
    fun aMessageThatWaitsIsNotSelected() {
        hub = Sample.hub.copy(history = Sample.history.map { if (it.msgId == "b4") it.copy(pending = true) else it })
        show()
        hold("Parfait, merci !")
        assertNoSelection()
    }

    @Test
    fun aMessageThatWaitsStaysOutWhileSelecting() {
        hub = Sample.hub.copy(history = Sample.history.map { if (it.msgId == "b4") it.copy(pending = true) else it })
        show()
        hold("Tu passes à quelle heure demain ?")
        compose.onNodeWithTag("line:b4").assertIsNotEnabled()
        compose.onNodeWithTag("line:b4").performTouchInput { click() }
        assertCount(1)
    }

    @Test
    fun aRunningUploadKeepsItsButtonsWhileSelecting() {
        hub = Sample.fileErrorsAdmin
        show(Sample.davidChannel)
        compose.onNodeWithText("Factures-2026.zip").performTouchInput { longClick() }
        assertCount(1)
        val details = hasText("Détails") and hasAnyAncestor(hasTestTag("upload"))
        compose.onNode(details).performClick()
        compose.onNodeWithText("transfert : relais injoignable : connexion refusée").assertIsDisplayed()
        assertCount(1)
    }

    @Test
    fun aDeletedMessageLeavesTheSelection() {
        show()
        hold("Parfait, merci !")
        tapLine("b5")
        hub = hub.copy(history = hub.history.filter { it.msgId != "b4" })
        assertCount(1)
        hub = hub.copy(history = hub.history.filter { it.msgId != "b5" })
        assertNoSelection()
    }

    @Test
    fun theSelectionSurvivesARotation() {
        val restoration = StateRestorationTester(compose)
        restoration.setContent { Conversation(Sample.bobChannel) }
        hold("Parfait, merci !")
        tapLine("b5")
        restoration.emulateSavedInstanceStateRestore()
        assertCount(2)
    }

    @Test
    fun replyGoesWithOneMessageOnlyAndEndsTheSelection() {
        show()
        hold("Parfait, merci !")
        tapLine("b5")
        compose.onNodeWithContentDescription("Répondre").assertDoesNotExist()
        tapLine("b5")
        tapIcon("Répondre")
        assertNoSelection()
        compose.onNode(hasText("Parfait, merci !") and hasAnyAncestor(hasTestTag("reply-bar"))).assertIsDisplayed()
    }

    @Test
    fun aServiceGetsNoReplyAndOneDeleteChoice() {
        show("user:${Sample.CODES}")
        hold("Code de connexion : 771 204")
        compose.onNodeWithContentDescription("Répondre").assertDoesNotExist()
        tapIcon("Supprimer")
        compose.onNodeWithText("Pour moi").assertDoesNotExist()
        compose.onNodeWithText("Supprimer").performClick()
        assertEquals(listOf(listOf("c3") to false), deletions)
    }

    @Test
    fun forwardHandsOverTheSelectionAndEndsIt() {
        show()
        hold("Parfait, merci !")
        tapLine("b5")
        tapIcon("Transférer")
        assertEquals(setOf(ForwardItem("b4"), ForwardItem("b5")), forwards.single().toSet())
        assertNoSelection()
    }

    @Test
    fun aFileThatIsGoneIsNotForwarded() {
        hub = Sample.mosaics
        show(Sample.davidChannel)
        hold("Les voilà !")
        tapIcon("Transférer")
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("brief").fetchSemanticsNodes().isNotEmpty() || forwards.isNotEmpty() }
        compose.onNodeWithText("Ce fichier n'est plus disponible.").assertIsDisplayed()
        assertEquals(emptyList<List<ForwardItem>>(), forwards)
        assertCount(1)
    }

    @Test
    fun myMessageIsDeletedForEveryone() {
        show()
        hold("Parfait, merci !")
        tapIcon("Supprimer")
        compose.onNodeWithText("Supprimer ce message ?").assertIsDisplayed()
        compose.onNodeWithText("Pour moi").assertIsDisplayed()
        compose.onNodeWithText("Pour tous").performClick()
        compose.onNodeWithText("Supprimer ce message ?").assertDoesNotExist()
        assertEquals(listOf(listOf("b4") to true), deletions)
        assertNoSelection()
    }

    @Test
    fun theirMessageIsDeletedOnlyForMe() {
        show()
        hold("Tu passes à quelle heure demain ?")
        tapIcon("Supprimer")
        compose.onNodeWithText("Pour tous").assertDoesNotExist()
        compose.onNodeWithText("Pour moi").performClick()
        assertEquals(listOf(listOf("b5") to false), deletions)
    }

    @Test
    fun cancellingKeepsTheSelection() {
        show()
        hold("Parfait, merci !")
        tapIcon("Supprimer")
        compose.onNodeWithText("Annuler").performClick()
        assertCount(1)
        assertEquals(emptyList<Pair<List<String>, Boolean>>(), deletions)
    }

    @Test
    fun aDeletionForEveryoneThatFailsSaysSoAndKeepsTheMessage() {
        refusal = OtException.RecipientOutdated("aucun appareil à jour")
        show()
        hold("Parfait, merci !")
        tapIcon("Supprimer")
        compose.onNodeWithText("Pour tous").performClick()
        compose.onNodeWithTag("brief").assertIsDisplayed()
        compose.onNodeWithText("Bob Martin doit d'abord mettre OldTown à jour.").assertIsDisplayed()
        compose.onNodeWithText("Réessayer").assertDoesNotExist()
        compose.onNodeWithText("Parfait, merci !").assertIsDisplayed()
        assertEquals(listOf(listOf("b4") to true), deletions)
    }

    @Test
    fun aLineSaysWhatItSelects() {
        hub = Sample.mosaics
        show(Sample.davidChannel)
        hold("Les voilà !")
        val said = compose.onNodeWithTag("line:dm3").fetchSemanticsNode().config[SemanticsProperties.ContentDescription]
        assertEquals(listOf("2 photos et vidéos"), said)
    }
}
