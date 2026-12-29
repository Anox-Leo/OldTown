package dev.oldtown.android.relay

import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.lifecycle.LifecycleService
import androidx.lifecycle.lifecycleScope
import android.net.Uri
import dev.oldtown.android.OldTownApp
import dev.oldtown.android.files.FileTransfers
import dev.oldtown.android.files.forwardFrom
import dev.oldtown.android.notify.Foreground
import dev.oldtown.android.notify.Notifications
import dev.oldtown.android.notify.alertsOnArrival
import dev.oldtown.android.notify.isPrimary
import dev.oldtown.android.notify.processInForeground
import dev.oldtown.android.notify.shouldNotify
import dev.oldtown.android.share.Shortcuts
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.autoDownloads
import dev.oldtown.android.ui.errorKind
import dev.oldtown.android.ui.kind
import dev.oldtown.android.ui.quoteFromStrings
import dev.oldtown.android.ui.toDownload
import dev.oldtown.android.ui.userChannel
import dev.oldtown.android.update.Updater
import dev.oldtown.android.update.updateFeatures
import dev.oldtown.core.AdminRoot
import dev.oldtown.core.Event
import dev.oldtown.core.OtClient
import dev.oldtown.core.OtException
import dev.oldtown.core.Quote
import dev.oldtown.core.Received
import dev.oldtown.core.deviceState
import dev.oldtown.core.history
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

data class ServiceStatus(val running: Boolean = false, val stops: Int = 0)

class RelayService : LifecycleService() {
    private var client: OtClient? = null
    private var loop: Job? = null
    private var network: NetworkWatcher? = null
    private var peopleLoaded = false
    private val peopleLock = Mutex()

    override fun onCreate() {
        super.onCreate()
        _status.update { it.copy(running = true) }
        ServiceCompat.startForeground(
            this,
            Notifications.CONNECTION_ID,
            Notifications.connection(this, Connection.Connecting, waitingSponsor = false),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            } else {
                0
            },
        )
        network = NetworkWatcher(this) { client?.reconnectNow() }.also { it.start() }
        if (!RelayHub.state.value.updating.busy) Updater.clear(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        if (intent?.action == ACTION_RESTART) stopClient()
        if (loop == null) loop = lifecycleScope.launch(Dispatchers.IO) { run() }
        when (intent?.action) {
            ACTION_SEND_POST -> {
                val clip = intent.clipData
                val uris = (0 until (clip?.itemCount ?: 0)).mapNotNull { clip?.getItemAt(it)?.uri }
                val channel = intent.getStringExtra(EXTRA_CHANNEL).orEmpty()
                val text = intent.getStringExtra(EXTRA_TEXT)
                val id = intent.getStringExtra(EXTRA_TRANSFER_ID)
                val reply = quoteFromStrings(intent.getStringArrayListExtra(EXTRA_REPLY))
                lifecycleScope.launch(Dispatchers.IO) { sendPost(text, uris, channel, id, reply) }
            }
            ACTION_FORWARD -> lifecycleScope.launch(Dispatchers.IO) {
                forwardFrom(intent, this@RelayService) { RelayHub.client(this@RelayService) }
            }
            ACTION_INSTALL_UPDATE -> RelayHub.state.value.update?.let { offer ->
                lifecycleScope.launch(Dispatchers.IO) { Updater.install(this@RelayService, offer) }
            }
            ACTION_DOWNLOAD -> intent.getStringExtra(EXTRA_MSG_ID)?.let { msgId ->
                val blobIds = intent.getStringArrayListExtra(EXTRA_BLOB_IDS).orEmpty()
                val auto = intent.getBooleanExtra(EXTRA_AUTO, false)
                lifecycleScope.launch(Dispatchers.IO) { download(msgId, userAsked = !auto, blobIds) }
            }
        }
        return START_STICKY
    }

    private suspend fun sendPost(text: String?, uris: List<Uri>, channel: String, id: String?, reply: Quote?) {
        val client = suspend { RelayHub.client(this) }
        if (id == null) {
            FileTransfers.sendPost(this, client, text, uris, channel, reply = reply)
        } else {
            FileTransfers.sendPost(this, client, text, uris, channel, id, reply)
        }
    }

    private suspend fun download(msgId: String, userAsked: Boolean, blobIds: List<String> = emptyList()) {
        val c = suspend { RelayHub.client(this) }
        val item = RelayHub.state.value.history.firstOrNull { it.msgId == msgId }
            ?: history(RelayHub.store(this)).firstOrNull { it.msgId == msgId }
            ?: return
        val post = item.files.isNotEmpty()
        val saved = if (post) {
            val wanted = blobIds.ifEmpty { toDownload(item, System.currentTimeMillis()).map { it.blobId } }
            FileTransfers.downloadBlobs(this, c, msgId, wanted, auto = !userAsked)
        } else {
            FileTransfers.download(this, c, item, auto = !userAsked)
        } ?: return
        if (RelayHub.state.value.history.none { it.msgId == msgId }) return
        val background = shouldNotify(Foreground.mainVisible, processInForeground())
        if (if (post) !userAsked && background else userAsked || background) {
            Notifications.showMessage(this, saved)
        }
    }

