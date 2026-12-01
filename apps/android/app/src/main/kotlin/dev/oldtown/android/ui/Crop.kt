package dev.oldtown.android.ui

import dev.oldtown.android.files.isWebp

const val PHOTO_SIDE = 256
const val MAX_PHOTO_BYTES = 32 * 1024
const val MAX_ZOOM = 4f
const val PHOTO_DECODE_SIDE = PHOTO_SIDE * 4

val PHOTO_QUALITIES = listOf(85, 75, 60, 45, 30, 15)

data class ImageSize(val width: Float, val height: Float)

data class Crop(val zoom: Float, val x: Float, val y: Float)

data class Square(val sx: Float, val sy: Float, val side: Float)

fun cropSide(image: ImageSize, zoom: Float): Float =
    minOf(image.width, image.height) / zoom.coerceIn(1f, MAX_ZOOM)

fun centered(image: ImageSize): Crop = Crop(1f, image.width / 2, image.height / 2)

fun clampCrop(image: ImageSize, crop: Crop): Crop {
    val zoom = crop.zoom.coerceIn(1f, MAX_ZOOM)
    val half = cropSide(image, zoom) / 2
    return Crop(zoom, crop.x.coerceIn(half, image.width - half), crop.y.coerceIn(half, image.height - half))
}

fun dragged(image: ImageSize, crop: Crop, dx: Float, dy: Float, viewport: Float): Crop {
    val scale = cropSide(image, crop.zoom) / viewport
    return clampCrop(image, crop.copy(x = crop.x - dx * scale, y = crop.y - dy * scale))
}

fun zoomed(image: ImageSize, crop: Crop, zoom: Float): Crop = clampCrop(image, crop.copy(zoom = zoom))

fun square(image: ImageSize, crop: Crop): Square {
    val c = clampCrop(image, crop)
    val side = cropSide(image, c.zoom)
    return Square(c.x - side / 2, c.y - side / 2, side)
}

fun decodeSize(width: Int, height: Int): Pair<Int, Int> {
    val shortest = minOf(width, height)
    if (shortest <= PHOTO_DECODE_SIDE) return width to height
    val scale = PHOTO_DECODE_SIDE.toDouble() / shortest
    return (width * scale).toInt().coerceAtLeast(PHOTO_DECODE_SIDE) to (height * scale).toInt().coerceAtLeast(PHOTO_DECODE_SIDE)
}

fun photoThatFits(encode: (quality: Int) -> ByteArray?): ByteArray? {
    for (quality in PHOTO_QUALITIES) {
        val bytes = encode(quality) ?: return null
        if (bytes.size <= MAX_PHOTO_BYTES && isWebp(bytes)) return bytes
    }
    return null
}
