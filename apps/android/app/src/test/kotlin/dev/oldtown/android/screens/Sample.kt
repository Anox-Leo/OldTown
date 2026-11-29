package dev.oldtown.android.screens

import dev.oldtown.android.relay.Connection
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.ui.PendingFile
import dev.oldtown.android.ui.userChannel
import dev.oldtown.core.ContentKind
import dev.oldtown.core.DeviceState
import dev.oldtown.core.FileItem
import dev.oldtown.core.Group
import dev.oldtown.core.Member
import dev.oldtown.core.PersonDevice
import dev.oldtown.core.PersonItem
import dev.oldtown.core.Received

object Sample {
    const val ALICE = "u-alice"
    const val BOB = "u-bob"
    const val CAROLE = "u-carole"
    const val CODES = "u-codes"
    const val PHONE = "d-alice-phone"
    const val LAPTOP = "d-alice-laptop"
    const val DESKTOP = "d-alice-desktop"
    const val TERMINAL = "d-alice-cli"
    const val TABLET = "d-alice-tablet"
    const val DAVID = "u-david"
    const val EMMA = "u-emma"
    const val BILAN = "u-bilan"
    const val BOB_PHONE = "d-bob-phone"
    const val BOB_LAPTOP = "d-bob-laptop"

    private val now = System.currentTimeMillis()

    private fun ago(minutes: Long) = now - minutes * 60_000

    private fun device(id: String, name: String, kind: String?, default: Boolean = false, online: Boolean = false, reachable: Boolean = true) =
        PersonDevice(deviceId = id, name = name, kind = kind, reachable = reachable, default = default, upToDate = true, online = online)

    private fun member(id: String, name: String) =
        Member(deviceId = id, name = name, signFingerprint = "", exchangeFingerprint = "", addedEpoch = 1u, isSelf = id == PHONE)

    private fun text(
        id: String,
        minutesAgo: Long,
        body: String,
        from: String,
        fromName: String,
        outgoing: Boolean = false,
        to: List<String> = emptyList(),
        fromUser: String? = null,
        toUser: String? = null,
        kind: ContentKind = ContentKind.TEXT,
        file: FileItem? = null,
        files: List<FileItem> = emptyList(),
    ) = Received(
        msgId = id,
        fromId = from,
        fromName = fromName,
        createdAtMs = ago(minutesAgo),
        kind = kind,
        body = body,
        file = file,
        to = to,
        outgoing = outgoing,
        pending = false,
        fromUser = fromUser,
        toUser = toUser,
        toDevice = null,
        files = files,
    )

    private fun photo(n: Int) =
        FileItem(blobId = "blob-p$n", name = "IMG_20$n.jpg", mime = "image/jpeg", size = 2_400_000u, savedUri = null)

    private fun person(id: String, name: String, service: Boolean = false) = PersonItem(
        userId = id,
        name = name,
        isAdmin = false,
        isService = service,
        muted = false,
        devices = listOf(device("d-$id", if (service) "relais" else "Téléphone", if (service) null else "phone", default = true)),
    )

    val people = listOf(
        PersonItem(
            userId = ALICE,
            name = "Alice",
            isAdmin = false,
            isService = false,
            muted = false,
            devices = listOf(
                device(PHONE, "Téléphone", "phone", default = true, online = true),
                device(LAPTOP, "Portable", "laptop", online = true),
                device(DESKTOP, "Bureau", "desktop"),
                device(TABLET, "Tablette", "tablet"),
                device(TERMINAL, "Terminal", "cli", reachable = false),
            ),
        ),
        PersonItem(
            userId = BOB,
            name = "Bob Martin",
            isAdmin = false,
            isService = false,
            muted = false,
            devices = listOf(
                device(BOB_PHONE, "Téléphone de Bob", "phone", default = true, online = true),
                device(BOB_LAPTOP, "Ordi de Bob", "laptop"),
            ),
        ),
        PersonItem(
            userId = CAROLE,
            name = "Carole",
            isAdmin = false,
            isService = false,
            muted = false,
            devices = listOf(device("d-carole-phone", "Téléphone", "phone", default = true)),
        ),
        PersonItem(
            userId = CODES,
            name = "Codes",
            isAdmin = false,
            isService = true,
            muted = false,
            devices = listOf(device("d-codes", "relais", null)),
        ),
        person(DAVID, "David"),
        person(EMMA, "Emma"),
        person(BILAN, "Bilan", service = true),
    )

