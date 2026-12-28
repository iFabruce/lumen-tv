package app.lumen.iptv

import android.app.Activity
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.util.Util
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.ui.DefaultTimeBar
import androidx.media3.ui.PlayerView
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Formatter
import java.util.Locale

/**
 * Full-screen ExoPlayer: hardware decoding, MPEG-TS / HLS / MP4 / MKV, AC3 and
 * DTS sent to the TV or amplifier unless the volume is evened out (Leveler).
 * Live: up/down or CH± zap, OK shows the channel and its programme, OK again the
 * languages and subtitles, left opens the guide, right changes the sound mode.
 * Films and series: standard controls, next episode chained automatically.
 */
@OptIn(UnstableApi::class)
class PlayerActivity : Activity() {

    private data class Item(val url: String, val fallback: String?, val title: String, val subtitle: String?, val key: String?, val id: Int, val mark: String?, val alts: List<String>, val hls: Boolean, val resolveOnZap: Boolean)

    private lateinit var player: ExoPlayer
    /** What the controls drive: [player], or its wrapper for a replay. */
    private lateinit var shown: Player
    private lateinit var view: PlayerView
    private lateinit var infoBox: LinearLayout
    private lateinit var infoTitle: TextView
    private lateinit var infoSub: TextView
    private lateinit var nowBox: LinearLayout
    private lateinit var nowTitle: TextView
    private lateinit var nowBar: ProgressBar
    private lateinit var nowTimes: TextView
    private lateinit var status: TextView
    private lateinit var loader: LogoLoader
    private lateinit var tracksPanel: TracksPanel
    private lateinit var nowTracks: TextView
    private var tracksButton: ImageButton? = null

    private var items = listOf<Item>()
    private var live = false
    private var index = 0
    private var useFallback = false
    private var retries = 0
    private var failed = false
    private var serving = false
    /** Last moment this channel was really playing; 0 since the last zap. */
    private var playedAt = 0L

    // Programme kept by the server, watched like a film.
    private var replay: Replay? = null
    private var alt = 0
    private var loadedAt = 0L

    private val leveler = LevelerProcessor()
    private var soundButton: ImageButton? = null
    /** The sound leaves still encoded (Dolby, DTS): the TV decodes it, nothing to even out here. */
    private var encoded = false
    private var soundAsked = false

    // VOD progress, reported back to the page: key -> (position, duration) in ms.
    private val progress = LinkedHashMap<String, Pair<Long, Long>>()
    private var curKey: String? = null
    private var curPos = 0L
    private var curDur = 0L
    private var curMark: String? = null

    private val handler = Handler(Looper.getMainLooper())
    private val hideInfo = Runnable { fadeInfo(false) }
    private val hideNotice = Runnable { if (!failed) status.visibility = View.GONE }
    private val loadZapped = Runnable { loadLive() }
    private val reconnect = Runnable { loadLive(keepPicture = true) }
    private val stuck = Runnable { if (live && !failed && player.playWhenReady) reconnectLive() }
    private val sample = object : Runnable {
        override fun run() {
            if (!live && !failed) {
                if (shown.currentPosition > 0) curPos = shown.currentPosition
                if (shown.duration != C.TIME_UNSET) curDur = shown.duration
                // Written as it plays: nothing is lost if the TV is switched off.
                if (player.isPlaying) store()
            }
            handler.postDelayed(this, 3000)
        }
    }

