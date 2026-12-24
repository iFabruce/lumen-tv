package app.lumen.iptv

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.tan

/**
 * Evens out the sound of films and channels: quiet voices come up, sudden
 * action is held back, around the volume chosen on the TV.
 *
 * 1. A slow gain brings the programme to a target loudness (measured like
 *    broadcasters do, ITU-R BS.1770). It rises gently and holds in pauses, so
 *    the background does not swell between two sentences.
 * 2. A fast gain catches bursts. It sees 10 ms ahead: the sound is already
 *    lowered when the explosion comes out.
 * 3. No sample can go over the ceiling: never any clipping.
 *
 * No Android in here: tested on the computer (LevelerTest).
 */
class Leveler(private val rate: Int, private val channels: Int) {
    enum class Mode(val target: Float, val amount: Float, val boost: Float, val cut: Float, val margin: Float, val ratio: Float) {
        OFF(0f, 0f, 0f, 0f, 0f, 1f),
        NORMAL(-17f, 0.8f, 12f, 16f, 2f, 8f),
        NIGHT(-19f, 0.95f, 15f, 24f, 0f, 12f),
    }

    @Volatile var mode = Mode.OFF

    /** Frames per block: 2.5 ms. */
    val block = rate / 400
    private val size = block * channels
    private val ring = Array(LOOK + 1) { FloatArray(size) }
    private val safe = FloatArray(LOOK + 1) // highest gain each waiting block accepts
    private var waiting = 0 // complete blocks in the ring
    private var head = 0 // block being filled
    private var filled = 0 // samples in it

    private val hasCentre = channels == 3 || channels >= 6
    private val weights = FloatArray(channels) { c -> if (channels >= 6 && c == 3) 0.5f else if (c >= 4) 1.41f else 1f }
    private val filters = Array(channels) { Weighting(rate) }

    private val dt = block / rate.toFloat()
    private var body = 0f // power over 60 ms
    private var burst = 0f // power over 3 ms
    private var level = Float.NaN // loudness of the programme
    private var held = 0f
    private var wanted = 0f // dB
    private var centre = 1f
    private var gain = 1f // at the end of the last block played

    private fun follow(seconds: Float) = 1 - exp(-dt / seconds)
    private val bodyStep = follow(0.06f)
    private val burstStep = follow(0.003f)
    private val riseStep = follow(0.35f)
    private val downStep = follow(0.003f)
    private val upStep = follow(0.25f)
    private val centreStep = follow(0.2f)

    /** Current correction, in dB. */
    val correction get() = 20 * log10(gain)

    fun fits(rate: Int, channels: Int) = rate == this.rate && channels == this.channels

    /** After a seek: forgets the waiting sound, not the loudness of the film. */
    fun clear() {
        waiting = 0
        filled = 0
        body = 0f
        burst = 0f
        filters.forEach { it.clear() }
    }

    /** Most samples [write] can return for [samples] given. */
    fun room(samples: Int) = samples + size

    /** Takes one sample (channels interleaved); hands blocks to [out] as they are ready. */
    inline fun write(sample: Float, out: (FloatArray, Int) -> Unit) {
        if (push(sample)) pull()?.let { out(it, it.size) }
    }

    /** End of the film: what is still waiting. */
    fun drain(out: (FloatArray, Int) -> Unit) {
        val rest = filled
        if (rest > 0) {
            ring[head].fill(0f, rest, size)
            analyse()
        }
        while (waiting > 0) {
            val last = waiting == 1 && rest > 0
            play()?.let { out(it, if (last) rest else size) }
        }
    }

    @PublishedApi internal fun push(sample: Float): Boolean {
        ring[head][filled++] = sample
        if (filled < size) return false
        analyse()
        return true
    }

    @PublishedApi internal fun pull(): FloatArray? = if (waiting > LOOK - 1) play() else null

    private fun loudness(power: Float) = if (power < 1e-9f) -90f else -0.691f + 10 * log10(power)

