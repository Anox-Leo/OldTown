package dev.oldtown.android.ui

import dev.oldtown.core.OtException
import dev.oldtown.core.ErrorKind as CoreKind

enum class ErrorKind(val wire: String, val core: Boolean = false) {
    OFFLINE("offline", true),
    DEVICE_REVOKED("device_revoked", true),
    USER_REVOKED("user_revoked", true),
    NOT_PAIRED("not_paired", true),
    UNKNOWN_PERSON("unknown_person", true),
    RECIPIENT_OUTDATED("recipient_outdated", true),
    NOT_LINKED("not_linked", true),
    QUOTA("quota", true),
    TOO_LARGE("too_large", true),
    CODE_EXPIRED("code_expired", true),
    NAME_TAKEN("name_taken", true),
    BAD_CODE("bad_code", true),
    ALREADY_MEMBER("already_member", true),
    BUSY("busy", true),
    FILE_EXPIRED("file_expired", true),
    INTERRUPTED("interrupted", true),
    FILE_CORRUPT("file_corrupt", true),
    FILE_UNREADABLE("file_unreadable", true),
    SAVE_FAILED("save_failed", true),
    STORAGE("storage", true),
    INVITE_FAILED("invite_failed", true),
    PAIRING_FAILED("pairing_failed", true),
    DIRECTORY_ALERT("directory_alert", true),
    UPDATE_REQUIRED("update_required", true),
    BAD_URL("bad_url", true),
    INTERNAL("internal", true),
    UNAVAILABLE("unavailable"),
    KEYS_LOST("keys_lost"),
    RELAY_ACCESS("relay_access"),
    NOTIFICATIONS_OFF("notifications_off"),
    BATTERY_RESTRICTED("battery_restricted"),
    CAMERA_DENIED("camera_denied"),
    WRONG_QR("wrong_qr"),
    NOT_OLDTOWN_QR("not_oldtown_qr"),
    ALREADY_USING("already_using"),
    LOST_ITEMS("lost_items"),
    NO_APP("no_app"),
    COPY_FAILED("copy_failed"),
    NOTHING_TO_SEND("nothing_to_send"),
    SHARED_UNREADABLE("shared_unreadable"),
    IMAGE_REFUSED("image_refused"),
    NO_CODE("no_code"),
    NO_FIELD("no_field"),
    PAGE_FORBIDDEN("page_forbidden"),
    ;

    companion object {
        fun fromWire(wire: String): ErrorKind? = entries.firstOrNull { it.wire == wire }
    }
}

enum class ErrorClass(val wire: String) { PASSING("passing"), RETRY("retry"), GESTURE("gesture"), SILENT("silent") }

enum class ErrorDisplay(val wire: String) { NONE("none"), BANNER("banner"), ON_OBJECT("on_object"), BRIEF("brief") }

enum class ErrorAction(val wire: String, val label: String) {
    RETRY("retry", "Réessayer"),
    CANCEL("cancel", "Annuler"),
    DOWNLOAD("download", "Télécharger"),
    REINSTALL("reinstall", "Le réinstaller"),
    RESTART("restart", "Recommencer"),
    OPEN_APP("open_app", "Ouvrir OldTown"),
    NOTIFICATION_SETTINGS("notification_settings", "Activer"),
    BATTERY_SETTINGS("battery_settings", "Autoriser"),
    CAMERA_SETTINGS("camera_settings", "Ouvrir les réglages"),
    TYPE_CODE("type_code", "Saisir le code"),
    GRANT_RELAY("grant_relay", "Autoriser"),
    RESCAN("rescan", "Scanner à nouveau"),
    SHARE("share", "Partager"),
    ASK_INVITE("ask_invite", "En demander une autre"),
    OK("ok", "OK"),
}

enum class ErrorPlace(val wire: String) {
    SEND("send"),
    SEND_FILE("send_file"),
    DOWNLOAD("download"),
    AUTO_DOWNLOAD("auto_download"),
    SHARE_SHEET("share_sheet"),
    ATTACH("attach"),
    JOIN("join"),
    INVITE("invite"),
    SPONSOR("sponsor"),
    PAIRING_CODE("pairing_code"),
    PAIR_OFFER("pair_offer"),
    GRANT("grant"),
    CONNECTION("connection"),
    START("start"),
    SETTING("setting"),
    DEVICE("device"),
    REMOVE_DEVICE("remove_device"),
    ADMIN("admin"),
    COPY("copy"),
    OPEN_FILE("open_file"),
    RECEIVE("receive"),
    PHOTO("photo"),
    DELETE("delete"),
}

