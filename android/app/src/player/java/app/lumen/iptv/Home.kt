package app.lumen.iptv

/** What the shared code opens in this app: the interface of the player. */
object Home {
    val screen = MainActivity::class.java
    fun watch(channel: Int) { MainActivity.current?.watch(channel) }
}
