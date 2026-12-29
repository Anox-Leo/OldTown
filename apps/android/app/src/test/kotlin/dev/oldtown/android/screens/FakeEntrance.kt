package dev.oldtown.android.screens

import dev.oldtown.android.ui.CodeEntry
import dev.oldtown.android.ui.onboarding.Entrance

const val INVITE_LINK =
    "https://oldtown-app.netlify.app/i/#s=wss://relais.exemple.net" +
        "&c=ot2-aeaqcaibaeaqcaibaebaeaqcaibaeaqcaibaeaqcaibpwa452idw7v37vlnsg4as4rlli&h=Alice&g=Bob"

const val PAIR_LINK = "oldtown://pair?s=wss://relais:7878&c=ot1-cqkrmfyydenbwha5dypsaijcemsckjrhfausukzmfu"

class FakeEntrance(var copied: String? = null) : Entrance {
    val entered = mutableListOf<Pair<CodeEntry, String>>()
    val failures = ArrayDeque<Exception>()
    val shared = mutableListOf<String>()
    var clipboardReads = 0

    override fun clipboard(): String? {
        clipboardReads += 1
        return copied
    }

    override fun deviceName() = "Pixel"

    override suspend fun enter(entry: CodeEntry, name: String) {
        entered += entry to name
        failures.removeFirstOrNull()?.let { throw it }
    }

    override fun share(message: String) {
        shared += message
    }
}
