package dev.oldtown.android.screens

import android.content.Intent
import dev.oldtown.android.relay.Connection
import dev.oldtown.android.relay.DirectoryAlert
import dev.oldtown.android.relay.Failure
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.PairingFailure
import dev.oldtown.android.relay.Transfer
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.PendingFile
import dev.oldtown.android.ui.userChannel
import dev.oldtown.core.ContentKind
import dev.oldtown.core.DeviceState
import dev.oldtown.core.FileItem
import dev.oldtown.core.Group
import dev.oldtown.core.Member
import dev.oldtown.core.PersonDevice
import dev.oldtown.core.PersonItem
import dev.oldtown.core.Quote
import dev.oldtown.core.Received
import dev.oldtown.core.AdminDeviceItem
import dev.oldtown.core.AdminUserItem
import dev.oldtown.core.UpdateOffer
import dev.oldtown.android.update.Release
import dev.oldtown.android.update.Updating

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

    private val thumb = ByteArray(1)

    private fun shot(n: Int, saved: Boolean, withThumb: Boolean = true) = FileItem(
        blobId = "blob-s$n",
        name = "IMG_30$n.jpg",
        mime = "image/jpeg",
        size = 2_100_000u,
        savedUri = if (saved) "content://media/external/images/media/$n" else null,
        thumb = if (withThumb) thumb else null,
    )

    private fun david(id: String, minutesAgo: Long, body: String, files: List<FileItem>, outgoing: Boolean = false) =
        if (outgoing) {
            text(id, minutesAgo, body, PHONE, "Téléphone", outgoing = true, toUser = DAVID, to = listOf("d-$DAVID"), files = files)
        } else {
            text(id, minutesAgo, body, "d-$DAVID", "Téléphone", fromUser = DAVID, to = listOf(PHONE), files = files)
        }

    val davidChannel = userChannel(DAVID)

    val mosaics = hub.copy(
        history = listOf(
            david("dm3", 5, "", listOf(shot(1, true), FileItem("blob-v1", "VID_301.mp4", "video/mp4", 9_000_000u, null, thumb, 75_000u)), outgoing = true),
            david("dm2", 40, "Les photos du chantier", (1..7).map { shot(10 + it, saved = false, withThumb = it <= 4) }),
            david("dm1", 90, "Les voilà !", (4..6).map { shot(it, saved = true) }),
        ),
    )

    private val longText = "On se retrouve samedi matin devant la gare, vers 8 h, avec les vélos et de quoi pique-niquer. " +
        "S'il pleut, on reporte à dimanche."

    val quotes = hub.copy(
        history = listOf(
            david("q6", 2, "Oui", emptyList(), outgoing = true).copy(reply = Quote("q1", "d-$DAVID", longText)),
            david("q5", 4, "Celle-ci est ma préférée", listOf(shot(31, saved = true)), outgoing = true)
                .copy(reply = Quote("q2", "d-$DAVID", "3 photos")),
            david("q4", 6, "Je ne vois plus de quoi tu parles.", emptyList()).copy(reply = Quote("parti", PHONE, "")),
            david("q3", 8, "Merci, elles sont très réussies !", emptyList(), outgoing = true).copy(reply = Quote("q2", "d-$DAVID", "3 photos")),
            david("q2", 10, "", (1..3).map { shot(40 + it, saved = true) }),
            david("q1", 12, longText, emptyList()),
        ),
    )

    val downloading = mosaics.copy(
        transfers = listOf(
            Transfer("dm2/blob-s11", "IMG_3011.jpg", upload = false, done = 840_000, total = 2_100_000, msgId = "dm2", blobIds = listOf("blob-s11")),
            Transfer("dm2/blob-s12", "IMG_3012.jpg", upload = false, done = 0, total = 2_100_000, msgId = "dm2", blobIds = listOf("blob-s12")),
        ),
    )

    val documents = hub.copy(
        history = listOf(
            david("df4", 3_100, "", listOf(FileItem("blob-x", "Notice du four.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 1_200_000u, null))),
            david("df3", 30, "", listOf(FileItem("blob-z", "Factures-2026.zip", "application/zip", 13_000_000u, null))),
            david(
                "df2",
                60,
                "Voilà le devis, dis-moi ce que tu en penses.",
                listOf(FileItem("blob-pdf", "Devis cuisine.pdf", "application/pdf", 188_000u, null, thumb)),
            ),
            david("df1", 120, "", listOf(FileItem("blob-v2", "VID_302.mp4", "video/mp4", 18_000_000u, "content://media/external/video/media/2", thumb, 42_000u))),
        ),
    )

    val expired = hub.copy(
        history = listOf(
            david("dx3", 10, "Et la dernière", listOf(shot(21, saved = false))),
            david("dx2", 3_000, "Les photos du chantier", listOf(shot(22, saved = false), shot(23, saved = true), shot(24, saved = false))),
            david(
                "dx1",
                3_200,
                "",
                listOf(
                    FileItem("blob-vx", "VID_303.mp4", "video/mp4", 9_000_000u, null, thumb, 75_000u),
                    FileItem("blob-pdfx", "Devis cuisine.pdf", "application/pdf", 188_000u, null, thumb),
                ),
            ),
        ),
    )

    val presence = mapOf(LAPTOP to true, DESKTOP to false, TABLET to false)

    val newcomer = hub.copy(people = people + person("u-fanny", "Fanny"))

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

    val outage = allRead.copy(
        connection = Connection.Reconnecting("connexion à wss://relais.example:8443 : délai dépassé", 9),
        offlineSince = ago(3),
    )

    val shortOutage = outage.copy(offlineSince = now - 20_000)

    val outageAdmin = outage.copy(people = admin.people)

    val revoked = allRead.copy(connection = Connection.AuthFailed(ErrorKind.DEVICE_REVOKED, "appareil inconnu ou révoqué"))

    val userRevoked = allRead.copy(connection = Connection.AuthFailed(ErrorKind.USER_REVOKED, "personne révoquée"))

    val lost = allRead.copy(lostItems = 2)

    val adminTrouble = admin.copy(
        lostItems = 1,
        storageError = "historique est corrompu : fin de fichier inattendue",
        alerts = listOf(DirectoryAlert.Rejected(CAROLE, "certificat refusé : signature invalide"), DirectoryAlert.KeysChanged(BOB)),
    )

    val pairingFailed = hub.copy(
        group = null,
        pairingFailure = PairingFailure.Join(Failure(ErrorKind.PAIRING_FAILED, "roster refusé : époque inconnue")),
    )

    val fileErrors = documents.copy(
        history = listOf(david("dp1", 1, "Je te réponds dès que la connexion revient.", emptyList(), outgoing = true).copy(pending = true)) +
            documents.history,
        transfers = listOf(
            Transfer(
                "post:1",
                "3 photos",
                upload = true,
                done = 400,
                total = 1_000,
                error = Failure(ErrorKind.INTERRUPTED, "transfert : relais injoignable : connexion refusée"),
                channel = davidChannel,
                text = "Les photos de samedi",
            ),
            Transfer("post:2", "IMG_2050.jpg", upload = true, done = 0, total = 1_000, error = Failure(ErrorKind.OFFLINE), channel = davidChannel),
            Transfer(
                "df3/blob-z",
                "Factures-2026.zip",
                upload = false,
                done = 0,
                total = 13_000_000,
                error = Failure(ErrorKind.FILE_CORRUPT, "transfert : morceau 3 altéré"),
                msgId = "df3",
                blobIds = listOf("blob-z"),
            ),
            Transfer(
                "df2/blob-pdf",
                "Devis cuisine.pdf",
                upload = false,
                done = 0,
                total = 188_000,
                error = Failure(ErrorKind.FILE_EXPIRED, "fichier expiré : il n'est plus sur le relais"),
                msgId = "df2",
                blobIds = listOf("blob-pdf"),
            ),
        ),
    )

    val fileErrorsAdmin = fileErrors.copy(people = admin.people)

    val updateOffer = UpdateOffer(version = "1.3.0", versionCode = 10300u, sha256 = ByteArray(32))

    val updateReady = hub.copy(update = updateOffer)

    val updateProgress = updateReady.copy(updating = Updating.Downloading(42))

    val updateConfirm = updateReady.copy(updating = Updating.Confirm(Intent()))

    val updateFailed = admin.copy(
        update = updateOffer,
        updating = Updating.Failed("téléchargement : réponse HTTP 404"),
    )

    val latestRelease = Release("1.3.0", ByteArray(32))

    private fun androidDevice(id: String, name: String, build: UInt?, minutesAgo: Long?, online: Boolean = false) = AdminDeviceItem(
        deviceId = id,
        name = name,
        kind = "phone",
        reachable = true,
        default = true,
        upToDate = true,
        online = online,
        lastSeenAtMs = minutesAgo?.let { ago(it) },
        appBuild = build,
        updatable = build != null,
    )

    private fun adminUser(id: String, name: String, devices: List<AdminDeviceItem>, links: List<String> = emptyList(), role: String = "member") =
        AdminUserItem(userId = id, name = name, role = role, state = "active", devices = devices, links = links, muted = emptyList())

    val updateUsers = listOf(
        adminUser(ALICE, "Alice", listOf(androidDevice(PHONE, "Téléphone", 10300u, null, online = true)), links = listOf(BOB, CAROLE, EMMA), role = "admin"),
        adminUser(BOB, "Bob Martin", listOf(androidDevice(BOB_PHONE, "Téléphone de Bob", 10300u, 12))),
        adminUser(CAROLE, "Carole", listOf(androidDevice("d-carole-phone", "Pixel", 10200u, 3 * 24 * 60))),
        adminUser(DAVID, "David", listOf(androidDevice("d-david-phone", "Téléphone", 10200u, 90))),
        adminUser(EMMA, "Emma", listOf(androidDevice("d-emma-phone", "Galaxy", null, 5))),
    )
}