    private val http by lazy {
        DefaultHttpDataSource.Factory()
            .setUserAgent(NativeProxy.UA)
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(10_000)
            // A silent channel is dead sooner than a slow film.
            .setReadTimeoutMs(if (live) 12_000 else 20_000)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val json = request
        if (json == null || !parse(json)) return finish()

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        leveler.mode = LevelerChoice.get(this)
        buildUi()
        hideSystemBars() // needs the decor view created by setContentView

        player = ExoPlayer.Builder(this, LevelerRenderers(this, leveler).setEnableDecoderFallback(true))
            .setLoadControl(Reserve(live))
            .build()
        TrackChoice.apply(this, player)
        player.addListener(listener)
        player.addAnalyticsListener(object : AnalyticsListener {
            override fun onAudioTrackInitialized(time: AnalyticsListener.EventTime, config: AudioSink.AudioTrackConfig) {
                encoded = !Util.isEncodingLinearPcm(config.encoding)
                if (soundAsked && encoded && leveler.mode != Leveler.Mode.OFF) notice(labelText(R.string.lumen_your_tv_decodes_dolby_or_dts_audio_nlumen_can_t_balanc))
                soundAsked = false
            }
        })
        shown = replay?.let { ReplayPlayer(player, it, ::loadReplay) } ?: player
        view.player = shown

        if (live) {
            view.useController = false
            view.setOnClickListener { infoOrTracks() }
            loadLive()
        } else {
            view.useController = true
            view.controllerShowTimeoutMs = 3500
            view.setShowNextButton(items.size > 1)
            view.setShowPreviousButton(items.size > 1)
            val startAt = (JSONObject(json).optDouble("startAt", 0.0) * 1000).toLong()
            curKey = items[index].key
            curMark = items[index].mark
            val r = shown
            if (r is ReplayPlayer) r.start(startAt)
            else {
                player.setMediaSources(items.map { source(it, it.url) }, index, startAt)
                player.prepare()
            }
            player.playWhenReady = true
            if (startAt > 0) notice(labelText(R.string.lumen_resuming_at) + Util.getStringForTime(StringBuilder(), Formatter(), startAt))
            handler.post(sample)
            view.requestFocus()
        }
        showInfo()
    }

    private fun parse(json: String): Boolean = try {
        val o = JSONObject(json)
        live = o.optBoolean("live")
        val arr: JSONArray = o.getJSONArray("items")
        items = (0 until arr.length()).mapNotNull { i ->
            val it = arr.getJSONObject(i)
            val url = it.optString("url")
            val resolve = live && it.optBoolean("resolveOnZap") && it.optInt("id") > 0
            if (!safe(url) && !(resolve && url.isEmpty())) null
            else Item(
                url,
                it.optString("fallback").takeIf { f -> safe(f) },
                it.optString("title"),
                it.optString("subtitle").ifEmpty { null },
                it.optString("key").ifEmpty { null },
                it.optInt("id"),
                it.optJSONObject("mark")?.toString(),
                it.optJSONArray("alts")?.let { a -> (0 until a.length()).map(a::getString).filter(::safe) }.orEmpty(),
                it.optBoolean("hls"),
                resolve,
            )
        }
        replay = o.optJSONObject("replay")?.let { r -> Replay(r.getString("start"), r.getInt("minutes")) }
        index = o.optInt("index").coerceIn(0, (items.size - 1).coerceAtLeast(0))
        items.isNotEmpty()
    } catch (e: Exception) {
        false
    }

    private fun safe(url: String) = Uri.parse(url).scheme?.lowercase().let { it == "http" || it == "https" }

    private fun source(item: Item, url: String): MediaSource {
        val media = MediaItem.Builder().setUri(url).setMediaId(item.key ?: url).build()
        return if (item.hls || isHls(url)) {
            HlsMediaSource.Factory(http).setAllowChunklessPreparation(true).createMediaSource(media)
        } else {
            ProgressiveMediaSource.Factory(http).createMediaSource(media)
        }
    }

    private fun isHls(url: String): Boolean {
        val path = Uri.parse(url).path.orEmpty().lowercase()
        return path.endsWith(".m3u8") || path.endsWith(".m3u")
    }

    // ---- replays ---------------------------------------------------------

    /** Asks the server for the programme from [offset] on; the other addresses are tried in turn. */
    private fun loadReplay(offset: Long) {
        val item = items[index]
        val template = (listOf(item.url) + item.alts)[alt]
        loadedAt = offset
        failed = false
        player.setMediaSource(source(item, replay!!.url(template, offset)))
        player.prepare()
    }

    private fun replayError(refused: Boolean) {
        val r = shown as ReplayPlayer
        val at = maxOf(curPos, r.offset)
        when {
            !refused && retries < 2 -> { retries++; r.start(at) }
            alt < items[index].alts.size -> { alt++; retries = 0; r.start(at) }
            else -> fail(labelText(R.string.lumen_replay_unavailable_nyour_provider_no_longer_offers_it_))
        }
    }

