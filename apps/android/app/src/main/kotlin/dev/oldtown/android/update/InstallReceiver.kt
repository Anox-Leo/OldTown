package dev.oldtown.android.update

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.util.Log
import dev.oldtown.android.notify.Foreground
import dev.oldtown.android.notify.Notifications
import dev.oldtown.android.relay.RelayHub

class InstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                if (confirm == null) {
                    failed(context, status)
                } else {
                    RelayHub.setUpdating(Updating.Confirm(confirm))
                    if (!(Foreground.mainVisible && Updater.confirm(context, confirm))) {
                        Notifications.showUpdateConfirm(context, confirm)
                    }
                }
            }
            PackageInstaller.STATUS_SUCCESS -> RelayHub.updateInstalled(context)
            else -> failed(context, status)
        }
    }

    private fun failed(context: Context, status: Int) {
        Log.w(TAG, "mise à jour non installée : statut $status")
        Updater.clear(context)
        Notifications.forgetReopening(context)
        RelayHub.setUpdating(Updating.Failed("installation : statut $status"))
    }

    private companion object {
        const val TAG = "OldTown"
    }
}
