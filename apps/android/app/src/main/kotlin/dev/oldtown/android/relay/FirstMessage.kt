package dev.oldtown.android.relay

import android.content.Context
import androidx.core.content.edit
import dev.oldtown.android.ui.ErrorClass
import dev.oldtown.android.ui.ErrorContext
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.ErrorPlace
import dev.oldtown.android.ui.userError
import dev.oldtown.core.PersonItem
import dev.oldtown.core.SecretStore
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

data class FirstMessage(val text: String, val to: String? = null) {
    fun encode(): ByteArray = "${to.orEmpty()}\n$text".toByteArray()

    companion object {
        fun decode(bytes: ByteArray): FirstMessage {
            val record = String(bytes)
            return FirstMessage(record.substringAfter('\n'), record.substringBefore('\n').ifEmpty { null })
        }
    }
}

enum class Sending { SENT, LATER, REFUSED }

enum class Delivery { NOTHING, WAITING, SENT, LOST }

fun refusedSending(kind: ErrorKind): Sending {
    val passing = userError(kind, ErrorContext(ErrorPlace.SEND, admin = false)).errorClass == ErrorClass.PASSING
    return if (passing) Sending.LATER else Sending.REFUSED
}

fun reachableAdmin(people: List<PersonItem>, me: String?): String? =
    people.firstOrNull { it.isAdmin && it.userId != me && it.devices.isNotEmpty() }?.userId

class FirstMessageBox(private val store: SecretStore, private val onChange: (FirstMessage?) -> Unit = {}) {
    private val mutex = Mutex()

    private fun stored(): FirstMessage? = store.get(NAME)?.let(FirstMessage::decode)

    private fun save(message: FirstMessage) {
        store.put(NAME, message.encode())
        onChange(message)
    }

    private fun erase() {
        store.delete(NAME)
        onChange(null)
    }

    suspend fun read(): FirstMessage? = mutex.withLock { stored().also(onChange) }

    suspend fun keep(text: String) = mutex.withLock { save(FirstMessage(text)) }

    suspend fun withdraw(): String? = mutex.withLock { stored()?.text.also { erase() } }

    suspend fun clear() = mutex.withLock { erase() }

    suspend fun arrived(inviter: String?): Delivery = mutex.withLock {
        val message = stored() ?: return@withLock Delivery.NOTHING
        if (inviter == null) {
            erase()
            return@withLock Delivery.LOST
        }
        save(message.copy(to = inviter))
        Delivery.WAITING
    }

    suspend fun deliver(fallback: () -> String?, send: suspend (text: String, to: String) -> Sending): Delivery =
        withContext(NonCancellable) {
            mutex.withLock {
                val message = stored() ?: return@withLock Delivery.NOTHING
                val to = message.to ?: fallback() ?: return@withLock Delivery.WAITING
                if (message.to == null) save(message.copy(to = to))
                when (send(message.text, to)) {
                    Sending.LATER -> Delivery.WAITING
                    Sending.SENT -> Delivery.SENT.also { erase() }
                    Sending.REFUSED -> Delivery.LOST.also { erase() }
                }
            }
        }

    companion object {
        const val NAME = "first_message"
    }
}

object FirstMessageLoss {
    private const val KEY = "first_message_lost"

    private fun prefs(context: Context) = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    fun happened(context: Context): Boolean = prefs(context).getBoolean(KEY, false)

    fun note(context: Context) = prefs(context).edit { putBoolean(KEY, true) }

    fun clear(context: Context) = prefs(context).edit { remove(KEY) }
}
