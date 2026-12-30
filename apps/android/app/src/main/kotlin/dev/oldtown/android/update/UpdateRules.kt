package dev.oldtown.android.update

import dev.oldtown.core.AdminDeviceItem
import dev.oldtown.core.AdminUserItem
import dev.oldtown.core.UpdateOffer
import org.json.JSONException
import org.json.JSONObject
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest

const val RELEASE_PACKAGE = "dev.oldtown.android"
const val FEATURE_UPDATE = "update-v1"
const val MAX_APK_BYTES = 200L * 1024 * 1024
private const val ANDROID_BUILD = "android-"
private const val RELEASES = "https://github.com/Anox-Leo/OldTown/releases"
const val LATEST_RELEASE_URL = "https://api.github.com/repos/Anox-Leo/OldTown/releases/latest"

fun versionCode(version: String): Int? {
    val parts = version.split('.')
    if (parts.size != 3) return null
    var code = 0
    for (part in parts) {
        val canonical = part.length in 1..2 && part.all { it in '0'..'9' } && (part == "0" || !part.startsWith('0'))
        if (!canonical) return null
        code = code * 100 + part.toInt()
    }
    return code
}

fun versionName(code: Long): String = "${code / 10_000}.${code / 100 % 100}.${code % 100}"

fun apkName(version: String): String = "oldtown-v$version.apk"

fun apkUrl(version: String): String = "$RELEASES/download/v$version/${apkName(version)}"

fun updateFeatures(applicationId: String, versionCode: Int): List<String> =
    if (applicationId == RELEASE_PACKAGE) listOf(FEATURE_UPDATE, "$ANDROID_BUILD$versionCode") else emptyList()

fun asksForUpdates(applicationId: String, canInstall: Boolean): Boolean =
    applicationId == RELEASE_PACKAGE && !canInstall

fun offerToShow(offer: UpdateOffer?, applicationId: String, installedCode: Long): UpdateOffer? =
    offer?.takeIf { applicationId == RELEASE_PACKAGE && it.versionCode.toLong() > installedCode }

data class Release(val version: String, val sha256: ByteArray) {
    override fun equals(other: Any?): Boolean =
        other is Release && version == other.version && sha256.contentEquals(other.sha256)

    override fun hashCode(): Int = 31 * version.hashCode() + sha256.contentHashCode()
}

private val APK_NAME = Regex("""oldtown-v([0-9.]+)\.apk""")
private val DIGEST = Regex("sha256:([0-9a-f]{64})")

fun latestRelease(json: String): Release? {
    val assets = try {
        JSONObject(json).getJSONArray("assets")
    } catch (_: JSONException) {
        return null
    }
    val apk = (0 until assets.length()).mapNotNull(assets::optJSONObject)
        .singleOrNull { APK_NAME.matches(it.optString("name")) } ?: return null
    val version = APK_NAME.matchEntire(apk.optString("name"))?.groupValues?.get(1) ?: return null
    val digest = DIGEST.matchEntire(apk.optString("digest"))?.groupValues?.get(1) ?: return null
    if (versionCode(version) == null) return null
    return Release(version, hex(digest))
}

private fun hex(s: String): ByteArray = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

fun sha256Of(input: InputStream, out: OutputStream, limit: Long = MAX_APK_BYTES, progress: (Long) -> Unit = {}): ByteArray? {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(64 * 1024)
    var total = 0L
    while (true) {
        val n = input.read(buffer)
        if (n < 0) break
        total += n
        if (total > limit) return null
        digest.update(buffer, 0, n)
        out.write(buffer, 0, n)
        progress(total)
    }
    return digest.digest()
}

data class PackageFacts(val packageName: String, val versionCode: Long, val signers: List<String>)

enum class Verdict { Install, Altered, WrongPackage, WrongKey, NotApproved, NotNewer }

