package dev.oldtown.android

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageInstaller
import android.provider.Settings
import dev.oldtown.android.notify.Notifications
import dev.oldtown.android.relay.BootReceiver
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.ui.MainActivity
import dev.oldtown.android.update.InstallReceiver
import dev.oldtown.android.update.Updater
import dev.oldtown.android.update.Updating
import dev.oldtown.core.UpdateOffer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class UpdateNotificationsTest {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val manager = app.getSystemService(NotificationManager::class.java)
    private val offer = UpdateOffer(version = "1.3.1", versionCode = 10301u, sha256 = ByteArray(32))

    @Before
    fun setUp() {
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        Notifications.createChannels(app)
    }

    @After
    fun tearDown() = RelayHub.setUpdating(Updating.Idle)

    @Test
    fun updatesHaveTheirOwnQuietChannel() {
        val channel = manager.getNotificationChannel("updates")
        assertEquals(NotificationManager.IMPORTANCE_DEFAULT, channel.importance)
        assertFalse(channel.canShowBadge())
    }

    @Test
    fun aReadyNotificationStartsTheUpdate() {
        Notifications.showUpdateReady(app, offer)
        val shown = shadowOf(manager).allNotifications.single()
        assertEquals("updates", shown.channelId)
        val opened = shadowOf(shown.contentIntent).savedIntent
        assertEquals(MainActivity::class.java.name, opened.component?.className)
        assertTrue(opened.getBooleanExtra(MainActivity.EXTRA_START_UPDATE, false))
    }

    @Test
    fun aVersionIsAnnouncedOnce() {
        Notifications.showUpdateReady(app, offer)
        manager.cancelAll()
        Notifications.showUpdateReady(app, offer)
        assertTrue(shadowOf(manager).allNotifications.isEmpty())
        Notifications.showUpdateReady(app, UpdateOffer(version = "1.3.2", versionCode = 10302u, sha256 = ByteArray(32)))
        assertEquals(1, shadowOf(manager).allNotifications.size)
    }

    @Test
    fun theInstalledUpdateClearsItsNotification() {
        Notifications.showUpdateReady(app, offer)
        BootReceiver().onReceive(app, Intent(Intent.ACTION_MY_PACKAGE_REPLACED))
        assertTrue(shadowOf(manager).allNotifications.isEmpty())
    }

    private fun installResult(status: Int) =
        InstallReceiver().onReceive(app, Intent().putExtra(PackageInstaller.EXTRA_STATUS, status))

    @Test
    fun aFinishedInstallLeavesNoBannerInTheRestartedApp() {
        RelayHub.setUpdating(Updating.Closing)
        installResult(PackageInstaller.STATUS_SUCCESS)
        assertEquals(Updating.Idle, RelayHub.state.value.updating)
    }

    @Test
    fun anAppClosedByItsUpdateOffersToReopen() {
        Notifications.reopenAfterUpdate(app)
        BootReceiver().onReceive(app, Intent(Intent.ACTION_MY_PACKAGE_REPLACED))
        val shown = shadowOf(manager).allNotifications.single()
        assertEquals("updates", shown.channelId)
        assertEquals(MainActivity::class.java.name, shadowOf(shown.contentIntent).savedIntent.component?.className)

        Notifications.clearUpdateDone(app)
        BootReceiver().onReceive(app, Intent(Intent.ACTION_MY_PACKAGE_REPLACED))
        assertTrue("une seule fois", shadowOf(manager).allNotifications.isEmpty())
    }

    @Test
    fun aFailedInstallNeverOffersToReopen() {
        Notifications.reopenAfterUpdate(app)
        installResult(PackageInstaller.STATUS_FAILURE)
        assertTrue(RelayHub.state.value.updating is Updating.Failed)
        BootReceiver().onReceive(app, Intent(Intent.ACTION_MY_PACKAGE_REPLACED))
        assertTrue(shadowOf(manager).allNotifications.isEmpty())
    }

    @Test
    fun installPermissionOpensTheSettingForThisApp() {
        val intent = Updater.unknownSourcesIntent(app)
        assertEquals(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, intent.action)
        assertEquals("package:${app.packageName}", intent.dataString)
    }
}
