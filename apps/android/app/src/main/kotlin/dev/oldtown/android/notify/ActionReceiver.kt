package dev.oldtown.android.notify

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import dev.oldtown.android.OldTownApp
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.ui.kind
import dev.oldtown.core.OtException
import dev.oldtown.core.history
import kotlinx.coroutines.launch

class ActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val transfer = intent.getStringExtra(EXTRA_TRANSFER_ID)
        when (intent.action) {
            ACTION_RETRY_TRANSFER -> return transfer?.let { RelayHub.retryTransfer(context, it) } ?: Unit
            ACTION_CANCEL_TRANSFER -> return transfer?.let { RelayHub.cancelTransfer(context, it) } ?: Unit
            ACTION_COPY -> Unit
            else -> return
        }
        val msgId = intent.getStringExtra(EXTRA_MSG_ID) ?: return
        val notificationId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, 0)
        val pending = goAsync()
        OldTownApp.scope.launch {
            try {
                val item = RelayHub.state.value.history.firstOrNull { it.msgId == msgId }
                    ?: history(RelayHub.store(context)).firstOrNull { it.msgId == msgId }
                if (item != null) {
                    Clipboard.copy(context, item.body, sensitive = false)
                    Notifications.cancel(context, notificationId)
                } else {
                    Log.w("OldTown", "élément à copier introuvable (historique effacé ?)")
                }
            } catch (e: OtException) {
                Log.w("OldTown", "copie impossible : ${e.kind.wire}")
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        const val ACTION_COPY = "dev.oldtown.android.action.COPY"
        const val ACTION_RETRY_TRANSFER = "dev.oldtown.android.action.RETRY_TRANSFER"
        const val ACTION_CANCEL_TRANSFER = "dev.oldtown.android.action.CANCEL_TRANSFER"
        const val EXTRA_TRANSFER_ID = "transfer_id"
        const val EXTRA_MSG_ID = "msg_id"
        const val EXTRA_NOTIFICATION_ID = "notification_id"
    }
}
