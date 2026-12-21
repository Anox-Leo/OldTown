package dev.oldtown.android

import android.app.Application
import android.content.Intent
import org.robolectric.RuntimeEnvironment
import dev.oldtown.android.relay.BootReceiver
import dev.oldtown.android.relay.RelayService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class BootReceiverTest {
    private val app: Application = RuntimeEnvironment.getApplication()

    @Test
    fun anUpdatedAppRestartsItsService() {
        BootReceiver().onReceive(app, Intent(Intent.ACTION_MY_PACKAGE_REPLACED))
        assertEquals(RelayService::class.java.name, shadowOf(app).nextStartedService?.component?.className)
    }

    @Test
    fun anotherBroadcastStartsNothing() {
        BootReceiver().onReceive(app, Intent(Intent.ACTION_PACKAGE_ADDED))
        assertNull(shadowOf(app).nextStartedService)
    }
}