enum class ThisDevice(val wire: String) { PHONE("phone"), TABLET("tablet"), COMPUTER("computer") }

data class ErrorContext(
    val place: ErrorPlace,
    val admin: Boolean,
    val name: String? = null,
    val count: Int? = null,
    val longOutage: Boolean = false,
    val primary: Boolean = true,
    val device: ThisDevice = ThisDevice.PHONE,
)

data class UserError(
    val errorClass: ErrorClass,
    val display: ErrorDisplay,
    val text: String? = null,
    val actions: List<ErrorAction> = emptyList(),
    val detail: String? = null,
)

const val BRIEF_MS = 4_000L

const val LONG_OUTAGE_MS = 2 * 60 * 1_000L

val OtException.kind: ErrorKind
    get() = when (this) {
        is OtException.Offline -> ErrorKind.OFFLINE
        is OtException.DeviceRevoked -> ErrorKind.DEVICE_REVOKED
        is OtException.UserRevoked -> ErrorKind.USER_REVOKED
        is OtException.NotPaired -> ErrorKind.NOT_PAIRED
        is OtException.UnknownPerson -> ErrorKind.UNKNOWN_PERSON
        is OtException.RecipientOutdated -> ErrorKind.RECIPIENT_OUTDATED
        is OtException.NotLinked -> ErrorKind.NOT_LINKED
        is OtException.Quota -> ErrorKind.QUOTA
        is OtException.TooLarge -> ErrorKind.TOO_LARGE
        is OtException.CodeExpired -> ErrorKind.CODE_EXPIRED
        is OtException.NameTaken -> ErrorKind.NAME_TAKEN
        is OtException.BadCode -> ErrorKind.BAD_CODE
        is OtException.AlreadyMember -> ErrorKind.ALREADY_MEMBER
        is OtException.Busy -> ErrorKind.BUSY
        is OtException.FileExpired -> ErrorKind.FILE_EXPIRED
        is OtException.Interrupted -> ErrorKind.INTERRUPTED
        is OtException.FileCorrupt -> ErrorKind.FILE_CORRUPT
        is OtException.FileUnreadable -> ErrorKind.FILE_UNREADABLE
        is OtException.SaveFailed -> ErrorKind.SAVE_FAILED
        is OtException.Storage -> ErrorKind.STORAGE
        is OtException.InviteFailed -> ErrorKind.INVITE_FAILED
        is OtException.PairingFailed -> ErrorKind.PAIRING_FAILED
        is OtException.DirectoryAlert -> ErrorKind.DIRECTORY_ALERT
        is OtException.UpdateRequired -> ErrorKind.UPDATE_REQUIRED
        is OtException.BadUrl -> ErrorKind.BAD_URL
        is OtException.Internal -> ErrorKind.INTERNAL
    }

fun errorKind(core: CoreKind): ErrorKind = when (core) {
    CoreKind.OFFLINE -> ErrorKind.OFFLINE
    CoreKind.DEVICE_REVOKED -> ErrorKind.DEVICE_REVOKED
    CoreKind.USER_REVOKED -> ErrorKind.USER_REVOKED
    CoreKind.NOT_PAIRED -> ErrorKind.NOT_PAIRED
    CoreKind.UNKNOWN_PERSON -> ErrorKind.UNKNOWN_PERSON
    CoreKind.RECIPIENT_OUTDATED -> ErrorKind.RECIPIENT_OUTDATED
    CoreKind.NOT_LINKED -> ErrorKind.NOT_LINKED
    CoreKind.QUOTA -> ErrorKind.QUOTA
    CoreKind.TOO_LARGE -> ErrorKind.TOO_LARGE
    CoreKind.CODE_EXPIRED -> ErrorKind.CODE_EXPIRED
    CoreKind.NAME_TAKEN -> ErrorKind.NAME_TAKEN
    CoreKind.BAD_CODE -> ErrorKind.BAD_CODE
    CoreKind.ALREADY_MEMBER -> ErrorKind.ALREADY_MEMBER
    CoreKind.BUSY -> ErrorKind.BUSY
    CoreKind.FILE_EXPIRED -> ErrorKind.FILE_EXPIRED
    CoreKind.INTERRUPTED -> ErrorKind.INTERRUPTED
    CoreKind.FILE_CORRUPT -> ErrorKind.FILE_CORRUPT
    CoreKind.FILE_UNREADABLE -> ErrorKind.FILE_UNREADABLE
    CoreKind.SAVE_FAILED -> ErrorKind.SAVE_FAILED
    CoreKind.STORAGE -> ErrorKind.STORAGE
    CoreKind.INVITE_FAILED -> ErrorKind.INVITE_FAILED
    CoreKind.PAIRING_FAILED -> ErrorKind.PAIRING_FAILED
    CoreKind.DIRECTORY_ALERT -> ErrorKind.DIRECTORY_ALERT
    CoreKind.UPDATE_REQUIRED -> ErrorKind.UPDATE_REQUIRED
    CoreKind.BAD_URL -> ErrorKind.BAD_URL
    CoreKind.INTERNAL -> ErrorKind.INTERNAL
}

