package dev.oldtown.android.relay

import android.content.Context
import androidx.core.content.edit
import dev.oldtown.android.ui.ErrorClass
import dev.oldtown.android.ui.ErrorContext
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.ErrorPlace
import dev.oldtown.android.ui.LONG_OUTAGE_MS
import dev.oldtown.android.ui.userError

fun offlineSince(connection: Connection, previous: Long?, now: Long): Long? = when (connection) {
    Connection.Connecting, is Connection.Reconnecting -> previous ?: now
    else -> null
}

fun isLongOutage(offlineSince: Long?, now: Long): Boolean = offlineSince != null && now - offlineSince >= LONG_OUTAGE_MS

fun outageEndsIn(offlineSince: Long?, now: Long): Long? =
    offlineSince?.let { (it + LONG_OUTAGE_MS - now).coerceAtLeast(0) }

object LostItems {
    private const val KEY = "lost_items"

    private fun prefs(context: Context) = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    fun count(context: Context): Int = prefs(context).getInt(KEY, 0)

    fun add(context: Context): Int {
        val n = count(context) + 1
        prefs(context).edit { putInt(KEY, n) }
        return n
    }

    fun clear(context: Context) = prefs(context).edit { remove(KEY) }
}

sealed interface TransferStep {
    data class RetryLater(val delayMs: Long) : TransferStep
    data object Drop : TransferStep
    data class Show(val kind: ErrorKind, val notify: Boolean) : TransferStep
}

const val AUTO_RETRIES = 3

private const val FIRST_RETRY_MS = 15_000L

fun afterFailure(kind: ErrorKind, upload: Boolean, auto: Boolean, attempts: Int): TransferStep {
    val place = if (upload) ErrorPlace.SEND_FILE else ErrorPlace.DOWNLOAD
    val passing = userError(kind, ErrorContext(place, admin = false)).errorClass == ErrorClass.PASSING
    return when {
        passing && attempts < AUTO_RETRIES -> TransferStep.RetryLater(FIRST_RETRY_MS shl attempts)
        auto && kind != ErrorKind.FILE_EXPIRED -> TransferStep.Drop
        else -> {
            val shown = if (passing) ErrorKind.INTERRUPTED else kind
            val error = userError(shown, ErrorContext(place, admin = false))
            TransferStep.Show(shown, !auto && error.errorClass in setOf(ErrorClass.RETRY, ErrorClass.GESTURE))
        }
    }
}
