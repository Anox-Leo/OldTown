package dev.oldtown.android.ui

enum class MediaAccess { FULL, PARTIAL, NONE }

fun mediaAccess(images: Boolean, videos: Boolean, userSelected: Boolean): MediaAccess = when {
    images || videos -> MediaAccess.FULL
    userSelected -> MediaAccess.PARTIAL
    else -> MediaAccess.NONE
}

enum class GalleryStop { HIDDEN, LOW, HIGH }

const val SHEET_DEFAULT = 0.35f
const val SHEET_HIGH = 0.85f
private const val KEYBOARD_MIN = 0.2f
private const val KEYBOARD_MAX = 0.6f

data class SheetHeights(val low: Float, val high: Float)

fun sheetHeights(screen: Float, keyboard: Float?): SheetHeights {
    val known = keyboard?.takeIf { it >= screen * KEYBOARD_MIN && it <= screen * KEYBOARD_MAX }
    return SheetHeights(low = known ?: (screen * SHEET_DEFAULT), high = screen * SHEET_HIGH)
}

const val MEDIA_PAGE = 60
private const val PREFETCH = 24

fun needsMore(lastVisible: Int, loaded: Int, exhausted: Boolean): Boolean =
    !exhausted && loaded > 0 && lastVisible >= loaded - PREFETCH

fun isChecked(attached: List<PendingFile>, uri: String): Boolean = attached.any { it.uri == uri }

fun canCheck(attached: List<PendingFile>, uri: String): Boolean = isChecked(attached, uri) || attached.size < MAX_POST_FILES

fun chosenLabel(n: Int): String? = when {
    n <= 0 -> null
    n == 1 -> "1 choisi"
    else -> "$n choisis"
}
