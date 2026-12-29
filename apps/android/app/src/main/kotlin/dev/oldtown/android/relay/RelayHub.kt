package dev.oldtown.android.relay

import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.content.ContextCompat
import dev.oldtown.android.OldTownApp
import dev.oldtown.android.files.FileTransfers
import dev.oldtown.android.files.retryForward
import dev.oldtown.android.notify.Notifications
import dev.oldtown.android.secrets.KeystoreSecretStore
import dev.oldtown.android.ui.ChannelTarget
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.kind
import dev.oldtown.android.ui.mePerson
import dev.oldtown.android.ui.parseChannel
import dev.oldtown.android.ui.quoteToStrings
import dev.oldtown.android.ui.recipientsOf
import dev.oldtown.android.ui.withoutExcerpt
import dev.oldtown.android.ui.withoutMessages
import dev.oldtown.core.AdminRoot
import dev.oldtown.core.DeviceState
import dev.oldtown.core.Group
import dev.oldtown.core.InviteWait
import dev.oldtown.core.OtClient
import dev.oldtown.core.OtException
import dev.oldtown.core.PersonItem
import dev.oldtown.core.ProfilePhotos
import dev.oldtown.core.Quote
import dev.oldtown.core.StoreException
import dev.oldtown.core.Received
import dev.oldtown.core.deviceState
import dev.oldtown.core.forgetDevice
import dev.oldtown.core.groupSnapshot
import dev.oldtown.core.history
import dev.oldtown.core.pendingInvite
import dev.oldtown.core.profilePhotos
import dev.oldtown.core.UpdateOffer
import dev.oldtown.core.updateState
import dev.oldtown.android.update.Updater
import dev.oldtown.android.update.Updating
import dev.oldtown.android.update.offerToShow
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.atomic.AtomicInteger

data class Failure(val kind: ErrorKind, val detail: String? = null)

fun OtException.failure(): Failure = Failure(kind, message)

sealed interface Connection {
    data object Stopped : Connection
    data object Connecting : Connection
    data class Connected(val pending: ULong) : Connection
    data class Reconnecting(val reason: String, val failures: Int) : Connection
    data class AuthFailed(val kind: ErrorKind, val message: String) : Connection
    data class StartFailed(val failure: Failure) : Connection
}

sealed interface Notice {
    data class PairingCompleted(val name: String) : Notice
    data class PersonJoined(val userId: String, val name: String, val deviceName: String) : Notice
    data class Joined(val inviter: String?, val name: String?, val hadMessage: Boolean) : Notice
    data class Forwarded(val names: List<String>) : Notice
}

sealed interface PairingFailure {
    val failure: Failure

    data class Join(override val failure: Failure) : PairingFailure
    data class Invite(override val failure: Failure) : PairingFailure
}

sealed interface DirectoryAlert {
    data object Fork : DirectoryAlert
    data class Rejected(val userId: String, val reason: String) : DirectoryAlert
    data class KeysChanged(val userId: String) : DirectoryAlert
}

data class Transfer(
    val id: String,
    val name: String,
    val upload: Boolean,
    val done: Long,
    val total: Long,
    val error: Failure? = null,
    val channel: String = "",
    val text: String? = null,
    val uris: List<String> = emptyList(),
    val msgId: String = "",
    val blobIds: List<String> = emptyList(),
    val attempts: Int = 0,
    val auto: Boolean = false,
    val reply: Quote? = null,
)

