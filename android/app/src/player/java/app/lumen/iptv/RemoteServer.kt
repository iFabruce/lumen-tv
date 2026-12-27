package app.lumen.iptv

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.IOException
import java.io.InputStream
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo

/**
 * Phone remote, TV side: a tiny HTTP server on the home network. It serves the
 * remote page (assets/www/remote) and accepts commands from paired phones.
 *
 * - Runs only while Lumen is on screen, and only once a phone is paired or
 *   the pairing dialog is open.
 * - Pairing needs the 6-digit code shown on the TV; it closes with the dialog
 *   and after 5 wrong codes.
 * - Paired phones can press keys, send phrases, open the guide and see the
 *   programme reminders, nothing else: neither the Xtream account nor the
 *   proxy is reachable from here.
 */
object RemoteServer {
    private const val PORT = 8765
    private const val MAX_BODY = 4096
    private val FILES = mapOf(
        "/" to ("remote/index.html" to "text/html"),
        "/locales.js" to ("remote/locales.js" to "text/javascript"),
        "/remote.js" to ("remote/remote.js" to "text/javascript"),
        "/remote.css" to ("remote/remote.css" to "text/css"),
        "/remote/logo.webp" to ("remote/logo.webp" to "image/webp"),
        "/fonts/onest.woff2" to ("fonts/onest.woff2" to "font/woff2"),
    )
    private const val CSP =
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

    private lateinit var app: Context
    private val main = Handler(Looper.getMainLooper())
    private val random = SecureRandom()

    private var visible = 0
    private var socket: ServerSocket? = null
    private var nsd: NsdManager.RegistrationListener? = null

    private var code: String? = null
    private var failures = 0

    private val replies = ConcurrentHashMap<String, LinkedBlockingQueue<String>>()

    // ---- lifecycle (main thread) ----------------------------------------

    fun onStart(context: Context) {
        app = context.applicationContext
        visible++
        update()
    }

    fun onStop() {
        visible--
        update()
    }

    private fun update() {
        val wanted = visible > 0 && (code != null || phones().length() > 0)
        if (wanted && socket == null) open() else if (!wanted && socket != null) close()
    }

    private fun open() {
        val s = ServerSocket()
        s.reuseAddress = true
        try {
            s.bind(InetSocketAddress(PORT))
        } catch (e: IOException) {
            try { s.close() } catch (_: IOException) {}
            val any = try { ServerSocket(0) } catch (_: IOException) { return }
            return serve(any)
        }
        serve(s)
    }