    // ---- live -----------------------------------------------------------

    // The first URL is prepared before the activity opens. Resolve subsequent
    // links on demand, ignoring replies from a channel the viewer already left.
    private var initialLink = true
    private var linkTicket: String? = null
    private val linkTimeout = Runnable {
        linkTicket = null
        fail(labelText(R.string.lumen_channel_unavailable_npress_ok_to_retry_or_up_down_to_c))
    }

    fun receiveLink(ticket: String, url: String) {
        if (ticket != linkTicket || isFinishing) return
        handler.removeCallbacks(linkTimeout)
        linkTicket = null
        if (!safe(url)) {
            fail(labelText(R.string.lumen_channel_unavailable_npress_ok_to_retry_or_up_down_to_c))
            return
        }
        startStream(items[index], url)
    }

    private fun loadLive(keepPicture: Boolean = false) {
        handler.removeCallbacks(reconnect)
        view.setKeepContentOnPlayerReset(keepPicture)
        val item = items[index]
        failed = false
        status.visibility = View.GONE
        if (item.resolveOnZap && !initialLink) {
            val ticket = SystemClock.elapsedRealtimeNanos().toString()
            linkTicket = ticket
            loader.show(true)
            handler.removeCallbacks(linkTimeout)
            handler.postDelayed(linkTimeout, 30000)
            MainActivity.current?.js("window.lumenChannelLink('$ticket', ${item.id})")
            return
        }
        initialLink = false
        startStream(item, if (useFallback && item.fallback != null) item.fallback else item.url)
    }

    private fun startStream(item: Item, url: String) {
        player.setMediaSource(source(item, url))
        // The same channel again: ExoPlayer opens it by itself if the provider hangs up,
        // while the reserve is still playing.
        if (!item.resolveOnZap && !item.hls && !isHls(url)) player.addMediaSource(source(item, url))
        player.prepare()
        player.playWhenReady = true
    }

    /** It worked a moment ago: a busy provider often refuses for a few seconds. Insists. */
    private fun reconnectLive() {
        if (++retries % 3 == 0 && items[index].fallback != null) useFallback = !useFallback
        loader.show(true)
        handler.removeCallbacks(reconnect)
        handler.postDelayed(reconnect, (500L shl (retries - 1).coerceAtMost(4)))
    }

    private fun zap(delta: Int) {
        if (items.size < 2) return
        handler.removeCallbacks(linkTimeout)
        linkTicket = null
        index = (index + delta).mod(items.size)
        useFallback = false
        retries = 0
        playedAt = 0
        TrackChoice.apply(this, player)
        handler.removeCallbacks(reconnect)
        showInfo()
        // Holding the key scrolls through channels; the stream switches once it stops.
        handler.removeCallbacks(loadZapped)
        handler.postDelayed(loadZapped, 350)
    }

