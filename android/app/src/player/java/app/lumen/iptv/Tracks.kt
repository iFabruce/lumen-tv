package app.lumen.iptv

import android.app.Activity
import android.content.Context
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import java.util.Locale

/** Usual language and subtitles, kept from one film or channel to the next. */
object TrackChoice {
    private fun prefs(c: Context) = c.getSharedPreferences("tracks", Context.MODE_PRIVATE)

    fun apply(c: Context, player: Player) {
        val p = prefs(c)
        val text = p.getString("text", null)
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
            .clearOverrides()
            .setPreferredAudioLanguage(p.getString("audio", "fr"))
            .setPreferredTextLanguage(text?.ifEmpty { null })
            // Never chosen: only the subtitles a film imposes (foreign dialogue).
            .setIgnoredTextSelectionFlags(C.SELECTION_FLAG_DEFAULT)
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, text == "")
            .build()
    }

    /** [group] null: no subtitles. */
    fun choose(c: Context, player: Player, type: Int, group: Tracks.Group?) {
        val language = group?.getTrackFormat(0)?.language?.takeIf { it != C.LANGUAGE_UNDETERMINED }
        val edit = prefs(c).edit()
        if (type == C.TRACK_TYPE_AUDIO) language?.let { edit.putString("audio", it) }
        else if (group == null) edit.putString("text", "")
        else language?.let { edit.putString("text", it) }
        edit.apply()
        val b = player.trackSelectionParameters.buildUpon().clearOverridesOfType(type).setTrackTypeDisabled(type, group == null)
        if (group != null) {
            val usable = (0 until group.length).filter(group::isTrackSupported)
            b.setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, usable))
        }
        player.trackSelectionParameters = b.build()
    }

    fun groups(player: Player, type: Int) = player.currentTracks.groups.filter { it.type == type }

    /** Something to choose from. */
    fun any(player: Player) = groups(player, C.TRACK_TYPE_AUDIO).size > 1 || groups(player, C.TRACK_TYPE_TEXT).isNotEmpty()

    /** "Français   ·   Sous-titres : non" */
    fun summary(player: Player): String {
        fun now(type: Int) = groups(player, type).let { all -> all.indexOfFirst { it.isSelected }.takeIf { it >= 0 }?.let { names(all)[it] } }
        val text = if (groups(player, C.TRACK_TYPE_TEXT).isEmpty()) null else labelText(R.string.lumen_subtitles) + (now(C.TRACK_TYPE_TEXT)?.lowercase(uiLocale) ?: labelText(R.string.lumen_off))
        return listOfNotNull(now(C.TRACK_TYPE_AUDIO), text).joinToString("     ·     ")
    }

    /** Numbered when two of them would read the same. */
    fun names(groups: List<Tracks.Group>): List<String> {
        val base = groups.mapIndexed { i, g -> name(g.getTrackFormat(0), i) }
        return base.mapIndexed { i, n -> if (base.count { it == n } == 1) n else "$n ${base.take(i + 1).count { it == n }}" }
    }

    private fun name(f: Format, i: Int): String {
        val code = f.language.orEmpty()
        val language = when (code) {
            "", "und", "mis", "zxx" -> ""
            "qaa", "mul" -> labelText(R.string.lumen_original_audio)
            "qad" -> labelText(R.string.lumen_audio_description)
            else -> Locale.forLanguageTag(code).getDisplayLanguage(uiLocale).replaceFirstChar { it.titlecase(uiLocale) }
        }
        val main = language.ifEmpty { f.label ?: labelText(R.string.lumen_track_0, i + 1) }
        val extra = when {
            f.roleFlags and C.ROLE_FLAG_DESCRIBES_VIDEO != 0 -> labelText(R.string.lumen_audio_description)
            f.selectionFlags and C.SELECTION_FLAG_FORCED != 0 -> labelText(R.string.lumen_forced)
            f.roleFlags and C.ROLE_FLAG_DESCRIBES_MUSIC_AND_SOUND != 0 -> labelText(R.string.lumen_hearing_impaired)
            else -> f.label?.takeIf { it != main && it.length < 40 }
        }
        return if (extra == null) main else "$main ($extra)"
    }
}

/** Languages and subtitles, over the picture. Arrows, OK and Back; or a finger. */
@OptIn(UnstableApi::class)
class TracksPanel(private val activity: Activity, private val root: FrameLayout) {
    private var shade: View? = null
    private var rows = listOf<TextView>()
    private var onClose: () -> Unit = {}
    val open get() = shade != null