fun userError(kind: ErrorKind, context: ErrorContext, detail: String? = null): UserError {
    val base = shown(kind, context)
    return base.copy(
        text = base.text?.ifEmpty { null },
        detail = if (context.admin && !detail.isNullOrEmpty()) detail else null,
    )
}

fun userError(e: OtException, context: ErrorContext): UserError = userError(e.kind, context, e.message)

private val NOTHING = UserError(ErrorClass.PASSING, ErrorDisplay.NONE)

private fun thisDevice(context: ErrorContext): String = when (context.device) {
    ThisDevice.PHONE -> "ce téléphone"
    ThisDevice.TABLET -> "cette tablette"
    ThisDevice.COMPUTER -> "cet ordinateur"
}

private fun capitalized(text: String): String = text.replaceFirstChar { it.uppercaseChar() }

private fun someone(context: ErrorContext): String = context.name ?: "Cette personne"

private fun isSend(place: ErrorPlace): Boolean = place == ErrorPlace.SEND || place == ErrorPlace.SHARE_SHEET

private fun isTransfer(place: ErrorPlace): Boolean = place == ErrorPlace.SEND_FILE || place == ErrorPlace.DOWNLOAD

private fun onObject(cls: ErrorClass, text: String?, vararg actions: ErrorAction) =
    UserError(cls, ErrorDisplay.ON_OBJECT, text, actions.toList())

private fun gesture(text: String, actions: List<ErrorAction>, display: ErrorDisplay = ErrorDisplay.BANNER) =
    UserError(ErrorClass.GESTURE, display, text, actions)

private fun failed(context: ErrorContext, cls: ErrorClass = ErrorClass.RETRY): UserError {
    return when (context.place) {
        ErrorPlace.SEND -> onObject(cls, "Message non envoyé.", ErrorAction.RETRY)
        ErrorPlace.SHARE_SHEET -> onObject(cls, "Message non envoyé.", ErrorAction.RETRY, ErrorAction.CANCEL)
        ErrorPlace.SEND_FILE -> onObject(cls, "Envoi interrompu", ErrorAction.RETRY, ErrorAction.CANCEL)
        ErrorPlace.DOWNLOAD -> onObject(cls, "Réception interrompue", ErrorAction.RETRY, ErrorAction.CANCEL)
        ErrorPlace.AUTO_DOWNLOAD -> onObject(ErrorClass.PASSING, null, ErrorAction.DOWNLOAD)
        ErrorPlace.ATTACH -> onObject(cls, "${context.name ?: "Ce fichier"} n'a pas pu être préparé.", ErrorAction.RETRY)
        ErrorPlace.JOIN, ErrorPlace.INVITE, ErrorPlace.PAIR_OFFER ->
            onObject(cls, "L'ajout de ${thisDevice(context)} n'a pas abouti.", ErrorAction.RESTART)
        ErrorPlace.SPONSOR -> onObject(cls, "L'ajout n'a pas abouti.", ErrorAction.RETRY)
        ErrorPlace.PAIRING_CODE -> onObject(cls, "Le code n'a pas pu être créé.", ErrorAction.RETRY)
        ErrorPlace.START -> UserError(cls, ErrorDisplay.BANNER, "OldTown n'a pas pu démarrer.", listOf(ErrorAction.RETRY))
        ErrorPlace.SETTING, ErrorPlace.GRANT -> UserError(cls, ErrorDisplay.BRIEF, "Réglage non enregistré : réessayez.")
        ErrorPlace.DEVICE -> onObject(cls, "Modification non enregistrée.", ErrorAction.RETRY)
        ErrorPlace.REMOVE_DEVICE ->
            onObject(cls, "Le retrait de ${context.name ?: "cet appareil"} n'a pas abouti.", ErrorAction.RETRY)
        ErrorPlace.ADMIN -> onObject(cls, "L'action n'a pas abouti.", ErrorAction.RETRY)
        ErrorPlace.COPY -> UserError(cls, ErrorDisplay.BRIEF, "Copie impossible.")
        ErrorPlace.OPEN_FILE ->
            UserError(cls, ErrorDisplay.BRIEF, "Aucune application pour ouvrir ce fichier.", listOf(ErrorAction.SHARE))
        ErrorPlace.PHOTO -> onObject(cls, "Photo non enregistrée.", ErrorAction.RETRY)
        ErrorPlace.DELETE -> UserError(cls, ErrorDisplay.BRIEF, "Suppression impossible : réessayez.")
        ErrorPlace.CONNECTION, ErrorPlace.RECEIVE -> NOTHING
    }
}