data class HubState(
    val device: DeviceState? = null,
    val connection: Connection = Connection.Stopped,
    val group: Group? = null,
    val history: List<Received> = emptyList(),
    val loaded: Boolean = false,
    val transfers: List<Transfer> = emptyList(),
    val people: List<PersonItem> = emptyList(),
    val opened: Map<String, Long> = emptyMap(),
    val rootMissing: String? = null,
    val alerts: List<DirectoryAlert> = emptyList(),
    val invite: InviteWait? = null,
    val firstMessage: String? = null,
    val firstMessageLost: Boolean = false,
    val photos: ProfilePhotos = NO_PHOTOS,
    val offlineSince: Long? = null,
    val pairingFailure: PairingFailure? = null,
    val lostItems: Int = 0,
    val storageError: String? = null,
    val update: UpdateOffer? = null,
    val proposal: UpdateOffer? = null,
    val updating: Updating = Updating.Idle,
) {
    val me: PersonItem? get() = mePerson(people, device?.deviceId)

    val isAdmin: Boolean get() = me?.isAdmin == true || rootMissing != null
}

val NO_PHOTOS = ProfilePhotos(null, emptyMap())

private fun Transfer.downloads(ids: Set<String>): Boolean = !upload && msgId in ids

fun HubState.without(ids: Set<String>): HubState = copy(
    history = withoutMessages(history, ids),
    transfers = transfers.filterNot { it.downloads(ids) }.map { t -> t.copy(reply = t.reply?.let { withoutExcerpt(it, ids) }) },
)

object RelayHub {
    private val _state = MutableStateFlow(HubState())
    val state: StateFlow<HubState> = _state.asStateFlow()

    private val _notices = MutableSharedFlow<Notice>(extraBufferCapacity = 16)
    val notices: SharedFlow<Notice> = _notices.asSharedFlow()

    private val _client = MutableStateFlow<OtClient?>(null)

    fun store(context: Context) = KeystoreSecretStore.get(context)

    private val welcomes = AtomicInteger()

    @Volatile
    private var firstMessages: FirstMessageBox? = null

    private fun firstMessageBox(context: Context): FirstMessageBox = firstMessages ?: synchronized(this) {
        firstMessages ?: FirstMessageBox(store(context)) { kept ->
            _state.update { it.copy(firstMessage = kept?.text) }
        }.also { firstMessages = it }
    }

    private suspend fun readFirstMessage(context: Context) = try {
        firstMessageBox(context).read()
    } catch (e: StoreException) {
        Log.w(TAG, "premier message illisible : ${e.javaClass.simpleName}")
        null
    }

    suspend fun reload(context: Context) = withContext(Dispatchers.IO) {
        val store = store(context)
        val welcomesBefore = welcomes.get()
        val device = deviceState(store)
        val group = if (device != null) groupSnapshot(store) else null
        val items = if (device != null) history(store) else emptyList()
        val openedAt = if (device != null) dev.oldtown.core.opened(store) else emptyMap()
        val invite = if (device != null) pendingInvite(store) else null
        val photos = if (device != null) profilePhotos(store) else NO_PHOTOS
        val updates = if (device != null) updateState(store) else null
        val shown = offerToShow(updates?.received, context.packageName, Updater.installedCode(context))
        val lost = LostItems.count(context)
        if (device != null) readFirstMessage(context)
        val messageLost = device != null && FirstMessageLoss.happened(context)
        _state.update {
            val known = device != null
            it.copy(
                lostItems = lost,
                pairingFailure = if (known) it.pairingFailure else null,
                storageError = if (known) it.storageError else null,
                device = device,
                group = group,
                history = items,
                loaded = true,
                opened = openedAt,
                invite = if (welcomes.get() == welcomesBefore) invite else null,
                firstMessage = if (known) it.firstMessage else null,
                firstMessageLost = messageLost,
                photos = photos,
                update = shown,
                proposal = updates?.proposed,
                people = if (known) it.people else emptyList(),
                rootMissing = if (known) it.rootMissing else null,
                alerts = if (known) it.alerts else emptyList(),
            )
        }
    }

    fun ensureStarted(context: Context) {
        if (_state.value.device == null) return
        ContextCompat.startForegroundService(context, Intent(context, RelayService::class.java))
    }

    fun restart(context: Context) {
        val intent = Intent(context, RelayService::class.java).setAction(RelayService.ACTION_RESTART)
        ContextCompat.startForegroundService(context, intent)
    }

