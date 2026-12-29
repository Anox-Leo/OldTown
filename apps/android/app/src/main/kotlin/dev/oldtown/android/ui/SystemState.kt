package dev.oldtown.android.ui

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import android.provider.Settings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.edit
import androidx.core.net.toUri

object SystemState {
    private const val PERMISSIONS_ASKED = "permissions_asked_v1"
    private const val UPDATES_TO_ASK = "updates_to_ask_v1"
    private const val KEYBOARD_HEIGHT = "keyboard_height_px"

    var askedThisRun by mutableStateOf(false)
        private set

    val dismissed = mutableStateListOf<String>()

    fun dismiss(key: String) {
        if (key !in dismissed) dismissed.add(key)
    }

    fun forgetDismissed(prefix: String) {
        dismissed.removeAll { it.startsWith(prefix) }
    }

    fun notifyAnswered(context: Context): Boolean =
        context.getSharedPreferences("settings", Context.MODE_PRIVATE).getBoolean(PERMISSIONS_ASKED, false)

    fun answerNotify(context: Context) {
        context.getSharedPreferences("settings", Context.MODE_PRIVATE).edit { putBoolean(PERMISSIONS_ASKED, true) }
        askedThisRun = true
    }

    fun updatesToAsk(context: Context): Boolean =
        context.getSharedPreferences("settings", Context.MODE_PRIVATE).getBoolean(UPDATES_TO_ASK, false)

    fun setUpdatesToAsk(context: Context, value: Boolean) =
        context.getSharedPreferences("settings", Context.MODE_PRIVATE).edit { putBoolean(UPDATES_TO_ASK, value) }

    fun notificationsAllowed(context: Context) =
        NotificationManagerCompat.from(context).areNotificationsEnabled()

    fun batteryExempt(context: Context) =
        context.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName)

    @SuppressLint("BatteryLife")
    fun requestBatteryExemption(context: Context) {
        context.startActivity(
            Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, "package:${context.packageName}".toUri()),
        )
    }

    fun openNotificationSettings(context: Context) {
        context.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName),
        )
    }

    fun openAppSettings(context: Context) {
        context.startActivity(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:${context.packageName}".toUri()),
        )
    }

    fun keyboardHeight(context: Context): Int =
        context.getSharedPreferences("settings", Context.MODE_PRIVATE).getInt(KEYBOARD_HEIGHT, 0)

    fun rememberKeyboardHeight(context: Context, px: Int) {
        val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
        if (prefs.getInt(KEYBOARD_HEIGHT, 0) != px) prefs.edit { putInt(KEYBOARD_HEIGHT, px) }
    }
}
