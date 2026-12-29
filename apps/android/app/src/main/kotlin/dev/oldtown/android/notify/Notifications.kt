package dev.oldtown.android.notify

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import androidx.core.net.toUri
import dev.oldtown.android.R
import dev.oldtown.android.files.FileAction
import dev.oldtown.android.files.FileTransfers
import dev.oldtown.android.files.fileActions
import dev.oldtown.android.files.humanSize
import dev.oldtown.android.files.isExpired
import dev.oldtown.android.relay.Connection
import dev.oldtown.android.relay.Notice
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.relay.RelayService
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.update.UpdateTexts
import dev.oldtown.android.update.shouldNotifyUpdate
import dev.oldtown.android.ui.ErrorAction
import dev.oldtown.android.ui.ErrorContext
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.ErrorPlace
import dev.oldtown.android.ui.MainActivity
import dev.oldtown.android.ui.userError
import dev.oldtown.android.ui.NO_CHANNEL
import dev.oldtown.android.ui.channelOf
import dev.oldtown.android.ui.notificationsToClear
import dev.oldtown.android.ui.postSummary
import dev.oldtown.android.ui.userChannel
import dev.oldtown.core.Received
import dev.oldtown.core.UpdateOffer

object Notifications {
    const val CONNECTION_ID = 1
    private const val SUMMARY_ID = 2
    private const val CHANNEL_CONNECTION = "connection_quiet"
    private const val OLD_CHANNEL_CONNECTION = "connection"
    private const val CHANNEL_MESSAGES = "messages"
    private const val CHANNEL_TRANSFERS = "transfers"
    private const val CHANNEL_PEOPLE = "people"
    private const val PERSON_JOINED_ID = 3
    private const val UPDATE_ID = 4
    private const val UPDATE_READY_ID = 5
    private const val UPDATE_DONE_ID = 6
    private const val WELCOMED_ID = 7
    private const val CHANNEL_UPDATES = "updates"
    private const val UPDATE_PREFS = "ot_updates"
    private const val NOTIFIED_CODE = "notified_code"
    private const val REOPEN = "reopen"
    private const val GROUP = "dev.oldtown.android.MESSAGES"
    private const val EXTRA_MSG_ID = "dev.oldtown.android.extra.MSG_ID"

