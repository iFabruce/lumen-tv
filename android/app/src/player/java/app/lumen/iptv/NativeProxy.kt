package app.lumen.iptv

import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * Same role as server/proxy.mjs on desktop: the page calls
 * /proxy?url=<xtream url>, the request is made natively (no CORS, http
 * allowed) and only GET to http(s) targets is accepted.
 */
object NativeProxy {
    const val UA = "VLC/3.0.20 LibVLC/3.0.20"
    private val PASS = listOf("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "Last-Modified", "ETag")

    fun handle(request: WebResourceRequest): WebResourceResponse {
        if (request.method != "GET") return WebAssets.error(405, "Method Not Allowed")
        val target = request.url.getQueryParameter("url") ?: return WebAssets.error(400, "Bad Request")
        val scheme = Uri.parse(target).scheme?.lowercase()
        if (scheme != "http" && scheme != "https") return WebAssets.error(400, "Bad Request")

        return try {
            val portal = request.url.getQueryParameter("portal") == "1"
            val conn = open(target, request.requestHeaders["Range"] ?: request.requestHeaders["range"], if (portal) request.requestHeaders else null)
            val status = conn.responseCode
            val type = conn.contentType ?: "application/octet-stream"
            val headers = HashMap<String, String>()
            for (h in PASS) conn.getHeaderField(h)?.let { headers[h] = it }
            headers["Cache-Control"] = "no-cache"
            if (request.url.getQueryParameter("playlist") == "1") headers["X-Playlist-Base"] = conn.url.toString()
            val body = if (status >= 400) conn.errorStream ?: ByteArrayInputStream(ByteArray(0)) else conn.inputStream
            WebResourceResponse(type.substringBefore(';').trim(), charset(type), status, reason(status), headers, body)
        } catch (e: Exception) {
            WebAssets.error(502, "Bad Gateway")
        }
    }

    /** Follows redirects manually: HttpURLConnection refuses http <-> https hops. */
    private fun open(start: String, range: String?, headers: Map<String, String>?): HttpURLConnection {
        var url = start
        repeat(6) {
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.instanceFollowRedirects = false
            conn.connectTimeout = 10_000
            conn.readTimeout = 20_000
            conn.setRequestProperty("User-Agent", UA)
            conn.setRequestProperty("Accept-Encoding", "identity")
            if (range != null) conn.setRequestProperty("Range", range)
            if (headers != null) {
                val mac = headers.entries.firstOrNull { it.key.equals("X-Portal-Mac", true) }?.value.orEmpty()
                require(Regex("(?i)([0-9a-f]{2}:){5}[0-9a-f]{2}").matches(mac))
                conn.setRequestProperty("Cookie", "mac=" + Uri.encode(mac))
                headers.entries.firstOrNull { it.key.equals("X-Portal-Token", true) }?.value?.let {
                    require(Regex("[a-zA-Z0-9_.~-]+").matches(it))
                    conn.setRequestProperty("Authorization", "Bearer $it")
                }
            }
            val code = conn.responseCode
            if (headers != null && code in 300..399) {
                conn.disconnect()
                throw java.io.IOException("Portal redirect")
            }
            if (code in 300..399) {
                val loc = conn.getHeaderField("Location") ?: return conn
                conn.disconnect()
                url = URL(URL(url), loc).toString()
                val s = Uri.parse(url).scheme?.lowercase()
                if (s != "http" && s != "https") throw IllegalStateException("bad redirect")
            } else {
                return conn
            }
        }
        throw IllegalStateException("too many redirects")
    }

    private fun charset(type: String) =
        Regex("charset=([\\w-]+)", RegexOption.IGNORE_CASE).find(type)?.groupValues?.get(1)

    private fun reason(code: Int) = when (code) {
        200 -> "OK"
        206 -> "Partial Content"
        404 -> "Not Found"
        else -> "Status $code"
    }
}
