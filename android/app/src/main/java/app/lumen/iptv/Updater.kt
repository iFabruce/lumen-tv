package app.lumen.iptv

import android.app.Activity
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * Updates Lumen from its GitHub releases (scripts/publish.mjs).
 *
 * What protects the device: HTTPS only, files only from this project's own
 * releases, SHA-256 of the manifest, same package and higher version. And
 * Android refuses any APK not signed with the key of the installed app, so
 * even a stolen GitHub account could not replace Lumen.
 */
object Updater {
    private const val HOURS = 3_600_000L
    private const val MAX_APK = 80L * 1024 * 1024
    private const val FILES = "https://github.com/iFabruce/lumen-tv/releases/download/"

    /** A screen whose page shows the state of the update. */
    interface Page { fun js(code: String) }
    private var page: Activity? = null

    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    /** Shown in the settings and the menu (src/lib/update.ts). */
    @Volatile
    var state = JSONObject().put("state", "idle")
        private set
    private var apk: File? = null

    /** Android's own confirmation is on screen: not the moment to start again. */
    private var confirming = false

    private fun publish(name: String, extra: JSONObject.() -> Unit = {}) {
        val s = JSONObject().put("state", name).apply(extra)
        state = s
        main.post { (page as? Page)?.js("window.lumenUpdate && window.lumenUpdate($s)") }
    }

    private fun prefs(c: Context) = c.getSharedPreferences("update", Context.MODE_PRIVATE)
    fun auto(c: Context) = prefs(c).getBoolean("auto", true)
    fun setAuto(c: Context, on: Boolean) {
        prefs(c).edit().putBoolean("auto", on).apply()
        if (on) checkIfDue(c)
    }

    /** At most every 6 hours, and never on a paid mobile connection. */
    fun checkIfDue(c: Context) {
        if (!auto(c) || apk != null) return
        val recent = System.currentTimeMillis() - prefs(c).getLong("last", 0) in 0..6 * HOURS
        val waiting = !folder(c).list().isNullOrEmpty() // downloaded, not installed yet
        if ((recent && !waiting) || (c.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).isActiveNetworkMetered) return
        check(c)
    }

    fun check(context: Context) {
        val c = context.applicationContext
        if (state.optString("state") in listOf("checking", "downloading", "installing")) return
        publish("checking")
        worker.execute {
            try {
                find(c)
            } catch (_: Exception) {
                publish("error")
            }
        }
    }

    private fun open(url: String): HttpURLConnection {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 10_000
        conn.readTimeout = 20_000
        if (conn.responseCode != 200) throw IOException("HTTP ${conn.responseCode}")
        // Checked after the redirects to GitHub's file servers.
        if (!BuildConfig.DEBUG && conn.url.protocol != "https") throw IOException("not https")
        return conn
    }

    private fun find(c: Context) {
        val text = open(BuildConfig.UPDATE_BASE + BuildConfig.UPDATE_FILE).inputStream.use { input ->
            val bytes = ByteArray(16_384)
            var n = 0
            while (n < bytes.size) {
                val r = input.read(bytes, n, bytes.size - n)
                if (r < 0) break
                n += r
            }
            String(bytes, 0, n)
        }
        val m = JSONObject(text)
        val code = m.getInt("versionCode")
        val version = m.getString("versionName").take(20)
        val sha = m.getString("sha256").lowercase()
        val url = m.getString("url")
        if (!BuildConfig.DEBUG && !url.startsWith(FILES)) throw IOException("unexpected address")
        prefs(c).edit().putLong("last", System.currentTimeMillis()).apply()
        if (code <= BuildConfig.VERSION_CODE || m.optInt("minSdk") > Build.VERSION.SDK_INT) {
            folder(c).deleteRecursively()
            return publish("latest")
        }

        val file = File(folder(c).apply { mkdirs() }, "Lumen-$code.apk")
        if (!file.exists() || hash(file) != sha) {
            publish("downloading") { put("version", version).put("progress", 0) }
            download(url, file, version)
            if (hash(file) != sha) {
                file.delete()
                throw IOException("damaged file")
            }
        }
        val info = c.packageManager.getPackageArchiveInfo(file.path, 0)
        @Suppress("DEPRECATION")
        if (info?.packageName != c.packageName || info.versionCode != code) {
            file.delete()
            throw IOException("not Lumen")
        }
        folder(c).listFiles()?.forEach { if (it != file) it.delete() }
        apk = file
        publish("ready") { put("version", version).put("notes", m.optString("notes").take(300)) }
    }

