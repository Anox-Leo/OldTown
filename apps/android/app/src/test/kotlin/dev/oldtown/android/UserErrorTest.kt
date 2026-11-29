package dev.oldtown.android

import dev.oldtown.android.ui.ErrorAction
import dev.oldtown.android.ui.ErrorClass
import dev.oldtown.android.ui.ErrorContext
import dev.oldtown.android.ui.ErrorDisplay
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.ErrorPlace
import dev.oldtown.android.ui.ThisDevice
import dev.oldtown.android.ui.UserError
import dev.oldtown.android.ui.errorKind
import dev.oldtown.android.ui.kind
import dev.oldtown.android.ui.userError
import dev.oldtown.core.OtException
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import dev.oldtown.core.ErrorKind as CoreKind

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class UserErrorTest {
    private data class Case(val ref: String, val kind: ErrorKind, val context: ErrorContext, val detail: String?, val expect: UserError)

    private fun <T> wire(entries: List<T>, name: String, of: (T) -> String): T =
        entries.firstOrNull { of(it) == name } ?: error("inconnu : $name")

    private fun JSONObject.text(key: String): String? = if (has(key)) getString(key) else null

    private fun actions(array: JSONArray): List<ErrorAction> =
        (0 until array.length()).map { wire(ErrorAction.entries, array.getString(it)) { a -> a.wire } }

    private val cases: List<Case> by lazy {
        val root = JSONObject(File("../../shared/user-error-cases.json").readText())
        val list = root.getJSONArray("cases")
        (0 until list.length()).map { i ->
            val c = list.getJSONObject(i)
            val ctx = c.getJSONObject("context")
            val exp = c.getJSONObject("expect")
            Case(
                ref = c.getString("ref"),
                kind = ErrorKind.fromWire(c.getString("kind")) ?: error("sorte inconnue : ${c.getString("kind")}"),
                context = ErrorContext(
                    place = wire(ErrorPlace.entries, ctx.getString("place")) { it.wire },
                    admin = ctx.getBoolean("admin"),
                    name = ctx.text("name"),
                    count = if (ctx.has("count")) ctx.getInt("count") else null,
                    longOutage = ctx.optBoolean("longOutage", false),
                    primary = ctx.optBoolean("primary", true),
                    device = ctx.text("device")?.let { d -> wire(ThisDevice.entries, d) { it.wire } } ?: ThisDevice.PHONE,
                ),
                detail = c.text("detail"),
                expect = UserError(
                    errorClass = wire(ErrorClass.entries, exp.getString("class")) { it.wire },
                    display = wire(ErrorDisplay.entries, exp.getString("display")) { it.wire },
                    text = exp.text("text"),
                    actions = actions(exp.getJSONArray("actions")),
                    detail = exp.text("detail"),
                ),
            )
        }
    }

    @Test
    fun sharedCasesWithTheExtension() {
        val failures = cases.mapNotNull { c ->
            val got = userError(c.kind, c.context, c.detail)
            if (got == c.expect) null else "${c.ref} ${c.kind.wire} pendant ${c.context.place.wire} : $got au lieu de ${c.expect}"
        }
        assertEquals(failures.joinToString("\n"), 0, failures.size)
    }

    @Test
    fun everyKindHasACase() {
        val covered = cases.map { it.kind }.toSet()
        assertEquals(emptyList<ErrorKind>(), ErrorKind.entries.filter { it !in covered })
    }

    @Test
    fun aNonAdminNeverSeesDetailNorTechnicalWords() {
        val technical = Regex("relais|clé|roster|annuaire|tailscale|url|wss:|dev_|usr_|\\(|\\)", RegexOption.IGNORE_CASE)
        for (kind in ErrorKind.entries) {
            for (place in ErrorPlace.entries) {
                val shown = userError(kind, ErrorContext(place, admin = false, name = "Bob"), "connexion à wss://x")
                assertNull("${kind.wire} ${place.wire}", shown.detail)
                assertFalse("${kind.wire} ${place.wire} : ${shown.text}", technical.containsMatchIn(shown.text.orEmpty()))
            }
        }
    }

    @Test
    fun nothingToShowMeansNoComponent() {
        for (kind in ErrorKind.entries) {
            for (place in ErrorPlace.entries) {
                val shown = userError(kind, ErrorContext(place, admin = false))
                if (shown.display == ErrorDisplay.NONE) assertNull(shown.text)
                if (shown.text == null && shown.actions.isEmpty()) assertEquals(ErrorDisplay.NONE, shown.display)
            }
        }
    }

    @Test
    fun everyCoreKindIsAKindOfTheRule() {
        for (core in CoreKind.entries) {
            val kind = errorKind(core)
            assertEquals(core.name.lowercase(), kind.wire)
            assertTrue(kind.core)
        }
        assertEquals(CoreKind.entries.size, ErrorKind.entries.count { it.core })
    }

    @Test
    fun anExceptionGivesItsKindAndItsTextAsDetail() {
        val e = OtException.NameTaken("refusé par le serveur (NameTaken) : le nom \"Pixel\" est déjà pris")
        assertEquals(ErrorKind.NAME_TAKEN, e.kind)
        val shown = userError(e, ErrorContext(ErrorPlace.JOIN, admin = true))
        assertEquals("Ce nom est déjà pris : choisissez-en un autre.", shown.text)
        assertEquals(e.message, shown.detail)
        assertNull(userError(e, ErrorContext(ErrorPlace.JOIN, admin = false)).detail)
    }
}
