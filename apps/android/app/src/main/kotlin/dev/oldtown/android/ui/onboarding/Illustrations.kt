package dev.oldtown.android.ui.onboarding

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.testTag
import dev.oldtown.android.ui.components.MARK_PATH
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtShapes
import dev.oldtown.android.ui.theme.OtTokens

private data class Paint(
    val sky: Color,
    val far: Color,
    val ground: Color,
    val wall: Color,
    val dark: Color,
    val lit: Color,
    val trace: Color,
    val paper: Color,
    val ink: Color,
    val envelope: Color,
    val flap: Color,
    val seal: Color,
    val sealMark: Color,
    val person: Color,
)

private val NIGHT = with(OtTokens.Dark) {
    Paint(card, grouped, tile, bubbleOut, screen, primary, muted, OtTokens.Light.screen, tile, mark, OtTokens.Light.primary, card, primaryText, muted)
}

private val PARCHMENT = with(OtTokens.Light) {
    Paint(grouped, border, inputBorder, tile, OtTokens.Dark.screen, mark, muted, card, tile, mark, primary, OtTokens.Dark.card, OtTokens.Dark.primaryText, muted)
}

enum class Picture { WELCOME, MESSAGE, INVITATION, DOOR, EXPIRED, DEVICES }

private const val WIDTH = 390f
private const val HEIGHT = 270f

@Composable
fun Illustration(picture: Picture, modifier: Modifier = Modifier) {
    val paint = if (Ot.colors.isDark) NIGHT else PARCHMENT
    Canvas(modifier.fillMaxWidth().aspectRatio(WIDTH / HEIGHT).clip(OtShapes.card).testTag("illustration")) {
        val zoom = size.width / WIDTH
        scale(zoom, zoom, Offset.Zero) {
            box(paint.sky, 0f, 0f, WIDTH, HEIGHT)
            when (picture) {
                Picture.WELCOME -> welcome(paint)
                Picture.MESSAGE -> message(paint)
                Picture.INVITATION -> invitation(paint)
                Picture.DOOR -> door(paint)
                Picture.EXPIRED -> expired(paint)
                Picture.DEVICES -> devices(paint)
            }
        }
    }
}

private fun DrawScope.shape(data: String, color: Color) = drawPath(PathParser().parsePathString(data).toPath(), color)

private fun DrawScope.box(color: Color, x: Float, y: Float, w: Float, h: Float, radius: Float = 0f) =
    drawRoundRect(color, Offset(x, y), Size(w, h), CornerRadius(radius))

private fun arch(x: Float, y: Float, w: Float, h: Float): String {
    val r = w * .652f
    val top = y - h
    val shoulder = top + w * .634f
    return "M$x ${y}V${shoulder}A$r $r 0 0 1 ${x + w / 2} ${top}A$r $r 0 0 1 ${x + w} ${shoulder}V${y}Z"
}

private fun window(x: Float, y: Float, w: Float, h: Float): String {
    val top = y - h
    val shoulder = top + w * .866f
    return "M$x ${y}V${shoulder}A$w $w 0 0 1 ${x + w / 2} ${top}A$w $w 0 0 1 ${x + w} ${shoulder}V${y}Z"
}

private fun DrawScope.house(p: Paint, x: Float, y: Float, w: Float, h: Float, lit: Boolean, wall: Color = p.wall) {
    val pane = w * .22f
    val gap = w * .07f
    val tall = minOf(h * .5f, w * .62f)
    val sill = y - h * .16f
    val middle = x + w / 2
    val light = if (lit) p.lit else p.dark
    shape(arch(x, y, w, h), wall)
    shape(window(middle - gap / 2 - pane, sill, pane, tall), light)
    shape(window(middle + gap / 2, sill, pane, tall), light)
}

private fun DrawScope.sign(x: Float, y: Float, w: Float, color: Color) {
    val path = PathParser().parsePathString(MARK_PATH).toPath().apply { fillType = PathFillType.EvenOdd }
    val zoom = w / 92f
    translate(x, y) { scale(zoom, zoom, Offset.Zero) { translate(-18f, -21.66f) { drawPath(path, color) } } }
}

private fun DrawScope.envelope(p: Paint, x: Float, y: Float, w: Float) {
    val h = w * .68f
    val r = w * .1f
    val middle = x + w / 2
    box(p.envelope, x, y, w, h, r)
    shape(
        "M${x + r * .3f} ${y + r * .7f}Q${x + r * .7f} $y ${x + r * 1.2f} ${y}H${x + w - r * 1.2f}" +
            "Q${x + w - r * .7f} $y ${x + w - r * .3f} ${y + r * .7f}L${middle + r * .6f} ${y + h * .56f}" +
            "Q$middle ${y + h * .64f} ${middle - r * .6f} ${y + h * .56f}Z",
        p.flap,
    )
    drawCircle(p.seal, w * .17f, Offset(middle, y + h * .56f))
    sign(middle - w * .085f, y + h * .56f - w * .098f, w * .17f, p.sealMark)
}

