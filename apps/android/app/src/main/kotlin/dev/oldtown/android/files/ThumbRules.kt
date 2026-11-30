package dev.oldtown.android.files

const val MAX_THUMB_BYTES = 6 * 1024
const val MAX_POST_THUMBS = 4
const val THUMB_PX = 256

val THUMB_SIDES = listOf(THUMB_PX, 192, 128)
val THUMB_QUALITIES = listOf(70, 55, 40, 25, 10)

fun wantsThumb(mime: String): Boolean =
    mime.startsWith("image/") || mime.startsWith("video/") || mime == "application/pdf"

fun thumbIndices(mimes: List<String>): Set<Int> =
    mimes.indices.filter { wantsThumb(mimes[it]) }.take(MAX_POST_THUMBS).toSet()

fun scaledSize(width: Int, height: Int, max: Int = THUMB_PX): Pair<Int, Int> {
    if (width <= 0 || height <= 0) return max to max
    val longest = maxOf(width, height)
    if (longest <= max) return width to height
    val scale = max.toDouble() / longest
    return (width * scale).toInt().coerceAtLeast(1) to (height * scale).toInt().coerceAtLeast(1)
}

fun isWebp(bytes: ByteArray): Boolean =
    bytes.size >= 12 &&
        bytes.copyOfRange(0, 4).contentEquals("RIFF".toByteArray()) &&
        bytes.copyOfRange(8, 12).contentEquals("WEBP".toByteArray())

fun firstThatFits(encode: (side: Int, quality: Int) -> ByteArray?): ByteArray? {
    for (side in THUMB_SIDES) {
        for (quality in THUMB_QUALITIES) {
            val bytes = encode(side, quality) ?: return null
            if (bytes.size <= MAX_THUMB_BYTES && isWebp(bytes)) return bytes
        }
    }
    return null
}

fun durationOf(raw: Long?): UInt? = raw?.takeIf { it >= 0 }?.coerceAtMost(UInt.MAX_VALUE.toLong())?.toUInt()
