package app.lumen.iptv

import android.content.Intent
import android.webkit.JavascriptInterface
import java.util.concurrent.FutureTask

/** window.LumenNative in the page. Only the app's own pages can be loaded, so only they can call it. */
class Bridge(private val activity: MainActivity) {
    private val store = SecureStore(activity)

    @JavascriptInterface
    fun isTv(): Boolean = activity.isTv

    @JavascriptInterface
    fun getAccounts(): String = store.load() ?: "null"

    @JavascriptInterface
    fun setAccounts(json: String) {
        if (json.length < 1_000_000) store.save(json)
    }

    @JavascriptInterface
    fun play(json: String) {
        activity.runOnUiThread { PlayerActivity.start(activity, json) }
    }

    // ---- positions, kept here even if Lumen is killed or the TV unplugged ----

    @JavascriptInterface
    fun progress(): String = Progress.all(activity)

    @JavascriptInterface
    fun forgetProgress(key: String) = Progress.forget(activity, key)

    // ---- phone remote ---------------------------------------------------

    /** Closes the player if it is open; lumenNativeResult follows once the page is back. */
    @JavascriptInterface
    fun stopPlayer(): Boolean = onMain { PlayerActivity.current?.finish() != null }

    @JavascriptInterface
    fun isPlaying(): Boolean = onMain { PlayerActivity.current != null }

    @JavascriptInterface
    fun remoteKey(key: String, value: Int) = activity.runOnUiThread { RemoteKeys.press(key, value) }

    @JavascriptInterface
    fun remoteReply(id: String, json: String) = RemoteServer.reply(id, json)

    @JavascriptInterface
    fun startPairing(): String = onMain { RemoteServer.startPairing() }

    @JavascriptInterface
    fun stopPairing() = activity.runOnUiThread { RemoteServer.stopPairing() }

    @JavascriptInterface
    fun forgetPhones() = activity.runOnUiThread { RemoteServer.forgetPhones() }

    /** On a phone: turns it into the remote of a TV. */
    @JavascriptInterface
    fun openRemote() = activity.runOnUiThread {
        // The dedicated app when it is there; it then rings for the TV's reminders, not this one.
        val app = activity.packageManager.getLaunchIntentForPackage("app.lumen.remote")
        if (app != null) Reminders.replace(activity, Reminders.TV, "[]")
        activity.startActivity(app ?: Intent(activity, RemoteActivity::class.java))
    }

    // ---- volume, by voice -------------------------------------------------

    @JavascriptInterface
    fun volume(): String = RemoteKeys.volumeState(activity)

    @JavascriptInterface
    fun setVolume(target: Int, max: Int): Int = onMain { RemoteKeys.setVolume(activity, target, max) }

    /** Evened-out volume: OFF, NORMAL or NIGHT. */
    @JavascriptInterface
    fun leveler(): String = LevelerChoice.get(activity).name

    @JavascriptInterface
    fun setLeveler(name: String) {
        val mode = Leveler.Mode.entries.firstOrNull { it.name == name } ?: return
        LevelerChoice.set(activity, mode)
        activity.runOnUiThread { PlayerActivity.current?.setSound(mode) }
    }

    // ---- guide and reminders ------------------------------------------------

    @JavascriptInterface
    fun setReminders(json: String) = activity.runOnUiThread {
        if (Reminders.replace(activity, Reminders.OWN, json) > 0) activity.askNotifications()
    }

    @JavascriptInterface
    fun channelLink(ticket: String, url: String) = activity.runOnUiThread {
        PlayerActivity.current?.receiveLink(ticket, url)
    }

    @JavascriptInterface
    fun nowNext(id: Int, json: String) = activity.runOnUiThread { PlayerActivity.current?.programme(id, json) }

    // ---- updates --------------------------------------------------------------

    @JavascriptInterface
    fun appVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun updateState(): String = Updater.state.toString()

    @JavascriptInterface
    fun checkUpdate() = Updater.check(activity)

    @JavascriptInterface
    fun installUpdate() = activity.runOnUiThread { Updater.install(activity) }

    @JavascriptInterface
    fun autoUpdate(): Boolean = Updater.auto(activity)

    @JavascriptInterface
    fun setAutoUpdate(on: Boolean) = Updater.setAuto(activity, on)

    private fun <T> onMain(block: () -> T): T {
        val task = FutureTask(block)
        activity.runOnUiThread(task)
        return task.get()
    }
}
