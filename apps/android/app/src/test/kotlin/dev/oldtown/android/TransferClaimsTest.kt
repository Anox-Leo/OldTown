package dev.oldtown.android

import dev.oldtown.android.files.TransferClaims
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class TransferClaimsTest {
    @Test
    fun aFileIsClaimedOnceUntilReleased() {
        val claims = TransferClaims()
        assertEquals(listOf("m1/a", "m1/b"), claims.claim(listOf("m1/a", "m1/b")))
        assertEquals(listOf("m1/c"), claims.claim(listOf("m1/a", "m1/b", "m1/c")))
        assertTrue(claims.isActive("m1/b"))
        claims.release("m1/b")
        assertFalse(claims.isActive("m1/b"))
        assertEquals(listOf("m1/b"), claims.claim(listOf("m1/b", "m1/c")))
    }

    @Test
    fun aRepeatedIdIsClaimedOnce() {
        assertEquals(listOf("m1"), TransferClaims().claim(listOf("m1", "m1")))
    }

    @Test
    fun theAutomaticDownloadAndDownloadAllNeverGetTheSameFile() {
        val claims = TransferClaims()
        val ids = (1..32).map { "m1/b$it" }
        val pool = Executors.newFixedThreadPool(8)
        val start = CountDownLatch(1)
        val results = (1..8).map {
            pool.submit<List<String>> {
                start.await()
                claims.claim(ids.shuffled())
            }
        }
        start.countDown()
        val won = results.flatMap { it.get(5, TimeUnit.SECONDS) }
        pool.shutdown()
        assertEquals(ids.sorted(), won.sorted())
    }
}
