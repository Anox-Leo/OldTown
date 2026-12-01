package dev.oldtown.android.files

class TransferClaims {
    private val active = HashSet<String>()

    @Synchronized
    fun claim(ids: List<String>): List<String> = ids.distinct().filter { active.add(it) }

    @Synchronized
    fun release(id: String) {
        active.remove(id)
    }

    @Synchronized
    fun isActive(id: String): Boolean = id in active
}
