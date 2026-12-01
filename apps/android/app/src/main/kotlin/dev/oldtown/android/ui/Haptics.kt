package dev.oldtown.android.ui

import android.content.Context
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext

enum class Haptic(val effect: Int) {
    CLICK(VibrationEffect.EFFECT_CLICK),
    TICK(VibrationEffect.EFFECT_TICK),
    REJECT(VibrationEffect.EFFECT_DOUBLE_CLICK),
}

fun interface Haptics {
    fun perform(haptic: Haptic)
}

class VibratorHaptics(private val vibrator: Vibrator?) : Haptics {
    override fun perform(haptic: Haptic) {
        val v = vibrator?.takeIf { it.hasVibrator() } ?: return
        v.vibrate(VibrationEffect.createPredefined(haptic.effect))
    }
}

fun haptics(context: Context): Haptics =
    VibratorHaptics(context.getSystemService(VibratorManager::class.java)?.defaultVibrator)

@Composable
fun rememberHaptics(): Haptics {
    val context = LocalContext.current
    return remember(context) { haptics(context) }
}
