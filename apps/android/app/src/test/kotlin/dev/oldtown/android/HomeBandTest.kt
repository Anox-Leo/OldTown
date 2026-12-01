package dev.oldtown.android

import androidx.compose.ui.unit.dp
import dev.oldtown.android.ui.bandPitch
import dev.oldtown.android.ui.bandShift
import org.junit.Assert.assertEquals
import org.junit.Test

class HomeBandTest {
    @Test
    fun theFirstCircleStartsUnderTheTitle() {
        for (width in listOf(360.dp, 390.dp, 412.dp, 600.dp)) {
            val pitch = bandPitch(width, start = 16.dp, avatar = 68.dp)
            val firstCircle = bandShift(pitch, start = 16.dp, avatar = 68.dp) + (pitch - 68.dp) / 2
            assertEquals(16f, firstCircle.value, 0.01f)
        }
    }

    @Test
    fun threeEntriesAndSixtyPercentOfAFourthAreVisible() {
        for (width in listOf(360.dp, 390.dp, 412.dp, 600.dp)) {
            val pitch = bandPitch(width, start = 16.dp, avatar = 68.dp)
            val shift = bandShift(pitch, start = 16.dp, avatar = 68.dp)
            assertEquals(3.6f, (width - shift) / pitch, 0.001f)
        }
    }
}
