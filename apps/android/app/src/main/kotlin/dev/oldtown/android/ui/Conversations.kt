package dev.oldtown.android.ui

import dev.oldtown.android.ui.theme.OtTokens
import dev.oldtown.core.FileItem
import dev.oldtown.core.Member
import dev.oldtown.core.PersonItem
import dev.oldtown.core.ProfilePhotos
import dev.oldtown.core.Received
import java.text.Collator
import java.text.Normalizer
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

enum class DeviceKind { PHONE, TABLET, LAPTOP, DESKTOP, BROWSER, CLI, UNKNOWN, PERSON, SERVICE }

const val NO_CHANNEL = ""

const val USER_CHANNEL = "user:"

fun deviceKind(kind: String?): DeviceKind = when (kind) {
    "phone" -> DeviceKind.PHONE
    "tablet" -> DeviceKind.TABLET
    "laptop" -> DeviceKind.LAPTOP
    "desktop" -> DeviceKind.DESKTOP
    "browser" -> DeviceKind.BROWSER
    "cli" -> DeviceKind.CLI
    else -> DeviceKind.UNKNOWN
}

fun channelOf(item: Received, me: String?): String {
    val toUser = item.toUser
    if (toUser != null) return userChannel(toUser)
    item.fromUser?.let { return userChannel(it) }
    val to = item.to
    if (item.outgoing) return to.singleOrNull() ?: NO_CHANNEL
    return if (to.size == 1 && to[0] == me) item.fromId else NO_CHANNEL
}

sealed interface ChannelTarget {
    data class Mine(val device: String) : ChannelTarget
    data class Person(val user: String) : ChannelTarget
}

fun parseChannel(channel: String): ChannelTarget {
    if (!channel.startsWith(USER_CHANNEL)) return ChannelTarget.Mine(channel)
    return ChannelTarget.Person(channel.removePrefix(USER_CHANNEL).substringBefore('/'))
}

fun userChannel(user: String): String = "$USER_CHANNEL$user"

fun conversationOf(channel: String): String = when (val t = parseChannel(channel)) {
    is ChannelTarget.Mine -> t.device
    is ChannelTarget.Person -> userChannel(t.user)
}

fun inChannel(item: Received, channel: String, me: String?): Boolean = channelOf(item, me) == conversationOf(channel)

fun notificationsToClear(
    shown: Collection<String>,
    items: List<Received>,
    channel: String,
    me: String?,
    until: Long = Long.MAX_VALUE,
): List<String> {
    val ids = shown.toSet()
    return items
        .filter { it.msgId in ids && !it.outgoing && it.createdAtMs <= until && inChannel(it, channel, me) }
        .map { it.msgId }
}

fun readUntil(items: List<Received>, channel: String, me: String?): Long? =
    items.filter { fromTheOtherSide(it, channel) && inChannel(it, channel, me) }.maxOfOrNull { it.createdAtMs }

fun openedKey(channel: String): String = when (val t = parseChannel(channel)) {
    is ChannelTarget.Mine -> t.device
    is ChannelTarget.Person -> t.user
}

private fun fromTheOtherSide(item: Received, channel: String): Boolean = when (val t = parseChannel(channel)) {
    is ChannelTarget.Mine -> !item.outgoing
    is ChannelTarget.Person -> !item.outgoing && item.fromUser == t.user
}

fun unread(items: List<Received>, channel: String, me: String?, opened: Map<String, Long>): Int {
    val since = opened[openedKey(channel)] ?: 0L
    return items.count { it.createdAtMs > since && fromTheOtherSide(it, channel) && inChannel(it, channel, me) }
}

private const val MAX_COUNT = 99

fun countLabel(n: Int): String = if (n > MAX_COUNT) "$MAX_COUNT+" else n.toString()

fun recipientsOf(channel: String): List<String> {
    require(channel != NO_CHANNEL) { "aucun destinataire : l'envoi à tous mes appareils n'existe plus" }
    return listOf(channel)
}

private val COLORS = OtTokens.avatarColors

fun avatarColor(id: String): Long {
    var h = 0x811c9dc5.toInt()
    for (c in id) {
        h = h xor c.code
        h *= 0x01000193
    }
    return COLORS[(h.toUInt() % COLORS.size.toUInt()).toInt()]
}

private val WORDS = Regex("""[\s\-_.]+""")

fun initial(name: String): String {
    val first = Normalizer.normalize(name, Normalizer.Form.NFC).split(WORDS).firstOrNull { it.isNotEmpty() } ?: return ""
    return first.substring(0, first.offsetByCodePoints(0, 1)).uppercase(Locale.FRENCH)
}

private val collator: Collator = Collator.getInstance(Locale.FRENCH)
private val byName: Comparator<String> = Comparator { a, b -> collator.compare(a, b) }