private fun DrawScope.route(p: Paint, data: String) = drawPath(
    PathParser().parsePathString(data).toPath(),
    p.trace,
    style = Stroke(4f, cap = StrokeCap.Round, pathEffect = PathEffect.dashPathEffect(floatArrayOf(1f, 12f))),
)

private fun DrawScope.note(p: Paint, x: Float, y: Float) {
    box(p.paper, x, y, 84f, 52f, 12f)
    box(p.ink, x + 13, y + 15, 58f, 7f, 3.5f)
    box(p.ink, x + 13, y + 30, 38f, 7f, 3.5f)
}

private fun DrawScope.phone(p: Paint, x: Float, y: Float, w: Float, h: Float) {
    box(p.wall, x, y, w, h, w * .16f)
    box(p.dark, x + 6, y + 6, w - 12, h - 12, w * .12f)
    sign(x + w * .25f, y + h / 2 - w * .27f, w * .5f, p.lit)
}

private fun DrawScope.welcome(p: Paint) {
    house(p, 128f, 226f, 58f, 120f, lit = false, wall = p.far)
    house(p, 200f, 226f, 62f, 146f, lit = false, wall = p.far)
    box(p.ground, 0f, 226f, WIDTH, 44f)
    house(p, 22f, 226f, 92f, 138f, lit = true)
    house(p, 276f, 226f, 92f, 138f, lit = true)
    route(p, "M110 84C150 44 240 44 282 84")
    note(p, 26f, 28f)
    note(p, 280f, 28f)
    envelope(p, 151f, 22f, 88f)
}

private fun DrawScope.message(p: Paint) {
    shape(arch(262f, HEIGHT, 110f, 220f), p.far)
    drawCircle(p.person, 20f, Offset(46f, 42f))
    box(p.trace, 78f, 37f, 84f, 10f, 5f)
    box(p.paper, 26f, 78f, 262f, 150f, 20f)
    box(p.ink, 48f, 102f, 176f, 10f, 5f)
    box(p.ink, 48f, 124f, 120f, 10f, 5f)
    for ((y, w) in listOf(160f to 196f, 186f to 150f)) {
        box(p.flap, 48f, y, w, 10f, 5f)
        box(p.flap, 48f, y + 14, w, 2f)
    }
    drawRoundRect(p.lit, Offset(36f, 148f), Size(236f, 66f), CornerRadius(14f), style = Stroke(4f))
}

private fun DrawScope.invitation(p: Paint) {
    shape(arch(24f, HEIGHT, 110f, 190f), p.far)
    shape(arch(258f, HEIGHT, 110f, 226f), p.far)
    box(p.paper, 82f, 40f, 226f, 180f, 22f)
    shape("M82 190V242L134 218Z", p.paper)
    envelope(p, 125f, 74f, 140f)
}

private fun DrawScope.door(p: Paint) {
    box(p.ground, 0f, 236f, WIDTH, 34f)
    shape(arch(150f, 236f, 180f, 222f), p.wall)
    shape(window(196f, 236f, 88f, 146f), p.lit)
    drawCircle(p.dark, 17f, Offset(240f, 156f))
    shape("M210 236V204A30 30 0 0 1 270 204V236Z", p.dark)
    drawCircle(p.person, 17f, Offset(66f, 156f))
    shape("M36 236V204A30 30 0 0 1 96 204V236Z", p.person)
    envelope(p, 100f, 180f, 56f)
}

private fun DrawScope.expired(p: Paint) {
    shape(arch(20f, HEIGHT, 130f, 200f), p.far)
    shape(arch(224f, HEIGHT, 140f, 236f), p.far)
    rotate(-6f, Offset(195f, 150f)) {
        box(p.trace, 95f, 86f, 200f, 134f, 20f)
        shape("M98 95Q102 86 114 86H276Q288 86 292 95L207 163Q195 172 183 163Z", p.ground)
        drawCircle(p.dark, 34f, Offset(195f, 163f))
        sign(178f, 143f, 34f, p.trace)
    }
    drawCircle(p.paper, 36f, Offset(290f, 80f))
    drawPath(
        PathParser().parsePathString("M290 58V80L305 89").toPath(),
        p.ink,
        style = Stroke(6f, cap = StrokeCap.Round, join = StrokeJoin.Round),
    )
}

private fun DrawScope.devices(p: Paint) {
    shape(arch(140f, 236f, 110f, 200f), p.far)
    box(p.ground, 0f, 236f, WIDTH, 34f)
    phone(p, 64f, 50f, 92f, 186f)
    phone(p, 234f, 50f, 92f, 186f)
    route(p, "M166 143H226")
}