    fun stop(context: Context) {
        context.stopService(Intent(context, RelayService::class.java))
    }

    suspend fun client(context: Context): OtClient {
        _client.value?.let { return it }
        if (_state.value.device == null) reload(context)
        if (_state.value.device == null) throw OtException.NotPaired("appareil pas encore appairé")
        ensureStarted(context)
        return withTimeout(CLIENT_TIMEOUT_MS) { _client.filterNotNull().first() }
    }

    suspend fun send(context: Context, text: String, channel: String, reply: Quote? = null): String {
        val c = client(context)
        return when (val t = parseChannel(channel)) {
            is ChannelTarget.Mine -> {
                val to = recipientsOf(t.device)
                if (reply == null) c.sendText(text, to) else c.sendReply(text, to, null, reply)
            }
            is ChannelTarget.Person ->
                if (reply == null) c.sendTextToUser(text, t.user) else c.sendReply(text, emptyList(), t.user, reply)
        }
    }

    suspend fun deleteMessages(context: Context, ids: List<String>, everyone: String?) {
        if (ids.isEmpty()) return
        OldTownApp.scope.async { client(context).deleteMessages(ids, everyone) }.await()
    }

    internal fun applyDeleted(context: Context, msgIds: List<String>) {
        val ids = msgIds.toSet()
        val before = _state.getAndUpdate { it.without(ids) }
        for (t in before.transfers) if (t.downloads(ids)) Notifications.transferEnd(context, t.id)
        Notifications.clearDeleted(context, ids)
        FileTransfers.releaseAccessOf(context, before.history.filter { it.msgId in ids })
    }

    suspend fun markRead(context: Context, user: String, until: Long) {
        val all = try {
            _client.value?.markRead(user, until)
                ?: withContext(Dispatchers.IO) { dev.oldtown.core.markOpened(store(context), user, until) }
        } catch (e: OtException) {
            Log.w(TAG, "lu non envoyé à mes autres appareils : ${e.message}")
            withContext(Dispatchers.IO) { dev.oldtown.core.opened(store(context)) }
        }
        _state.update { it.copy(opened = all) }
    }

    suspend fun markOpenedHere(context: Context, key: String, until: Long) {
        val all = withContext(Dispatchers.IO) { dev.oldtown.core.markOpened(store(context), key, until) }
        _state.update { it.copy(opened = all) }
    }

    internal fun applyRead(user: String, until: Long) = _state.update { s ->
        s.copy(opened = s.opened + (user to maxOf(s.opened[user] ?: 0L, until)))
    }

    suspend fun setPhoto(context: Context, photo: ByteArray?) {
        client(context).setProfilePhoto(photo)
        applyProfile(null, photo)
    }

    suspend fun reloadPhotos(context: Context) {
        val photos = withContext(Dispatchers.IO) { profilePhotos(store(context)) }
        _state.update { it.copy(photos = photos) }
    }

    internal fun applyProfile(user: String?, photo: ByteArray?) = _state.update { s ->
        val p = s.photos
        val next = when {
            user == null -> p.copy(mine = photo)
            photo == null -> p.copy(people = p.people - user)
            else -> p.copy(people = p.people + (user to photo))
        }
        s.copy(photos = next)
    }

    internal fun applyUpdateOffer(context: Context, offer: UpdateOffer): UpdateOffer? {
        val shown = offerToShow(offer, context.packageName, Updater.installedCode(context))
        _state.update { it.copy(update = shown) }
        return shown
    }

    suspend fun reloadProposal(context: Context) {
        val proposed = withContext(Dispatchers.IO) { updateState(store(context)).proposed }
        _state.update { it.copy(proposal = proposed) }
    }

    internal fun setUpdating(updating: Updating) = _state.update { it.copy(updating = updating) }

    internal fun updateInstalled(context: Context) {
        val installed = Updater.installedCode(context)
        _state.update { it.copy(updating = Updating.Idle, update = offerToShow(it.update, context.packageName, installed)) }
    }

