package app.lumen.iptv

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.LoadControl
import androidx.media3.exoplayer.upstream.DefaultAllocator

/**
 * Starts after 1.5 s of buffer and keeps up to 50 s. After a freeze, a channel
 * waits for a larger reserve: rather one short wait than a string of freezes.
 */
@OptIn(UnstableApi::class)
class Reserve(private val live: Boolean) : DefaultLoadControl(
    DefaultAllocator(true, C.DEFAULT_BUFFER_SEGMENT_SIZE),
    15_000, 50_000, 1_500, 3_000, C.LENGTH_UNSET, false, 0, false,
) {
    override fun shouldStartPlayback(p: LoadControl.Parameters): Boolean {
        if (!live || !p.rebuffering) return super.shouldStartPlayback(p)
        // An HLS channel never has more than what its playlist holds.
        val most = if (p.targetLiveOffsetUs == C.TIME_UNSET) Long.MAX_VALUE else p.targetLiveOffsetUs / 2
        return p.bufferedDurationUs >= minOf(seconds * 1_000_000L, most)
    }

    companion object {
        private const val CALM = 10 * 60_000L
        private var seconds = 2
        private var stalledAt = 0L

        /** Shared by all channels: on a bad evening the next one is more careful too. */
        fun stalled(now: Long) {
            seconds = if (now - stalledAt > CALM) 4 else (seconds * 2).coerceAtMost(12)
            stalledAt = now
        }
    }
}
