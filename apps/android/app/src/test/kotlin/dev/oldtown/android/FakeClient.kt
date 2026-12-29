package dev.oldtown.android

import dev.oldtown.core.FileSource
import dev.oldtown.core.NoHandle
import dev.oldtown.core.OtClient
import dev.oldtown.core.OtException
import dev.oldtown.core.PostAttachment
import dev.oldtown.core.Quote
import dev.oldtown.core.TransferListener
import kotlinx.coroutines.CompletableDeferred

class FakeClient : OtClient(NoHandle) {
    data class Sent(val text: String?, val to: List<String>, val user: String?, val reply: Quote?, val files: Int = 0)

    val sent = mutableListOf<Sent>()
    val deleted = mutableListOf<Pair<List<String>, String?>>()
    var refusal: OtException? = null
    var gate: CompletableDeferred<Unit>? = null

    private suspend fun answer(): String {
        gate?.await()
        refusal?.let { throw it }
        return "m-sent"
    }

    override suspend fun sendText(text: String, to: List<String>): String {
        sent += Sent(text, to, null, null)
        return answer()
    }

    override suspend fun sendTextToUser(text: String, user: String): String {
        sent += Sent(text, emptyList(), user, null)
        return answer()
    }

    override suspend fun sendReply(text: String, to: List<String>, toUser: String?, reply: Quote): String {
        sent += Sent(text, to, toUser, reply)
        return answer()
    }

    override suspend fun sendPost(
        text: String?,
        sources: List<FileSource>,
        attachments: List<PostAttachment>,
        to: List<String>,
        toUser: String?,
        listener: TransferListener,
        reply: Quote?,
    ): String {
        sent += Sent(text, to, toUser, reply, sources.size)
        return answer()
    }

    override suspend fun deleteMessages(msgIds: List<String>, everyone: String?) {
        answer()
        deleted += msgIds to everyone
    }
}
