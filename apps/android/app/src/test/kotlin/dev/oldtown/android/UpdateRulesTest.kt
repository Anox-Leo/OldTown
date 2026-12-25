package dev.oldtown.android

import dev.oldtown.android.update.DeviceStatus
import dev.oldtown.android.update.LATEST_SUMS_URL
import dev.oldtown.android.update.PackageFacts
import dev.oldtown.android.update.RELEASE_PACKAGE
import dev.oldtown.android.update.Release
import dev.oldtown.android.update.UpdateStart
import dev.oldtown.android.update.UpdateTexts
import dev.oldtown.android.update.buildLabel
import dev.oldtown.android.update.isNewerRelease
import dev.oldtown.android.update.shouldNotifyUpdate
import dev.oldtown.android.update.updateStart
import dev.oldtown.android.update.Verdict
import dev.oldtown.android.update.apkUrl
import dev.oldtown.android.update.asksForUpdates
import dev.oldtown.android.update.deviceStatus
import dev.oldtown.android.update.latestFromSums
import dev.oldtown.android.update.offerToShow
import dev.oldtown.android.update.sha256Of
import dev.oldtown.android.update.trackedDevices
import dev.oldtown.android.update.updateFeatures
import dev.oldtown.android.update.verdict
import dev.oldtown.android.update.versionCode
import dev.oldtown.android.update.versionName
import dev.oldtown.core.AdminDeviceItem
import dev.oldtown.core.AdminUserItem
import dev.oldtown.core.UpdateOffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest

class UpdateRulesTest {
    private val apk = "apk".toByteArray()
    private val sha = MessageDigest.getInstance("SHA-256").digest(apk)
    private val key = "ab".repeat(32)
    private val installed = PackageFacts(RELEASE_PACKAGE, 10200, listOf(key))
    private val archive = PackageFacts(RELEASE_PACKAGE, 10300, listOf(key))

    private fun check(
        archive: PackageFacts? = this.archive,
        actual: ByteArray? = sha,
        installed: PackageFacts = this.installed,
        version: String = "1.3.0",
        forProposal: Boolean = false,
    ) = verdict(version, sha, actual, archive, installed, forProposal)

    private fun device(
        id: String,
        kind: String? = "phone",
        build: UInt? = null,
        updatable: Boolean = build != null,
        reachable: Boolean = true,
        upToDate: Boolean = true,
    ) =
        AdminDeviceItem(
            deviceId = id,
            name = id,
            kind = kind,
            reachable = reachable,
            default = true,
            upToDate = upToDate,
            online = false,
            lastSeenAtMs = null,
            appBuild = build,
            updatable = updatable,
        )

    private fun user(id: String, devices: List<AdminDeviceItem>, links: List<String> = emptyList(), role: String = "member") =
        AdminUserItem(userId = id, name = id, role = role, state = "active", devices = devices, links = links, muted = emptyList())

    @Test
    fun versionCodeSameCasesAsRust() {
        assertEquals(10200, versionCode("1.2.0"))
        assertEquals(10310, versionCode("1.3.10"))
        assertEquals(1, versionCode("0.0.1"))
        assertEquals(999_999, versionCode("99.99.99"))
        for (bad in listOf("1.3", "1.100.0", "01.3.0", "1.03.0", "v1.3.0", "1.3.0-dev", "", "1.3.0.0", "1..0", "+1.2.3", "1.2. 3")) {
            assertNull(bad, versionCode(bad))
        }
        assertEquals("1.3.10", versionName(10310))
    }

