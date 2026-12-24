package app.lumen.iptv

import android.content.Context
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.IOException

/** Serves the pages bundled in assets/www to the app's WebViews. */
object WebAssets {
    /** Reserved Android domain for app assets: never resolved on the network. */
    const val HOST = "appassets.androidplatform.net"

    private const val CSP =
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' https: data:; connect-src 'self'; media-src 'self' blob:; " +
            "object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'"

    fun open(context: Context, path: String): WebResourceResponse {
        val file = path.trimStart('/').ifEmpty { "index.html" }
        if (file.contains("..")) return error(404, "Not Found")
        return try {
            val headers = HashMap<String, String>()
            if (file.endsWith(".html")) headers["Content-Security-Policy"] = CSP
            WebResourceResponse(mime(file), "utf-8", 200, "OK", headers, context.assets.open("www/$file"))
        } catch (e: IOException) {
            error(404, "Not Found")
        }
    }

    fun error(code: Int, reason: String) =
        WebResourceResponse("text/plain", "utf-8", code, reason, mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)))

    private fun mime(file: String) = when (file.substringAfterLast('.').lowercase()) {
        "html" -> "text/html"
        "js", "mjs" -> "text/javascript"
        "css" -> "text/css"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "webp" -> "image/webp"
        "json" -> "application/json"
        "woff2" -> "font/woff2"
        else -> "application/octet-stream"
    }
}
