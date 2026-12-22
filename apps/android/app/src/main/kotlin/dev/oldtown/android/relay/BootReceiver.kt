package dev.oldtown.android.relay

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import dev.oldtown.android.notify.Notifications

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED &&
            intent.action != Intent.ACTION_MY_PACKAGE_REPLACED
        ) return
        if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            Notifications.clearUpdate(context)
            Notifications.showUpdateDone(context)
        }
        ContextCompat.startForegroundService(context, Intent(context, RelayService::class.java))
    }
}
