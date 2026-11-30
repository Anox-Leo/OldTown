package dev.oldtown.android

import dev.oldtown.android.ui.SettingsSection.ADMINISTRATION
import dev.oldtown.android.ui.SettingsSection.APPEARANCE
import dev.oldtown.android.ui.SettingsSection.CONNECTION
import dev.oldtown.android.ui.SettingsSection.DIRECTORY
import dev.oldtown.android.ui.SettingsSection.HISTORY
import dev.oldtown.android.ui.SettingsSection.PHONE
import dev.oldtown.android.ui.SettingsSection.PHOTO
import dev.oldtown.android.ui.SettingsSection.SERVICES
import dev.oldtown.android.ui.SettingsSection.THIS_DEVICE
import dev.oldtown.android.ui.SettingsSection.VERSION
import dev.oldtown.android.ui.historyCount
import dev.oldtown.android.ui.settingsSections
import dev.oldtown.android.ui.theme.Appearance
import dev.oldtown.android.ui.theme.appearanceOf
import dev.oldtown.android.ui.theme.isDark
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SettingsTest {
    @Test
    fun aNonAdminHasNoRelayNorThisDeviceNorVersion() {
        assertEquals(listOf(PHOTO, PHONE, SERVICES, APPEARANCE, HISTORY), settingsSections(admin = false, services = true))
        assertEquals(listOf(PHOTO, PHONE, APPEARANCE, HISTORY), settingsSections(admin = false, services = false))
    }

    @Test
    fun theAdminKeepsEverythingPlusDirectoryAndAdministration() {
        assertEquals(
            listOf(PHOTO, CONNECTION, THIS_DEVICE, DIRECTORY, PHONE, SERVICES, APPEARANCE, HISTORY, ADMINISTRATION, VERSION),
            settingsSections(admin = true, services = true),
        )
    }

    @Test
    fun theHistoryCountsItsMessages() {
        assertEquals("Aucun message sur ce téléphone", historyCount(0))
        assertEquals("1 message sur ce téléphone", historyCount(1))
        assertEquals("42 messages sur ce téléphone", historyCount(42))
    }

    @Test
    fun theAppearanceFollowsTheSystemUnlessChosen() {
        assertEquals(Appearance.SYSTEM, appearanceOf(null))
        assertEquals(Appearance.SYSTEM, appearanceOf("inconnu"))
        assertEquals(Appearance.PARCHMENT, appearanceOf("parchment"))
        assertTrue(isDark(Appearance.SYSTEM, system = true))
        assertFalse(isDark(Appearance.SYSTEM, system = false))
        assertTrue(isDark(Appearance.NIGHT, system = false))
        assertFalse(isDark(Appearance.PARCHMENT, system = true))
    }
}