    @Test
    fun buildConfigFollowsTheScheme() {
        val gradle = File("build.gradle.kts").readText()
        val code = Regex("""versionCode = (\d+)""").find(gradle)?.groupValues?.get(1)?.toInt()
        val name = Regex("""versionName = "([^"]+)"""").find(gradle)?.groupValues?.get(1)
        assertNotNull(code)
        assertEquals(code, name?.let(::versionCode))
    }

    @Test
    fun apkUrlIsTheGithubRelease() {
        assertEquals("https://github.com/Anox-Leo/OldTown/releases/download/v1.3.0/oldtown-v1.3.0.apk", apkUrl("1.3.0"))
        assertEquals("https://github.com/Anox-Leo/OldTown/releases/latest/download/SHA256SUMS", LATEST_SUMS_URL)
    }

    @Test
    fun latestFromSums() {
        val sums = """
            e1c36d6698c9edfb9411762f113b8144009fa7a3160fd3f0dc7586a9e6a1d415  oldtown-extension-v1.2.0.zip
            479b5298eabcfa32029bb4a09046869955a1937ab3d1eb74a869d9f145fe2337  oldtown-v1.2.0.apk
            3aaf08fa737372c3bfcb02333688fe0b5d9e60763f5da47421816a7b73c96bcb  ot-linux-arm64
            b2f842ea8ccc836f5a910b0e36ce271833378fe5b0f45595fcdd51b46d6e5005  ot-server-linux-x86_64
        """.trimIndent()
        val latest = latestFromSums(sums)
        assertEquals("1.2.0", latest?.version)
        assertEquals("479b5298", latest?.sha256?.take(4)?.joinToString("") { "%02x".format(it) })
        assertEquals(32, latest?.sha256?.size)
        assertNull(latestFromSums("e1c36d6698c9edfb9411762f113b8144009fa7a3160fd3f0dc7586a9e6a1d415  oldtown-extension-v1.2.0.zip"))
        val two = sums + "\n" + "0".repeat(64) + "  oldtown-v1.3.0.apk"
        assertNull(latestFromSums(two))
        assertNull(latestFromSums("0".repeat(64) + "  oldtown-v1.3.apk"))
        assertNull(latestFromSums("0".repeat(63) + "  oldtown-v1.3.0.apk"))
        assertEquals(Release("1.3.0", ByteArray(32)), latestFromSums("0".repeat(64) + " *oldtown-v1.3.0.apk\r\n"))
    }

    @Test
    fun latestFromSumsIgnoresTheStableApkName() {
        val hash = "479b5298eabcfa32029bb4a09046869955a1937ab3d1eb74a869d9f145fe2337"
        val sums = listOf(
            "e1c36d6698c9edfb9411762f113b8144009fa7a3160fd3f0dc7586a9e6a1d415  oldtown-extension-v1.4.0.zip",
            "$hash  oldtown-v1.4.0.apk",
            "$hash  oldtown.apk",
        )
        val latest = latestFromSums(sums.joinToString("\n"))
        assertEquals("1.4.0", latest?.version)
        assertEquals(hash, latest?.sha256?.joinToString("") { "%02x".format(it) })
        assertEquals(latest, latestFromSums(sums.reversed().joinToString("\n")))
        assertNull(latestFromSums("$hash  oldtown.apk"))
    }

    @Test
    fun offerHiddenWhenNotNewer() {
        val offer = UpdateOffer("1.3.0", 10300u, sha)
        assertEquals(offer, offerToShow(offer, RELEASE_PACKAGE, 10200))
        assertNull(offerToShow(offer, RELEASE_PACKAGE, 10300))
        assertNull(offerToShow(offer, RELEASE_PACKAGE, 10301))
        assertNull(offerToShow(offer, "$RELEASE_PACKAGE.dev", 10200))
        assertNull(offerToShow(null, RELEASE_PACKAGE, 10200))
    }

    @Test
    fun onlyTheReleaseAsksToInstallAndOnlyOnce() {
        assertTrue(asksForUpdates(RELEASE_PACKAGE, canInstall = false))
        assertFalse(asksForUpdates(RELEASE_PACKAGE, canInstall = true))
        assertFalse(asksForUpdates("$RELEASE_PACKAGE.dev", canInstall = false))
    }

    @Test
    fun updateFeaturesOnlyInRelease() {
        assertEquals(listOf("update-v1", "android-10300"), updateFeatures(RELEASE_PACKAGE, 10300))
        assertEquals(emptyList<String>(), updateFeatures("$RELEASE_PACKAGE.dev", 10300))
    }

    @Test
    fun verdictInstalls() = assertEquals(Verdict.Install, check())

    @Test
    fun verdictRefusesAlteredFile() {
        val other = sha.copyOf().also { it[0] = (it[0] + 1).toByte() }
        assertEquals(Verdict.Altered, check(actual = other))
        assertEquals(Verdict.Altered, check(actual = null))
    }

    @Test
    fun verdictRefusesAnotherPackage() {
        assertEquals(Verdict.WrongPackage, check(archive = archive.copy(packageName = "com.example.other")))
        assertEquals(Verdict.WrongPackage, check(archive = null))
        assertEquals(Verdict.WrongPackage, check(installed = installed.copy(packageName = "$RELEASE_PACKAGE.dev")))
    }

    @Test
    fun verdictRefusesAnotherKey() =
        assertEquals(Verdict.WrongKey, check(archive = archive.copy(signers = listOf("00".repeat(32)))))

    @Test
    fun verdictRefusesSeveralSigners() {
        assertEquals(Verdict.WrongKey, check(archive = archive.copy(signers = listOf(key, key))))
        assertEquals(Verdict.WrongKey, check(installed = installed.copy(signers = listOf(key, "00".repeat(32)))))
    }

    @Test
    fun verdictRefusesNoSigner() {
        assertEquals(Verdict.WrongKey, check(archive = archive.copy(signers = emptyList())))
        assertEquals(Verdict.WrongKey, check(archive = archive.copy(signers = emptyList()), installed = installed.copy(signers = emptyList())))
    }

    @Test
    fun verdictRefusesOlderOrSameBuild() {
        assertEquals(Verdict.NotNewer, check(installed = installed.copy(versionCode = 10300)))
        assertEquals(Verdict.NotNewer, check(installed = installed.copy(versionCode = 10400)))
    }

    @Test
    fun verdictRefusesBuildOtherThanApproved() {
        assertEquals(Verdict.NotApproved, check(archive = archive.copy(versionCode = 10301)))
        assertEquals(Verdict.NotApproved, check(archive = archive.copy(versionCode = 10100)))
        assertEquals(Verdict.NotApproved, check(version = "1.3"))
    }

    @Test
    fun verdictForProposalAcceptsSameBuild() {
        assertEquals(Verdict.Install, check(installed = installed.copy(versionCode = 10300), forProposal = true))
        assertEquals(Verdict.WrongKey, check(archive = archive.copy(signers = listOf("00".repeat(32))), forProposal = true))
    }

    @Test
    fun digestStopsAtSizeLimit() {
        val out = ByteArrayOutputStream()
        assertArrayEquals(sha, sha256Of(ByteArrayInputStream(apk), out, limit = 3))
        assertArrayEquals(apk, out.toByteArray())
        assertNull(sha256Of(ByteArrayInputStream(apk), ByteArrayOutputStream(), limit = 2))
    }

    @Test
    fun deviceStatus() {
        assertEquals(DeviceStatus.UpToDate, deviceStatus(device("a", build = 10300u), linked = true, proposedCode = 10300))
        assertEquals(DeviceStatus.UpToDate, deviceStatus(device("a", build = 10400u), linked = true, proposedCode = 10300))
        assertEquals(DeviceStatus.UpToDate, deviceStatus(device("a", build = 10200u), linked = true, proposedCode = null))
        assertEquals(DeviceStatus.Lagging, deviceStatus(device("a", build = 10200u), linked = true, proposedCode = 10300))
        assertEquals(DeviceStatus.Lagging, deviceStatus(device("a", updatable = true), linked = true, proposedCode = 10300))
        assertEquals(DeviceStatus.Manual, deviceStatus(device("a"), linked = true, proposedCode = 10300))
        assertEquals(DeviceStatus.Manual, deviceStatus(device("a", build = 10200u, reachable = false), linked = true, proposedCode = 10300))
        assertEquals(DeviceStatus.Manual, deviceStatus(device("a", build = 10200u, upToDate = false), linked = true, proposedCode = 10300))
        assertEquals(DeviceStatus.UpToDate, deviceStatus(device("a", build = UInt.MAX_VALUE), linked = true, proposedCode = 10300))
        assertEquals(DeviceStatus.NotLinked, deviceStatus(device("a", build = 10200u), linked = false, proposedCode = 10300))
    }

    @Test
    fun trackedDevicesAreAndroidDevicesOfOtherPeople() {
        val users = listOf(
            user("alice", listOf(device("alice-phone", build = 10300u)), links = listOf("bob")),
            user("bob", listOf(device("bob-phone", build = 10200u), device("bob-laptop", kind = "laptop"), device("bob-tab", kind = "tablet", build = 10300u))),
            user("dan", listOf(device("dan-phone", build = 10200u))),
            user("relais", listOf(device("relais-svc", kind = null)), role = "service"),
        )
        val tracked = trackedDevices(users, "alice", 10300).map { it.device.deviceId to it.status }
        assertEquals(
            listOf("bob-phone" to DeviceStatus.Lagging, "bob-tab" to DeviceStatus.UpToDate, "dan-phone" to DeviceStatus.NotLinked),
            tracked,
        )
    }

    @Test
    fun bannerTexts() {
        val texts = listOf(
            UpdateTexts.READY,
            UpdateTexts.ACTION,
            UpdateTexts.CLOSING,
            UpdateTexts.DONE,
            UpdateTexts.OPEN,
            UpdateTexts.FAILED,
            UpdateTexts.RETRY,
            UpdateTexts.FINISH,
            UpdateTexts.WAITING,
            UpdateTexts.CONTINUE,
            UpdateTexts.progress(42),
            UpdateTexts.progress(null),
        )
        val jargon = listOf("relais", "clé", "url", "sha", "signature", "apk", "github", "paquet", "certificat", "empreinte", "code")
        for (t in texts) {
            assertTrue(t, t.isNotBlank())
            for (word in jargon) assertFalse("$t : $word", t.lowercase().contains(word))
        }
        assertEquals("Mise à jour… 42 %", UpdateTexts.progress(42))
    }

    @Test
    fun buildLabelBeyondIntRange() {
        assertEquals("1.3.0", buildLabel(10300u))
        assertEquals("429496.72.95", buildLabel(UInt.MAX_VALUE))
        assertEquals("version inconnue", buildLabel(null))
    }

    @Test
    fun proposeOnlyANewerRelease() {
        val offer = UpdateOffer(version = "1.3.0", versionCode = 10300u, sha256 = ByteArray(32))
        assertTrue(isNewerRelease(Release("1.3.0", ByteArray(32)), null))
        assertTrue(isNewerRelease(Release("1.3.1", ByteArray(32)), offer))
        assertFalse(isNewerRelease(Release("1.3.0", ByteArray(32)), offer))
        assertFalse(isNewerRelease(Release("1.2.9", ByteArray(32)), offer))
        assertFalse(isNewerRelease(null, offer))
        assertFalse(isNewerRelease(Release("1.3", ByteArray(32)), null))
    }

    @Test
    fun updateStartAsksOnceForInstallPermission() {
        assertEquals(UpdateStart.Install, updateStart(canInstall = true, backFromSettings = false))
        assertEquals(UpdateStart.OpenSettings, updateStart(canInstall = false, backFromSettings = false))
        assertEquals(UpdateStart.Install, updateStart(canInstall = true, backFromSettings = true))
        assertEquals(UpdateStart.Wait, updateStart(canInstall = false, backFromSettings = true))
    }

    @Test
    fun oneReadyNotificationPerVersion() {
        assertTrue(shouldNotifyUpdate(10300, 0))
        assertFalse(shouldNotifyUpdate(10300, 10300))
        assertFalse(shouldNotifyUpdate(10200, 10300))
        assertTrue(shouldNotifyUpdate(10301, 10300))
    }
}