private fun latest(items: Iterable<Received>): Received? = items.maxByOrNull { it.createdAtMs }

fun mePerson(people: List<PersonItem>, myDevice: String?): PersonItem? =
    people.firstOrNull { p -> p.devices.any { it.deviceId == myDevice } }

fun photoOf(photos: ProfilePhotos, user: String?, me: String?): ByteArray? = when (user) {
    null -> null
    me -> photos.mine
    else -> photos.people[user]
}

fun channelPhoto(photos: ProfilePhotos, channel: String, me: String?): ByteArray? =
    photoOf(photos, (parseChannel(channel) as? ChannelTarget.Person)?.user, me)

data class ShareTarget(
    val channel: String,
    val name: String,
    val kind: DeviceKind,
    val color: Long,
)

fun shareTargets(
    members: List<Member>,
    items: List<Received>,
    me: String?,
    people: List<PersonItem> = emptyList(),
): List<ShareTarget> {
    val count = HashMap<String, Int>()
    val last = HashMap<String, Long>()
    for (item in items) {
        val c = item.toUser?.let { userChannel(it) } ?: item.fromUser?.let { userChannel(it) } ?: channelOf(item, me)
        count.merge(c, 1, Int::plus)
        if (item.createdAtMs > (last[c] ?: 0L)) last[c] = item.createdAtMs
    }
    val order = compareByDescending<ShareTarget> { count[it.channel] ?: 0 }
        .thenByDescending { last[it.channel] ?: 0L }
        .thenBy(byName) { it.name }
    val profiles = mePerson(people, me)?.devices.orEmpty().associateBy { it.deviceId }
    val devices = members
        .filter { it.deviceId != me }
        .map { ShareTarget(it.deviceId, it.name, deviceKind(profiles[it.deviceId]?.kind), avatarColor(it.deviceId)) }
        .filter { it.kind != DeviceKind.CLI }
        .sortedWith(order)
    val meUser = mePerson(people, me)?.userId
    val others = people
        .filter { it.userId != meUser && !it.isService }
        .map { ShareTarget(userChannel(it.userId), it.name, DeviceKind.PERSON, avatarColor(it.userId)) }
        .sortedWith(order)
    return devices + others
}

data class BandEntry(
    val channel: String,
    val name: String,
    val kind: DeviceKind,
    val color: Long,
    val unread: Int,
    val lastAt: Long,
)

fun band(
    members: List<Member>,
    items: List<Received>,
    me: String?,
    people: List<PersonItem>,
    opened: Map<String, Long>,
): List<BandEntry> {
    val profiles = mePerson(people, me)?.devices.orEmpty().associateBy { it.deviceId }
    fun entry(channel: String, name: String, kind: DeviceKind, colorOf: String) = BandEntry(
        channel = channel,
        name = name,
        kind = kind,
        color = avatarColor(colorOf),
        unread = unread(items, channel, me, opened),
        lastAt = latest(items.filter { inChannel(it, channel, me) })?.createdAtMs ?: 0L,
    )
    val devices = members
        .filter { it.deviceId != me && deviceKind(profiles[it.deviceId]?.kind) != DeviceKind.CLI }
        .map { entry(it.deviceId, it.name, deviceKind(profiles[it.deviceId]?.kind), it.deviceId) }
    val services = people
        .filter { it.isService }
        .map { entry(userChannel(it.userId), it.name, DeviceKind.SERVICE, it.userId) }
    return (devices + services).sortedWith(
        compareByDescending<BandEntry> { it.lastAt }
            .thenBy { it.kind == DeviceKind.SERVICE }
            .thenBy(byName) { it.name },
    )
}

data class PersonRow(
    val channel: String,
    val name: String,
    val color: Long,
    val last: Received?,
    val unread: Int,
    val online: Boolean = false,
)

fun personOnline(person: PersonItem): Boolean = person.devices.any { it.reachable && it.online }

fun channelOnline(channel: String, people: List<PersonItem>, presence: Map<String, Boolean>?): Boolean? {
    if (presence == null) return null
    return when (val t = parseChannel(channel)) {
        is ChannelTarget.Mine -> presence[t.device]
        is ChannelTarget.Person -> people.firstOrNull { it.userId == t.user && !it.isService }?.let(::personOnline)
    }
}

fun presenceLabel(online: Boolean): String = if (online) "en ligne" else "hors ligne"