    internal fun beginUpdate(): Boolean {
        while (true) {
            val current = _state.value
            if (current.updating.busy) return false
            if (_state.compareAndSet(current, current.copy(updating = Updating.Downloading(null)))) return true
        }
    }

    fun dismissUpdateNotice() = _state.update {
        if (it.updating is Updating.Failed || it.updating is Updating.Confirm) it.copy(updating = Updating.Idle) else it
    }

    fun confirmUpdate(context: Context) {
        val waiting = _state.value.updating as? Updating.Confirm ?: return
        if (!Updater.confirm(context, waiting.intent)) {
            val failed = Updating.Failed("confirmation : écran d'Android introuvable")
            _state.update { if (it.updating === waiting) it.copy(updating = failed) else it }
        }
    }

    fun installUpdate(context: Context) {
        val intent = Intent(context, RelayService::class.java).setAction(RelayService.ACTION_INSTALL_UPDATE)
        ContextCompat.startForegroundService(context, intent)
    }

    suspend fun publishDirectory(context: Context) {
        val root = client(context).adminRoot(true)
        if (root is AdminRoot.Ready) setRootMissing(null)
        refreshPeople(context)
    }

    suspend fun refreshPeople(context: Context) {
        setPeople(client(context).people())
    }

    internal fun attach(client: OtClient) {
        _client.value = client
    }

    internal fun detach() {
        _client.value = null
        _state.update { it.copy(connection = Connection.Stopped) }
    }

    internal fun setConnection(connection: Connection, now: Long = System.currentTimeMillis()) =
        _state.update { it.copy(connection = connection, offlineSince = offlineSince(connection, it.offlineSince, now)) }

    fun reconnect(context: Context) {
        val c = _client.value
        if (c == null) restart(context) else c.reconnectNow()
    }

    suspend fun leaveWait(context: Context): Boolean {
        stopAndWait(context)
        if (withContext(Dispatchers.IO) { pendingInvite(store(context)) } == null) {
            reload(context)
            ensureStarted(context)
            return false
        }
        forget(context)
        return true
    }

    suspend fun replaceWait(context: Context, enter: suspend () -> Unit): Boolean {
        stopAndWait(context)
        if (withContext(Dispatchers.IO) { pendingInvite(store(context)) } == null) {
            reload(context)
            ensureStarted(context)
            return false
        }
        try {
            enter()
        } catch (e: OtException) {
            reload(context)
            ensureStarted(context)
            throw e
        }
        clearLocal(context)
        return true
    }

    private suspend fun stopAndWait(context: Context) {
        stop(context)
        withTimeoutOrNull(STOP_TIMEOUT_MS) {
            RelayService.status.first { !it.running }
            RelayService.closing?.join()
        }
    }

    suspend fun forget(context: Context) {
        stopAndWait(context)
        withContext(Dispatchers.IO) { forgetDevice(store(context)) }
        clearLocal(context)
        reload(context)
    }

    private suspend fun clearLocal(context: Context) {
        withContext(Dispatchers.IO) { firstMessageBox(context).clear() }
        LostItems.clear(context)
        FirstMessageLoss.clear(context)
        _state.update { it.copy(lostItems = 0, pairingFailure = null, storageError = null, transfers = emptyList()) }
    }

    internal fun setPairingFailure(failure: PairingFailure?) = _state.update { it.copy(pairingFailure = failure) }

    internal fun setStorageError(detail: String?) = _state.update { it.copy(storageError = detail) }

    fun dismissStorageError() = setStorageError(null)

    internal fun addLost(context: Context) {
        val n = LostItems.add(context)
        _state.update { it.copy(lostItems = n) }
    }

    fun dismissLost(context: Context) {
        LostItems.clear(context)
        _state.update { it.copy(lostItems = 0) }
    }

