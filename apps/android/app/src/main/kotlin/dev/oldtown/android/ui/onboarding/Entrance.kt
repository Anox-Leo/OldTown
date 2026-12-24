package dev.oldtown.android.ui.onboarding

import android.content.ActivityNotFoundException
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.util.Log
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.ui.CodeEntry
import dev.oldtown.core.classifyQr
import dev.oldtown.core.join
import dev.oldtown.core.joinInvite
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

interface Entrance {
    fun clipboard(): String?
    fun deviceName(): String
    suspend fun enter(entry: CodeEntry, name: String)
    fun share(message: String)
}

class PhoneEntrance(private val context: Context) : Entrance {
    override fun clipboard(): String? {
        val clip = context.getSystemService(ClipboardManager::class.java).primaryClip ?: return null
        return (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).text }.joinToString("\n").ifEmpty { null }
    }

    override fun deviceName(): String =
        deviceName(Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME), Build.MODEL)

    override suspend fun enter(entry: CodeEntry, name: String) = withContext(NonCancellable) {
        val store = RelayHub.store(context)
        when (entry) {
            is CodeEntry.Invite -> {
                val join: suspend () -> Unit = {
                    joinInvite(store, entry.server, entry.code, name, deviceCategory(context), entry.host)
                }
                if (RelayHub.state.value.device == null) join() else if (!RelayHub.replaceWait(context, join)) return@withContext
                forgetInvitation(entry.code)
            }
            is CodeEntry.Join -> join(store, entry.server, entry.code, name, deviceCategory(context))
            else -> return@withContext
        }
        RelayHub.reload(context)
        RelayHub.ensureStarted(context)
        if (entry is CodeEntry.Invite) {
            withTimeoutOrNull(QUICK_WELCOME_MS) { RelayHub.state.first { it.invite == null } }
        }
    }

    private fun forgetInvitation(code: String) {
        if (invitationIn(clipboard(), ::classifyQr)?.code == code) {
            context.getSystemService(ClipboardManager::class.java).clearPrimaryClip()
        }
    }

    override fun share(message: String) = shareText(context, message)
}

private const val QUICK_WELCOME_MS = 2_000L

fun deviceCategory(context: Context): String = deviceCategory(
    context.resources.configuration.smallestScreenWidthDp,
    context.packageManager.hasSystemFeature(PackageManager.FEATURE_SENSOR_HINGE_ANGLE),
)

fun shareText(context: Context, message: String) {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, message)
    try {
        context.startActivity(Intent.createChooser(send, null))
    } catch (e: ActivityNotFoundException) {
        Log.w("OldTown", "partage introuvable : ${e.javaClass.simpleName}")
    }
}
