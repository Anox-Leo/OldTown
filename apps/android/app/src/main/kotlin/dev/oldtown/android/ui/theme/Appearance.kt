package dev.oldtown.android.ui.theme

import android.content.Context
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.core.content.edit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class Appearance(val key: String, val label: String) {
    SYSTEM("system", "Comme le système"),
    NIGHT("night", "Nuit"),
    PARCHMENT("parchment", "Parchemin"),
}

fun appearanceOf(key: String?): Appearance = Appearance.entries.firstOrNull { it.key == key } ?: Appearance.SYSTEM

fun isDark(appearance: Appearance, system: Boolean): Boolean = when (appearance) {
    Appearance.SYSTEM -> system
    Appearance.NIGHT -> true
    Appearance.PARCHMENT -> false
}

object AppearanceStore {
    private const val FILE = "settings"
    private const val KEY = "appearance"
    private val _current = MutableStateFlow(Appearance.SYSTEM)
    val current: StateFlow<Appearance> = _current.asStateFlow()

    private fun prefs(context: Context) = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun load(context: Context) {
        _current.value = appearanceOf(prefs(context).getString(KEY, null))
    }

    fun set(context: Context, appearance: Appearance) {
        prefs(context).edit { putString(KEY, appearance.key) }
        _current.value = appearance
    }
}

@Composable
fun OldTownAppTheme(content: @Composable () -> Unit) {
    val appearance by AppearanceStore.current.collectAsState()
    OldTownTheme(dark = isDark(appearance, isSystemInDarkTheme()), content = content)
}
