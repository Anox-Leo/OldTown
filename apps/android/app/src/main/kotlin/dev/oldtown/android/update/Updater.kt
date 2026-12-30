package dev.oldtown.android.update

import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.provider.Settings
import android.util.Log
import androidx.core.net.toUri
import dev.oldtown.android.notify.Foreground
import dev.oldtown.android.notify.Notifications
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.core.UpdateOffer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.net.URL
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection

sealed interface Updating {
    data object Idle : Updating
    data class Downloading(val percent: Int?) : Updating
    data object Installing : Updating
    data object Closing : Updating
    data class Confirm(val intent: Intent) : Updating
    data class Failed(val detail: String) : Updating

    val busy: Boolean get() = this is Downloading || this is Installing || this is Closing
}

object Updater {
    private const val TAG = "OldTown"
    private const val DIR = "update"
    private const val SESSION_FILE = "base.apk"
    private const val MAX_RELEASE_BYTES = 1024 * 1024
    private const val CONNECT_TIMEOUT_MS = 15_000
    private const val READ_TIMEOUT_MS = 30_000
    private val SIGNERS = PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong())

    fun clear(context: Context) {
        File(context.noBackupFilesDir, DIR).deleteRecursively()
    }

    fun canInstall(context: Context): Boolean = context.packageManager.canRequestPackageInstalls()

    fun unknownSourcesIntent(context: Context): Intent =
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, "package:${context.packageName}".toUri())

    fun openUnknownSources(context: Context): Boolean = try {
        context.startActivity(unknownSourcesIntent(context))
        true
    } catch (e: ActivityNotFoundException) {
        Log.w(TAG, "mise à jour : réglage introuvable (${e.javaClass.simpleName})")
        false
    }

    fun confirm(context: Context, confirm: Intent): Boolean = try {
        context.startActivity(Intent(confirm).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (e: ActivityNotFoundException) {
        Log.w(TAG, "mise à jour : confirmation introuvable (${e.javaClass.simpleName})")
        false
    } catch (e: SecurityException) {
        Log.w(TAG, "mise à jour : confirmation refusée (${e.javaClass.simpleName})")
        false
    }

    fun installedCode(context: Context): Long =
        context.packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0)).longVersionCode

    private fun installed(context: Context): PackageFacts =
        facts(context.packageManager.getPackageInfo(context.packageName, SIGNERS))

    private fun facts(info: PackageInfo): PackageFacts {
        val signers = info.signingInfo?.apkContentsSigners.orEmpty().map { cert ->
            MessageDigest.getInstance("SHA-256").digest(cert.toByteArray()).joinToString("") { "%02x".format(it) }
        }
        return PackageFacts(info.packageName, info.longVersionCode, signers)
    }

    private fun open(url: String): HttpsURLConnection {
        val conn = URL(url).openConnection() as HttpsURLConnection
        conn.connectTimeout = CONNECT_TIMEOUT_MS
        conn.readTimeout = READ_TIMEOUT_MS
        conn.instanceFollowRedirects = true
        if (conn.responseCode != HttpsURLConnection.HTTP_OK) {
            val code = conn.responseCode
            conn.disconnect()
            throw IOException("réponse HTTP $code")
        }
        return conn
    }

    suspend fun latest(): Release? = withContext(Dispatchers.IO) {
        val conn = open(LATEST_RELEASE_URL)
        try {
            val bytes = conn.inputStream.use { it.readNBytes(MAX_RELEASE_BYTES + 1) }
            if (bytes.size > MAX_RELEASE_BYTES) null else latestRelease(bytes.decodeToString())
        } finally {
            conn.disconnect()
        }
    }

    private suspend fun fetch(context: Context, version: String, progress: (Int?) -> Unit): Pair<File, ByteArray?> =
        withContext(Dispatchers.IO) {
            val dir = File(context.noBackupFilesDir, DIR).apply { mkdirs() }
            val file = File(dir, apkName(version))
            val conn = open(apkUrl(version))
            try {
                val length = conn.contentLengthLong
                if (length > MAX_APK_BYTES) return@withContext file to null
                val sha = conn.inputStream.use { input ->
                    file.outputStream().use { out ->
                        sha256Of(input, out) { done -> progress(if (length > 0) (done * 100 / length).toInt() else null) }
                    }
                }
                file to sha
            } finally {
                conn.disconnect()
            }
        }

    private fun check(context: Context, version: String, sha: ByteArray, file: File, actual: ByteArray?, forProposal: Boolean): Verdict {
        if (actual == null || !actual.contentEquals(sha)) return Verdict.Altered
        val archive = context.packageManager.getPackageArchiveInfo(file.path, SIGNERS)?.let(::facts)
        return verdict(version, sha, actual, archive, installed(context), forProposal)
    }

    suspend fun verifyForProposal(context: Context, release: Release, progress: (Int?) -> Unit): Verdict {
        try {
            val (file, actual) = fetch(context, release.version, progress)
            return check(context, release.version, release.sha256, file, actual, forProposal = true)
        } finally {
            clear(context)
        }
    }

    suspend fun install(context: Context, offer: UpdateOffer) {
        if (!RelayHub.beginUpdate()) return
        try {
            val (file, actual) = fetch(context, offer.version) { RelayHub.setUpdating(Updating.Downloading(it)) }
            val v = check(context, offer.version, offer.sha256, file, actual, forProposal = false)
            if (v != Verdict.Install) {
                Log.w(TAG, "mise à jour ${offer.version} refusée : $v")
                clear(context)
                RelayHub.setUpdating(Updating.Failed(verdictDetail(v)))
                return
            }
            RelayHub.setUpdating(Updating.Installing)
            if (!withContext(Dispatchers.IO) { commit(context, file, offer.sha256) }) {
                Log.w(TAG, "mise à jour ${offer.version} refusée : copie altérée")
                clear(context)
                RelayHub.setUpdating(Updating.Failed(verdictDetail(Verdict.Altered)))
            }
        } catch (e: IOException) {
            fail(context, "téléchargement", e)
        } catch (e: SecurityException) {
            fail(context, "installation", e)
        } catch (e: IllegalStateException) {
            fail(context, "installation", e)
        }
    }

    private fun fail(context: Context, step: String, e: Exception) {
        Notifications.forgetReopening(context)
        Log.w(TAG, "mise à jour : $step impossible (${e.javaClass.simpleName})")
        clear(context)
        RelayHub.setUpdating(Updating.Failed("$step : ${e.message ?: e.javaClass.simpleName}"))
    }

    private fun commit(context: Context, file: File, approved: ByteArray): Boolean {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            setSize(file.length())
        }
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
            try {
                val copied = file.inputStream().use { input ->
                    session.openWrite(SESSION_FILE, 0, file.length()).use { out ->
                        sha256Of(input, out).also { session.fsync(out) }
                    }
                }
                if (copied == null || !copied.contentEquals(approved)) {
                    session.abandon()
                    return false
                }
                val status = PendingIntent.getBroadcast(
                    context,
                    id,
                    Intent(context, InstallReceiver::class.java).setPackage(context.packageName),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
                )
                if (Foreground.mainVisible) Notifications.reopenAfterUpdate(context)
                RelayHub.setUpdating(Updating.Closing)
                session.commit(status.intentSender)
                return true
            } catch (e: Exception) {
                session.abandon()
                throw e
            }
        }
    }
}