private fun deadInvite() = onObject(ErrorClass.SILENT, "Cette invitation ne marche plus.", ErrorAction.ASK_INVITE)

private fun told(context: ErrorContext, text: String, actions: List<ErrorAction> = emptyList()): UserError {
    val display = if (isSend(context.place) || context.place == ErrorPlace.SPONSOR) {
        ErrorDisplay.ON_OBJECT
    } else {
        ErrorDisplay.BRIEF
    }
    return UserError(ErrorClass.SILENT, display, text, actions)
}

private fun waiting(context: ErrorContext): UserError = when {
    context.place == ErrorPlace.CONNECTION -> if (context.longOutage) {
        UserError(
            ErrorClass.PASSING,
            ErrorDisplay.BANNER,
            "Pas de connexion. Vos messages partiront dès son retour.",
            listOf(ErrorAction.RETRY),
        )
    } else {
        NOTHING
    }
    isSend(context.place) || isTransfer(context.place) -> onObject(ErrorClass.PASSING, "En attente")
    context.place == ErrorPlace.AUTO_DOWNLOAD || context.place == ErrorPlace.RECEIVE -> NOTHING
    else -> failed(context)
}

private fun shown(kind: ErrorKind, context: ErrorContext): UserError {
    val place = context.place
    val here = thisDevice(context)
    return when (kind) {
        ErrorKind.OFFLINE -> if (place == ErrorPlace.JOIN || place == ErrorPlace.INVITE) {
            onObject(
                ErrorClass.RETRY,
                "OldTown est injoignable : vérifiez votre connexion internet, puis réessayez.",
                ErrorAction.RETRY,
            )
        } else {
            waiting(context)
        }
        ErrorKind.BUSY -> waiting(context)
        ErrorKind.UNAVAILABLE -> when {
            isSend(place) || isTransfer(place) || place == ErrorPlace.CONNECTION -> waiting(context)
            place == ErrorPlace.AUTO_DOWNLOAD || place == ErrorPlace.RECEIVE -> NOTHING
            place == ErrorPlace.DELETE -> failed(context)
            else -> onObject(ErrorClass.RETRY, "OldTown ne répond pas : réessayez.", ErrorAction.RETRY)
        }
        ErrorKind.DEVICE_REVOKED -> gesture("${capitalized(here)} n'a plus accès à OldTown.", listOf(ErrorAction.REINSTALL))
        ErrorKind.USER_REVOKED ->
            UserError(ErrorClass.SILENT, ErrorDisplay.BANNER, "Votre accès à OldTown a été retiré.")
        ErrorKind.NOT_PAIRED -> gesture("OldTown n'est pas encore prêt sur $here.", listOf(ErrorAction.OPEN_APP))
        ErrorKind.UNKNOWN_PERSON -> told(context, "${someone(context)} ne fait plus partie de vos contacts.")
        ErrorKind.RECIPIENT_OUTDATED -> when (place) {
            ErrorPlace.DEVICE -> gesture("Mettez OldTown à jour sur cet appareil.", emptyList(), ErrorDisplay.ON_OBJECT)
            ErrorPlace.DELETE -> told(context, "${someone(context)} doit d'abord mettre OldTown à jour.")
            else -> told(context, "${someone(context)} doit mettre OldTown à jour pour recevoir vos messages.")
        }
        ErrorKind.NOT_LINKED -> told(context, "${someone(context)} ne peut pas recevoir vos messages.")
        ErrorKind.QUOTA -> when (place) {
            ErrorPlace.JOIN, ErrorPlace.SPONSOR, ErrorPlace.PAIR_OFFER -> gesture(
                "Vous avez déjà 8 appareils. Retirez-en un dans « Mes appareils ».",
                emptyList(),
                ErrorDisplay.ON_OBJECT,
            )
            else ->
                told(context, "Trop de messages en attente pour ${context.name ?: "cette personne"} : réessayez plus tard.")
        }
        ErrorKind.TOO_LARGE -> told(context, if (isSend(place)) "Message trop long." else "Fichier trop gros.")
        ErrorKind.CODE_EXPIRED -> when (place) {
            ErrorPlace.SPONSOR ->
                onObject(ErrorClass.RETRY, "Ce code a expiré. Affichez-en un nouveau sur l'autre appareil.", ErrorAction.RESCAN)
            ErrorPlace.PAIR_OFFER -> onObject(ErrorClass.RETRY, "Le code a expiré.", ErrorAction.RESTART)
            ErrorPlace.INVITE -> deadInvite()
            else -> onObject(ErrorClass.RETRY, "Ce code a expiré ou a déjà servi : demandez-en un nouveau.")
        }
        ErrorKind.NAME_TAKEN -> if (place == ErrorPlace.SPONSOR) {
            onObject(ErrorClass.RETRY, "Ce nom est déjà pris : choisissez-en un autre sur le nouvel appareil.", ErrorAction.RESCAN)
        } else {
            onObject(ErrorClass.RETRY, "Ce nom est déjà pris : choisissez-en un autre.")
        }
        ErrorKind.BAD_CODE -> when (place) {
            ErrorPlace.SPONSOR -> onObject(ErrorClass.RETRY, "Ce QR code est incomplet : réessayez.", ErrorAction.RESCAN)
            ErrorPlace.INVITE -> onObject(ErrorClass.SILENT, "Ce lien n'est pas une invitation OldTown.")
            else -> onObject(ErrorClass.RETRY, "Ce code est incomplet : vérifiez-le.")
        }
        ErrorKind.ALREADY_MEMBER ->
            onObject(ErrorClass.SILENT, "Cet appareil fait déjà partie de vos appareils.", ErrorAction.RESCAN)
        ErrorKind.FILE_EXPIRED -> onObject(ErrorClass.SILENT, "Fichier expiré")
        ErrorKind.INTERRUPTED, ErrorKind.FILE_CORRUPT -> failed(context)
        ErrorKind.FILE_UNREADABLE -> when (place) {
            ErrorPlace.SEND_FILE ->
                gesture("Ce fichier n'est plus accessible : partagez-le de nouveau.", listOf(ErrorAction.CANCEL), ErrorDisplay.ON_OBJECT)
            ErrorPlace.PHOTO -> told(context, "Image illisible.")
            else -> failed(context)
        }
        ErrorKind.SAVE_FAILED -> if (place == ErrorPlace.DOWNLOAD || place == ErrorPlace.AUTO_DOWNLOAD) {
            onObject(ErrorClass.RETRY, "Fichier non enregistré : vérifiez l'espace libre.", ErrorAction.RETRY)
        } else {
            failed(context)
        }
        ErrorKind.STORAGE -> if (place == ErrorPlace.START) {
            gesture("OldTown doit être réinstallé sur $here.", listOf(ErrorAction.REINSTALL))
        } else {
            UserError(ErrorClass.SILENT, ErrorDisplay.NONE)
        }
        ErrorKind.KEYS_LOST -> gesture("OldTown doit être réinstallé sur $here.", listOf(ErrorAction.REINSTALL))
        ErrorKind.INVITE_FAILED -> deadInvite()
        ErrorKind.PAIRING_FAILED -> onObject(ErrorClass.RETRY, "L'ajout de $here n'a pas abouti.", ErrorAction.RESTART)
        ErrorKind.DIRECTORY_ALERT -> UserError(ErrorClass.SILENT, ErrorDisplay.NONE)
        ErrorKind.UPDATE_REQUIRED -> gesture("Mettez OldTown à jour sur $here.", emptyList())
        ErrorKind.BAD_URL -> onObject(
            ErrorClass.RETRY,
            if (context.admin) "Adresse invalide : elle commence par wss://" else "Adresse invalide.",
        )
        ErrorKind.INTERNAL -> failed(context, ErrorClass.SILENT)
        ErrorKind.RELAY_ACCESS -> when {
            isTransfer(place) -> gesture("", listOf(ErrorAction.GRANT_RELAY), ErrorDisplay.ON_OBJECT)
            place == ErrorPlace.GRANT -> gesture(
                "Sans cette autorisation, OldTown ne peut pas échanger de fichiers.",
                listOf(ErrorAction.GRANT_RELAY),
                ErrorDisplay.ON_OBJECT,
            )
            else -> gesture("Autorisez OldTown une fois pour échanger des fichiers.", listOf(ErrorAction.GRANT_RELAY))
        }
        ErrorKind.NOTIFICATIONS_OFF -> if (!context.primary) {
            NOTHING
        } else {
            gesture(
                "Les notifications sont coupées : vous ne verrez pas les nouveaux messages.",
                listOf(ErrorAction.NOTIFICATION_SETTINGS),
            )
        }
        ErrorKind.BATTERY_RESTRICTED -> if (!context.primary) {
            NOTHING
        } else {
            gesture("Les messages peuvent arriver en retard.", listOf(ErrorAction.BATTERY_SETTINGS))
        }
        ErrorKind.CAMERA_DENIED ->
            gesture("La caméra est bloquée pour OldTown.", listOf(ErrorAction.CAMERA_SETTINGS, ErrorAction.TYPE_CODE), ErrorDisplay.ON_OBJECT)
        ErrorKind.WRONG_QR -> onObject(
            ErrorClass.SILENT,
            when (place) {
                ErrorPlace.JOIN, ErrorPlace.INVITE -> "Ce QR code se scanne depuis un appareil qui a déjà OldTown."
                ErrorPlace.ADMIN -> "Ce n'est pas le QR code d'un appareil à ajouter."
                else -> "Ce QR code ne sert pas à ajouter un appareil."
            },
            ErrorAction.RESCAN,
        )
        ErrorKind.NOT_OLDTOWN_QR -> onObject(ErrorClass.SILENT, "Ce n'est pas un QR code OldTown.", ErrorAction.RESCAN)
        ErrorKind.ALREADY_USING -> UserError(
            ErrorClass.SILENT,
            ErrorDisplay.BRIEF,
            "${capitalized(here)} utilise déjà OldTown : ouvrez l'invitation sur le nouvel appareil.",
        )
        ErrorKind.LOST_ITEMS -> if (context.admin) {
            UserError(ErrorClass.SILENT, ErrorDisplay.NONE)
        } else {
            val n = context.count ?: 1
            UserError(
                ErrorClass.SILENT,
                ErrorDisplay.BANNER,
                if (n > 1) {
                    "$n messages reçus n'ont pas pu être affichés : demandez-les de nouveau."
                } else {
                    "Un message reçu n'a pas pu être affiché : demandez-le de nouveau."
                },
                listOf(ErrorAction.OK),
            )
        }
        ErrorKind.NO_APP ->
            UserError(ErrorClass.SILENT, ErrorDisplay.BRIEF, "Aucune application pour ouvrir ce fichier.", listOf(ErrorAction.SHARE))
        ErrorKind.COPY_FAILED -> UserError(ErrorClass.SILENT, ErrorDisplay.BRIEF, "Copie impossible.")
        ErrorKind.NOTHING_TO_SEND -> told(context, "Rien à envoyer.")
        ErrorKind.SHARED_UNREADABLE -> {
            val n = context.count ?: 1
            onObject(
                ErrorClass.SILENT,
                if (n > 1) "$n fichiers n'ont pas pu être lus." else "1 fichier n'a pas pu être lu.",
            )
        }
        ErrorKind.IMAGE_REFUSED -> told(context, "Cette image ne peut pas être envoyée.")
        ErrorKind.NO_CODE -> told(context, "Aucun code reçu encore valable.")
        ErrorKind.NO_FIELD -> gesture(
            "Aucun champ de code trouvé : cliquez dans le champ, puis refaites le raccourci.",
            emptyList(),
            ErrorDisplay.BRIEF,
        )
        ErrorKind.PAGE_FORBIDDEN -> told(context, "Cette page ne peut pas être remplie.")
    }
}
