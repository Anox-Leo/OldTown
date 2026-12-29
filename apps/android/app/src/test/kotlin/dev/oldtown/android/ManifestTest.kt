package dev.oldtown.android

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.net.toUri
import dev.oldtown.android.ui.MainActivity
import dev.oldtown.core.invitePageHost
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ManifestTest {
    private val context: Context = RuntimeEnvironment.getApplication()

    private fun opens(link: String): Boolean {
        val intent = Intent(Intent.ACTION_VIEW, link.toUri()).addCategory(Intent.CATEGORY_BROWSABLE).setPackage(context.packageName)
        return context.packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
            .any { it.activityInfo.name == MainActivity::class.java.name }
    }

    @Test
    fun theManifestOpensThePageOfTheCore() {
        assertTrue(opens("https://${invitePageHost()}/i/#s=x"))
        assertTrue(opens("https://${invitePageHost()}/i"))
        assertTrue(opens("oldtown://invite?s=x"))
    }

    @Test
    fun theRestOfTheSiteStaysInTheBrowser() {
        for (link in listOf("https://${invitePageHost()}/", "https://${invitePageHost()}/ici", "https://exemple.org/i/", "http://${invitePageHost()}/i/")) {
            assertEquals(link, false, opens(link))
        }
    }

    @Test
    fun noPermissionThatPlayProtectBlocks() {
        val info = context.packageManager.getPackageInfo(
            context.packageName,
            PackageManager.PackageInfoFlags.of((PackageManager.GET_PERMISSIONS or PackageManager.GET_SERVICES).toLong()),
        )
        val asked = info.requestedPermissions.orEmpty().toList() + info.services.orEmpty().mapNotNull { it.permission }
        assertTrue(asked.isNotEmpty())
        val blocked = listOf(
            "android.permission.READ_SMS",
            "android.permission.RECEIVE_SMS",
            "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE",
            "android.permission.BIND_ACCESSIBILITY_SERVICE",
        )
        assertEquals(emptyList<String>(), blocked.filter { it in asked })
    }
}