    fun createChannels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.deleteNotificationChannel(OLD_CHANNEL_CONNECTION)
        manager.createNotificationChannels(
            listOf(
                NotificationChannel(
                    CHANNEL_CONNECTION,
                    context.getString(R.string.channel_connection),
                    NotificationManager.IMPORTANCE_MIN,
                ).apply {
                    description = context.getString(R.string.channel_connection_desc)
                    setShowBadge(false)
                },
                NotificationChannel(
                    CHANNEL_MESSAGES,
                    context.getString(R.string.channel_messages),
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply { description = context.getString(R.string.channel_messages_desc) },
                NotificationChannel(
                    CHANNEL_PEOPLE,
                    context.getString(R.string.channel_people),
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply { description = context.getString(R.string.channel_people_desc) },
                NotificationChannel(
                    CHANNEL_TRANSFERS,
                    context.getString(R.string.channel_transfers),
                    NotificationManager.IMPORTANCE_LOW,
                ).apply {
                    description = context.getString(R.string.channel_transfers_desc)
                    setShowBadge(false)
                },
                NotificationChannel(
                    CHANNEL_UPDATES,
                    context.getString(R.string.channel_updates),
                    NotificationManager.IMPORTANCE_DEFAULT,
                ).apply {
                    description = context.getString(R.string.channel_updates_desc)
                    setShowBadge(false)
                },
            ),
        )
    }

    private fun openApp(context: Context): PendingIntent = PendingIntent.getActivity(
        context,
        0,
        Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE,
    )

    private fun openConversation(context: Context, item: Received, id: Int): PendingIntent {
        val channel = channelOf(item, RelayHub.state.value.device?.deviceId)
        return if (channel == NO_CHANNEL) openApp(context) else openChannel(context, channel, id)
    }

    private fun openChannel(context: Context, channel: String, id: Int): PendingIntent =
        PendingIntent.getActivity(
            context,
            id,
            Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(MainActivity.EXTRA_CHANNEL, channel),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

    fun statusText(context: Context, connection: Connection, waitingSponsor: Boolean): String =
        context.getString(
            when {
                waitingSponsor && connection is Connection.Connected -> R.string.status_waiting_sponsor
                connection is Connection.Connected -> R.string.status_connected
                connection is Connection.Reconnecting && connection.failures >= UNREACHABLE_AFTER ->
                    R.string.status_unreachable
                connection is Connection.Reconnecting -> R.string.status_reconnecting
                connection is Connection.AuthFailed && connection.kind == ErrorKind.USER_REVOKED ->
                    R.string.status_user_revoked
                connection is Connection.AuthFailed && connection.kind == ErrorKind.UPDATE_REQUIRED ->
                    R.string.status_update_required
                connection is Connection.AuthFailed -> R.string.status_auth_failed
                else -> R.string.status_starting
            },
        )

    fun connection(context: Context, connection: Connection, waitingSponsor: Boolean): Notification =
        NotificationCompat.Builder(context, CHANNEL_CONNECTION)
            .setSmallIcon(R.drawable.ic_stat_oldtown)
            .setColor(context.getColor(R.color.ot_mark))
            .setContentTitle(statusText(context, connection, waitingSponsor))
            .setContentIntent(openApp(context))
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()

    fun updateConnection(context: Context, connection: Connection, waitingSponsor: Boolean) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        NotificationManagerCompat.from(context)
            .notify(CONNECTION_ID, connection(context, connection, waitingSponsor))
    }

    private fun channelFor(item: Received) = if (item.fromUser != null) CHANNEL_PEOPLE else CHANNEL_MESSAGES

    private fun titleOf(item: Received): String {
        val user = item.fromUser ?: return item.fromName
        val person = RelayHub.state.value.people.firstOrNull { it.userId == user } ?: return item.fromName
        return senderTitle(person.name, item.fromName)
    }

    fun showPersonJoined(context: Context, joined: Notice.PersonJoined, admin: Boolean) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        val builder = NotificationCompat.Builder(context, CHANNEL_PEOPLE)
            .setSmallIcon(R.drawable.ic_stat_oldtown)
            .setColor(context.getColor(R.color.ot_mark))
            .setContentTitle(context.getString(R.string.person_joined_title, joined.name))
            .setContentIntent(openApp(context))
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_SOCIAL)
        if (admin) {
            val text = context.getString(R.string.person_joined_text, joined.deviceName)
            builder.setContentText(text)
        }
        NotificationManagerCompat.from(context).notify(PERSON_JOINED_ID, builder.build())
    }

    fun showWelcomed(context: Context, joined: Notice.Joined) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        val title = when {
            joined.name != null -> context.getString(R.string.welcomed_title, joined.name)
            else -> context.getString(R.string.welcomed_title_unknown)
        }
        val open = joined.inviter?.let { openChannel(context, userChannel(it), WELCOMED_ID) } ?: openApp(context)
        val builder = NotificationCompat.Builder(context, CHANNEL_PEOPLE)
            .setSmallIcon(R.drawable.ic_stat_oldtown)
            .setColor(context.getColor(R.color.ot_mark))
            .setContentTitle(title)
            .setContentIntent(open)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_SOCIAL)
        NotificationManagerCompat.from(context).notify(WELCOMED_ID, builder.build())
    }

    fun clearWelcomed(context: Context) = NotificationManagerCompat.from(context).cancel(WELCOMED_ID)

    fun showMessage(context: Context, item: Received) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        if (item.file != null) {
            showFile(context, item)
            return
        }
        val id = idOf(item.msgId)
        val post = item.files.isNotEmpty()
        val text = if (post) preview(postSummary(item)) else preview(item.body)
        val builder = NotificationCompat.Builder(context, channelFor(item))
            .setSmallIcon(R.drawable.ic_stat_oldtown)
            .setColor(context.getColor(R.color.ot_mark))
            .setContentTitle(titleOf(item))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(if (post) postSummary(item) else item.body))
            .setWhen(item.createdAtMs)
            .setShowWhen(true)
            .setContentIntent(openConversation(context, item, id))
            .addExtras(Bundle().apply { putString(EXTRA_MSG_ID, item.msgId) })
            .setAutoCancel(true)
            .setGroup(GROUP)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAllowSystemGeneratedContextualActions(false)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        for (action in if (post && item.body.isBlank()) emptyList() else actionsFor(item.kind, item.body)) {
            builder.addAction(0, context.getString(label(action)), pending(context, action, item, id))
        }
        val manager = NotificationManagerCompat.from(context)
        manager.notify(id, builder.build())
        manager.notify(
            SUMMARY_ID,
            NotificationCompat.Builder(context, CHANNEL_MESSAGES)
                .setSmallIcon(R.drawable.ic_stat_oldtown)
                .setColor(context.getColor(R.color.ot_mark))
                .setGroup(GROUP)
                .setGroupSummary(true)
                .setAutoCancel(true)
                .setSilent(true)
                .setContentIntent(openApp(context))
                .build(),
        )
        trimMessages(context)
    }

    private fun showFile(context: Context, item: Received) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        val file = item.file ?: return
        val id = idOf(item.msgId)
        val saved = file.savedUri
        val text = if (saved != null) {
            context.getString(R.string.file_saved, file.name)
        } else {
            context.getString(R.string.file_offered, file.name, humanSize(file.size.toLong()))
        }
        val builder = NotificationCompat.Builder(context, channelFor(item))
            .setSmallIcon(R.drawable.ic_stat_oldtown)
            .setColor(context.getColor(R.color.ot_mark))
            .setContentTitle(titleOf(item))
            .setContentText(text)
            .setWhen(item.createdAtMs)
            .setShowWhen(true)
            .addExtras(Bundle().apply { putString(EXTRA_MSG_ID, item.msgId) })
            .setAutoCancel(true)
            .setGroup(GROUP)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAllowSystemGeneratedContextualActions(false)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setContentIntent(
                if (saved != null) {
                    PendingIntent.getActivity(
                        context, id, FileTransfers.openIntent(saved, file.mime), PendingIntent.FLAG_IMMUTABLE,
                    )
                } else {
                    openConversation(context, item, id)
                },
            )
        for (action in fileActions(saved != null, isExpired(item.createdAtMs, System.currentTimeMillis()))) {
            val (label, intent) = when (action) {
                FileAction.DOWNLOAD -> R.string.action_download to PendingIntent.getForegroundService(
                    context,
                    id,
                    Intent(context, RelayService::class.java)
                        .setAction(RelayService.ACTION_DOWNLOAD)
                        .putExtra(RelayService.EXTRA_MSG_ID, item.msgId),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )
                FileAction.OPEN -> R.string.action_open to PendingIntent.getActivity(
                    context, id, FileTransfers.openIntent(saved ?: continue, file.mime), PendingIntent.FLAG_IMMUTABLE,
                )
                FileAction.SHARE -> R.string.action_share to PendingIntent.getActivity(
                    context, id + 1, FileTransfers.shareIntent(saved ?: continue, file.mime), PendingIntent.FLAG_IMMUTABLE,
                )
            }
            builder.addAction(0, context.getString(label), intent)
        }
        val manager = NotificationManagerCompat.from(context)
        manager.notify(id, builder.build())
        trimMessages(context)
    }

    fun transferProgress(context: Context, t: Transfer) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        val title = context.getString(if (t.upload) R.string.transfer_up else R.string.transfer_down, t.name)
        val percent = if (t.total > 0) (t.done * 100 / t.total).toInt() else 0
        NotificationManagerCompat.from(context).notify(
            transferId(t.id),
            NotificationCompat.Builder(context, CHANNEL_TRANSFERS)
                .setSmallIcon(R.drawable.ic_stat_oldtown)
                .setColor(context.getColor(R.color.ot_mark))
                .setContentTitle(title)
                .setContentText("${humanSize(t.done)} / ${humanSize(t.total)}")
                .setProgress(100, percent, t.total <= 0)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setContentIntent(openApp(context))
                .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                .build(),
        )
    }

    fun showUpdateConfirm(context: Context, confirm: Intent) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        val open = PendingIntent.getActivity(
            context,
            UPDATE_ID,
            confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        NotificationManagerCompat.from(context).notify(
            UPDATE_ID,
            NotificationCompat.Builder(context, CHANNEL_UPDATES)
                .setSmallIcon(R.drawable.ic_stat_oldtown)
                .setColor(context.getColor(R.color.ot_mark))
                .setContentTitle(UpdateTexts.FINISH)
                .setContentIntent(open)
                .setAutoCancel(true)
                .build(),
        )
    }

    fun showUpdateReady(context: Context, offer: UpdateOffer) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        val prefs = updatePrefs(context)
        val code = offer.versionCode.toLong()
        if (!shouldNotifyUpdate(code, prefs.getLong(NOTIFIED_CODE, 0L))) return
        val start = PendingIntent.getActivity(
            context,
            UPDATE_READY_ID,
            Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(MainActivity.EXTRA_START_UPDATE, true),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        NotificationManagerCompat.from(context).notify(
            UPDATE_READY_ID,
            NotificationCompat.Builder(context, CHANNEL_UPDATES)
                .setSmallIcon(R.drawable.ic_stat_oldtown)
                .setColor(context.getColor(R.color.ot_mark))
                .setContentTitle(UpdateTexts.READY)
                .setContentText(UpdateTexts.ACTION)
                .setContentIntent(start)
                .setAutoCancel(true)
                .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
                .build(),
        )
        prefs.edit { putLong(NOTIFIED_CODE, code) }
    }

    private fun updatePrefs(context: Context) = context.getSharedPreferences(UPDATE_PREFS, Context.MODE_PRIVATE)

    fun reopenAfterUpdate(context: Context) = updatePrefs(context).edit(commit = true) { putBoolean(REOPEN, true) }

    fun forgetReopening(context: Context) = updatePrefs(context).edit { remove(REOPEN) }

    fun showUpdateDone(context: Context) {
        if (!updatePrefs(context).getBoolean(REOPEN, false)) return
        forgetReopening(context)
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        NotificationManagerCompat.from(context).notify(
            UPDATE_DONE_ID,
            NotificationCompat.Builder(context, CHANNEL_UPDATES)
                .setSmallIcon(R.drawable.ic_stat_oldtown)
                .setColor(context.getColor(R.color.ot_mark))
                .setContentTitle(UpdateTexts.DONE)
                .setContentText(UpdateTexts.OPEN)
                .setContentIntent(openApp(context))
                .setAutoCancel(true)
                .build(),
        )
    }

    fun clearUpdateDone(context: Context) = NotificationManagerCompat.from(context).cancel(UPDATE_DONE_ID)

    fun clearUpdate(context: Context) {
        val manager = NotificationManagerCompat.from(context)
        manager.cancel(UPDATE_READY_ID)
        manager.cancel(UPDATE_ID)
    }

    fun transferEnd(context: Context, id: String) {
        NotificationManagerCompat.from(context).cancel(transferId(id))
    }

    private fun transferAction(context: Context, action: String, t: Transfer): PendingIntent = PendingIntent.getBroadcast(
        context,
        transferId(t.id) + action.hashCode(),
        Intent(context, ActionReceiver::class.java)
            .setAction(action)
            .putExtra(ActionReceiver.EXTRA_TRANSFER_ID, t.id),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    fun transferFailed(context: Context, t: Transfer) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        val failure = t.error ?: return
        val place = if (t.upload) ErrorPlace.SEND_FILE else ErrorPlace.DOWNLOAD
        val error = userError(failure.kind, ErrorContext(place, admin = false))
        val retry = ErrorAction.RETRY in error.actions
        val title = context.getString(if (t.upload) R.string.transfer_up_failed else R.string.transfer_down_failed, t.name)
        val text = if (retry) context.getString(R.string.transfer_retry_hint) else error.text.orEmpty()
        val builder = NotificationCompat.Builder(context, CHANNEL_TRANSFERS)
            .setSmallIcon(R.drawable.ic_stat_oldtown)
            .setColor(context.getColor(R.color.ot_mark))
            .setContentTitle(title)
            .setContentText(text)
            .setAutoCancel(true)
            .setContentIntent(if (retry) transferAction(context, ActionReceiver.ACTION_RETRY_TRANSFER, t) else openTransfer(context, t))
        if (retry) {
            builder.addAction(0, context.getString(R.string.action_retry), transferAction(context, ActionReceiver.ACTION_RETRY_TRANSFER, t))
        }
        if (ErrorAction.CANCEL in error.actions) {
            builder.addAction(0, context.getString(R.string.action_cancel), transferAction(context, ActionReceiver.ACTION_CANCEL_TRANSFER, t))
        }
        NotificationManagerCompat.from(context).notify(transferId(t.id), builder.build())
    }

    private fun openTransfer(context: Context, t: Transfer): PendingIntent {
        val item = RelayHub.state.value.history.firstOrNull { it.msgId == t.msgId }
        val channel = if (t.upload) t.channel else item?.let { channelOf(it, RelayHub.state.value.device?.deviceId) }
        if (channel.isNullOrEmpty() || channel == NO_CHANNEL) return openApp(context)
        return PendingIntent.getActivity(
            context,
            transferId(t.id),
            Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(MainActivity.EXTRA_CHANNEL, channel),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }

    private fun transferId(id: String): Int = 500_000_000 + (id.hashCode() and 0x0fffffff)

    private fun activeMessages(context: Context) =
        context.getSystemService(NotificationManager::class.java).activeNotifications
            .filter { it.notification.channelId in setOf(CHANNEL_MESSAGES, CHANNEL_PEOPLE) && it.id != SUMMARY_ID }

    private fun shownMessages(context: Context): List<Pair<Int, Long>> =
        activeMessages(context).map { it.id to it.postTime }

    fun clearRead(context: Context, channel: String, until: Long = Long.MAX_VALUE) {
        val active = activeMessages(context)
        val shown = active.mapNotNull { it.notification.extras.getString(EXTRA_MSG_ID) }
        if (shown.isEmpty()) return
        val state = RelayHub.state.value
        val read = notificationsToClear(shown, state.history, channel, state.device?.deviceId, until)
        if (read.isNotEmpty()) clearMessages(context, read, active.size)
    }

    fun clearDeleted(context: Context, msgIds: Set<String>) {
        val active = activeMessages(context)
        val shown = active.mapNotNull { it.notification.extras.getString(EXTRA_MSG_ID) }.filter { it in msgIds }
        if (shown.isNotEmpty()) clearMessages(context, shown, active.size)
    }

    private fun clearMessages(context: Context, msgIds: List<String>, active: Int) {
        val manager = NotificationManagerCompat.from(context)
        for (msgId in msgIds) manager.cancel(idOf(msgId))
        if (active <= msgIds.size) manager.cancel(SUMMARY_ID)
    }

    private fun trimMessages(context: Context) {
        val manager = NotificationManagerCompat.from(context)
        for (id in oldestBeyond(shownMessages(context), MAX_SHOWN_MESSAGES)) manager.cancel(id)
    }

    fun cancel(context: Context, notificationId: Int) {
        NotificationManagerCompat.from(context).cancel(notificationId)
    }

    private fun label(action: MessageAction) = when (action) {
        MessageAction.COPY -> R.string.action_copy
        MessageAction.OPEN -> R.string.action_open
        MessageAction.SHARE -> R.string.action_share
    }

    private fun pending(context: Context, action: MessageAction, item: Received, id: Int): PendingIntent =
        when (action) {
            MessageAction.COPY -> PendingIntent.getBroadcast(
                context,
                id,
                Intent(context, ActionReceiver::class.java)
                    .setAction(ActionReceiver.ACTION_COPY)
                    .putExtra(ActionReceiver.EXTRA_MSG_ID, item.msgId)
                    .putExtra(ActionReceiver.EXTRA_NOTIFICATION_ID, id),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            MessageAction.OPEN -> PendingIntent.getActivity(
                context,
                id,
                Intent(Intent.ACTION_VIEW, item.body.trim().toUri())
                    .addCategory(Intent.CATEGORY_BROWSABLE)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE,
            )
            MessageAction.SHARE -> PendingIntent.getActivity(
                context,
                id,
                shareIntent(item.body),
                PendingIntent.FLAG_IMMUTABLE,
            )
        }

    fun shareIntent(text: String): Intent = Intent.createChooser(
        Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text),
        null,
    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    fun idOf(msgId: String): Int = 1_000 + (msgId.hashCode() and 0x3fffffff)

    const val UNREACHABLE_AFTER = 3
}