    private fun alerts(item: Received): Boolean {
        val s = RelayHub.state.value
        return alertsOnArrival(item, isPrimary(s.me, s.device?.deviceId))
    }

    private fun onMessage(item: Received) {
        RelayHub.prepend(item)
        val alerted = alerts(item)
        val auto = autoDownloads(item, FileTransfers.isUnmetered(this), alerted)
        if (auto.isNotEmpty()) {
            val blobIds = if (item.files.isEmpty()) emptyList() else auto.map { it.blobId }
            lifecycleScope.launch(Dispatchers.IO) { download(item.msgId, userAsked = false, blobIds) }
        } else if (alerted && shouldNotify(Foreground.mainVisible, processInForeground())) {
            Notifications.showMessage(this, item)
        }
    }

    private suspend fun loadPeopleOnce(client: OtClient) {
        if (peopleLoaded || RelayHub.state.value.people.isNotEmpty()) return
        peopleLoaded = true
        try {
            RelayHub.setPeople(client.people())
        } catch (e: OtException) {
            Log.w(TAG, "annuaire illisible : ${e.message}")
        }
    }

    private suspend fun run() {
        val store = RelayHub.store(this)
        val started = try {
            if (deviceState(store) == null) null else OtClient.start(store, FEATURES + updateFeatures(packageName, Updater.installedCode(this).toInt()))
        } catch (e: OtException) {
            Log.w(TAG, "client non démarré : ${e.kind.wire}")
            RelayHub.setConnection(Connection.StartFailed(e.failure()))
            null
        }
        if (started == null) {
            stopSelf()
            return
        }
        if (!RelayHub.state.value.loaded) RelayHub.reload(this)
        FileTransfers.releaseUnusedAccess(this)
        client = started
        RelayHub.setDevice(started.device())
        RelayHub.setGroup(started.group())
        RelayHub.setConnection(Connection.Connecting)
        RelayHub.attach(started)
        refreshPeople(started)
        render()

        var failures = 0
        while (true) {
            val event = started.nextEvent() ?: break
            when (event) {
                is Event.Connected -> {
                    failures = 0
                    RelayHub.setConnection(Connection.Connected(event.pending))
                    checkRoot(started)
                    deliverFirstMessage()
                }
                is Event.Disconnected -> {
                    failures += 1
                    RelayHub.setConnection(Connection.Reconnecting(event.reason, failures))
                }
                is Event.AuthFailed -> {
                    val kind = errorKind(event.kind)
                    if (kind == ErrorKind.OFFLINE) {
                        failures += 1
                        RelayHub.setConnection(Connection.Reconnecting(event.message, failures))
                    } else {
                        RelayHub.setConnection(Connection.AuthFailed(kind, event.message))
                    }
                }
                is Event.Message -> {
                    loadPeopleOnce(started)
                    onMessage(event.received)
                }
                is Event.Sent -> RelayHub.upsert(event.item)
                is Event.Unsent -> RelayHub.remove(event.msgId)
                is Event.GroupChanged -> {
                    RelayHub.setGroup(started.group())
                    refreshPeople(started)
                    checkRoot(started)
                }
                is Event.PairingCompleted -> RelayHub.notify(Notice.PairingCompleted(event.name))
                is Event.JoinFailed ->
                    RelayHub.setPairingFailure(PairingFailure.Join(Failure(errorKind(event.kind), event.message)))
                is Event.Rejected -> {
                    Log.w(TAG, "message de ${event.fromName} rejeté : ${event.reason}")
                    RelayHub.addLost(this)
                }
                is Event.StorageError -> RelayHub.setStorageError(event.message)
                is Event.DirectoryChanged -> refreshPeople(started)
                is Event.DirectoryRejected -> {
                    Log.w(TAG, "annuaire : objet de ${event.userId} refusé : ${event.reason}")
                    RelayHub.addAlert(DirectoryAlert.Rejected(event.userId, event.reason))
                }
                is Event.DirectoryFork -> RelayHub.addAlert(DirectoryAlert.Fork)
                is Event.KeysChanged -> {
                    RelayHub.addAlert(DirectoryAlert.KeysChanged(event.userId))
                    refreshPeople(started)
                }
                is Event.PersonJoined -> {
                    val joined = Notice.PersonJoined(event.userId, event.name, event.deviceName)
                    RelayHub.notify(joined)
                    if (shouldNotify(Foreground.mainVisible, processInForeground())) {
                        Notifications.showPersonJoined(this, joined, RelayHub.state.value.isAdmin)
                    }
                    refreshPeople(started)
                }
                is Event.Joined -> {
                    readPeople(started)
                    RelayHub.setPairingFailure(null)
                    RelayHub.setGroup(started.group())
                    welcomed(event.inviter)
                }
                is Event.InviteFailed ->
                    RelayHub.setPairingFailure(PairingFailure.Invite(Failure(ErrorKind.INVITE_FAILED, event.reason)))
                is Event.Read -> {
                    RelayHub.applyRead(event.userId, event.untilMs)
                    Notifications.clearRead(this, userChannel(event.userId), event.untilMs)
                }
                is Event.Deleted -> RelayHub.applyDeleted(this, event.msgIds)
                is Event.Profile -> RelayHub.applyProfile(event.userId, event.photo)
                is Event.UpdateOffered -> when (val shown = RelayHub.applyUpdateOffer(this, event.offer)) {
                    null -> Notifications.clearUpdate(this)
                    else -> if (shouldNotify(Foreground.mainVisible, processInForeground())) {
                        Notifications.showUpdateReady(this, shown)
                    }
                }
            }
            render()
        }
    }