    val history = listOf(
        text("p1", 6, "", BOB_PHONE, "Téléphone de Bob", fromUser = BOB, to = listOf(PHONE), files = (1..5).map(::photo)),
        text("m3", 20, "Penser à sauvegarder les photos", DESKTOP, "Bureau", to = listOf(PHONE)),
        text("c3", 25, "Code de connexion : 771 204", "d-codes", "relais", fromUser = CODES, to = listOf(PHONE)),
        text("c2", 70, "Code de connexion : 120 553", "d-codes", "relais", fromUser = CODES, to = listOf(PHONE)),
        text(
            "d1",
            1_500,
            "Devis cuisine.pdf",
            "d-$DAVID",
            "Téléphone",
            fromUser = DAVID,
            to = listOf(PHONE),
            file = FileItem(blobId = "blob-d", name = "Devis cuisine.pdf", mime = "application/pdf", size = 310_000u, savedUri = null),
        ),
        text("e1", 3_000, "Bonne soirée, à demain !", "d-$EMMA", "Téléphone", fromUser = EMMA, to = listOf(PHONE)),
        text("s1", 4_400, "Bilan de la nuit : tout va bien", "d-$BILAN", "relais", fromUser = BILAN, to = listOf(PHONE)),
        text("b5", 3, "Tu passes à quelle heure demain ?", BOB_PHONE, "Téléphone de Bob", fromUser = BOB, to = listOf(PHONE)),
        text("b4", 9, "Parfait, merci !", PHONE, "Téléphone", outgoing = true, toUser = BOB, to = listOf(BOB_PHONE)),
        text(
            "b3",
            12,
            "https://example.org/recette-tarte-aux-pommes",
            BOB_LAPTOP,
            "Ordi de Bob",
            fromUser = BOB,
            to = listOf(PHONE),
            kind = ContentKind.LINK,
        ),
        text(
            "b2",
            30,
            "",
            BOB_PHONE,
            "Téléphone de Bob",
            fromUser = BOB,
            to = listOf(PHONE),
            file = FileItem(blobId = "blob-1", name = "photos-vacances.zip", mime = "application/zip", size = 4_200_000u, savedUri = null),
        ),
        text("b1", 45, "Salut Alice, je t'envoie les photos du week-end.", BOB_PHONE, "Téléphone de Bob", fromUser = BOB, to = listOf(PHONE)),
        text("c1", 120, "Code de connexion : 482 913", "d-codes", "relais", fromUser = CODES, to = listOf(PHONE)),
        text("m2", 60, "Liste de courses : pain, œufs, café", LAPTOP, "Portable", to = listOf(PHONE)),
        text("m1", 200, "https://example.org/billets", PHONE, "Téléphone", outgoing = true, to = listOf(LAPTOP), kind = ContentKind.LINK),
        text("k1", 300, "Carole a rejoint OldTown", "d-carole-phone", "Téléphone", fromUser = CAROLE, to = listOf(PHONE)),
    )

    val hub = HubState(
        device = DeviceState(deviceId = PHONE, name = "Téléphone", serverUrl = "https://relais.example:8443"),
        connection = Connection.Connected(0u),
        group = Group(
            epoch = 3u,
            keyFingerprint = "",
            rosterVersion = 7u,
            members = listOf(
                member(PHONE, "Téléphone"),
                member(LAPTOP, "Portable"),
                member(DESKTOP, "Bureau"),
                member(TERMINAL, "Terminal"),
                member(TABLET, "Tablette"),
            ),
        ),
        history = history,
        loaded = true,
        people = people,
        opened = mapOf(BOB to ago(10), CAROLE to ago(400), EMMA to ago(0), LAPTOP to ago(0), BILAN to ago(0)),
    )

    val admin = hub.copy(people = people.map { if (it.userId == ALICE) it.copy(isAdmin = true) else it })

    val allRead = hub.copy(opened = (listOf(BOB, CAROLE, CODES, DAVID, EMMA, BILAN, LAPTOP, DESKTOP)).associateWith { now })

    val sending = allRead.copy(
        transfers = listOf(
            Transfer("t1", "IMG_2041.jpg", upload = true, done = 640, total = 1_000, channel = userChannel(BOB)),
        ),
    )

    val bobChannel = userChannel(BOB)

    val attachments = listOf(
        PendingFile("content://media/external/images/1", "IMG_2041.jpg", "image/jpeg", 2_400_000),
        PendingFile("content://media/external/images/2", "IMG_2042.jpg", "image/jpeg", 2_100_000),
        PendingFile("content://media/external/video/3", "VID_2043.mp4", "video/mp4", 18_000_000, durationMs = 42_000),
        PendingFile("content://documents/4", "Devis cuisine.pdf", "application/pdf", 184_000),
    )
}