    private fun serve(s: ServerSocket) {
        socket = s
        val pool = Executors.newFixedThreadPool(6)
        Thread({
            while (!s.isClosed) {
                val client = try { s.accept() } catch (_: IOException) { break }
                try { pool.execute { client.use(::handle) } } catch (_: RejectedExecutionException) { client.close() }
            }
            pool.shutdown()
        }, "lumen-remote").start()

        // Announced on the network so the Lumen app on a phone finds the TV by itself.
        val info = NsdServiceInfo().apply {
            serviceName = tvName()
            serviceType = RemoteActivity.SERVICE
            port = s.localPort
        }
        val listener = object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(i: NsdServiceInfo) {}
            override fun onRegistrationFailed(i: NsdServiceInfo, e: Int) {}
            override fun onServiceUnregistered(i: NsdServiceInfo) {}
            override fun onUnregistrationFailed(i: NsdServiceInfo, e: Int) {}
        }
        try {
            nsdManager().registerService(info, NsdManager.PROTOCOL_DNS_SD, listener)
            nsd = listener
        } catch (_: RuntimeException) {
            // No discovery on this device: the QR code and the address still work.
        }
    }

    private fun close() {
        nsd?.let { try { nsdManager().unregisterService(it) } catch (_: RuntimeException) {} }
        nsd = null
        try { socket?.close() } catch (_: IOException) {}
        socket = null
    }

    private fun nsdManager() = app.getSystemService(Context.NSD_SERVICE) as NsdManager

    // ---- pairing ----------------------------------------------------------

    /** Opens pairing with a fresh code; returns what the TV dialog displays. Main thread. */
    fun startPairing(): String {
        synchronized(this) {
            code = String.format(java.util.Locale.ROOT, "%06d", random.nextInt(1_000_000))
            failures = 0
        }
        update()
        val ip = localIp()
        val port = socket?.localPort
        return JSONObject()
            .put("address", if (ip != null && port != null) "$ip:$port" else JSONObject.NULL)
            .put("code", code)
            .put("name", tvName())
            .put("phones", phones().length())
            .toString()
    }

    fun stopPairing() {
        synchronized(this) { code = null }
        update()
    }

    fun forgetPhones() {
        synchronized(this) { prefs().edit().remove("phones").apply() }
        update()
    }

    private fun prefs() = app.getSharedPreferences("remote", Context.MODE_PRIVATE)

    /** Paired phones: SHA-256 of their token -> name. */
    private fun phones(): JSONObject =
        try { JSONObject(prefs().getString("phones", null) ?: "{}") } catch (_: Exception) { JSONObject() }

    private fun hash(token: String) =
        MessageDigest.getInstance("SHA-256").digest(token.toByteArray()).joinToString("") { "%02x".format(it) }

    @Synchronized
    private fun pair(attempt: String, name: String): String? {
        val expected = code ?: return null
        if (!MessageDigest.isEqual(attempt.toByteArray(), expected.toByteArray())) {
            if (++failures >= 5) {
                code = null
                main.post { MainActivity.current?.js("window.lumenPairing && window.lumenPairing('blocked')") }
            }
            return null
        }
        code = null // one phone per code
        val token = ByteArray(32).also(random::nextBytes).joinToString("") { "%02x".format(it) }
        val list = phones()
        while (list.length() >= 10) list.remove(list.keys().next())
        prefs().edit().putString("phones", list.put(hash(token), name.take(40)).toString()).apply()
        main.post { MainActivity.current?.js("window.lumenPairing && window.lumenPairing('paired')") }
        return token
    }

    private fun authorized(headers: Map<String, String>): Boolean {
        val token = headers["authorization"]?.removePrefix("Bearer ")?.trim() ?: return false
        return phones().has(hash(token))
    }

    private fun tvName(): String {
        val name = Settings.Global.getString(app.contentResolver, "device_name")?.ifBlank { null } ?: Build.MODEL ?: "TV"
        val prefs = prefs()
        // The suffix keeps two identical TVs apart and lets a phone recognise its TV after an address change.
        val id = prefs.getString("id", null) ?: "%04X".format(random.nextInt(0x10000)).also { prefs.edit().putString("id", it).apply() }
        return "${name.take(40)} ($id)"
    }

    private fun localIp(): String? = try {
        NetworkInterface.getNetworkInterfaces().toList()
            .filter { it.isUp && !it.isLoopback && !it.isPointToPoint }
            .sortedBy { if (it.name.startsWith("eth") || it.name.startsWith("wlan")) 0 else 1 }
            .flatMap { it.inetAddresses.toList() }
            .firstOrNull { it is Inet4Address && it.isSiteLocalAddress }?.hostAddress
    } catch (_: Exception) {
        null
    }

    // ---- HTTP -------------------------------------------------------------

    private class Reply(val status: Int, val type: String, val body: ByteArray)

    private fun json(status: Int, o: JSONObject) = Reply(status, "application/json", o.toString().toByteArray())
    private fun error(status: Int, message: String) = json(status, JSONObject().put("ok", false).put("message", message))

    private fun handle(client: Socket) {
        try {
            client.soTimeout = 5000
            client.tcpNoDelay = true
            val reply = try { route(BufferedInputStream(client.getInputStream())) } catch (_: IOException) { return }
            val reason = if (reply.status == 200) "OK" else "Error"
            val head = "HTTP/1.1 ${reply.status} $reason\r\n" +
                "Content-Type: ${reply.type}${if (reply.type.startsWith("font")) "" else "; charset=utf-8"}\r\nContent-Length: ${reply.body.size}\r\n" +
                "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n" +
                "Content-Security-Policy: $CSP\r\nConnection: close\r\n\r\n"
            client.getOutputStream().run {
                write(head.toByteArray() + reply.body)
                flush()
            }
        } catch (_: IOException) {
            // phone gone
        }
    }

    private fun line(input: InputStream): String {
        val out = StringBuilder()
        while (true) {
            val c = input.read()
            if (c < 0) throw IOException("closed")
            if (c == '\n'.code) return out.toString().trimEnd('\r')
            if (out.length > 4096) throw IOException("line too long")
            out.append(c.toChar())
        }
    }

    private fun route(input: InputStream): Reply {
        val start = line(input).split(' ')
        if (start.size < 3) return error(400, labelText(R.string.lumen_invalid_request))
        val headers = HashMap<String, String>()
        while (true) {
            val l = line(input)
            if (l.isEmpty()) break
            if (headers.size > 60) return error(400, labelText(R.string.lumen_invalid_request))
            headers[l.substringBefore(':').trim().lowercase()] = l.substringAfter(':', "").trim()
        }
        // Reached by IP address only: blocks DNS rebinding from a web page.
        if (!Regex("[0-9.]+(:\\d+)?").matches(headers["host"].orEmpty())) return error(403, labelText(R.string.lumen_forbidden))

        val path = start[1].substringBefore('?')
        if (start[0] == "GET") {
            // The TV hands the remote app to the phone: nothing to look for elsewhere.
            if (path == "/Lumen-Telecommande.apk") {
                val apk = try { app.assets.open("telecommande.apk").use { it.readBytes() } } catch (_: IOException) { return error(404, labelText(R.string.lumen_not_found)) }
                return Reply(200, "application/vnd.android.package-archive", apk)
            }
            val (file, type) = FILES[path] ?: return error(404, labelText(R.string.lumen_not_found))
            return Reply(200, type, app.assets.open("www/$file").use { it.readBytes() })
        }
        if (start[0] != "POST") return error(405, labelText(R.string.lumen_forbidden))

        val length = headers["content-length"]?.toIntOrNull() ?: 0
        if (length !in 0..MAX_BODY) return error(413, labelText(R.string.lumen_request_too_large))
        val bytes = ByteArray(length)
        var read = 0
        while (read < length) {
            val n = input.read(bytes, read, length - read)
            if (n < 0) throw IOException("closed")
            read += n
        }
        val body = try { JSONObject(String(bytes)) } catch (_: Exception) { return error(400, labelText(R.string.lumen_invalid_request)) }

        if (path == "/pair") {
            val token = pair(body.optString("code"), body.optString("name").ifBlank { labelText(R.string.lumen_phone) })
                ?: return error(403, labelText(R.string.lumen_invalid_or_expired_code_check_the_code_on_your_tv))
            return json(200, JSONObject().put("ok", true).put("token", token).put("name", tvName()))
        }
        if (!authorized(headers)) return error(401, labelText(R.string.lumen_phone_not_paired))
        return when (path) {
            "/ping" -> json(200, JSONObject().put("ok", true).put("name", tvName()))
            "/key" -> {
                val key = body.optString("key")
                main.post { RemoteKeys.press(key) }
                json(200, JSONObject().put("ok", true))
            }
            "/reminders" -> json(200, JSONObject().put("ok", true).put("list", Reminders.list(app, Reminders.OWN)))
            "/watch" -> page("lumenWatch", body.optInt("ch").toString())
            "/forget" -> page("lumenForget", JSONObject.quote(body.optString("id").take(60)))
            "/guide" -> page("lumenOpen", "'guide'")
            "/voice" -> voice(body.optString("text").trim().take(200))
            else -> error(404, labelText(R.string.lumen_not_found))
        }
    }

    /** Calls one of the page's functions; [argument] is already valid JavaScript. */
    private fun page(function: String, argument: String): Reply {
        main.post { MainActivity.current?.js("window.$function && window.$function($argument)") }
        return json(200, JSONObject().put("ok", true))
    }

    // ---- phrases ------------------------------------------------------------

    /** The page understands the phrase (src/lib/voice.ts) and answers through reply(). */
    private fun voice(text: String): Reply {
        if (text.isEmpty()) return error(400, labelText(R.string.lumen_i_didn_t_hear_anything))
        val id = java.util.UUID.randomUUID().toString()
        val answer = LinkedBlockingQueue<String>()
        replies[id] = answer
        main.post {
            MainActivity.current?.js("window.lumenVoice && window.lumenVoice('$id', ${JSONObject.quote(text)})")
        }
        return try {
            answer.poll(20, TimeUnit.SECONDS)?.let { Reply(200, "application/json", it.toByteArray()) }
                ?: error(504, labelText(R.string.lumen_tv_response_timed_out))
        } finally {
            replies.remove(id)
        }
    }

    fun reply(id: String, json: String) {
        replies[id]?.offer(json)
    }
}