    private suspend fun welcomed(inviter: String?) {
        val hadMessage = RelayHub.addressFirstMessage(this, inviter)
        val name = RelayHub.state.value.people.firstOrNull { it.userId == inviter }?.name
        val joined = Notice.Joined(inviter, name, hadMessage)
        RelayHub.notify(joined)
        RelayHub.inviteAccepted()
        if (shouldNotify(Foreground.mainVisible, processInForeground())) Notifications.showWelcomed(this, joined)
        deliverFirstMessage()
    }

    private fun deliverFirstMessage() {
        lifecycleScope.launch(Dispatchers.IO) { RelayHub.deliverFirstMessage(this@RelayService) }
    }

    private suspend fun readPeople(client: OtClient) = peopleLock.withLock {
        try {
            RelayHub.setPeople(client.people())
            RelayHub.reloadPhotos(this@RelayService)
        } catch (e: OtException) {
            Log.w(TAG, "annuaire illisible : ${e.message}")
        }
    }

    private fun refreshPeople(client: OtClient) {
        lifecycleScope.launch(Dispatchers.IO) {
            readPeople(client)
            RelayHub.deliverFirstMessage(this@RelayService)
            val s = RelayHub.state.value
            Shortcuts.update(this@RelayService, s.group, s.history, s.people)
        }
    }

    private fun checkRoot(client: OtClient) {
        if (RelayHub.state.value.group == null) return
        lifecycleScope.launch(Dispatchers.IO) {
            try {
                when (val root = client.adminRoot(false)) {
                    is AdminRoot.Missing -> RelayHub.setRootMissing(root.name)
                    is AdminRoot.Ready -> RelayHub.setRootMissing(null)
                    AdminRoot.NotAdmin -> RelayHub.setRootMissing(null)
                }
            } catch (e: OtException) {
                Log.w(TAG, "racine de l'annuaire : ${e.message}")
            }
        }
    }

    private fun render() {
        val state = RelayHub.state.value
        Notifications.updateConnection(
            this,
            state.connection,
            waitingSponsor = state.device != null && state.group == null,
        )
    }

    private fun stopClient() {
        loop?.cancel()
        loop = null
        peopleLoaded = false
        val c = client ?: return
        client = null
        RelayHub.detach()
        closing = OldTownApp.scope.launch {
            withTimeoutOrNull(SHUTDOWN_TIMEOUT_MS) { c.shutdown() }
            c.close()
        }
    }

    override fun onDestroy() {
        network?.stop()
        network = null
        stopClient()
        super.onDestroy()
        _status.update { it.copy(running = false, stops = it.stops + 1) }
    }

    companion object {
        const val ACTION_RESTART = "dev.oldtown.android.action.RESTART"
        const val ACTION_SEND_POST = "dev.oldtown.android.action.SEND_POST"
        const val ACTION_DOWNLOAD = "dev.oldtown.android.action.DOWNLOAD"
        const val ACTION_INSTALL_UPDATE = "dev.oldtown.android.action.INSTALL_UPDATE"
        const val EXTRA_CHANNEL = "channel"
        const val EXTRA_MSG_ID = "msg_id"
        const val EXTRA_BLOB_IDS = "blob_ids"
        const val EXTRA_TEXT = "text"
        const val EXTRA_TRANSFER_ID = "transfer_id"
        const val EXTRA_AUTO = "auto"
        const val EXTRA_REPLY = "reply"
        const val ACTION_FORWARD = "dev.oldtown.android.action.FORWARD"
        const val EXTRA_FORWARD_ITEMS = "forward_items"
        const val EXTRA_CHANNELS = "channels"
        @Volatile
        internal var closing: Job? = null
            private set

        private val _status = MutableStateFlow(ServiceStatus())
        val status: StateFlow<ServiceStatus> = _status.asStateFlow()
        private const val TAG = "OldTown"
        private val FEATURES = listOf("read-v1", "post-v1", "profile-v1", "reply-v1", "delete-v1")
        private const val SHUTDOWN_TIMEOUT_MS = 3_000L
    }
}