    private fun folder(c: Context) = File(c.cacheDir, "update")

    private fun download(url: String, to: File, version: String) {
        val conn = open(url)
        val total = conn.contentLength.toLong()
        var done = 0L
        var shown = 0
        conn.inputStream.use { input ->
            to.outputStream().use { output ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    done += n
                    if (done > MAX_APK) throw IOException("too big")
                    output.write(buffer, 0, n)
                    val percent = if (total > 0) (done * 100 / total).toInt() else 0
                    if (percent >= shown + 5) {
                        shown = percent
                        publish("downloading") { put("version", version).put("progress", percent) }
                    }
                }
            }
        }
    }

    private fun hash(f: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        f.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                digest.update(buffer, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    // ---- installation -----------------------------------------------------

    private fun allowed(c: Context) = Build.VERSION.SDK_INT < 26 || c.packageManager.canRequestPackageInstalls()

    /** Asked by the user. Android shows its own confirmation when it wants one. */
    fun install(a: Activity) {
        val file = apk ?: return check(a)
        if (!allowed(a)) {
            val version = state.optString("version")
            publish("permission") { put("version", version) }
            for (intent in listOf(
                Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${a.packageName}")),
                Intent(Settings.ACTION_SECURITY_SETTINGS), // some TVs lack the direct screen
                Intent(Settings.ACTION_SETTINGS),
            )) {
                try {
                    return a.startActivity(intent)
                } catch (_: ActivityNotFoundException) {
                    continue
                }
            }
            return
        }
        prefs(a).edit().putLong("asked", System.currentTimeMillis()).apply()
        commit(a.applicationContext, file)
    }

    /** Lumen left the screen (Home, Back): installs in silence where Android allows it (12 and later). */
    fun onStop(c: Context) {
        val app = c.applicationContext
        val asked = SystemClock.uptimeMillis()
        main.postDelayed({
            // Late means Android froze Lumen meanwhile: someone may just be coming back.
            val late = SystemClock.uptimeMillis() - asked > 6000
            val file = apk
            if (file != null && !late && !Reminders.onScreen && !confirming && Build.VERSION.SDK_INT >= 31 && auto(app) && allowed(app)) commit(app, file)
        }, 2500)
    }

    fun onStart(a: Activity) {
        page = a
        confirming = false
        checkIfDue(a)
    }

    fun gone(a: Activity) {
        if (page === a) page = null
    }

    /** The new version is in place: comes back by itself after an update asked from the screen. */
    fun replaced(c: Context) {
        val asked = prefs(c).getLong("asked", 0)
        prefs(c).edit().remove("asked").apply()
        if (System.currentTimeMillis() - asked !in 0..5 * 60_000L) return
        try {
            // Refused from Android 10, unless the device makes an exception: the app said to reopen it.
            c.startActivity(Intent(c, Home.screen).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Exception) {}
    }

    private fun commit(c: Context, file: File) {
        if (state.optString("state") == "installing") return
        val version = state.optString("version")
        publish("installing") { put("version", version) }
        worker.execute {
            try {
                val installer = c.packageManager.packageInstaller
                installer.mySessions.forEach { try { installer.abandonSession(it.sessionId) } catch (_: Exception) {} }
                val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
                params.setAppPackageName(c.packageName)
                params.setSize(file.length())
                if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                val id = installer.createSession(params)
                installer.openSession(id).use { session ->
                    session.openWrite("lumen", 0, file.length()).use { out ->
                        file.inputStream().use { it.copyTo(out) }
                        session.fsync(out)
                    }
                    // Mutable: Android adds the result to it. Explicit target, not exported.
                    val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
                    session.commit(PendingIntent.getBroadcast(c, id, Intent(c, Status::class.java), flags).intentSender)
                }
            } catch (_: Exception) {
                publish("error")
            }
        }
    }

    class Status : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
                PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                    @Suppress("DEPRECATION")
                    val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                    val from = page
                    publish("ready") { put("version", state.optString("version")) }
                    if (confirm != null && from != null && !from.isFinishing) {
                        confirming = true
                        from.startActivity(confirm)
                    }
                }
                PackageInstaller.STATUS_SUCCESS -> {} // Lumen is restarted by the update itself
                PackageInstaller.STATUS_FAILURE_ABORTED -> publish("ready") { put("version", state.optString("version")) }
                else -> publish("error")
            }
        }
    }
}
