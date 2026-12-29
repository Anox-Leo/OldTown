package dev.oldtown.android.ui

const val VIEWER_MAX_ZOOM = 5f
const val DOUBLE_TAP_ZOOM = 2.5f
const val SETTLE_ZOOM = 1.1f

data class Zoom(val scale: Float, val x: Float, val y: Float)

data class PanBounds(val x: Float, val y: Float)

val FITTED = Zoom(1f, 0f, 0f)

fun fittedSize(image: ImageSize, viewport: ImageSize): ImageSize {
    val scale = minOf(viewport.width / image.width, viewport.height / image.height)
    return ImageSize(image.width * scale, image.height * scale)
}

fun panBounds(image: ImageSize, viewport: ImageSize, scale: Float): PanBounds {
    val fitted = fittedSize(image, viewport)
    return PanBounds(
        ((fitted.width * scale - viewport.width) / 2).coerceAtLeast(0f),
        ((fitted.height * scale - viewport.height) / 2).coerceAtLeast(0f),
    )
}

fun clampPan(image: ImageSize, viewport: ImageSize, zoom: Zoom): Zoom {
    if (zoom.scale <= 1f) return FITTED
    val bounds = panBounds(image, viewport, zoom.scale)
    return zoom.copy(x = zoom.x.coerceIn(-bounds.x, bounds.x), y = zoom.y.coerceIn(-bounds.y, bounds.y))
}

fun zoomAt(viewport: ImageSize, zoom: Zoom, scale: Float, x: Float, y: Float): Zoom {
    val target = scale.coerceIn(1f, VIEWER_MAX_ZOOM)
    val ratio = target / zoom.scale
    val fromCenterX = x - viewport.width / 2
    val fromCenterY = y - viewport.height / 2
    return Zoom(target, fromCenterX - (fromCenterX - zoom.x) * ratio, fromCenterY - (fromCenterY - zoom.y) * ratio)
}

fun doubleTapped(image: ImageSize, viewport: ImageSize, zoom: Zoom, x: Float, y: Float): Zoom =
    if (zoom.scale > 1f) FITTED else clampPan(image, viewport, zoomAt(viewport, zoom, DOUBLE_TAP_ZOOM, x, y))

fun settled(zoom: Zoom): Zoom = if (zoom.scale < SETTLE_ZOOM) FITTED else zoom

fun between(from: Zoom, to: Zoom, fraction: Float): Zoom = Zoom(
    from.scale + (to.scale - from.scale) * fraction,
    from.x + (to.x - from.x) * fraction,
    from.y + (to.y - from.y) * fraction,
)
