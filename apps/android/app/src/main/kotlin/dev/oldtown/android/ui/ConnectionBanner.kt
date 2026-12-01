package dev.oldtown.android.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import dev.oldtown.android.relay.Connection
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.relay.isLongOutage
import dev.oldtown.android.relay.outageEndsIn
import dev.oldtown.android.ui.components.ErrorBanner
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

fun connectionError(connection: Connection, longOutage: Boolean, admin: Boolean): UserError? {
    val context = ErrorContext(ErrorPlace.CONNECTION, admin = admin, longOutage = longOutage)
    val error = when (connection) {
        is Connection.StartFailed ->
            userError(connection.failure.kind, context.copy(place = ErrorPlace.START), connection.failure.detail)
        is Connection.AuthFailed -> userError(connection.kind, context, connection.message)
        is Connection.Reconnecting -> userError(ErrorKind.OFFLINE, context, connection.reason)
        Connection.Connecting -> userError(ErrorKind.OFFLINE, context)
        is Connection.Connected, Connection.Stopped -> null
    }
    return error?.takeIf { it.display == ErrorDisplay.BANNER && it.text != null }
}

val REINSTALL_CONFIRM = UserError(
    ErrorClass.GESTURE,
    ErrorDisplay.BANNER,
    "Effacer OldTown de ce téléphone pour l'ajouter de nouveau ?",
    listOf(ErrorAction.CANCEL, ErrorAction.REINSTALL),
)

private const val CONNECTION_KEY = "connection:"

val REINSTALL_LABELS = mapOf(ErrorAction.REINSTALL to "Confirmer")

@Composable
fun rememberLongOutage(offlineSince: Long?): Boolean {
    val now by produceState(System.currentTimeMillis(), offlineSince) {
        value = System.currentTimeMillis()
        val wait = outageEndsIn(offlineSince, value) ?: return@produceState
        if (wait > 0) {
            delay(wait)
            value = System.currentTimeMillis()
        }
    }
    return isLongOutage(offlineSince, now)
}

@Composable
fun ConnectionBanner(hub: HubState, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val longOutage = rememberLongOutage(hub.offlineSince)
    val error = connectionError(hub.connection, longOutage, hub.isAdmin)
    LaunchedEffect(error == null) {
        if (error == null) SystemState.forgetDismissed(CONNECTION_KEY)
    }
    if (error == null || CONNECTION_KEY + error.text in SystemState.dismissed) return
    var confirming by remember(error) { mutableStateOf(false) }
    val shown = if (confirming && ErrorAction.REINSTALL in error.actions) REINSTALL_CONFIRM else error
    ErrorBanner(
        shown,
        onAction = { action ->
            when (action) {
                ErrorAction.REINSTALL -> if (!confirming) {
                    confirming = true
                } else {
                    confirming = false
                    scope.launch { RelayHub.forget(context) }
                }
                ErrorAction.CANCEL -> confirming = false
                ErrorAction.RETRY -> if (hub.connection is Connection.StartFailed) {
                    RelayHub.restart(context)
                } else {
                    RelayHub.reconnect(context)
                }
                else -> Unit
            }
        },
        onDismiss = { SystemState.dismiss(CONNECTION_KEY + error.text) },
        modifier = modifier.testTag("connection-banner"),
        labels = if (shown === REINSTALL_CONFIRM) REINSTALL_LABELS else emptyMap(),
    )
}
