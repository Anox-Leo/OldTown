package dev.oldtown.android.files

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update

class TransferClaims {
    private val active = MutableStateFlow<Set<String>>(emptySet())

    fun claim(ids: List<String>): List<String> {
        while (true) {
            val now = active.value
            val won = ids.distinct().filter { it !in now }
            if (won.isEmpty() || active.compareAndSet(now, now + won)) return won
        }
    }

    fun release(id: String) = active.update { it - id }

    fun isActive(id: String): Boolean = id in active.value

    suspend fun awaitRelease(id: String) {
        active.first { id !in it }
    }

    suspend fun <T> holding(ids: List<String>, block: suspend () -> T): T {
        val wanted = ids.toSet()
        while (true) {
            val free = active.first { held -> wanted.none { it in held } }
            if (active.compareAndSet(free, free + wanted)) break
        }
        try {
            return block()
        } finally {
            active.update { it - wanted }
        }
    }
}
