package app.lumen.iptv

import android.content.Context
import org.json.JSONObject

/**
 * Where each film, episode or replay was left, written while it plays: the
 * position survives the Home key, a crash or the TV being switched off.
 * The page merges it with its own list (storage.syncProgress).
 */
object Progress {
    private const val MAX = 400
    private fun prefs(c: Context) = c.getSharedPreferences("progress", Context.MODE_PRIVATE)

    /** Positions in milliseconds; [mark] says which episode of which series this is. */
    fun save(c: Context, key: String, pos: Long, dur: Long, mark: String?) {
        if (pos <= 0) return
        val p = prefs(c)
        val old = read(p.getString(key, null))
        // Length not known yet (or never): keeps the one found last time.
        val length = if (dur > 0) dur / 1000.0 else old?.optDouble("dur", 0.0) ?: 0.0
        val o = JSONObject().put("pos", pos / 1000.0).put("dur", length).put("t", System.currentTimeMillis())
        if (mark != null) o.put("mark", JSONObject(mark))
        val edit = p.edit().putString(key, o.toString())
        if (old == null && p.all.size >= MAX) {
            p.all.entries.sortedBy { read(it.value as? String)?.optLong("t") ?: 0 }.take(MAX / 10).forEach { edit.remove(it.key) }
        }
        edit.apply()
    }

    fun forget(c: Context, key: String) = prefs(c).edit().remove(key).apply()

    fun all(c: Context): String {
        val out = JSONObject()
        for ((key, v) in prefs(c).all) read(v as? String)?.let { out.put(key, it) }
        return out.toString()
    }

    private fun read(s: String?) = try { s?.let(::JSONObject) } catch (_: Exception) { null }
}
