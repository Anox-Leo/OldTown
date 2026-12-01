package dev.oldtown.android.ui

import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.oldtown.android.ui.components.ButtonKind
import dev.oldtown.android.ui.components.OtButton
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.ui.theme.OtTokens
import kotlin.math.roundToInt

private val VIEWPORT = 280.dp

@Composable
fun PhotoCropDialog(image: Bitmap, busy: Boolean, onCancel: () -> Unit, onSave: (Crop) -> Unit) {
    Dialog(
        onDismissRequest = { if (!busy) onCancel() },
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        PhotoCrop(image, busy, onCancel, onSave)
    }
}

@Composable
fun PhotoCrop(image: Bitmap, busy: Boolean, onCancel: () -> Unit, onSave: (Crop) -> Unit) {
    val size = remember(image) { ImageSize(image.width.toFloat(), image.height.toFloat()) }
    val bitmap = remember(image) { image.asImageBitmap() }
    var crop by remember(image) { mutableStateOf(centered(size)) }
    val current by rememberUpdatedState(crop)
    Column(
        Modifier.fillMaxSize().background(Ot.colors.screen).safeDrawingPadding().padding(OtTokens.Space.lg),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
            Canvas(
                Modifier
                    .size(VIEWPORT)
                    .clip(CircleShape)
                    .background(Ot.colors.groupedCard)
                    .testTag("photo-crop")
                    .pointerInput(size) {
                        detectTransformGestures { _, pan, zoom, _ ->
                            val moved = dragged(size, current, pan.x, pan.y, this.size.width.toFloat())
                            crop = zoomed(size, moved, moved.zoom * zoom)
                        }
                    },
            ) {
                val (sx, sy, side) = square(size, crop)
                val px = this.size.width.roundToInt()
                drawImage(
                    bitmap,
                    srcOffset = IntOffset(sx.toInt(), sy.toInt()),
                    srcSize = IntSize(side.toInt(), side.toInt()),
                    dstSize = IntSize(px, px),
                    filterQuality = FilterQuality.High,
                )
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(OtTokens.Space.sm)) {
            OtButton("Annuler", onCancel, Modifier.weight(1f), kind = ButtonKind.Secondary, enabled = !busy)
            OtButton("Enregistrer", { onSave(crop) }, Modifier.weight(1f).testTag("photo-save"), loading = busy, enabled = !busy)
        }
    }
}
