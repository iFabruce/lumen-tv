package app.lumen.iptv

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.Log
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import androidx.media3.exoplayer.mediacodec.MediaCodecUtil
import java.nio.ByteBuffer

/** Puts the [Leveler] between the decoder and the speakers. */
@OptIn(UnstableApi::class)
class LevelerProcessor : BaseAudioProcessor() {
    @Volatile var mode = Leveler.Mode.OFF
        set(value) {
            field = value
            leveler?.mode = value
        }
    private var leveler: Leveler? = null
    private var logged = 0

    // Always in the chain, even when off: switching it is then instant.
    override fun onConfigure(format: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (format.encoding != C.ENCODING_PCM_16BIT) throw AudioProcessor.UnhandledAudioFormatException(format)
        return format
    }

    override fun queueInput(input: ByteBuffer) {
        val l = leveler ?: return
        val samples = input.remaining() / 2
        if (samples == 0) return
        val out = replaceOutputBuffer(l.room(samples) * 2)
        repeat(samples) { l.write(input.getShort() / 32768f) { block, n -> put(out, block, n) } }
        out.flip()
        if (BuildConfig.DEBUG && ++logged % 40 == 0) Log.d("Leveler", "$mode ${"%.1f".format(l.correction)} dB, ${inputAudioFormat.channelCount} ch")
    }

    private fun put(out: ByteBuffer, block: FloatArray, n: Int) {
        for (i in 0 until n) out.putShort(Math.round(block[i] * 32768f).coerceIn(-32768, 32767).toShort())
    }

    override fun onQueueEndOfStream() {
        val l = leveler ?: return
        val out = replaceOutputBuffer(l.room(l.block * inputAudioFormat.channelCount * 8) * 2)
        l.drain { block, n -> put(out, block, n) }
        out.flip()
    }

    override fun onFlush() {
        val f = inputAudioFormat
        val l = leveler
        if (l != null && l.fits(f.sampleRate, f.channelCount)) l.clear()
        else leveler = Leveler(f.sampleRate, f.channelCount).also { it.mode = mode }
    }

    override fun onReset() {
        leveler = null
    }
}

/**
 * Dolby and DTS usually go to the TV still encoded: nothing can be evened out
 * then. While the leveler is on, they are decoded here whenever the device
 * knows how; otherwise they still go through, untouched, rather than silent.
 */
@OptIn(UnstableApi::class)
class LevelerRenderers(context: Context, private val leveler: LevelerProcessor) : DefaultRenderersFactory(context) {
    override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioTrackPlaybackParams: Boolean): AudioSink {
        val sink = DefaultAudioSink.Builder(context)
            .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
            .setAudioProcessors(arrayOf(leveler))
            .build()
        return object : ForwardingAudioSink(sink) {
            private fun hidden(f: Format) = leveler.mode != Leveler.Mode.OFF && f.sampleMimeType != MimeTypes.AUDIO_RAW && decodable(f)
            override fun supportsFormat(format: Format) = !hidden(format) && super.supportsFormat(format)
            override fun getFormatSupport(format: Format) = if (hidden(format)) SINK_FORMAT_UNSUPPORTED else super.getFormatSupport(format)
        }
    }

    private fun decodable(f: Format) = try {
        MediaCodecUtil.getDecoderInfosSoftMatch(androidx.media3.exoplayer.mediacodec.MediaCodecSelector.DEFAULT, f, false, false)
            .any { it.isFormatSupported(f) }
    } catch (_: Exception) {
        false
    }
}

/** The viewer's choice, shared by the settings, the voice and the player. */
object LevelerChoice {
    private fun prefs(c: Context) = c.getSharedPreferences("sound", Context.MODE_PRIVATE)
    fun get(c: Context) = Leveler.Mode.entries.firstOrNull { it.name == prefs(c).getString("leveler", null) } ?: Leveler.Mode.NORMAL
    fun set(c: Context, mode: Leveler.Mode) = prefs(c).edit().putString("leveler", mode.name).apply()
    fun label(mode: Leveler.Mode) = when (mode) {
        Leveler.Mode.OFF -> tr("Son d’origine", "Original audio")
        Leveler.Mode.NORMAL -> tr("Volume équilibré", "Balanced volume")
        Leveler.Mode.NIGHT -> tr("Volume équilibré, mode nuit", "Balanced volume, night mode")
    }
}
