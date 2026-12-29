package dev.oldtown.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.saveable.Saver
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import dev.oldtown.android.ui.components.GhostIcon
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtShapes
import dev.oldtown.android.ui.theme.OtTokens
import dev.oldtown.core.Member
import dev.oldtown.core.PersonItem
import dev.oldtown.core.Quote
import dev.oldtown.core.Received

const val MAX_EXCERPT = 200

const val DELETED_MESSAGE = "Message supprimé"

private fun firstCharacters(text: String, max: Int): String =
    if (text.codePointCount(0, text.length) <= max) text else text.substring(0, text.offsetByCodePoints(0, max))

fun excerptOf(item: Received): String =
    firstCharacters(postSummary(if (item.file != null) item.copy(body = "") else item), MAX_EXCERPT)

fun quoteOf(item: Received): Quote = Quote(msgId = item.msgId, fromId = item.fromId, excerpt = excerptOf(item))

fun quoted(quote: Quote, items: List<Received>): Received? = items.firstOrNull { it.msgId == quote.msgId }

fun quoteText(quote: Quote, items: List<Received>): String =
    quoted(quote, items)?.let(::excerptOf) ?: quote.excerpt.ifBlank { DELETED_MESSAGE }

fun quoteAuthor(
    quote: Quote,
    channel: String,
    items: List<Received>,
    me: String?,
    people: List<PersonItem>,
    members: List<Member>,
): String {
    val original = quoted(quote, items)
    val from = original?.fromId ?: quote.fromId
    val user = (parseChannel(channel) as? ChannelTarget.Person)?.user
    val mine = when {
        original != null -> isMine(original)
        user != null -> from == me || mePerson(people, me)?.devices.orEmpty().any { it.deviceId == from }
        else -> from == me
    }
    return when {
        mine -> "Vous"
        user != null -> people.firstOrNull { it.userId == user }?.name ?: "Personne inconnue"
        else -> members.firstOrNull { it.deviceId == from }?.name ?: original?.fromName ?: "Appareil retiré"
    }
}

fun liveQuote(quote: Quote?, items: List<Received>, loaded: Boolean): Quote? =
    quote?.takeIf { !loaded || quoted(it, items) != null }

fun withoutMessages(items: List<Received>, ids: Set<String>): List<Received> =
    items.filter { it.msgId !in ids }.map { item ->
        val reply = item.reply?.let { withoutExcerpt(it, ids) }
        if (reply == item.reply) item else item.copy(reply = reply)
    }

fun withoutExcerpt(quote: Quote, ids: Set<String>): Quote = if (quote.msgId in ids) quote.copy(excerpt = "") else quote

fun lineOf(msgId: String, newestFirst: List<Received>, days: Set<Int>, uploads: Int): Int? {
    val index = newestFirst.indexOfFirst { it.msgId == msgId }
    return if (index < 0) null else uploads + index + days.count { it < index }
}

fun quoteToStrings(quote: Quote): List<String> = listOf(quote.msgId, quote.fromId, quote.excerpt)

fun quoteFromStrings(saved: List<String>?): Quote? =
    if (saved?.size == QUOTE_FIELDS) Quote(msgId = saved[0], fromId = saved[1], excerpt = saved[2]) else null

private const val QUOTE_FIELDS = 3

val QuoteSaver = Saver<Quote?, ArrayList<String>>(
    save = { quote -> quote?.let { ArrayList(quoteToStrings(it)) } ?: arrayListOf() },
    restore = { quoteFromStrings(it) },
)

@Composable
fun ReplyBar(author: String, text: String, onCancel: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(OtShapes.card)
            .background(Ot.colors.groupedCard)
            .padding(start = OtTokens.Space.lg, end = OtTokens.Space.xs, top = OtTokens.Space.xs, bottom = OtTokens.Space.xs)
            .testTag("reply-bar"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(OtTokens.Space.sm),
    ) {
        QuoteLines(author, text, lines = 1, Modifier.weight(1f))
        GhostIcon(OtIcons.X, "Annuler la réponse", onCancel, tint = Ot.colors.muted)
    }
}

@Composable
fun QuoteBlock(author: String, text: String, onClick: (() -> Unit)?, modifier: Modifier = Modifier) {
    val tap = if (onClick == null) {
        Modifier.pointerInput(Unit) { detectTapGestures {} }
    } else {
        Modifier.clickable(onClickLabel = "Voir le message", onClick = onClick)
    }
    QuoteLines(
        author,
        text,
        lines = 2,
        Modifier
            .fillMaxWidth()
            .clip(OtShapes.control)
            .background(Ot.colors.screen.copy(alpha = 0.6f))
            .then(tap)
            .then(modifier)
            .padding(horizontal = OtTokens.Space.md, vertical = OtTokens.Space.sm)
            .testTag("quote"),
    )
}

@Composable
private fun QuoteLines(author: String, text: String, lines: Int, modifier: Modifier) {
    val c = Ot.colors
    Column(modifier) {
        Text(
            author,
            style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold),
            color = c.primaryText,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(text, style = MaterialTheme.typography.bodySmall, color = c.muted, maxLines = lines, overflow = TextOverflow.Ellipsis)
    }
}