fun verdict(
    approvedVersion: String,
    approvedSha: ByteArray,
    actualSha: ByteArray?,
    archive: PackageFacts?,
    installed: PackageFacts,
    forProposal: Boolean,
): Verdict {
    if (actualSha == null || !actualSha.contentEquals(approvedSha)) return Verdict.Altered
    if (archive == null || archive.packageName != RELEASE_PACKAGE || installed.packageName != RELEASE_PACKAGE) {
        return Verdict.WrongPackage
    }
    if (archive.signers.size != 1 || installed.signers.size != 1 || archive.signers != installed.signers) {
        return Verdict.WrongKey
    }
    if (archive.versionCode != versionCode(approvedVersion)?.toLong()) return Verdict.NotApproved
    if (!forProposal && archive.versionCode <= installed.versionCode) return Verdict.NotNewer
    return Verdict.Install
}

enum class DeviceStatus(val label: String) {
    UpToDate("À jour"),
    Lagging("En retard"),
    Manual("Ancienne version (à mettre à jour à la main)"),
    NotLinked("Non liée à vous"),
}

fun AdminDeviceItem.isAndroid(): Boolean = kind == "phone" || kind == "tablet"

fun deviceStatus(device: AdminDeviceItem, linked: Boolean, proposedCode: Int?): DeviceStatus = when {
    !linked -> DeviceStatus.NotLinked
    !device.updatable || !device.reachable || !device.upToDate -> DeviceStatus.Manual
    proposedCode != null && (device.appBuild?.toLong() ?: 0L) < proposedCode -> DeviceStatus.Lagging
    else -> DeviceStatus.UpToDate
}

data class TrackedDevice(val person: String, val device: AdminDeviceItem, val status: DeviceStatus)

fun trackedDevices(users: List<AdminUserItem>, me: String?, proposedCode: Int?): List<TrackedDevice> {
    val mine = users.firstOrNull { it.userId == me }
    return users
        .filter { it.userId != me && it.role != "service" && it.state != "revoked" }
        .flatMap { u ->
            val linked = mine?.links?.contains(u.userId) == true
            u.devices.filter { it.isAndroid() }.map { TrackedDevice(u.name, it, deviceStatus(it, linked, proposedCode)) }
        }
}

object UpdateTexts {
    const val READY = "Une nouvelle version d'OldTown est prête."
    const val ACTION = "Mettre à jour"
    const val CLOSING = "OldTown se ferme pour se mettre à jour."
    const val DONE = "OldTown est à jour."
    const val OPEN = "Ouvrir"
    const val FAILED = "La mise à jour n'a pas abouti."
    const val RETRY = "Réessayer"
    const val FINISH = "Cliquez pour terminer la mise à jour."
    const val WAITING = "La mise à jour attend votre accord."
    const val CONTINUE = "Continuer"

    fun progress(percent: Int?): String = if (percent == null) "Mise à jour…" else "Mise à jour… $percent %"
}

fun verdictDetail(v: Verdict): String = when (v) {
    Verdict.Install -> "vérifiée"
    Verdict.Altered -> "fichier différent de la version approuvée"
    Verdict.WrongPackage -> "autre application"
    Verdict.WrongKey -> "signée d'une autre clé que l'appli installée"
    Verdict.NotApproved -> "numéro de version différent de celui approuvé"
    Verdict.NotNewer -> "pas plus récente que l'appli installée"
}

fun seenLabel(lastSeenMs: Long?, online: Boolean, now: Long): String {
    if (online) return "en ligne"
    if (lastSeenMs == null) return "jamais vu"
    val minutes = ((now - lastSeenMs).coerceAtLeast(0)) / 60_000
    return when {
        minutes < 60 -> "vu il y a $minutes min"
        minutes < 48 * 60 -> "vu il y a ${minutes / 60} h"
        else -> "vu il y a ${minutes / (24 * 60)} j"
    }
}

fun buildLabel(build: UInt?): String = build?.let { versionName(it.toLong()) } ?: "version inconnue"

fun isNewerRelease(latest: Release?, proposal: UpdateOffer?): Boolean {
    val code = latest?.let { versionCode(it.version) } ?: return false
    return proposal == null || code.toLong() > proposal.versionCode.toLong()
}

enum class UpdateStart { Install, OpenSettings, Wait }

fun updateStart(canInstall: Boolean, backFromSettings: Boolean): UpdateStart = when {
    canInstall -> UpdateStart.Install
    backFromSettings -> UpdateStart.Wait
    else -> UpdateStart.OpenSettings
}

fun shouldNotifyUpdate(versionCode: Long, notifiedCode: Long): Boolean = versionCode > notifiedCode