    private val listener = object : Player.Listener {
        override fun onPlayerError(error: PlaybackException) {
            if (error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW) {
                player.seekToDefaultPosition()
                player.prepare()
                return
            }
            val code = (error.cause as? HttpDataSource.InvalidResponseCodeException)?.responseCode ?: 0
            val refused = code in 400..499
            if (live) {
                val item = items[index]
                when {
                    playedAt > 0 && SystemClock.elapsedRealtime() - playedAt < 120_000 -> reconnectLive()
                    // Refused or failing twice: try the other format (TS <-> HLS).
                    !useFallback && item.fallback != null && (refused || retries >= 1) -> {
                        useFallback = true
                        retries = 0
                        loadLive()
                    }
                    !refused && retries < 3 -> {
                        retries++
                        loader.show(true)
                        handler.postDelayed({ loadLive() }, 1000L * retries)
                    }
                    else -> fail(labelText(R.string.lumen_channel_unavailable_npress_ok_to_retry_or_up_down_to_c))
                }
            } else if (replay != null) {
                replayError(refused)
            } else if (!refused && retries < 5) {
                retries++
                loader.show(true)
                handler.postDelayed({ player.prepare() }, 700L * retries) // resumes at the same position
            } else {
                fail(labelText(R.string.lumen_playback_failed_0_npress_back_to_exit, error.errorCodeName))
            }
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (isPlaying) {
                retries = 0
                status.visibility = View.GONE
            }
            if (isPlaying || playedAt > 0) playedAt = SystemClock.elapsedRealtime()
        }

        override fun onTracksChanged(tracks: Tracks) = showTracks()

        override fun onPlaybackStateChanged(state: Int) {
            // Idle: between two attempts, the logo stays.
            if (state == Player.STATE_BUFFERING) loader.show(true) else if (state != Player.STATE_IDLE) loader.show(false)
            handler.removeCallbacks(stuck)
            if (live && state == Player.STATE_BUFFERING) {
                if (playedAt > 0) Reserve.stalled(SystemClock.elapsedRealtime())
                handler.postDelayed(stuck, 25_000)
            }
            // A channel has no end: the provider hung up.
            if (live && state == Player.STATE_ENDED) return reconnectLive()
            if (!live && state == Player.STATE_ENDED) {
                // A server that hangs up in the middle of a match: goes on from there.
                val r = shown
                if (r is ReplayPlayer && curPos - loadedAt > 60_000 && r.duration - curPos > 5 * 60_000) return r.start(curPos)
                curKey?.let {
                    progress[it] = curDur to curDur
                    Progress.save(this@PlayerActivity, it, curDur, curDur, curMark)
                }
                curKey = null
                finish()
            }
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            if (live && reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
                // Second connection in use: keeps another one ready behind it.
                handler.post {
                    if (player.mediaItemCount != 2 || player.currentMediaItemIndex != 1) return@post
                    val item = items[index]
                    player.removeMediaItem(0)
                    player.addMediaSource(source(item, if (useFallback && item.fallback != null) item.fallback else item.url))
                }
            }
            if (live || replay != null) return
            val done = reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO
            curKey?.let {
                progress[it] = (if (done) curDur else curPos) to curDur
                Progress.save(this@PlayerActivity, it, if (done) curDur else curPos, curDur, curMark)
            }
            curKey = mediaItem?.mediaId
            curMark = items[player.currentMediaItemIndex].mark
            curPos = 0
            curDur = 0
            retries = 0
            index = player.currentMediaItemIndex
            showInfo()
        }
    }