    /** Measures the block just filled and updates the gain wanted. */
    private fun analyse() {
        val m = mode
        val x = ring[head]
        // In 5.1 the voices have their own speaker, often too quiet once mixed for a TV.
        centre += ((if (m == Mode.OFF) 1f else CENTRE) - centre) * centreStep
        if (hasCentre && abs(centre - 1) > 1e-3f) for (i in 2 until size step channels) x[i] *= centre

        var power = 0f
        var peak = 0f
        for (c in 0 until channels) {
            val f = filters[c]
            var sum = 0f
            var i = c
            while (i < size) {
                val v = x[i]
                peak = max(peak, abs(v))
                val k = f.next(v)
                sum += k * k
                i += channels
            }
            power += sum / block * weights[c]
        }
        body += (power - body) * bodyStep
        burst += (power - burst) * burstStep

        val now = loudness(body)
        if (now > SILENCE) {
            if (level.isNaN()) level = now
            if (now > level - 1) held = HOLD else held -= dt
            if (now > level) level += (now - level) * riseStep
            else if (held <= 0) level = max(now, level - FALL * dt)
        }

        var db = 0f
        if (m != Mode.OFF && !level.isNaN()) {
            db = ((m.target - level) * m.amount).coerceIn(-m.cut, m.boost)
            val over = loudness(burst) + db - (m.target + m.margin)
            if (over > 0) db -= over * (1 - 1 / m.ratio)
        }
        wanted += (db - wanted) * if (db < wanted) downStep else upStep
        val ceiling = if (m == Mode.OFF && centre < 1.001f) 1f else CEILING
        safe[head] = if (peak < 1e-6f) 100f else ceiling / peak

        head = (head + 1) % ring.size
        filled = 0
        waiting++
    }

    /** Oldest block, with a gain sliding from the previous one's. */
    private fun play(): FloatArray? {
        if (waiting == 0) return null
        val at = (head - waiting + ring.size) % ring.size
        var next = if (abs(wanted) < 0.01f) 1f else 10f.pow(wanted / 20)
        // Both ends of the slide respect every block they touch, so the slide does too.
        for (i in 0 until waiting) next = min(next, safe[(at + i) % ring.size])
        val from = min(gain, safe[at])
        val x = ring[at]
        if (from != 1f || next != 1f) {
            val step = (next - from) / block
            var g = from
            var i = 0
            while (i < size) {
                g += step
                for (c in 0 until channels) x[i + c] *= g
                i += channels
            }
        }
        gain = next
        waiting--
        return x
    }

    /** Loudness weighting of BS.1770: the ear hears less bass and more treble. */
    private class Weighting(rate: Int) {
        private val shelf: Biquad
        private val bass: Biquad

        init {
            val k = tan(PI * 1681.974 / rate)
            val vh = 10.0.pow(3.99984 / 20)
            val vb = vh.pow(0.4996668)
            val a0 = 1 + k / 0.7071752 + k * k
            shelf = Biquad(
                (vh + vb * k / 0.7071752 + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / 0.7071752 + k * k) / a0,
                2 * (k * k - 1) / a0, (1 - k / 0.7071752 + k * k) / a0,
            )
            val h = tan(PI * 38.13547 / rate)
            val b0 = 1 + h / 0.5003270 + h * h
            bass = Biquad(1.0, -2.0, 1.0, 2 * (h * h - 1) / b0, (1 - h / 0.5003270 + h * h) / b0)
        }

        fun next(x: Float) = bass.next(shelf.next(x.toDouble())).toFloat()
        fun clear() {
            shelf.clear()
            bass.clear()
        }
    }

    private class Biquad(val b0: Double, val b1: Double, val b2: Double, val a1: Double, val a2: Double) {
        private var z1 = 0.0
        private var z2 = 0.0
        fun next(x: Double): Double {
            val y = b0 * x + z1
            z1 = b1 * x - a1 * y + z2
            z2 = b2 * x - a2 * y + 1e-20 // no denormals: very slow on small processors
            return y
        }

        fun clear() {
            z1 = 0.0
            z2 = 0.0
        }
    }

    private companion object {
        const val LOOK = 4 // blocks seen ahead: 10 ms
        const val SILENCE = -52f
        const val HOLD = 0.45f // s: a breath between two sentences
        const val FALL = 8f // dB/s, once the action is over
        const val CENTRE = 1.35f
        const val CEILING = 0.89f // -1 dB
    }
}
