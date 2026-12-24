package app.lumen.iptv

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

/** A programme kept by the server: `{start}` and `{minutes}` in the addresses say which part to send. */
class Replay(val start: String, val minutes: Int) {
    /** Address of the programme from [offset] ms on (whole minutes). */
    fun url(template: String, offset: Long): String {
        val skipped = (offset / 60_000).toInt()
        // Wall-clock arithmetic in the server's own time: no time zone involved.
        val format = SimpleDateFormat("yyyy-MM-dd:HH-mm", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }
        val from = format.format(format.parse(start)!!.time + skipped * 60_000L)
        return template.replace("{start}", from).replace("{minutes}", (minutes - skipped).coerceAtLeast(1).toString())
    }
}

/**
 * Lets a replay be browsed like a film. Most servers send it as one endless
 * stream without length: moving in it means asking for a later start.
 */
@OptIn(UnstableApi::class)
class ReplayPlayer(private val real: ExoPlayer, replay: Replay, private val load: (Long) -> Unit) : ForwardingPlayer(real) {
    private val total = replay.minutes * 60_000L
    /** Where the stream being played starts in the programme. */
    var offset = 0L
        private set

    private val native get() = real.isCurrentMediaItemSeekable && real.duration != C.TIME_UNSET

    fun start(at: Long) {
        offset = at.coerceIn(0, (total - 60_000).coerceAtLeast(0)) / 60_000 * 60_000
        load(offset)
    }

    override fun getCurrentPosition() = offset + real.currentPosition
    override fun getContentPosition() = currentPosition
    override fun getBufferedPosition() = offset + real.bufferedPosition
    override fun getContentBufferedPosition() = bufferedPosition
    override fun getDuration() = if (native) offset + real.duration else total
    override fun getContentDuration() = duration
    override fun isCurrentMediaItemSeekable() = true
    override fun isCurrentMediaItemLive() = false
    override fun isCurrentMediaItemDynamic() = false

    override fun seekTo(positionMs: Long) {
        val to = positionMs.coerceIn(0, duration)
        if (native && to >= offset) real.seekTo(to - offset) else start(to)
    }
    override fun seekTo(mediaItemIndex: Int, positionMs: Long) = seekTo(if (positionMs == C.TIME_UNSET) 0 else positionMs)
    override fun seekBack() = seekTo(currentPosition - STEP_BACK)
    override fun seekForward() = seekTo(currentPosition + STEP)
    override fun getSeekBackIncrement() = STEP_BACK
    override fun getSeekForwardIncrement() = STEP

    // Without the timeline, the controls rely on the length and position above.
    override fun isCommandAvailable(command: Int) = when (command) {
        Player.COMMAND_GET_TIMELINE -> false
        in SEEK -> true
        else -> super.isCommandAvailable(command)
    }
    override fun getAvailableCommands(): Player.Commands =
        super.getAvailableCommands().buildUpon().addAll(*SEEK).remove(Player.COMMAND_GET_TIMELINE).build()

    private companion object {
        /** Whole minutes: the servers know nothing finer. */
        const val STEP = 60_000L
        const val STEP_BACK = 60_000L
        val SEEK = intArrayOf(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM, Player.COMMAND_SEEK_BACK, Player.COMMAND_SEEK_FORWARD)
    }
}
