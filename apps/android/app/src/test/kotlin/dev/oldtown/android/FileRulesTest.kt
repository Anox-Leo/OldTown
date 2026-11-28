package dev.oldtown.android

import dev.oldtown.android.files.AUTO_DOWNLOAD_MAX
import dev.oldtown.android.files.FILE_TTL_MS
import dev.oldtown.android.files.FileAction
import dev.oldtown.android.files.FileAction.DOWNLOAD
import dev.oldtown.android.files.FileAction.OPEN
import dev.oldtown.android.files.FileAction.SHARE
import dev.oldtown.android.files.fileActions
import dev.oldtown.android.files.humanSize
import dev.oldtown.android.files.isExpired
import dev.oldtown.android.files.shouldAutoDownload
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FileRulesTest {
    @Test
    fun autoDownloadOnlySmallFilesOnUnmeteredNetworks() {
        assertTrue(shouldAutoDownload(1_000u, unmetered = true, alerted = true))
        assertTrue(shouldAutoDownload(AUTO_DOWNLOAD_MAX.toULong(), unmetered = true, alerted = true))
        assertFalse(shouldAutoDownload(AUTO_DOWNLOAD_MAX.toULong() + 1u, unmetered = true, alerted = true))
        assertFalse(shouldAutoDownload(1_000u, unmetered = false, alerted = true))
    }

    @Test
    fun aQuietDeviceWaitsForATap() {
        assertFalse(shouldAutoDownload(1_000u, unmetered = true, alerted = false))
    }

    @Test
    fun actionsDependOnTheFileBeingSaved() {
        assertEquals(listOf(DOWNLOAD), fileActions(saved = false))
        assertEquals(listOf(OPEN, SHARE), fileActions(saved = true))
    }

    @Test
    fun anExpiredFileCanNoLongerBeDownloaded() {
        assertEquals(emptyList<FileAction>(), fileActions(saved = false, expired = true))
        assertEquals(listOf(OPEN, SHARE), fileActions(saved = true, expired = true))
    }

    @Test
    fun aFileExpiresAfterFortyEightHours() {
        val sent = 1_000_000L
        assertFalse(isExpired(sent, sent + FILE_TTL_MS - 1))
        assertTrue(isExpired(sent, sent + FILE_TTL_MS))
        assertEquals(48L * 3_600_000, FILE_TTL_MS)
    }

    @Test
    fun sizes() {
        assertEquals("512 o", humanSize(512))
        assertEquals("1,5 Mo", humanSize(1_572_864))
        assertEquals("20,0 Mo", humanSize(AUTO_DOWNLOAD_MAX))
    }
}
