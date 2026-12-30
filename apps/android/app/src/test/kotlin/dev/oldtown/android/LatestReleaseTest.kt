package dev.oldtown.android

import dev.oldtown.android.update.Release
import dev.oldtown.android.update.latestRelease
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class LatestReleaseTest {
    private val hash = "479b5298eabcfa32029bb4a09046869955a1937ab3d1eb74a869d9f145fe2337"
    private val apk = "oldtown-v1.5.0.apk" to "sha256:$hash"
    private val others = listOf(
        "oldtown-extension-v1.5.0.zip" to "sha256:${"1".repeat(64)}",
        "oldtown.apk" to "sha256:${"2".repeat(64)}",
        "oldtown.xpi" to "sha256:${"3".repeat(64)}",
        "SHA256SUMS" to null,
    )

    private fun release(assets: List<Pair<String, String?>>): String {
        val list = assets.map { (name, digest) -> JSONObject().put("name", name).put("digest", digest ?: JSONObject.NULL) }
        return JSONObject().put("tag_name", "v9.9.9").put("body", "oldtown-v8.0.0.apk").put("assets", JSONArray(list)).toString()
    }

    @Test
    fun findsTheApkAndItsDigestInAnyOrder() {
        val expected = Release("1.5.0", hash.chunked(2).map { it.toInt(16).toByte() }.toByteArray())
        assertEquals(expected, latestRelease(release(others + apk)))
        assertEquals(expected, latestRelease(release(listOf(apk) + others)))
    }

    @Test
    fun refusesAnythingUnclear() {
        assertNull(latestRelease(release(others)))
        assertNull(latestRelease(release(others + apk + ("oldtown-v1.6.0.apk" to "sha256:$hash"))))
        assertNull(latestRelease(release(listOf("oldtown-v1.5.apk" to "sha256:$hash"))))
        assertNull(latestRelease(release(listOf("oldtown-v1.5.0.apk" to null))))
        assertNull(latestRelease(release(listOf("oldtown-v1.5.0.apk" to "sha256:${hash.drop(1)}"))))
        assertNull(latestRelease(release(listOf("oldtown-v1.5.0.apk" to "md5:$hash"))))
        assertNull(latestRelease("{}"))
        assertNull(latestRelease("<html>"))
    }
}
