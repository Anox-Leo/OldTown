package dev.oldtown.android

import dev.oldtown.android.relay.AUTO_RETRIES
import dev.oldtown.android.relay.Connection
import dev.oldtown.android.relay.DirectoryAlert
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.relay.TransferStep
import dev.oldtown.android.relay.afterFailure
import dev.oldtown.android.relay.isLongOutage
import dev.oldtown.android.relay.offlineSince
import dev.oldtown.android.relay.outageEndsIn
import dev.oldtown.android.ui.ErrorAction
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.FileState
import dev.oldtown.android.ui.LONG_OUTAGE_MS
import dev.oldtown.android.ui.connectionDetail
import dev.oldtown.android.ui.connectionError
import dev.oldtown.android.ui.failedViews
import dev.oldtown.android.ui.lostCount
import dev.oldtown.android.ui.settingsDot
import dev.oldtown.android.ui.uploadError
import dev.oldtown.android.ui.viewsOf
import dev.oldtown.core.ContentKind
import dev.oldtown.core.FileItem
import dev.oldtown.core.PersonDevice
import dev.oldtown.core.PersonItem
import dev.oldtown.core.Received
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ErrorFlowTest {
    private val reconnecting = Connection.Reconnecting("plus de nouvelles du serveur", 4)

    @Test
    fun anOutageStartsAtTheFirstMissedConnectionAndEndsWhenConnected() {
        assertEquals(1_000L, offlineSince(Connection.Connecting, null, 1_000))
        assertEquals(1_000L, offlineSince(reconnecting, 1_000, 9_000))
        assertNull(offlineSince(Connection.Connected(0u), 1_000, 9_000))
        assertNull(offlineSince(Connection.AuthFailed(ErrorKind.DEVICE_REVOKED, ""), 1_000, 9_000))
        assertNull(offlineSince(Connection.Stopped, 1_000, 9_000))
    }

    @Test
    fun anOutageIsLongAfterTwoMinutes() {
        assertFalse(isLongOutage(null, 0))
        assertFalse(isLongOutage(0, LONG_OUTAGE_MS - 1))
        assertTrue(isLongOutage(0, LONG_OUTAGE_MS))
        assertEquals(LONG_OUTAGE_MS - 30_000, outageEndsIn(0, 30_000))
        assertEquals(0L, outageEndsIn(0, LONG_OUTAGE_MS + 5))
        assertNull(outageEndsIn(null, 0))
    }

    @Test
    fun aShortOutageShowsNoBanner() {
        assertNull(connectionError(reconnecting, longOutage = false, admin = false))
        assertNull(connectionError(Connection.Connecting, longOutage = false, admin = true))
        assertNull(connectionError(Connection.Connected(0u), longOutage = true, admin = false))
    }

    @Test
    fun aLongOutageOffersToRetryWithoutTechnicalWords() {
        val user = connectionError(reconnecting, longOutage = true, admin = false)!!
        assertEquals("Pas de connexion. Vos messages partiront dès son retour.", user.text)
        assertEquals(listOf(ErrorAction.RETRY), user.actions)
        assertNull(user.detail)
        val admin = connectionError(reconnecting, longOutage = true, admin = true)!!
        assertEquals("plus de nouvelles du serveur", admin.detail)
    }

    @Test
    fun aRevokedPhoneIsToldToReinstall() {
        val e = connectionError(Connection.AuthFailed(ErrorKind.DEVICE_REVOKED, "appareil inconnu ou révoqué"), false, false)!!
        assertEquals("Ce téléphone n'a plus accès à OldTown.", e.text)
        assertEquals(listOf(ErrorAction.REINSTALL), e.actions)
        val gone = connectionError(Connection.AuthFailed(ErrorKind.USER_REVOKED, "personne révoquée"), false, false)!!
        assertEquals("Votre accès à OldTown a été retiré.", gone.text)
        assertTrue(gone.actions.isEmpty())
    }

    @Test
    fun aClientThatCannotStartIsShownAtOnce() {
        val keys = connectionError(Connection.StartFailed(Failure(ErrorKind.STORAGE, "clés illisibles")), false, false)!!
        assertEquals("OldTown doit être réinstallé sur ce téléphone.", keys.text)
        val other = connectionError(Connection.StartFailed(Failure(ErrorKind.INTERNAL)), false, false)!!
        assertEquals("OldTown n'a pas pu démarrer.", other.text)
        assertEquals(listOf(ErrorAction.RETRY), other.actions)
    }

    @Test
    fun theConnectionDetailIsTheRawReason() {
        assertEquals("plus de nouvelles du serveur", connectionDetail(reconnecting))
        assertEquals("x", connectionDetail(Connection.AuthFailed(ErrorKind.DEVICE_REVOKED, "x")))
        assertNull(connectionDetail(Connection.Connected(0u)))
    }

    @Test
    fun aPassingTransferFailureIsRetriedThenOffersRetryAndCancel() {
        assertEquals(TransferStep.RetryLater(15_000), afterFailure(ErrorKind.OFFLINE, upload = true, auto = false, attempts = 0))
        assertEquals(TransferStep.RetryLater(60_000), afterFailure(ErrorKind.UNAVAILABLE, upload = false, auto = false, attempts = 2))
        assertEquals(
            TransferStep.Show(ErrorKind.INTERRUPTED, notify = true),
            afterFailure(ErrorKind.OFFLINE, upload = true, auto = false, attempts = AUTO_RETRIES),
        )
    }

    @Test
    fun aFailedTransferNotifiesOnlyWhenThereIsSomethingToDo() {
        assertEquals(TransferStep.Show(ErrorKind.INTERRUPTED, true), afterFailure(ErrorKind.INTERRUPTED, true, false, 0))
        assertEquals(TransferStep.Show(ErrorKind.FILE_UNREADABLE, true), afterFailure(ErrorKind.FILE_UNREADABLE, true, false, 0))
        assertEquals(TransferStep.Show(ErrorKind.FILE_EXPIRED, false), afterFailure(ErrorKind.FILE_EXPIRED, false, false, 0))
        assertEquals(TransferStep.Show(ErrorKind.QUOTA, false), afterFailure(ErrorKind.QUOTA, true, false, 0))
    }

    @Test
    fun aFailedAutomaticDownloadLeavesTheDownloadButton() {
        assertEquals(TransferStep.RetryLater(15_000), afterFailure(ErrorKind.OFFLINE, upload = false, auto = true, attempts = 0))
        assertEquals(TransferStep.Drop, afterFailure(ErrorKind.OFFLINE, upload = false, auto = true, attempts = AUTO_RETRIES))
        assertEquals(TransferStep.Drop, afterFailure(ErrorKind.SAVE_FAILED, upload = false, auto = true, attempts = 0))
        assertEquals(TransferStep.Show(ErrorKind.FILE_EXPIRED, false), afterFailure(ErrorKind.FILE_EXPIRED, false, true, 0))
    }

    private val file = FileItem("b1", "photo.jpg", "image/jpeg", 10u, null)

    private fun received(createdAt: Long) = Received(
        msgId = "m1",
        fromId = "d-bob",
        fromName = "Bob",
        createdAtMs = createdAt,
        kind = ContentKind.FILE,
        body = "",
        file = null,
        to = emptyList(),
        outgoing = false,
        pending = false,
        fromUser = "u-bob",
        toUser = null,
        toDevice = null,
        files = listOf(file, file.copy(blobId = "b2", name = "autre.jpg")),
    )

    private fun download(id: String, kind: ErrorKind?) =
        Transfer(id, "photo.jpg", upload = false, done = 0, total = 10, error = kind?.let { Failure(it, "détail") }, msgId = "m1")

    @Test
    fun aFailedDownloadStaysOnItsFile() {
        val now = 1_000_000L
        val item = received(now)
        val views = viewsOf(item, listOf(download("m1/b1", ErrorKind.INTERRUPTED), download("m1/b2", null)), now)
        assertEquals(listOf("b1"), failedViews(views).map { it.file.blobId })
        assertNull(views[0].transfer)
        assertEquals(FileState.AVAILABLE, views[0].state)
        assertEquals("m1/b2", views[1].transfer?.id)
    }

    @Test
    fun aFileGoneFromTheRelayIsExpired() {
        val now = 1_000_000L
        val views = viewsOf(received(now), listOf(download("m1/b1", ErrorKind.FILE_EXPIRED)), now)
        assertEquals(FileState.EXPIRED, views[0].state)
        assertTrue(failedViews(views).isEmpty())
    }

    @Test
    fun aFailedUploadOffersRetryAndCancelOnItsBubble() {
        val t = Transfer("post:1", "3 photos", upload = true, done = 0, total = 3, error = Failure(ErrorKind.INTERRUPTED, "relais injoignable"))
        val user = uploadError(t, admin = false, name = "Bob")!!
        assertEquals("Envoi interrompu", user.text)
        assertEquals(listOf(ErrorAction.RETRY, ErrorAction.CANCEL), user.actions)
        assertNull(user.detail)
        assertEquals("relais injoignable", uploadError(t, admin = true, name = "Bob")!!.detail)
        assertNull(uploadError(t.copy(error = null), admin = false, name = "Bob"))
    }

    private fun me(admin: Boolean) = PersonItem(
        userId = "u-alice",
        name = "Alice",
        isAdmin = admin,
        isService = false,
        muted = false,
        devices = listOf(PersonDevice("d1", "Téléphone", "phone", reachable = true, default = true, upToDate = true, online = true)),
    )

    @Test
    fun onlyTheAdminSeesTheSettingsDot() {
        val device = dev.oldtown.core.DeviceState(deviceId = "d1", name = "Téléphone", serverUrl = "wss://relais:7878")
        val alerts = HubState(device = device, people = listOf(me(false)), alerts = listOf(DirectoryAlert.Fork), lostItems = 2)
        assertFalse(settingsDot(alerts))
        assertTrue(settingsDot(alerts.copy(people = listOf(me(true)))))
        assertFalse(settingsDot(HubState(device = device, people = listOf(me(true)))))
    }

    @Test
    fun lostMessagesAreCounted() {
        assertEquals("1 message reçu non affiché", lostCount(1))
        assertEquals("3 messages reçus non affichés", lostCount(3))
    }
}
