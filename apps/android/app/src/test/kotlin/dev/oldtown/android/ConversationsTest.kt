package dev.oldtown.android

import dev.oldtown.android.ui.ChannelTarget
import dev.oldtown.android.ui.LastLine
import dev.oldtown.android.ui.personRows
import dev.oldtown.android.ui.personOnline
import dev.oldtown.android.ui.channelOnline
import dev.oldtown.android.ui.presenceLabel
import dev.oldtown.android.ui.openedKey
import dev.oldtown.android.ui.listDate
import dev.oldtown.android.ui.dayLabel
import dev.oldtown.android.ui.dayBreaks
import dev.oldtown.android.ui.conversationOf
import dev.oldtown.android.ui.lastLine
import dev.oldtown.android.ui.postSummary
import dev.oldtown.android.ui.duration
import dev.oldtown.android.ui.countLabel
import dev.oldtown.android.ui.band
import dev.oldtown.android.ui.Attachment
import dev.oldtown.android.ui.DeviceKind
import dev.oldtown.android.ui.avatarColor
import dev.oldtown.android.ui.channelOf
import dev.oldtown.android.ui.deviceKind
import dev.oldtown.android.ui.inChannel
import dev.oldtown.android.ui.channelPhoto
import dev.oldtown.android.ui.initial
import dev.oldtown.android.ui.notificationsToClear
import dev.oldtown.android.ui.parseChannel
import dev.oldtown.android.ui.photoOf
import dev.oldtown.android.ui.readUntil
import dev.oldtown.android.ui.recipientsOf
import dev.oldtown.android.ui.shareTargets
import dev.oldtown.android.ui.shortTime
import dev.oldtown.android.ui.userChannel
import dev.oldtown.core.ContentKind
import dev.oldtown.core.FileItem
import dev.oldtown.core.Member
import dev.oldtown.core.PersonDevice
import dev.oldtown.core.PersonItem
import dev.oldtown.core.ProfilePhotos
import dev.oldtown.core.Received
import java.time.ZoneId
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ConversationsTest {
    private fun member(id: String, name: String) =
        Member(deviceId = id, name = name, signFingerprint = "", exchangeFingerprint = "", addedEpoch = 1u, isSelf = id == ME)

    private fun at(minute: Int) = ZonedDateTime.of(2026, 10, 15, 10, minute, 0, 0, ZoneId.of("UTC")).toInstant().toEpochMilli()

    private fun item(
        id: String,
        from: String,
        to: List<String>,
        minute: Int,
        outgoing: Boolean = false,
        body: String = id,
        fromName: String = from,
        fromUser: String? = null,
        toUser: String? = null,
        toDevice: String? = null,
        files: List<FileItem> = emptyList(),
    ) = Received(
        msgId = id,
        fromId = from,
        fromName = fromName,
        createdAtMs = at(minute),
        kind = ContentKind.TEXT,
        body = body,
        file = null,
        to = to,
        outgoing = outgoing,
        pending = false,
        fromUser = fromUser,
        toUser = toUser,
        toDevice = toDevice,
        files = files,
    )

    private fun sent(id: String, to: List<String>, minute: Int) = item(id, ME, to, minute, outgoing = true)

    private fun device(
        id: String,
        name: String,
        kind: String? = null,
        reachable: Boolean = true,
        default: Boolean = false,
        upToDate: Boolean = true,
        online: Boolean = false,
    ) = PersonDevice(
        deviceId = id,
        name = name,
        kind = kind,
        reachable = reachable,
        default = default,
        upToDate = upToDate,
        online = online,
    )

    private fun person(user: String, name: String, devices: List<PersonDevice> = emptyList(), service: Boolean = false) =
        PersonItem(userId = user, name = name, isAdmin = false, isService = service, muted = false, devices = devices)

    @Test
    fun itemsGoToTheirChannel() {
        assertEquals("dev_a", channelOf(sent("1", listOf("dev_a"), 1), ME))
        assertEquals("", channelOf(sent("2", emptyList(), 1), ME))
        assertEquals("", channelOf(sent("3", listOf("dev_a", "dev_b"), 1), ME))
        assertEquals("dev_a", channelOf(item("4", "dev_a", listOf(ME), 1), ME))
        assertEquals("", channelOf(item("5", "dev_a", emptyList(), 1), ME))
        assertEquals("", channelOf(item("6", "dev_a", listOf(ME, "dev_b"), 1), ME))
        assertThrows(IllegalArgumentException::class.java) { recipientsOf("") }
        assertEquals(listOf("dev_a"), recipientsOf("dev_a"))
    }

    @Test
    fun receivedFromAnotherPersonGoesToHerConversation() {
        assertEquals("user:usr_bob", channelOf(item("1", "dev_bob", listOf(ME), 1, fromUser = BOB), ME))
    }

    @Test
    fun sentToAPersonOrToOneOfHerDevicesGoesToHerConversation() {
        val toBob = item("1", ME, listOf("dev_bob", "dev_tel"), 1, outgoing = true, toUser = BOB)
        assertEquals("user:usr_bob", channelOf(toBob, ME))
        assertEquals("user:usr_bob", channelOf(toBob.copy(toDevice = "dev_bob"), ME))
    }

    @Test
    fun aCopyFromOneOfMyDevicesGoesToThePerson() {
        val copy = item("1", "dev_tel", listOf("dev_bob", ME), 1, toUser = BOB)
        assertEquals("user:usr_bob", channelOf(copy, ME))
    }

    @Test
    fun betweenMyDevicesNothingChanges() {
        assertEquals("dev_tel", channelOf(item("1", "dev_tel", listOf(ME), 1), ME))
        assertEquals("", channelOf(item("2", "dev_tel", emptyList(), 1), ME))
        assertEquals("dev_tel", channelOf(item("3", ME, listOf("dev_tel"), 1, outgoing = true), ME))
    }

    @Test
    fun aChannelReadsBackAsATarget() {
        assertEquals(ChannelTarget.Mine(""), parseChannel(""))
        assertEquals(ChannelTarget.Mine("dev_tel"), parseChannel("dev_tel"))
        assertEquals(ChannelTarget.Person(BOB), parseChannel(userChannel(BOB)))
        assertEquals(ChannelTarget.Person(BOB), parseChannel("user:usr_bob/dev_bob"))
    }

    @Test
    fun anOldDeviceChannelOpensThePersonConversation() {
        assertEquals("user:usr_bob", conversationOf("user:usr_bob/dev_bob_pc"))
        assertEquals("user:usr_bob", conversationOf(userChannel(BOB)))
        assertEquals("dev_tel", conversationOf("dev_tel"))
    }

    private val fromPhone = item("1", "dev_bob_tel", emptyList(), 1, fromUser = BOB)
    private val fromPc = item("2", "dev_bob_pc", emptyList(), 1, fromUser = BOB)
    private val toAll = item("3", ME, listOf("dev_bob_tel"), 1, outgoing = true, toUser = BOB)
    private val toPc = item("4", ME, emptyList(), 1, outgoing = true, toUser = BOB, toDevice = "dev_bob_pc")

    @Test
    fun thePersonConversationShowsEverything() {
        val c = userChannel(BOB)
        assertEquals(4, listOf(fromPhone, fromPc, toAll, toPc).count { inChannel(it, c, ME) })
    }

    @Test
    fun anOldDeviceChannelShowsTheWholePersonThread() {
        assertEquals(4, listOf(fromPhone, fromPc, toAll, toPc).count { inChannel(it, "user:usr_bob/dev_bob_pc", ME) })
    }

    @Test
    fun anotherPersonStaysOut() {
        val carol = item("5", "dev_carol", emptyList(), 1, fromUser = CAROL)
        assertFalse(inChannel(carol, userChannel(BOB), ME))
        assertFalse(inChannel(carol, "", ME))
    }

    @Test
    fun aDeclaredKindIsKeptOtherwiseNeutral() {
        assertEquals(DeviceKind.PHONE, deviceKind("phone"))
        assertEquals(DeviceKind.TABLET, deviceKind("tablet"))
        assertEquals(DeviceKind.CLI, deviceKind("cli"))
        assertEquals(DeviceKind.UNKNOWN, deviceKind("unknown"))
        assertEquals(DeviceKind.UNKNOWN, deviceKind(null))
    }

    @Test
    fun firstLetterOfTheFirstName() {
        assertEquals("A", initial("Alice"))
        assertEquals("J", initial("Jean-Paul"))
        assertEquals("M", initial("Marie Claire Dupont"))
        assertEquals("É", initial("élise"))
        assertEquals("É", initial("E\u0301lise"))
        assertEquals("B", initial("  .bob"))
        assertEquals("\uD83D\uDE42", initial("\uD83D\uDE42 Zoé"))
        assertEquals("", initial(""))
        assertEquals("", initial("  - "))
    }

    @Test
    fun thePhotoOfAPersonOrMine() {
        val mine = byteArrayOf(1)
        val bob = byteArrayOf(2)
        val photos = ProfilePhotos(mine, mapOf("usr_bob" to bob))
        assertEquals(mine, photoOf(photos, "usr_me", "usr_me"))
        assertEquals(bob, photoOf(photos, "usr_bob", "usr_me"))
        assertNull(photoOf(photos, "usr_carol", "usr_me"))
        assertNull(photoOf(photos, null, "usr_me"))
        assertNull(photoOf(ProfilePhotos(null, emptyMap()), "usr_me", "usr_me"))
        assertEquals(bob, photoOf(photos, "usr_bob", null))
        assertEquals(bob, channelPhoto(photos, "user:usr_bob", "usr_me"))
        assertEquals(bob, channelPhoto(photos, "user:usr_bob/dev_x", "usr_me"))
        assertNull(channelPhoto(photos, "dev_tablet", "usr_me"))
    }

    @Test
    fun sameColorAsTheExtension() {
        assertEquals(0xFFC77A1C, avatarColor(""))
        assertEquals(0xFFC4534F, avatarColor("dev_a"))
        assertEquals(0xFF9058B0, avatarColor("dev_b"))
        assertEquals(0xFFBE4F75, avatarColor("dev_c"))
        assertEquals(0xFFA68A22, avatarColor("dev_tel"))
        assertEquals(0xFF5A7488, avatarColor("Téléphone"))
        assertEquals(0xFFC4534F, avatarColor("01J9ZK3Q4W5E6R7T8Y9U0I1O2P"))
    }

    @Test
    fun shareRecipientsByUsage() {
        val items = listOf(
            sent("1", listOf("dev_c"), 1),
            item("2", "dev_c", listOf(ME), 2),
            sent("3", listOf("dev_a"), 3),
            sent("4", listOf("dev_c"), 4),
            sent("5", emptyList(), 5),
            sent("6", emptyList(), 6),
            sent("7", listOf("dev_d"), 7),
        )
        val members = MEMBERS + member("dev_d", "Delta")
        assertEquals(listOf("Charlie", "Delta", "Alpha", "Bravo"), shareTargets(members, items, ME).map { it.name })
        assertEquals(listOf("Alpha", "Bravo", "Charlie"), shareTargets(MEMBERS, emptyList(), ME).map { it.name })
    }

    @Test
    fun shareMyDevicesThenPeopleWithoutCommandLineNorServices() {
        val mine = person("usr_me", "Alice", listOf(device(ME, "moi"), device("dev_c", "serveur", kind = "cli")))
        val all = listOf(
            mine,
            person(BOB, "Bob"),
            person(CAROL, "Carol"),
            person("usr_svc", "Notifier", service = true),
        )
        val items = listOf(
            item("1", "dev_carol", listOf(ME), 1, fromUser = CAROL),
            item("2", ME, listOf("dev_bob"), 2, outgoing = true, toUser = BOB, toDevice = "dev_bob"),
            item("3", ME, listOf("dev_carol"), 3, outgoing = true, toUser = CAROL),
        )
        val targets = shareTargets(MEMBERS, items, ME, all)
        assertEquals(listOf("Alpha", "Bravo", "Carol", "Bob"), targets.map { it.name })
        assertEquals(listOf("dev_a", "dev_b", "user:usr_carol", "user:usr_bob"), targets.map { it.channel })
        assertEquals(DeviceKind.PERSON, targets[2].kind)
    }

    @Test
    fun timeOfDayOrDate() {
        val utc = ZoneId.of("UTC")
        assertEquals("10:05", shortTime(at(5), now = at(30), zone = utc))
        val earlier = ZonedDateTime.of(2026, 10, 3, 9, 0, 0, 0, utc).toInstant().toEpochMilli()
        assertEquals("3 oct.", shortTime(earlier, now = at(30), zone = utc))
    }

    private val readItems = listOf(
        item("t1", "dev_tel", listOf(ME), 1),
        item("t2", "dev_tel", listOf(ME), 2),
        item("t3", ME, listOf("dev_tel"), 3, outgoing = true),
        item("b1", "dev_bob_tel", listOf(ME), 4, fromUser = BOB),
        item("b2", "dev_bob_pc", listOf(ME), 5, fromUser = BOB),
        item("c1", "dev_carol", listOf(ME), 6, fromUser = CAROL),
    )
    private val shown = listOf("t1", "t2", "t3", "b1", "b2", "c1", "joined:usr_dan")

    @Test
    fun openingAConversationClearsItsNotificationsOnly() {
        assertEquals(listOf("t1", "t2"), notificationsToClear(shown, readItems, "dev_tel", ME))
        assertEquals(listOf("c1"), notificationsToClear(shown, readItems, userChannel(CAROL), ME))
    }

    @Test
    fun aPersonClearsThoseOfAllHerDevices() {
        assertEquals(listOf("b1", "b2"), notificationsToClear(shown, readItems, userChannel(BOB), ME))
    }

    @Test
    fun aClosedNotificationOrOneWithoutItemIsLeftAlone() {
        assertEquals(listOf("t2"), notificationsToClear(listOf("t2", "joined:usr_dan"), readItems, "dev_tel", ME))
        assertEquals(emptyList<String>(), notificationsToClear(emptyList(), readItems, "dev_tel", ME))
    }

    @Test
    fun aReadFromAnotherDeviceClearsUpToItsInstantOnly() {
        assertEquals(listOf("b1"), notificationsToClear(shown, readItems, userChannel(BOB), ME, until = at(4)))
        assertEquals(emptyList<String>(), notificationsToClear(shown, readItems, userChannel(BOB), ME, until = at(3)))
    }

    @Test
    fun readUpToTheLastReceivedItemOfTheConversation() {
        val items = readItems +
            item("b3", ME, listOf("dev_bob_tel"), 8, outgoing = true, toUser = BOB) +
            item("b4", "dev_tel", listOf("dev_bob_tel", ME), 9, toUser = BOB)
        assertEquals(at(5), readUntil(items, userChannel(BOB), ME))
        assertEquals(at(6), readUntil(items, userChannel(CAROL), ME))
        assertNull(readUntil(items, userChannel("usr_dan"), ME))
        assertEquals(at(2), readUntil(items, "dev_tel", ME))
    }

    private val myDevices = listOf(member(ME, "Moi"), member("dev_tel", "Téléphone"), member("dev_pc", "PC du bureau"), member("dev_cli", "serveur"))
    private val mine = person(
        "usr_me",
        "Alice",
        listOf(device(ME, "Moi", kind = "tablet"), device("dev_tel", "Téléphone", kind = "phone"), device("dev_pc", "PC du bureau", kind = "desktop"), device("dev_cli", "serveur", kind = "cli")),
    )
    private val everyone = listOf(
        mine,
        person(BOB, "Bob"),
        person(CAROL, "Carol"),
        person("usr_dan", "Dan"),
        person("usr_codes", "Codes Gmail", service = true),
        person("usr_bilan", "Bilan", service = true),
    )

    @Test
    fun theBandHoldsMyDevicesWithoutCommandLineAndTheServicesByActivity() {
        val items = listOf(
            item("1", "dev_pc", listOf(ME), 5),
            item("2", "dev_codes", listOf(ME), 7, fromUser = "usr_codes"),
            item("3", "dev_cli", listOf(ME), 9),
        )
        val list = band(myDevices, items, ME, everyone, emptyMap())
        assertEquals(listOf("Codes Gmail", "PC du bureau", "Téléphone", "Bilan"), list.map { it.name })
        assertEquals(listOf("user:usr_codes", "dev_pc", "dev_tel", "user:usr_bilan"), list.map { it.channel })
        assertEquals(listOf(DeviceKind.SERVICE, DeviceKind.DESKTOP, DeviceKind.PHONE, DeviceKind.SERVICE), list.map { it.kind })
        assertEquals(avatarColor("usr_codes"), list[0].color)
        assertEquals(avatarColor("dev_pc"), list[1].color)
    }

    @Test
    fun withoutActivityMyDevicesComeBeforeTheServicesThenByName() {
        val list = band(myDevices, emptyList(), ME, everyone, emptyMap())
        assertEquals(listOf("PC du bureau", "Téléphone", "Bilan", "Codes Gmail"), list.map { it.name })
    }

    @Test
    fun eachBandEntryCountsItsUnreadSinceItsLastOpening() {
        val items = listOf(
            item("1", "dev_pc", listOf(ME), 2),
            item("2", "dev_pc", listOf(ME), 4),
            item("3", "dev_pc", listOf(ME), 5),
            sent("4", listOf("dev_pc"), 6),
            item("5", "dev_codes", listOf(ME), 7, fromUser = "usr_codes"),
            item("6", "dev_codes", listOf(ME), 8, fromUser = "usr_codes"),
        )
        val list = band(myDevices, items, ME, everyone, mapOf("dev_pc" to at(3)))
        assertEquals(mapOf("Codes Gmail" to 2, "PC du bureau" to 2, "Téléphone" to 0, "Bilan" to 0), list.associate { it.name to it.unread })
    }

    @Test
    fun anOldItemSentToAllCountsNowhere() {
        val toAll = item("tous", "dev_tel", emptyList(), 9)
        val list = band(myDevices, listOf(toAll), ME, everyone, emptyMap())
        assertEquals(listOf(0L, 0L), list.filter { it.kind != DeviceKind.SERVICE }.map { it.lastAt })
        assertEquals(0, list.sumOf { it.unread })
    }

    @Test
    fun oneRowPerPersonMostRecentFirstWithoutMeNorTheServices() {
        val items = listOf(
            item("1", "dev_bob_tel", listOf(ME), 1, fromUser = BOB),
            item("2", ME, listOf("dev_dan"), 2, outgoing = true, toUser = "usr_dan"),
            item("3", ME, listOf("dev_bob_pc"), 3, outgoing = true, toUser = BOB, toDevice = "dev_bob_pc"),
            item("4", "dev_codes", listOf(ME), 4, fromUser = "usr_codes"),
        )
        val rows = personRows(everyone, items, ME, emptyMap())
        assertEquals(listOf("Bob", "Dan", "Carol"), rows.map { it.name })
        assertEquals(listOf("user:usr_bob", "user:usr_dan", "user:usr_carol"), rows.map { it.channel })
        assertEquals(listOf("3", "2", null), rows.map { it.last?.msgId })
        assertEquals(avatarColor(BOB), rows[0].color)
    }

    @Test
    fun aPersonIsOnlineWhenOneOfHerReachableDevicesIs() {
        assertFalse(personOnline(person(BOB, "Bob")))
        assertFalse(personOnline(person(BOB, "Bob", listOf(device("dev_bob_tel", "Tel")))))
        assertTrue(personOnline(person(BOB, "Bob", listOf(device("dev_bob_tel", "Tel"), device("dev_bob_pc", "PC", online = true)))))
        assertFalse(personOnline(person(BOB, "Bob", listOf(device("dev_bob_pc", "PC", reachable = false, online = true)))))
        val people = listOf(person(BOB, "Bob", listOf(device("dev_bob_pc", "PC", online = true))), person(CAROL, "Carol"))
        assertEquals(listOf(true, false), personRows(people, emptyList(), ME, emptyMap()).map { it.online })
    }

    @Test
    fun aConversationSaysOnlineOnlyOnceThePresenceIsKnown() {
        val people = listOf(
            person(BOB, "Bob", listOf(device("dev_bob_pc", "PC", online = true))),
            person(CAROL, "Carol", listOf(device("dev_carol", "Tel"))),
            person("usr_codes", "Codes Gmail", listOf(device("dev_codes", "Codes", online = true)), service = true),
        )
        val presence = mapOf("dev_pc" to true, "dev_tel" to false)
        assertNull(channelOnline(userChannel(BOB), people, null))
        assertNull(channelOnline("dev_pc", people, null))
        assertEquals(true, channelOnline(userChannel(BOB), people, presence))
        assertEquals(false, channelOnline(userChannel(CAROL), people, presence))
        assertNull(channelOnline(userChannel("usr_codes"), people, presence))
        assertNull(channelOnline(userChannel("usr_unknown"), people, presence))
        assertEquals(true, channelOnline("dev_pc", people, presence))
        assertEquals(false, channelOnline("dev_tel", people, presence))
        assertNull(channelOnline("dev_gone", people, presence))
        assertEquals("en ligne", presenceLabel(true))
        assertEquals("hors ligne", presenceLabel(false))
    }

    @Test
    fun aPersonCountsOnlyWhatSheSentSinceTheLastOpening() {
        val items = listOf(
            item("1", "dev_bob_tel", listOf(ME), 1, fromUser = BOB),
            item("2", "dev_bob_pc", listOf(ME), 3, fromUser = BOB),
            item("3", "dev_bob_tel", listOf(ME), 4, fromUser = BOB),
            item("4", ME, listOf("dev_bob_tel"), 5, outgoing = true, toUser = BOB),
            item("5", "dev_tel", listOf("dev_bob_tel", ME), 6, toUser = BOB),
        )
        assertEquals(3, personRows(everyone, items, ME, emptyMap()).first { it.name == "Bob" }.unread)
        assertEquals(2, personRows(everyone, items, ME, mapOf(BOB to at(2))).first { it.name == "Bob" }.unread)
        assertEquals(0, personRows(everyone, items, ME, mapOf(BOB to at(4))).first { it.name == "Bob" }.unread)
    }

    @Test
    fun aDeviceIsOpenedUnderItsIdAPersonUnderHers() {
        assertEquals("dev_pc", openedKey("dev_pc"))
        assertEquals(BOB, openedKey(userChannel(BOB)))
        assertEquals(BOB, openedKey("user:usr_bob/dev_bob_pc"))
    }

    @Test
    fun theCounterStopsAtNinetyNine() {
        assertEquals("1", countLabel(1))
        assertEquals("99", countLabel(99))
        assertEquals("99+", countLabel(100))
        assertEquals("99+", countLabel(4_000))
    }

    private fun file(name: String, mime: String, durationMs: UInt? = null) =
        FileItem(blobId = "blob_$name", name = name, mime = mime, size = 1_000u, savedUri = null, durationMs = durationMs)

    @Test
    fun theLastMessageOnOneLineMineAfterVous() {
        val received = item("a", "dev_bob_tel", listOf(ME), 1, body = "On se retrouve\nà 19 h ?", fromUser = BOB)
        assertEquals(LastLine(Attachment.NONE, "On se retrouve à 19 h ?"), lastLine(received))
        assertEquals("Vous : Merci", lastLine(item("b", ME, listOf("dev_bob_tel"), 1, outgoing = true, body = "Merci", toUser = BOB)).text)
        assertEquals("Vous : Merci", lastLine(item("c", "dev_tel", listOf("dev_bob_tel", ME), 1, body = "Merci", toUser = BOB)).text)
    }

    @Test
    fun anAttachmentSaysItsTypeInAFewWords() {
        fun post(vararg files: FileItem, body: String = "") = item("p", "dev_bob_tel", listOf(ME), 1, body = body, fromUser = BOB, files = files.toList())
        val photo = file("IMG_1.jpg", "image/jpeg")
        val video = file("VID_1.mp4", "video/mp4", durationMs = 42_000u)
        val pdf = file("Devis cuisine.pdf", "application/pdf")
        assertEquals(LastLine(Attachment.PHOTO, "Photo"), lastLine(post(photo)))
        assertEquals(LastLine(Attachment.PHOTO, "5 photos"), lastLine(post(photo, photo, photo, photo, photo)))
        assertEquals(LastLine(Attachment.VIDEO, "Vidéo · 0:42"), lastLine(post(video)))
        assertEquals(LastLine(Attachment.VIDEO, "Vidéo"), lastLine(post(file("v.mp4", "video/mp4"))))
        assertEquals(LastLine(Attachment.VIDEO, "2 vidéos"), lastLine(post(video, video)))
        assertEquals(LastLine(Attachment.PHOTO, "2 photos et vidéos"), lastLine(post(photo, video)))
        assertEquals(LastLine(Attachment.DOCUMENT, "Devis cuisine.pdf"), lastLine(post(pdf)))
        assertEquals(LastLine(Attachment.DOCUMENT, "2 fichiers"), lastLine(post(photo, pdf)))
        assertEquals(LastLine(Attachment.PHOTO, "Les photos de dimanche"), lastLine(post(photo, photo, body = "Les photos de dimanche")))
    }

    @Test
    fun aPostNotificationSaysItsTextOrWhatItCarries() {
        fun post(vararg files: FileItem, body: String = "") = item("p", "dev_bob_tel", listOf(ME), 1, body = body, fromUser = BOB, files = files.toList())
        val photo = file("IMG_1.jpg", "image/jpeg")
        val pdf = file("Devis cuisine.pdf", "application/pdf")
        assertEquals("Les photos de dimanche", postSummary(post(photo, photo, body = "  Les photos\nde dimanche ")))
        assertEquals("Photo", postSummary(post(photo)))
        assertEquals("2 photos", postSummary(post(photo, photo)))
        assertEquals("3 fichiers", postSummary(post(photo, pdf, pdf)))
        assertEquals("Devis cuisine.pdf", postSummary(post(pdf)))
    }

    @Test
    fun aSingleFileMessageIsDescribedTheSameWay() {
        val single = item("f", "dev_bob_tel", listOf(ME), 1, body = "Devis cuisine.pdf", fromUser = BOB)
            .copy(file = file("Devis cuisine.pdf", "application/pdf"))
        assertEquals(LastLine(Attachment.DOCUMENT, "Devis cuisine.pdf"), lastLine(single))
        val photo = single.copy(body = "IMG_1.jpg", file = file("IMG_1.jpg", "image/jpeg"), outgoing = true, fromUser = null, toUser = BOB)
        assertEquals(LastLine(Attachment.PHOTO, "Vous : Photo"), lastLine(photo))
    }

    @Test
    fun durations() {
        assertEquals("0:42", duration(42_000))
        assertEquals("12:05", duration(725_000))
        assertEquals("1:02:05", duration(3_725_000))
    }

    @Test
    fun theDateIsTheHourTodayHierTheWeekdayThenDayAndMonth() {
        val utc = ZoneId.of("UTC")
        val now = at(30)
        fun daysBefore(n: Long) = ZonedDateTime.of(2026, 10, 15, 9, 0, 0, 0, utc).minusDays(n).toInstant().toEpochMilli()
        assertEquals("10:05", listDate(at(5), now, utc))
        assertEquals("Hier", listDate(daysBefore(1), now, utc))
        assertEquals("lun.", listDate(daysBefore(3), now, utc))
        assertEquals("ven.", listDate(daysBefore(6), now, utc))
        assertEquals("08/10", listDate(daysBefore(7), now, utc))
        assertEquals("03/11", listDate(ZonedDateTime.of(2025, 11, 3, 9, 0, 0, 0, utc).toInstant().toEpochMilli(), now, utc))
    }

    @Test
    fun theThreadShowsOneLabelAboveEachDay() {
        val utc = ZoneId.of("UTC")
        val now = at(30)
        fun day(y: Int, m: Int, d: Int) = ZonedDateTime.of(y, m, d, 9, 0, 0, 0, utc).toInstant().toEpochMilli()
        assertEquals("Aujourd'hui", dayLabel(at(5), now, utc))
        assertEquals("Hier", dayLabel(day(2026, 10, 14), now, utc))
        assertEquals("Lundi 12 octobre", dayLabel(day(2026, 10, 12), now, utc))
        assertEquals("Lundi 3 novembre 2025", dayLabel(day(2025, 11, 3), now, utc))
        val newestFirst = listOf(at(20), at(10), day(2026, 10, 14), day(2026, 10, 12) + 60_000, day(2026, 10, 12))
        assertEquals(mapOf(1 to "Aujourd'hui", 2 to "Hier", 4 to "Lundi 12 octobre"), dayBreaks(newestFirst, now, utc))
        assertEquals(emptyMap<Int, String>(), dayBreaks(emptyList(), now, utc))
    }

    private companion object {
        const val ME = "dev_me"
        const val BOB = "usr_bob"
        const val CAROL = "usr_carol"
        val MEMBERS = listOf("dev_me" to "Moi", "dev_a" to "Alpha", "dev_b" to "Bravo", "dev_c" to "Charlie")
            .map { (id, name) -> Member(id, name, "", "", 1u, id == ME) }
    }
}
