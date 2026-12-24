package app.lumen.iptv

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Random
import kotlin.math.abs
import kotlin.math.log10
import kotlin.math.pow

class LevelerTest {
    private val rate = 48_000
    private val random = Random(1)

    /** Stereo noise in 200 ms syllables, RMS level in dB. */
    private fun sound(seconds: Double, db: Double) = FloatArray((seconds * rate).toInt() * 2) { i ->
        val on = i / 2 / (rate / 5) % 4 != 3
        if (on) (random.nextGaussian() * 10.0.pow(db / 20)).toFloat().coerceIn(-1f, 1f) else 0f
    }

    private fun run(x: FloatArray, mode: Leveler.Mode, channels: Int = 2): FloatArray {
        val l = Leveler(rate, channels).also { it.mode = mode }
        val out = ArrayList<Float>(x.size)
        x.forEach { s -> l.write(s) { b, n -> for (i in 0 until n) out.add(b[i]) } }
        l.drain { b, n -> for (i in 0 until n) out.add(b[i]) }
        return out.toFloatArray()
    }

    private fun db(x: FloatArray, from: Double, to: Double): Double {
        val part = x.copyOfRange((from * rate).toInt() * 2, (to * rate).toInt() * 2)
        return 10 * log10(part.sumOf { (it * it).toDouble() } / part.size)
    }

    private val film = sound(8.0, -38.0) + sound(4.0, -10.0) + sound(8.0, -38.0)

    @Test fun offChangesNothing() = assertArrayEquals(film, run(film, Leveler.Mode.OFF), 0f)

    @Test fun keepsEverySample() {
        for (extra in listOf(0, 2, 118, 240)) assertEquals(9600 + extra, run(FloatArray(9600 + extra) { 0.1f }, Leveler.Mode.NORMAL).size)
        assertEquals(6 * 1001, run(FloatArray(6 * 1001) { 0.1f }, Leveler.Mode.NIGHT, 6).size)
    }

    @Test fun evensOutVoicesAndAction() {
        for ((mode, spread) in listOf(Leveler.Mode.NORMAL to 13.0, Leveler.Mode.NIGHT to 9.0)) {
            val y = run(film, mode)
            val voices = db(y, 4.0, 8.0)
            val action = db(y, 8.0, 12.0)
            val after = db(y, 16.0, 20.0)
            println("$mode voix $voices, action $action, voix ensuite $after")
            assertTrue("voices come up", voices > -30)
            assertTrue("spread ${action - voices}", action - voices < spread)
            assertTrue("voices are back after the action", abs(after - voices) < 1.5)
        }
    }

    @Test fun burstIsHeldFromItsFirstMoment() {
        val y = run(film, Leveler.Mode.NORMAL)
        println("50 premières ms ${db(y, 8.0, 8.05)}, suite ${db(y, 10.0, 12.0)}")
        assertTrue(db(y, 8.0, 8.05) < db(y, 10.0, 12.0) + 5)
        assertTrue(y.all { abs(it) <= 0.8901f })
    }

    @Test fun silenceIsNotAmplified() {
        val y = run(sound(4.0, -30.0) + FloatArray(rate * 20) { (random.nextGaussian() * 0.0003).toFloat() }, Leveler.Mode.NIGHT)
        assertTrue(db(y, 8.0, 14.0) < -50)
    }
}
