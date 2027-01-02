package dev.oldtown.android

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import dev.oldtown.android.screens.Sample
import dev.oldtown.android.ui.HomeScreen
import dev.oldtown.android.ui.LocalPresence
import dev.oldtown.android.ui.Screen
import dev.oldtown.android.ui.inChannel
import dev.oldtown.android.ui.theme.OldTownTheme
import dev.oldtown.core.OtException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "fr-rFR-w411dp-h891dp-xxhdpi")
class ClearDiscussionTest {
    @get:Rule
    val compose = createComposeRule()

    private var hub by mutableStateOf(Sample.hub)
    private val opened = mutableListOf<Screen>()
    private val cleared = mutableListOf<List<String>>()
    private var refusal: OtException? = null

    @Composable
    private fun Home() = OldTownTheme(dark = true) {
        CompositionLocalProvider(LocalPresence provides { null }) {
            HomeScreen(
                hub,
                open = { opened += it },
                onClear = { ids ->
                    cleared += ids
                    refusal?.let { throw it }
                },
            )
        }
    }

    private fun entry(name: String) = compose.onNode(
        (hasTestTag("person-row") or hasTestTag("band-entry")) and (hasText(name) or hasAnyDescendant(hasText(name))),
    )

    private fun hold(name: String) = entry(name).performTouchInput { longClick() }

    private fun messagesOf(channel: String): Set<String> =
        Sample.history.filter { inChannel(it, channel, Sample.PHONE) }.map { it.msgId }.toSet()

    private fun assertNoQuestion() = compose.onNodeWithText("Annuler").assertDoesNotExist()

    @Test
    fun aLongPressOnAPersonAsksThenClearsOnlyForMe() {
        compose.setContent { Home() }
        hold("Bob Martin")
        compose.onNodeWithText("Tous les messages avec Bob Martin seront supprimés, pour vous uniquement.").assertIsDisplayed()
        assertEquals(emptyList<List<String>>(), cleared)
        compose.onNodeWithText("Supprimer").performClick()
        assertNoQuestion()
        assertTrue(messagesOf(Sample.bobChannel).isNotEmpty())
        assertEquals(messagesOf(Sample.bobChannel), cleared.single().toSet())
        assertEquals(emptyList<Screen>(), opened)
    }

    @Test
    fun cancellingClearsNothing() {
        compose.setContent { Home() }
        hold("Bob Martin")
        compose.onNodeWithText("Annuler").performClick()
        assertNoQuestion()
        assertEquals(emptyList<List<String>>(), cleared)
    }

    @Test
    fun aDeviceIsClearedToo() {
        compose.setContent { Home() }
        hold("Portable")
        compose.onNodeWithText("Tous les messages avec Portable seront supprimés.").assertIsDisplayed()
        compose.onNodeWithText("Supprimer").performClick()
        assertEquals(messagesOf(Sample.LAPTOP), cleared.single().toSet())
    }

    @Test
    fun aTapStillOpensTheDiscussion() {
        compose.setContent { Home() }
        entry("Bob Martin").performClick()
        assertEquals(listOf<Screen>(Screen.Conversation(Sample.bobChannel)), opened)
        assertNoQuestion()
    }

    @Test
    fun anEmptyDiscussionHasNothingToClear() {
        hub = Sample.hub.copy(history = emptyList())
        compose.setContent { Home() }
        entry("Bob Martin").assert(SemanticsMatcher.keyNotDefined(SemanticsActions.OnLongClick))
        hold("Bob Martin")
        assertNoQuestion()
    }

    @Test
    fun aMessageReceivedDuringTheQuestionIsKept() {
        compose.setContent { Home() }
        entry("Bob Martin").performSemanticsAction(SemanticsActions.OnLongClick)
        val late = Sample.history.first { it.msgId == "b5" }.copy(msgId = "late")
        hub = hub.copy(history = listOf(late) + hub.history)
        compose.onNodeWithText("Supprimer").performClick()
        assertEquals(messagesOf(Sample.bobChannel), cleared.single().toSet())
    }

    @Test
    fun theQuestionSurvivesARotation() {
        val restoration = StateRestorationTester(compose)
        restoration.setContent { Home() }
        hold("Bob Martin")
        restoration.emulateSavedInstanceStateRestore()
        compose.onNodeWithText("Supprimer").performClick()
        assertEquals(messagesOf(Sample.bobChannel), cleared.single().toSet())
    }

    @Test
    fun aFailureSaysSo() {
        refusal = OtException.Internal("imprévu")
        compose.setContent { Home() }
        hold("Bob Martin")
        compose.onNodeWithText("Supprimer").performClick()
        compose.onNodeWithTag("brief").assertIsDisplayed()
        compose.onNodeWithText("Suppression impossible : réessayez.").assertIsDisplayed()
    }
}
