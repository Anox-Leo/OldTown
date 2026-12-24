package dev.oldtown.android.ui.onboarding

import dev.oldtown.android.ui.CodeEntry
import dev.oldtown.android.ui.ErrorKind
import dev.oldtown.android.ui.kind
import dev.oldtown.core.OtException
import dev.oldtown.core.QrKind

const val DESCRIPTION =
    "Envoyer des messages privés facilement entre vos appareils et vos proches. " +
        "Les messages sont cryptés jusqu'au destinataire."

const val ASK_INVITE_MESSAGE = "Bonjour, j'ai installé OldTown. Peux-tu m'envoyer une invitation ?"

const val ASK_ANOTHER_MESSAGE = "Mon invitation OldTown ne marche plus. Peux-tu m'en envoyer une autre ?"

const val MAX_NAME_CHARS = 64

const val NAME_ATTEMPTS = 4

private const val TABLET_WIDTH_DP = 600

fun invitationTitle(host: String?, guest: String?): String = when {
    host == null -> "Une invitation vous attend"
    guest == null -> "$host vous invite"
    else -> "$guest, $host vous invite"
}

fun invitationIn(text: String?, classify: (String) -> QrKind): CodeEntry.Invite? {
    if (text.isNullOrBlank()) return null
    val found = classify(text) as? QrKind.Invite ?: return null
    return CodeEntry.Invite(found.serverUrl, found.code, found.host, found.guest)
}

private fun firstChars(text: String, max: Int): String =
    if (text.codePointCount(0, text.length) <= max) text else text.substring(0, text.offsetByCodePoints(0, max))

fun isDeviceName(name: String): Boolean =
    name.isNotEmpty() &&
        name.trim() == name &&
        name.codePointCount(0, name.length) <= MAX_NAME_CHARS &&
        name.none { it.isISOControl() }

private fun fitted(name: String?): String? =
    name?.let { firstChars(it.trim(), MAX_NAME_CHARS).trim() }?.takeIf(::isDeviceName)

fun deviceName(chosen: String?, model: String?): String = fitted(chosen) ?: fitted(model) ?: "Téléphone"

fun deviceCategory(smallestWidthDp: Int, hinge: Boolean): String =
    if (smallestWidthDp >= TABLET_WIDTH_DP && !hinge) "tablet" else "phone"

fun numberedName(base: String, number: Int): String {
    val suffix = " $number"
    return firstChars(base, MAX_NAME_CHARS - suffix.length).trimEnd() + suffix
}

suspend fun <T> withFreeName(base: String, attempt: suspend (String) -> T): T {
    for (number in 1 until NAME_ATTEMPTS) {
        try {
            return attempt(if (number == 1) base else numberedName(base, number))
        } catch (e: OtException) {
            if (e.kind != ErrorKind.NAME_TAKEN) throw e
        }
    }
    return attempt(numberedName(base, NAME_ATTEMPTS))
}

fun isInviteLink(scheme: String?, host: String?, path: String?, pageHost: () -> String): Boolean = when (scheme) {
    "oldtown" -> host == "invite"
    "https" -> (path == "/i" || path == "/i/") && host == pageHost()
    else -> false
}

enum class LinkOutcome { SHOW, IGNORE, ALREADY_USING }

fun linkOutcome(
    link: String,
    paired: Boolean,
    waiting: Boolean,
    classify: (String) -> QrKind,
    isPending: (String) -> Boolean,
): LinkOutcome {
    if (!paired) return LinkOutcome.SHOW
    if (!waiting) return LinkOutcome.ALREADY_USING
    val invitation = invitationIn(link, classify) ?: return LinkOutcome.IGNORE
    return if (isPending(invitation.code)) LinkOutcome.IGNORE else LinkOutcome.SHOW
}

enum class Step { WELCOME, FIND_INVITE, PASTE_INVITE, INVITATION, OTHER_DEVICE, PASTE_CODE, SCAN, NO_INVITE, NAME }

fun afterLink(link: QrKind): Step = if (link is QrKind.Invite) Step.INVITATION else Step.FIND_INVITE
