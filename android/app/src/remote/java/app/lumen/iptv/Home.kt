package app.lumen.iptv

/** What the shared code opens in this app: the remote is all there is. */
object Home {
    val screen = RemoteActivity::class.java
    fun watch(@Suppress("UNUSED_PARAMETER") channel: Int) {}
}