fun personRows(people: List<PersonItem>, items: List<Received>, me: String?, opened: Map<String, Long>): List<PersonRow> {
    val meUser = mePerson(people, me)?.userId
    return people
        .filter { it.userId != meUser && !it.isService }
        .map { p ->
            val channel = userChannel(p.userId)
            PersonRow(
                channel = channel,
                name = p.name,
                color = avatarColor(p.userId),
                last = latest(items.filter { inChannel(it, channel, me) }),
                unread = unread(items, channel, me, opened),
                online = personOnline(p),
            )
        }
        .sortedWith(compareByDescending<PersonRow> { it.last?.createdAtMs ?: 0L }.thenBy(byName) { it.name })
}

enum class Attachment { NONE, PHOTO, VIDEO, DOCUMENT }

data class LastLine(val attachment: Attachment, val text: String)

fun isMine(item: Received): Boolean = item.outgoing || (item.fromUser == null && item.toUser != null)

fun duration(ms: Long): String {
    val s = ms / 1000
    val (h, m, sec) = Triple(s / 3600, s / 60 % 60, s % 60)
    return if (h > 0) String.format(Locale.ROOT, "%d:%02d:%02d", h, m, sec) else String.format(Locale.ROOT, "%d:%02d", m, sec)
}

private fun describe(files: List<FileItem>): Pair<Attachment, String>? {
    val n = files.size
    val one = files.singleOrNull()
    return when {
        n == 0 -> null
        files.all { it.isPhoto() } -> Attachment.PHOTO to if (n == 1) "Photo" else "$n photos"
        files.all { it.isVideo() } -> Attachment.VIDEO to
            if (n > 1) "$n vidéos" else one?.durationMs?.let { "Vidéo · " + duration(it.toLong()) } ?: "Vidéo"
        files.all { it.isPhoto() || it.isVideo() } -> Attachment.PHOTO to "$n photos et vidéos"
        one != null -> Attachment.DOCUMENT to one.name
        else -> Attachment.DOCUMENT to "$n fichiers"
    }
}

fun postSummary(item: Received): String {
    val text = item.body.replace(SPACES, " ").trim()
    return text.ifEmpty { describe(item.files.ifEmpty { listOfNotNull(item.file) })?.second.orEmpty() }
}

fun lastLine(item: Received): LastLine {
    val text = item.body.replace(SPACES, " ").trim().take(200)
    val files = item.files.ifEmpty { listOfNotNull(item.file) }
    val (attachment, label) = describe(files) ?: (Attachment.NONE to text)
    val shown = if (item.files.isNotEmpty() && text.isNotEmpty()) text else label
    return LastLine(attachment, if (isMine(item)) "Vous : $shown" else shown)
}

private val WEEKDAY = DateTimeFormatter.ofPattern("EEE", Locale.FRENCH)
private val DAY_MONTH = DateTimeFormatter.ofPattern("dd/MM", Locale.FRENCH)

fun listDate(ms: Long, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): String {
    val at = Instant.ofEpochMilli(ms).atZone(zone)
    val days = ChronoUnit.DAYS.between(at.toLocalDate(), Instant.ofEpochMilli(now).atZone(zone).toLocalDate())
    return when (days) {
        0L -> HOUR.format(at)
        1L -> "Hier"
        in 2L..6L -> WEEKDAY.format(at)
        else -> DAY_MONTH.format(at)
    }
}

private val SPACES = Regex("""\s+""")

private val HOUR = DateTimeFormatter.ofPattern("HH:mm", Locale.FRENCH)
private val DAY = DateTimeFormatter.ofPattern("d MMM", Locale.FRENCH)

fun shortTime(ms: Long, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): String {
    val at = Instant.ofEpochMilli(ms).atZone(zone)
    val sameDay = at.toLocalDate() == Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    return (if (sameDay) HOUR else DAY).format(at)
}

private val DAY_LONG = DateTimeFormatter.ofPattern("EEEE d MMMM", Locale.FRENCH)
private val DAY_YEAR = DateTimeFormatter.ofPattern("EEEE d MMMM yyyy", Locale.FRENCH)

fun dayLabel(ms: Long, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): String {
    val day = Instant.ofEpochMilli(ms).atZone(zone).toLocalDate()
    val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    return when {
        day == today -> "Aujourd'hui"
        day == today.minusDays(1) -> "Hier"
        else -> (if (day.year == today.year) DAY_LONG else DAY_YEAR).format(day).replaceFirstChar { it.titlecase(Locale.FRENCH) }
    }
}

fun dayBreaks(
    newestFirst: List<Long>,
    now: Long = System.currentTimeMillis(),
    zone: ZoneId = ZoneId.systemDefault(),
): Map<Int, String> {
    val days = newestFirst.map { Instant.ofEpochMilli(it).atZone(zone).toLocalDate() }
    return days.indices
        .filter { i -> i == days.lastIndex || days[i + 1] != days[i] }
        .associateWith { i -> dayLabel(newestFirst[i], now, zone) }
}