    internal fun setGroup(group: Group?) = _state.update { it.copy(group = group) }

    internal fun setDevice(device: DeviceState?) = _state.update { it.copy(device = device) }

    internal fun setPeople(people: List<PersonItem>) = _state.update { it.copy(people = people) }

    internal fun setRootMissing(name: String?) = _state.update { it.copy(rootMissing = name) }

    internal fun inviteAccepted() {
        welcomes.incrementAndGet()
        _state.update { it.copy(invite = null) }
    }

    suspend fun keepFirstMessage(context: Context, text: String): Boolean {
        try {
            withContext(Dispatchers.IO) { firstMessageBox(context).keep(text) }
        } catch (e: StoreException) {
            Log.w(TAG, "premier message non gardé : ${e.javaClass.simpleName}")
            return false
        }
        OldTownApp.scope.launch { deliverFirstMessage(context) }
        return true
    }

    suspend fun withdrawFirstMessage(context: Context): String? = try {
        withContext(Dispatchers.IO) { firstMessageBox(context).withdraw() }
    } catch (e: StoreException) {
        Log.w(TAG, "premier message non repris : ${e.javaClass.simpleName}")
        null
    }

    internal suspend fun addressFirstMessage(context: Context, inviter: String?): Boolean = try {
        val delivery = firstMessageBox(context).arrived(inviter)
        if (delivery == Delivery.LOST) firstMessageLost(context)
        delivery != Delivery.NOTHING
    } catch (e: StoreException) {
        Log.w(TAG, "premier message non adressé : ${e.javaClass.simpleName}")
        false
    }

    internal suspend fun deliverFirstMessage(context: Context) {
        val s = _state.value
        if (!s.loaded || s.device == null || s.invite != null || s.connection !is Connection.Connected) return
        val client = _client.value ?: return
        try {
            val delivery = firstMessageBox(context).deliver({ reachableAdmin(_state.value.people, _state.value.me?.userId) }) { text, to ->
                sendFirst(client, text, to)
            }
            if (delivery == Delivery.LOST) firstMessageLost(context)
        } catch (e: StoreException) {
            Log.w(TAG, "premier message non envoyé : ${e.javaClass.simpleName}")
        }
    }

    private suspend fun sendFirst(client: OtClient, text: String, to: String): Sending = try {
        withTimeout(FIRST_MESSAGE_TIMEOUT_MS) { client.sendTextToUser(text, to) }
        Sending.SENT
    } catch (e: OtException) {
        Log.w(TAG, "premier message non envoyé : ${e.kind.wire}")
        refusedSending(e.kind)
    } catch (e: TimeoutCancellationException) {
        Log.w(TAG, "premier message non envoyé : ${e.javaClass.simpleName}")
        Sending.LATER
    }

    private fun firstMessageLost(context: Context) {
        FirstMessageLoss.note(context)
        _state.update { it.copy(firstMessageLost = true) }
    }

    fun dismissFirstMessageLoss(context: Context) {
        FirstMessageLoss.clear(context)
        _state.update { it.copy(firstMessageLost = false) }
    }

    internal fun addAlert(alert: DirectoryAlert) = _state.update { s ->
        s.copy(alerts = (listOf(alert) + s.alerts.filter { it != alert }).take(MAX_ALERTS))
    }

    fun dismissAlerts() = _state.update { it.copy(alerts = emptyList()) }

    internal fun prepend(item: Received) = _state.update { s ->
        s.copy(history = (listOf(item) + s.history.filter { it.msgId != item.msgId }).take(HISTORY_LEN))
    }

    internal fun upsert(item: Received) = _state.update { s ->
        if (s.history.any { it.msgId == item.msgId }) {
            s.copy(history = s.history.map { if (it.msgId == item.msgId) item else it })
        } else {
            s.copy(history = (listOf(item) + s.history).take(HISTORY_LEN))
        }
    }

    internal fun remove(msgId: String) = _state.update { s ->
        s.copy(history = s.history.filterNot { it.msgId == msgId })
    }

