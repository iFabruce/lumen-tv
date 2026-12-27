package app.lumen.iptv

import android.app.Activity
import android.app.AlarmManager
import android.app.Dialog
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.SystemClock
import android.app.Notification
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.Window
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Programme reminders, 5 minutes ahead. Two lists: OWN, handed over by the
 * page of this device, and TV, copied by the phone remote from its TV.
 * A single alarm is set, for the next one due. Lumen on screen: a panel over
 * the picture; otherwise a notification.
 */
class Reminders : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) Updater.replaced(context.applicationContext)
        ring(context.applicationContext)
    }

    companion object {
        const val OWN = "own"
        const val TV = "tv"
        /** Intent extra: channel to open. */
        const val CHANNEL = "channel"
        private const val LEAD = 5 * 60_000L
        private const val NOTIFY = "reminders"

        private var screen: Activity? = null
        private var dialog: Dialog? = null

        private fun prefs(c: Context) = c.getSharedPreferences("reminders", Context.MODE_PRIVATE)

        fun list(c: Context, source: String): JSONArray =
            try { JSONArray(prefs(c).getString(source, null) ?: "[]") } catch (_: Exception) { JSONArray() }

        /** Stores a list, keeping only well-formed entries; returns how many. Main thread. */
        fun replace(c: Context, source: String, json: String): Int {
            val out = JSONArray()
            try {
                val list = JSONArray(json)
                for (i in 0 until minOf(list.length(), 200)) {
                    val r = list.optJSONObject(i) ?: continue
                    val start = r.optLong("start")
                    val end = r.optLong("end")
                    if (r.optInt("ch") <= 0 || start <= 0 || end <= start) continue
                    out.put(
                        JSONObject()
                            .put("id", "${r.optInt("ch")}-$start")
                            .put("ch", r.optInt("ch"))
                            .put("channel", r.optString("channel").take(80))
                            .put("title", r.optString("title").take(160))
                            .put("start", start)
                            .put("end", end),
                    )
                }
            } catch (_: Exception) {
                return 0
            }
            prefs(c).edit().putString(source, out.toString()).apply()
            schedule(c)
            return out.length()
        }

        private fun all(c: Context): List<Pair<String, JSONObject>> = listOf(OWN, TV).flatMap { source ->
            val l = list(c, source)
            (0 until l.length()).map { source to l.getJSONObject(it) }
        }

        private fun rung(c: Context) = prefs(c).getStringSet("rung", null).orEmpty()

        private fun schedule(c: Context) {
            val alarms = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = PendingIntent.getBroadcast(
                c, 0, Intent(c, Reminders::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val done = rung(c)
            val now = System.currentTimeMillis()
            val next = all(c).map { it.second }
                .filter { it.getString("id") !in done && it.getLong("end") > now }
                .minOfOrNull { it.getLong("start") - LEAD }
            if (next == null) return alarms.cancel(intent)
            val at = maxOf(next, now + 1000)
            if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
            } else {
                alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
            }
        }

        private fun ring(c: Context) {
            val now = System.currentTimeMillis()
            val live = all(c).filter { it.second.getLong("end") > now }
            val done = rung(c)
            val due = live.filter { it.second.getString("id") !in done && it.second.getLong("start") - LEAD <= now + 1000 }
                .distinctBy { it.second.getString("id") }
            // Only remembers what is still in a list: the set cannot grow for ever.
            val ids = live.map { it.second.getString("id") }.toSet()
            prefs(c).edit().putStringSet("rung", (done.intersect(ids) + due.map { it.second.getString("id") }).toSet()).apply()
            for ((source, r) in due) if (!show(source, r)) notify(c, source, r)
            schedule(c)
        }

        // ---- Lumen on screen --------------------------------------------------

        val onScreen get() = screen != null

        fun onStart(activity: Activity) {
            screen = activity
            schedule(activity)
        }

        fun onStop(activity: Activity) {
            if (screen !== activity) return
            dialog?.dismiss()
            screen = null
        }

        private fun time(ms: Long) = SimpleDateFormat("HH:mm", uiLocale).format(Date(ms))
        private fun line(r: JSONObject): String {
            val start = r.getLong("start")
            val verb = if (start > System.currentTimeMillis()) labelText(R.string.lumen_starts_at) else labelText(R.string.lumen_started_at)
            return "$verb ${time(start)} ${labelText(R.string.lumen_on)} ${r.getString("channel")}"
        }

        /** Panel in the corner, over the interface or the picture. False if Lumen is not on screen. */
        private fun show(source: String, r: JSONObject): Boolean {
            val a = screen?.takeIf { !it.isFinishing } ?: return false
            dialog?.dismiss()
            fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), a.resources.displayMetrics).toInt()
            val shown = SystemClock.uptimeMillis()
            val d = object : Dialog(a) {
                // The key being pressed when the panel appears was not meant for it.
                override fun dispatchKeyEvent(event: KeyEvent) =
                    if (SystemClock.uptimeMillis() - shown < 900) true else super.dispatchKeyEvent(event)
            }
            d.requestWindowFeature(Window.FEATURE_NO_TITLE)

            fun button(label: String, run: () -> Unit) = Button(a, null, 0, R.style.PanelButton).apply {
                text = label
                typeface = Fonts.bold(a)
                setOnClickListener {
                    d.dismiss()
                    run()
                }
            }
            val panel = LinearLayout(a).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(24), dp(20), dp(24), dp(20))
                background = Glass.panel(a, 22, 0xF5363054.toInt(), 0xEE1C1830.toInt(), 0xDD100D1C.toInt())
                addView(TextView(a).apply {
                    text = r.getString("title")
                    typeface = Fonts.bold(a)
                    maxLines = 2
                    setTextColor(a.getColor(R.color.paper))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
                })
                addView(TextView(a).apply {
                    text = line(r)
                    typeface = Fonts.medium(a)
                    setTextColor(0xFFCBC8DA.toInt())
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                    setPadding(0, dp(4), 0, dp(16))
                })
                addView(LinearLayout(a).apply {
                    addView(button(labelText(R.string.lumen_watch)) { watch(a, source, r.getInt("ch")) })
                    addView(button(labelText(R.string.lumen_dismiss)) {}, LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(10) })
                })
            }
            d.setContentView(panel, LinearLayout.LayoutParams(minOf(dp(400), a.resources.displayMetrics.widthPixels - dp(32)), -2))
            d.window?.apply {
                setBackgroundDrawableResource(android.R.color.transparent)
                clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
                setGravity(Gravity.BOTTOM or Gravity.END)
                attributes = attributes.apply { x = dp(16); y = dp(24) }
                setWindowAnimations(android.R.style.Animation_Toast)
            }
            d.setOnDismissListener { if (dialog === d) dialog = null }
            d.show()
            panel.postDelayed({ if (d.isShowing) d.dismiss() }, 45_000)
            dialog = d
            try {
                RingtoneManager.getRingtone(a, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION))?.apply {
                    audioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT).build()
                    play()
                }
            } catch (_: Exception) {
                // no notification sound on this device
            }
            return true
        }

        private fun watch(a: Activity, source: String, channel: Int) {
            if (source == TV) a.startActivity(remote(a, channel)) else Home.watch(channel)
        }

        private fun remote(c: Context, channel: Int) = Intent(c, RemoteActivity::class.java).putExtra(CHANNEL, channel)

        // ---- Lumen in the background ------------------------------------------

        private fun notify(c: Context, source: String, r: JSONObject) {
            val manager = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val id = r.getString("id").hashCode()
            val target = if (source == TV) remote(c, r.getInt("ch"))
            else Intent(c, Home.screen).putExtra(CHANNEL, r.getInt("ch"))
            val open = PendingIntent.getActivity(
                c, id, target.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val builder = if (Build.VERSION.SDK_INT >= 26) {
                manager.createNotificationChannel(NotificationChannel(NOTIFY, labelText(R.string.lumen_program_reminders), NotificationManager.IMPORTANCE_HIGH))
                Notification.Builder(c, NOTIFY)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(c).setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL)
            }
            manager.notify(
                id,
                builder.setSmallIcon(R.drawable.ic_notify)
                    .setContentTitle(r.getString("title"))
                    .setContentText(line(r) + if (source == TV) labelText(R.string.lumen_tap_to_watch_on_tv) else "")
                    .setCategory(Notification.CATEGORY_REMINDER)
                    .setContentIntent(open)
                    .setAutoCancel(true)
                    .setTimeoutAfterCompat(r.getLong("end") - System.currentTimeMillis())
                    .build(),
            )
        }

        private fun Notification.Builder.setTimeoutAfterCompat(ms: Long) = apply { if (Build.VERSION.SDK_INT >= 26) setTimeoutAfter(ms) }
    }
}