    fun show(player: Player, onClose: () -> Unit) {
        close()
        this.onClose = onClose
        val list = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        val all = mutableListOf<TextView>()
        fun section(title: String, type: Int, groups: List<Tracks.Group>, none: Boolean) {
            if (groups.isEmpty()) return
            list.addView(text(title, 14f, 0xFFCBC8DA.toInt()).apply { setPadding(dp(14), dp(if (all.isEmpty()) 2 else 16), dp(14), dp(6)) })
            fun row(name: String, on: Boolean, usable: Boolean, group: Tracks.Group?) {
                val v = text(if (usable) name else labelText(R.string.lumen_0_unsupported, name), 18f, 0).apply {
                    setTextColor(activity.resources.getColorStateList(R.color.panel_button_text, null))
                    setBackgroundResource(R.drawable.panel_row)
                    setPadding(dp(14), dp(9), dp(18), dp(9))
                    val mark = if (on) activity.getDrawable(androidx.media3.ui.R.drawable.exo_ic_check) else null
                    mark?.setBounds(0, 0, dp(20), dp(20))
                    compoundDrawableTintList = textColors
                    compoundDrawablePadding = dp(10)
                    setCompoundDrawables(mark, null, null, null)
                    if (!on) setPadding(dp(44), dp(9), dp(18), dp(9))
                    isSelected = on
                    contentDescription = if (on) labelText(R.string.lumen_0_selected, name) else name
                    isFocusable = usable
                    isFocusableInTouchMode = usable
                    alpha = if (usable) 1f else 0.5f
                    if (usable) setOnClickListener {
                        TrackChoice.choose(activity, player, type, group)
                        close()
                    }
                }
                list.addView(v, LinearLayout.LayoutParams(-1, -2))
                if (usable) all += v
            }
            if (none) row(labelText(R.string.lumen_off), groups.none { it.isSelected }, true, null)
            TrackChoice.names(groups).forEachIndexed { i, name -> row(name, groups[i].isSelected, groups[i].isSupported, groups[i]) }
        }
        section(labelText(R.string.lumen_audio_language), C.TRACK_TYPE_AUDIO, TrackChoice.groups(player, C.TRACK_TYPE_AUDIO), false)
        section(labelText(R.string.lumen_subtitles), C.TRACK_TYPE_TEXT, TrackChoice.groups(player, C.TRACK_TYPE_TEXT), true)
        if (all.isEmpty()) return
        rows = all

        val scroll = ScrollView(activity).apply {
            background = Glass.panel(activity, 22, 0xF22A2442.toInt(), 0xE6141022.toInt(), 0xD907060D.toInt())
            setPadding(dp(12), dp(14), dp(12), dp(14))
            isClickable = true
            addView(list, ViewGroup.LayoutParams(-1, -2))
        }
        shade = FrameLayout(activity).apply {
            setOnClickListener { close() }
            addView(scroll, FrameLayout.LayoutParams(dp(330), -2, Gravity.END or Gravity.CENTER_VERTICAL).apply { setMargins(0, dp(24), dp(28), dp(24)) })
        }
        root.addView(shade, FrameLayout.LayoutParams(-1, -1))
        (all.firstOrNull { it.isSelected } ?: all[0]).requestFocus()
    }

    fun close() {
        val v = shade ?: return
        shade = null
        root.removeView(v)
        onClose()
    }

    /** All keys come here while the panel is open: none may reach the film behind. */
    fun key(e: KeyEvent) {
        val down = e.action == KeyEvent.ACTION_DOWN
        val at = rows.indexOfFirst { it.isFocused }
        when (e.keyCode) {
            KeyEvent.KEYCODE_DPAD_UP -> if (down) rows[(at - 1).coerceAtLeast(0)].requestFocus()
            KeyEvent.KEYCODE_DPAD_DOWN -> if (down) rows[(at + 1).coerceAtMost(rows.size - 1)].requestFocus()
            // On release: the same press must not also act on what is behind.
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> if (!down && armed) rows.getOrNull(at)?.performClick()
            KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_ESCAPE, KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_CAPTIONS, KeyEvent.KEYCODE_MEDIA_AUDIO_TRACK -> if (!down && armed) close()
        }
        armed = down
    }
    /** The press began in the panel, not before it opened. */
    private var armed = false

    private fun text(value: String, size: Float, color: Int) = TextView(activity).apply {
        text = value
        setTextColor(color)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
        typeface = Fonts.medium(context)
        gravity = Gravity.CENTER_VERTICAL
    }

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), activity.resources.displayMetrics).toInt()
}
