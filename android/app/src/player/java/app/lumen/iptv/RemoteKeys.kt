package app.lumen.iptv

import android.app.Activity
import android.content.Context
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.KeyEvent
import org.json.JSONObject
import kotlin.math.roundToInt

/** Buttons of the phone remote, applied to the screen currently shown. Main thread only. */
object RemoteKeys {
    private val KEYS = mapOf(
        "up" to KeyEvent.KEYCODE_DPAD_UP,
        "down" to KeyEvent.KEYCODE_DPAD_DOWN,
        "left" to KeyEvent.KEYCODE_DPAD_LEFT,
        "right" to KeyEvent.KEYCODE_DPAD_RIGHT,
        "ok" to KeyEvent.KEYCODE_DPAD_CENTER,
        "back" to KeyEvent.KEYCODE_BACK,
    )

    fun press(key: String, value: Int = 0) {
        val player = PlayerActivity.current
        val activity: Activity = player ?: MainActivity.current ?: return
        val code = KEYS[key]
        if (code != null) {
            val t = SystemClock.uptimeMillis()
            activity.dispatchKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_DOWN, code, 0))
            activity.dispatchKeyEvent(KeyEvent(t, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, code, 0))
            return
        }
        when (key) {
            "volup" -> volume(activity, AudioManager.ADJUST_RAISE)
            "voldown" -> volume(activity, AudioManager.ADJUST_LOWER)
            "mute" -> volume(activity, AudioManager.ADJUST_TOGGLE_MUTE)
            "muteon" -> volume(activity, AudioManager.ADJUST_MUTE)
            "muteoff" -> volume(activity, AudioManager.ADJUST_UNMUTE)
            else -> player?.command(key, value)
        }
    }

    // ---- volume asked by voice ----------------------------------------------

    private val handler = Handler(Looper.getMainLooper())
    private fun audio(context: Context) = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private fun percent(audio: AudioManager, index: Int) =
        (index * 100f / audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)).roundToInt()

    /** {"level":0-100,"fixed":bool}; fixed: the sound is set by the TV or amplifier behind the box. */
    fun volumeState(context: Context): String {
        val audio = audio(context)
        return JSONObject()
            .put("level", percent(audio, audio.getStreamVolume(AudioManager.STREAM_MUSIC)))
            .put("fixed", audio.isVolumeFixed)
            .toString()
    }

    /**
     * Goes to [target] %, never above [max] %, rounding down. Up: one step at a
     * time, so a misheard number leaves time to react; down: at once.
     */
    fun setVolume(context: Context, target: Int, max: Int): Int {
        val audio = audio(context)
        val steps = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        val from = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
        val now = percent(audio, from)
        val limit = max.coerceIn(0, 100)
        val wanted = target.coerceIn(0, limit)
        var to = wanted * steps / 100
        // "A little louder" must do something even when the device only has 15 steps.
        if (wanted > now && to <= from) to = if (percent(audio, from + 1) <= limit) from + 1 else from
        if (wanted < now && to >= from) to = from - 1
        to = to.coerceIn(0, steps)
        ramp(audio, from, to)
        return percent(audio, to)
    }

    private fun ramp(audio: AudioManager, from: Int, to: Int) {
        handler.removeCallbacksAndMessages(null)
        val next = if (to > from) from + 1 else to
        try {
            audio.setStreamVolume(AudioManager.STREAM_MUSIC, next, AudioManager.FLAG_SHOW_UI)
        } catch (_: SecurityException) {
            return // "Do not disturb" on some devices
        }
        if (next < to) handler.postDelayed({ ramp(audio, next, to) }, (1200L / (to - from)).coerceIn(30, 120))
    }

    private fun volume(context: Context, direction: Int) {
        handler.removeCallbacksAndMessages(null) // a button stops a voice command under way
        val audio = audio(context)
        try {
            audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, direction, AudioManager.FLAG_SHOW_UI)
        } catch (_: SecurityException) {
            // "Do not disturb" on some devices
        }
    }
}