    // ---- keys -----------------------------------------------------------

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (::tracksPanel.isInitialized && tracksPanel.open && event.keyCode !in VOLUME) {
            tracksPanel.key(event)
            return true
        }
        if (event.keyCode in TRACK_KEYS) {
            if (!down(event)) showTracksPanel()
            return true
        }
        if (live) {
            val handled = when (event.keyCode) {
                KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_CHANNEL_UP -> { if (down(event)) zap(1); true }
                KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_CHANNEL_DOWN -> { if (down(event)) zap(-1); true }
                KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> {
                    if (down(event)) {
                        if (failed) { retries = 0; useFallback = false; loadLive() } else if (event.repeatCount == 0) infoOrTracks()
                    }
                    true
                }
                KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_GUIDE -> {
                    if (down(event) && event.repeatCount == 0) MainActivity.current?.js("window.lumenOpen && window.lumenOpen('guide')")
                    true
                }
                KeyEvent.KEYCODE_DPAD_RIGHT -> { if (down(event) && event.repeatCount == 0) nextSound(); true }
                KeyEvent.KEYCODE_INFO -> { if (down(event)) showInfo(); true }
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_SPACE -> {
                    if (down(event)) player.playWhenReady = !player.playWhenReady
                    true
                }
                else -> false
            }
            if (handled) return true
        }
        return super.dispatchKeyEvent(event)
    }

    // ---- languages and subtitles ----------------------------------------

    /** OK on a channel: what is on, then the choices. */
    private fun infoOrTracks() {
        if (infoBox.visibility == View.VISIBLE && TrackChoice.any(player)) showTracksPanel() else showInfo()
    }

    private fun showTracksPanel() {
        if (failed || !TrackChoice.any(player)) return
        handler.removeCallbacks(hideInfo)
        fadeInfo(false)
        view.hideController()
        tracksPanel.show(player) { if (!live) view.requestFocus() }
    }

    private fun showTracks() {
        val any = TrackChoice.any(player)
        tracksButton?.visibility = if (any) View.VISIBLE else View.GONE
        nowTracks.text = if (any) TrackChoice.summary(player) else ""
        nowTracks.visibility = if (live && any) View.VISIBLE else View.GONE
    }

    // ---- evened-out volume ----------------------------------------------

    private fun nextSound() {
        val modes = Leveler.Mode.entries
        val mode = modes[(leveler.mode.ordinal + 1) % modes.size]
        LevelerChoice.set(this, mode)
        setSound(mode)
    }

    /** Heard at once; only Dolby and DTS need the decoder to be chosen again. */
    fun setSound(mode: Leveler.Mode) {
        val switched = (mode == Leveler.Mode.OFF) != (leveler.mode == Leveler.Mode.OFF)
        leveler.mode = mode
        showSoundButton()
        notice(LevelerChoice.label(mode))
        val mime = player.audioFormat?.sampleMimeType
        if (!switched || failed || mime == null || mime !in SURROUND) return
        soundAsked = true
        if (live) loadLive() else if (replay != null) (shown as ReplayPlayer).start(shown.currentPosition) else {
            player.stop()
            player.prepare() // same position
        }
    }

    private fun showSoundButton() {
        soundButton?.apply {
            contentDescription = LevelerChoice.label(leveler.mode)
            alpha = if (leveler.mode == Leveler.Mode.OFF) 0.45f else 1f
        }
    }

    private fun notice(text: String) {
        if (failed) return
        showStatus(text)
        handler.removeCallbacks(hideNotice)
        handler.postDelayed(hideNotice, 2500)
    }

    /** Phone remote and voice commands (see RemoteKeys). */
    fun command(name: String, value: Int) {
        when (name) {
            "play" -> if (failed && live) { retries = 0; useFallback = false; loadLive() } else player.play()
            "pause" -> player.pause()
            "playpause" -> if (player.playWhenReady) player.pause() else player.play()
            "next" -> if (live) zap(1) else player.seekToNextMediaItem()
            "prev" -> if (live) zap(-1) else player.seekToPreviousMediaItem()
            "stop" -> finish()
            "seek" -> if (!live) {
                val end = shown.duration.takeIf { it != C.TIME_UNSET } ?: Long.MAX_VALUE
                shown.seekTo((shown.currentPosition + value * 1000L).coerceIn(0, end))
                view.showController()
            }
            "restart" -> if (!live) shown.seekTo(0)
        }
    }

    private fun down(e: KeyEvent) = e.action == KeyEvent.ACTION_DOWN

    // ---- result back to the page ---------------------------------------

    override fun onPause() {
        super.onPause()
        if (!::player.isInitialized) return
        if (!live) curKey?.let { key ->
            if (!failed && shown.currentPosition > 0) curPos = shown.currentPosition
            if (shown.duration != C.TIME_UNSET) curDur = shown.duration
            progress[key] = curPos to curDur
            store()
        }
        val list = JSONArray()
        for ((key, v) in progress) {
            if (v.second > 0) list.put(JSONObject().put("key", key).put("pos", v.first / 1000.0).put("dur", v.second / 1000.0))
        }
        result = JSONObject().put("index", index).put("progress", list).toString()
    }

    private fun store() { curKey?.let { Progress.save(this, it, curPos, curDur, curMark) } }

    override fun onStart() {
        super.onStart()
        if (!::player.isInitialized) return
        current = this
        Reminders.onStart(this)
        if (MainActivity.current?.isTv == true) {
            serving = true
            RemoteServer.onStart(this)
        }
    }

    override fun finish() {
        if (current === this) current = null
        super.finish()
    }

    override fun onStop() {
        super.onStop()
        Reminders.onStop(this)
        Updater.onStop(this)
        if (current === this) current = null
        if (serving) RemoteServer.onStop()
        serving = false
        // Never keep a stream (and an IPTV connection slot) running in the background.
        if (!isFinishing) finish()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        if (::player.isInitialized) player.release()
        super.onDestroy()
    }

    // ---- UI -------------------------------------------------------------

    private fun showInfo() {
        val item = items[index]
        infoTitle.text = item.title.replace(PREFIX, "")
        infoSub.text = item.subtitle
        infoSub.visibility = if (live || item.subtitle.isNullOrEmpty()) View.GONE else View.VISIBLE
        nowBox.visibility = View.GONE
        // The page knows the programmes: it answers through programme().
        if (live && item.id > 0) MainActivity.current?.js("window.lumenNowNext && window.lumenNowNext(${item.id})")
        fadeInfo(true)
        handler.removeCallbacks(hideInfo)
        handler.postDelayed(hideInfo, if (live) 6000 else 4000)
    }

    /** What is on, for channel [id]: {title, start, end, next, nextStart}. */
    fun programme(id: Int, json: String) {
        if (!live || items[index].id != id) return
        val p = try { JSONObject(json) } catch (_: Exception) { return }
        val title = p.optString("title")
        val start = p.optLong("start")
        val end = p.optLong("end")
        val next = p.optString("next")
        if (title.isEmpty() && next.isEmpty()) return
        val hour = SimpleDateFormat("HH:mm", uiLocale)
        nowTitle.text = title
        nowTitle.visibility = if (title.isEmpty()) View.GONE else View.VISIBLE
        nowBar.visibility = if (end > start) View.VISIBLE else View.GONE
        if (end > start) nowBar.progress = ((System.currentTimeMillis() - start) * 1000 / (end - start)).toInt()
        nowTimes.text = listOfNotNull(
            if (end > start) labelText(R.string.lumen_minutes_remaining, ((end - System.currentTimeMillis()) / 60_000).coerceAtLeast(1)) else null,
            if (next.isNotEmpty()) "${hour.format(Date(p.optLong("nextStart")))}  $next" else null,
        ).joinToString("     ·     ")
        nowBox.visibility = View.VISIBLE
    }

    private fun fadeInfo(show: Boolean) {
        infoBox.animate().cancel()
        if (show) infoBox.visibility = View.VISIBLE
        infoBox.animate().alpha(if (show) 1f else 0f).setDuration(if (show) 180 else 260)
            .withEndAction { if (!show) infoBox.visibility = View.GONE }
    }

    private fun showStatus(text: String) {
        status.text = text
        // Under the logo when both show.
        status.translationY = if (failed) 0f else dp(96).toFloat()
        status.visibility = View.VISIBLE
    }

    private fun fail(text: String) {
        failed = true
        loader.show(false)
        showStatus(text)
    }

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    private fun buildUi() {
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        view = PlayerView(this).apply {
            setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER) // the logo does it
            keepScreenOn = true
        }
        root.addView(view, FrameLayout.LayoutParams(-1, -1))

        view.findViewById<DefaultTimeBar>(androidx.media3.ui.R.id.exo_progress)?.apply {
            setPlayedColor(getColor(R.color.beam))
            setScrubberColor(getColor(R.color.paper))
        }

        // Next to the subtitles and settings buttons, for films and series.
        view.findViewById<ViewGroup>(androidx.media3.ui.R.id.exo_basic_controls)?.let { bar ->
            soundButton = ImageButton(this, null, 0, androidx.media3.ui.R.style.ExoStyledControls_Button_Bottom).apply {
                setImageResource(R.drawable.ic_even)
                isFocusable = true
                setOnClickListener {
                    nextSound()
                    view.showController()
                }
            }
            bar.addView(soundButton, 0)
            tracksButton = ImageButton(this, null, 0, androidx.media3.ui.R.style.ExoStyledControls_Button_Bottom).apply {
                setImageResource(R.drawable.ic_tracks)
                contentDescription = labelText(R.string.lumen_audio_and_subtitles)
                isFocusable = true
                visibility = View.GONE
                setOnClickListener { showTracksPanel() }
            }
            bar.addView(tracksButton, 0)
            showSoundButton()
        }

        fun label(size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
            setTextColor(color)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
            typeface = if (bold) Fonts.bold(context) else Fonts.medium(context)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        val paper = getColor(R.color.paper)
        val soft = 0xFFCBC8DA.toInt()

        // Over the picture: a glass panel at the bottom for channels, a band at the top for films (controls are below).
        infoBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            if (live) {
                setPadding(dp(28), dp(20), dp(28), dp(20))
                background = Glass.panel(context, 22, 0xD92A2442.toInt(), 0xB8141022.toInt(), 0x8007060D.toInt())
            } else {
                setPadding(dp(48), dp(28), dp(48), dp(96))
                background = GradientDrawable(
                    GradientDrawable.Orientation.TOP_BOTTOM,
                    intArrayOf(0xE007060D.toInt(), 0x9007060D.toInt(), 0x0007060D),
                )
            }
            alpha = 0f
            visibility = View.GONE
        }
        infoTitle = label(if (live) 17f else 28f, if (live) soft else paper, bold = true)
        infoSub = label(15f, soft)
        infoBox.addView(infoTitle)
        infoBox.addView(infoSub)

        nowBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        nowTitle = label(26f, paper, bold = true)
        nowBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 1000
            progressTintList = ColorStateList.valueOf(getColor(R.color.beam))
            progressBackgroundTintList = ColorStateList.valueOf(0x66FFFFFF)
        }
        nowTimes = label(15f, soft)
        nowBox.addView(nowTitle, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(2) })
        nowBox.addView(nowBar, LinearLayout.LayoutParams(-1, dp(4)).apply { topMargin = dp(8); bottomMargin = dp(8) })
        nowBox.addView(nowTimes)
        infoBox.addView(nowBox, LinearLayout.LayoutParams(-1, -2))
        nowTracks = label(15f, soft).apply { visibility = View.GONE }
        infoBox.addView(nowTracks, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
        root.addView(infoBox, FrameLayout.LayoutParams(-1, -2, if (live) Gravity.BOTTOM else Gravity.TOP).apply {
            if (live) setMargins(dp(28), 0, dp(28), dp(24))
        })

        loader = LogoLoader(this)
        root.addView(loader, FrameLayout.LayoutParams(dp(78), dp(96), Gravity.CENTER))

        status = TextView(this).apply {
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            typeface = Fonts.medium(context)
            gravity = Gravity.CENTER
            setPadding(dp(24), dp(16), dp(24), dp(16))
            background = Glass.panel(context, 18)
            visibility = View.GONE
        }
        root.addView(status, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        tracksPanel = TracksPanel(this, root)
        setContentView(root)
    }

    private fun hideSystemBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
            window.insetsController?.let {
                it.hide(WindowInsets.Type.systemBars())
                it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        }
    }

    companion object {
        private val TRACK_KEYS = setOf(KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_CAPTIONS, KeyEvent.KEYCODE_MEDIA_AUDIO_TRACK)
        private val VOLUME = setOf(KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN, KeyEvent.KEYCODE_VOLUME_MUTE)

        private val SURROUND = setOf(
            MimeTypes.AUDIO_AC3, MimeTypes.AUDIO_E_AC3, MimeTypes.AUDIO_E_AC3_JOC, MimeTypes.AUDIO_AC4, MimeTypes.AUDIO_TRUEHD,
            MimeTypes.AUDIO_DTS, MimeTypes.AUDIO_DTS_HD, MimeTypes.AUDIO_DTS_EXPRESS,
        )

        /** "FR: ", "|FR| ": country prefix of the providers' names, not shown. */
        private val PREFIX = Regex("^\\W*(?:[A-Z]{2}|FRA|ENG|USA|VOSTFR)\\s*[|:\\]\\-–)]+\\s*(?=\\S)")

        // Passed in memory rather than in the Intent: a channel list can exceed the 1 MB Binder limit.
        private var request: String? = null
        private var result: String? = null

        /** The player on screen, if any. Main thread only. */
        var current: PlayerActivity? = null
            private set

        fun start(from: Activity, json: String) {
            request = json
            result = null
            from.startActivity(Intent(from, PlayerActivity::class.java))
        }

        fun takeResult(): String? = result.also { result = null }
    }
}