    fun setHistory(items: List<Received>) = _state.update { it.copy(history = items) }

    internal fun replace(item: Received) = _state.update { s ->
        s.copy(history = s.history.map { if (it.msgId == item.msgId) item else it })
    }

    internal fun setTransfer(t: Transfer) = _state.update { s ->
        s.copy(transfers = s.transfers.filterNot { it.id == t.id } + t)
    }

    internal fun progress(t: Transfer): Boolean {
        while (true) {
            val current = _state.value
            if (current.transfers.none { it.id == t.id }) return false
            val next = current.copy(transfers = current.transfers.map { if (it.id == t.id) t.copy(reply = it.reply) else it })
            if (_state.compareAndSet(current, next)) return true
        }
    }

    internal fun removeTransfer(id: String) = _state.update { s ->
        s.copy(transfers = s.transfers.filterNot { it.id == id })
    }

    fun sendPost(
        context: Context,
        text: String,
        uris: List<android.net.Uri>,
        channel: String,
        id: String? = null,
        reply: Quote? = null,
    ) {
        if (uris.isEmpty()) return
        val clip = android.content.ClipData.newRawUri(null, uris.first())
        for (u in uris.drop(1)) clip.addItem(android.content.ClipData.Item(u))
        val intent = Intent(context, RelayService::class.java)
            .setAction(RelayService.ACTION_SEND_POST)
            .putExtra(RelayService.EXTRA_CHANNEL, channel)
            .putExtra(RelayService.EXTRA_TEXT, text)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        if (id != null) intent.putExtra(RelayService.EXTRA_TRANSFER_ID, id)
        if (reply != null) intent.putStringArrayListExtra(RelayService.EXTRA_REPLY, ArrayList(quoteToStrings(reply)))
        intent.clipData = clip
        ContextCompat.startForegroundService(context, intent)
    }

    fun transfer(id: String): Transfer? = _state.value.transfers.firstOrNull { it.id == id }

    fun retryTransfer(context: Context, id: String, attempts: Int = 0) {
        val t = transfer(id) ?: return Notifications.transferEnd(context, id)
        Notifications.transferEnd(context, id)
        setTransfer(t.copy(error = null, done = 0, attempts = attempts))
        if (t.upload && t.uris.isEmpty()) {
            retryForward(context, id)
        } else if (t.upload) {
            sendPost(context, t.text.orEmpty(), t.uris.map { android.net.Uri.parse(it) }, t.channel, id, t.reply)
        } else {
            download(context, t.msgId, t.blobIds, auto = t.auto && attempts > 0)
        }
    }

    fun cancelTransfer(context: Context, id: String) {
        val t = transfer(id)
        removeTransfer(id)
        Notifications.transferEnd(context, id)
        if (t == null || !t.upload) return
        val client = _client.value
        OldTownApp.scope.launch { FileTransfers.abandonUpload(context, client, t.uris) }
    }

    fun download(context: Context, msgId: String, blobIds: List<String> = emptyList(), auto: Boolean = false) {
        val intent = Intent(context, RelayService::class.java)
            .setAction(RelayService.ACTION_DOWNLOAD)
            .putExtra(RelayService.EXTRA_MSG_ID, msgId)
            .putExtra(RelayService.EXTRA_AUTO, auto)
            .putStringArrayListExtra(RelayService.EXTRA_BLOB_IDS, ArrayList(blobIds))
        ContextCompat.startForegroundService(context, intent)
    }

    internal fun notify(notice: Notice) {
        _notices.tryEmit(notice)
    }

    private const val TAG = "OldTown"
    private const val CLIENT_TIMEOUT_MS = 10_000L
    private const val STOP_TIMEOUT_MS = 5_000L
    private const val FIRST_MESSAGE_TIMEOUT_MS = 90_000L
    private const val HISTORY_LEN = 100
    private const val MAX_ALERTS = 20
}
