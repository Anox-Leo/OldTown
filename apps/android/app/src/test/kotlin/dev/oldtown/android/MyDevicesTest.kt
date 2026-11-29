package dev.oldtown.android

import dev.oldtown.android.ui.DeviceKind
import dev.oldtown.android.ui.commandLineDevices
import dev.oldtown.android.ui.myDevices
import dev.oldtown.android.ui.nameTaken
import dev.oldtown.android.ui.pronoun
import dev.oldtown.android.ui.validDeviceName
import dev.oldtown.core.PersonDevice
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MyDevicesTest {
    private fun device(
        id: String,
        name: String,
        kind: String?,
        default: Boolean = false,
        online: Boolean = false,
        upToDate: Boolean = true,
    ) = PersonDevice(deviceId = id, name = name, kind = kind, reachable = kind != "cli", default = default, upToDate = upToDate, online = online)

    private val mine = listOf(
        device(ME, "Pixel 8", "phone", online = true),
        device("dev_tab", "Tablette", "tablet"),
        device("dev_mac", "MacBook", "laptop", default = true, online = true),
        device("dev_cli", "serveur", "cli"),
        device("dev_old", "Ancien", "desktop", upToDate = false),
    )

    @Test
    fun oneListMainDeviceThenThisOneThenByNameWithoutCommandLine() {
        val rows = myDevices(mine, ME)
        assertEquals(listOf("MacBook", "Pixel 8", "Ancien", "Tablette"), rows.map { it.device.name })
        assertEquals(listOf("Principal · en ligne", "Ce téléphone", "Pas à jour", "Hors ligne"), rows.map { it.status })
        assertEquals(listOf(false, true, false, false), rows.map { it.self })
        assertEquals(listOf(DeviceKind.LAPTOP, DeviceKind.PHONE, DeviceKind.DESKTOP, DeviceKind.TABLET), rows.map { it.kind })
    }

    @Test
    fun theMainDeviceSaysSoBeforeItsState() {
        val rows = myDevices(mine.map { if (it.deviceId == ME) it.copy(default = true) else it.copy(default = false) }, ME)
        assertEquals("Principal · ce téléphone", rows.first().status)
        val tablet = myDevices(listOf(device("dev_tab", "Tablette", "tablet", default = true)), "dev_tab")
        assertEquals("Principal · cette tablette", tablet.single().status)
    }

    @Test
    fun commandLineDevicesApartByName() {
        val cli = commandLineDevices(mine + device("dev_cli2", "atelier", "cli"))
        assertEquals(listOf("atelier", "serveur"), cli.map { it.name })
    }

    @Test
    fun theConfirmationUsesThePronounOfTheCategory() {
        assertEquals("Elle", pronoun(DeviceKind.TABLET))
        assertEquals("Il", pronoun(DeviceKind.PHONE))
        assertEquals("Il", pronoun(DeviceKind.DESKTOP))
    }

    @Test
    fun renameOnlyForAChangedNonEmptyNameOfAtMostSixtyFourCharacters() {
        assertTrue(validDeviceName("Tablette du salon", "Tablette"))
        assertFalse(validDeviceName("  Tablette ", "Tablette"))
        assertFalse(validDeviceName("   ", "Tablette"))
        assertFalse(validDeviceName("x".repeat(65), "Tablette"))
        assertTrue(validDeviceName("é".repeat(64), "Tablette"))
        assertFalse(validDeviceName("Tab\nlette", "Tablette"))
    }

    @Test
    fun aNameAlreadyTakenByAnotherOfMyDevices() {
        assertTrue(nameTaken("MacBook", mine, "dev_tab"))
        assertTrue(nameTaken(" MacBook ", mine, "dev_tab"))
        assertFalse(nameTaken("MacBook", mine, "dev_mac"))
        assertFalse(nameTaken("Tablette du salon", mine, "dev_tab"))
    }

    private companion object {
        const val ME = "dev_me"
    }
}
