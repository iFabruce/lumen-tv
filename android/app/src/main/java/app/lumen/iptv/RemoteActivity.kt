package app.lumen.iptv

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.HapticFeedbackConstants
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.URL
import java.util.concurrent.Executors

/**
 * Phone side: the same remote page as the one served by the TV, loaded from
 * the app, plus what a plain web page cannot do: find the TV on the network
 * and use Android's speech recognition.
 */
class RemoteActivity : Activity(), Updater.Page {
    private lateinit var web: WebView
    private val net = Executors.newFixedThreadPool(3)
    private var discovery: NsdManager.DiscoveryListener? = null
    private val found = ArrayDeque<NsdServiceInfo>()
    private var resolving = false
    private var recognizer: SpeechRecognizer? = null
    private var listenOnceGranted = false
    private var askedAt = 0L
    private var askedNotify = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        web = WebView(this)
        web.setBackgroundColor(BG)
        val root = FrameLayout(this).apply { setBackgroundColor(BG) }
        root.addView(web, FrameLayout.LayoutParams(-1, -1))
        setContentView(root)
        root.setOnApplyWindowInsetsListener { v, insets ->
            @Suppress("DEPRECATION")
            v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            insets
        }
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportZoom(false)
        }
        web.addJavascriptInterface(Api(), "LumenRemote")
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                if (request.url.host == WebAssets.HOST) WebAssets.open(this@RemoteActivity, request.url.path ?: "/")
                else WebAssets.error(403, "Forbidden")

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
        }
        web.loadUrl("https://${WebAssets.HOST}/remote/index.html")
    }

    /** Opened again from the browser page while already on screen. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        web.reload()
    }

    override fun onStart() {
        super.onStart()
        Reminders.onStart(this)
        Updater.onStart(this)
    }

    override fun onStop() {
        Reminders.onStop(this)
        Updater.onStop(this)
        stopListening()
        stopDiscovery()
        super.onStop()
    }

    override fun onDestroy() {
        Updater.gone(this)
        net.shutdownNow()
        web.destroy()
        super.onDestroy()
    }

    override fun js(code: String) { if (!isDestroyed) web.evaluateJavascript(code, null) }

    private fun emit(event: JSONObject) = runOnUiThread {
        if (!isDestroyed) web.evaluateJavascript("window.remoteEvent && window.remoteEvent($event)", null)
    }

    @Suppress("DEPRECATION")
    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != SPEECH) return
        val text = data?.takeIf { resultCode == RESULT_OK }?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
        emit(JSONObject().put("type", "speech").put("text", text ?: ""))
    }

    // ---- microphone ---------------------------------------------------------

    private fun micGranted() = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    private fun askMic(thenListen: Boolean) {
        listenOnceGranted = thenListen
        askedAt = android.os.SystemClock.uptimeMillis()
        requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), MIC)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        if (requestCode != MIC || results.isEmpty()) return // empty: dialog interrupted
        val listen = listenOnceGranted
        listenOnceGranted = false
        if (micGranted()) {
            emit(JSONObject().put("type", "mic").put("state", "granted"))
            if (listen) startListening()
        } else {
            // Android no longer shows the dialog after two refusals: only its settings can change that.
            val blocked = !shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)
            if (listen) emit(JSONObject().put("type", "mic").put("state", if (blocked) "blocked" else "denied"))
        }
    }

    private fun speechIntent() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE, if (french) "fr-FR" else "en-US")
        .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        .putExtra(RecognizerIntent.EXTRA_PROMPT, tr("Dites par exemple « mets TF1 »", "Try saying “watch TF1”"))

    private fun startListening() {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) return speechDialog()
        stopListening()
        val r = SpeechRecognizer.createSpeechRecognizer(this)
        recognizer = r
        r.setRecognitionListener(object : RecognitionListener {
            private fun text(b: Bundle?) = b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
            private fun mic(state: String) = emit(JSONObject().put("type", "mic").put("state", state))

            override fun onReadyForSpeech(params: Bundle?) = mic("listening")
            override fun onEndOfSpeech() = mic("thinking")
            override fun onPartialResults(partial: Bundle?) {
                val t = text(partial)
                if (t.isNotEmpty()) emit(JSONObject().put("type", "partial").put("text", t))
            }

            override fun onResults(results: Bundle?) {
                if (recognizer !== r) return
                stopListening()
                emit(JSONObject().put("type", "speech").put("text", text(results)))
            }

            override fun onError(error: Int) {
                if (recognizer !== r) return
                stopListening()
                when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> mic("silence")
                    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> mic("offline")
                    // Lumen has the microphone, so the phone's speech service is the one missing it.
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> mic(if (micGranted()) "service" else "denied")
                    SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> mic("busy")
                    else -> speechDialog()
                }
            }

            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rms: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEvent(type: Int, params: Bundle?) {}
        })
        r.startListening(speechIntent())
    }

    private fun stopListening() {
        recognizer?.destroy()
        recognizer = null
    }

    /** Google's own window: used when the phone's service cannot be driven directly. */
    private fun speechDialog() {
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(speechIntent(), SPEECH)
        } catch (_: ActivityNotFoundException) {
            emit(JSONObject().put("type", "nospeech"))
        }
    }

    /** window.LumenRemote. Only the bundled remote page can be loaded, so only it can call this. */
    private inner class Api {
        @JavascriptInterface
        fun deviceName(): String = Build.MODEL ?: tr("Téléphone", "Phone")

        /** This is the dedicated app, not the remote inside the player: nothing to go back to. */
        @JavascriptInterface
        fun standalone(): Boolean = BuildConfig.REMOTE_APP

        @JavascriptInterface
        fun updateState(): String = Updater.state.toString()

        @JavascriptInterface
        fun installUpdate() = runOnUiThread { Updater.install(this@RemoteActivity) }

        @JavascriptInterface
        fun close() = runOnUiThread { finish() }

        @JavascriptInterface
        fun post(id: Int, address: String, path: String, token: String, body: String) {
            net.execute {
                val event = JSONObject().put("type", "response").put("id", id)
                try {
                    val uri = Uri.parse("http://$address")
                    if (uri.host.isNullOrEmpty() || uri.userInfo != null || !path.startsWith("/")) throw IllegalArgumentException()
                    val conn = URL("http://${uri.host}:${if (uri.port > 0) uri.port else 8765}$path").openConnection() as HttpURLConnection
                    conn.instanceFollowRedirects = false
                    conn.connectTimeout = 3000
                    conn.readTimeout = if (path == "/voice") 25_000 else 5000
                    conn.requestMethod = "POST"
                    conn.doOutput = true
                    conn.setRequestProperty("Content-Type", "application/json")
                    if (token.isNotEmpty()) conn.setRequestProperty("Authorization", "Bearer $token")
                    conn.outputStream.use { it.write(body.toByteArray()) }
                    val status = conn.responseCode
                    val stream = if (status >= 400) conn.errorStream else conn.inputStream
                    event.put("status", status).put("body", stream?.bufferedReader()?.use { it.readText() } ?: "")
                } catch (e: Exception) {
                    event.put("status", 0)
                }
                emit(event)
            }
        }

        @JavascriptInterface
        fun listen() = runOnUiThread { if (micGranted()) startListening() else askMic(true) }

        /** Second tap on the button: use what has been heard so far. */
        @JavascriptInterface
        fun finishListening() = runOnUiThread { recognizer?.stopListening() }

        /** Asked as soon as the TV is connected, before the button is first used. */
        @JavascriptInterface
        fun prepareMic() = runOnUiThread { if (!micGranted() && askedAt == 0L) askMic(false) }

        /** Permission screen of Lumen, or of the phone's speech service. */
        @JavascriptInterface
        fun openSettings(service: Boolean) = runOnUiThread {
            val speech = Settings.Secure.getString(contentResolver, "voice_recognition_service")
                ?.let(ComponentName::unflattenFromString)?.packageName ?: "com.google.android.googlequicksearchbox"
            val target = Uri.fromParts("package", if (service) speech else packageName, null)
            try {
                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, target))
            } catch (_: ActivityNotFoundException) {
                startActivity(Intent(Settings.ACTION_SETTINGS))
            }
        }

        @JavascriptInterface
        fun haptic() = runOnUiThread { web.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY) }

        /** Reminders of the TV, so that this phone rings too. */
        @JavascriptInterface
        fun syncReminders(json: String) = runOnUiThread {
            val count = Reminders.replace(this@RemoteActivity, Reminders.TV, json)
            // Asked once per visit; the microphone question comes first.
            if (count > 0 && !askedNotify && Build.VERSION.SDK_INT >= 33 && micGranted() &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) {
                askedNotify = true
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFY)
            }
        }

        /** Channel of the reminder that opened this screen, 0 if none. Read once. */
        @JavascriptInterface
        fun reminded(): Int {
            // A link in a web page (ACTION_VIEW) can carry extras too: it must not change the channel.
            val channel = intent?.takeIf { it.action != Intent.ACTION_VIEW }?.getIntExtra(Reminders.CHANNEL, 0) ?: 0
            intent?.removeExtra(Reminders.CHANNEL)
            return channel
        }

        /** Connection handed over by the browser page: lumenremote://remote?a=<address>&n=<name>&t=<token>. Read once. */
        @JavascriptInterface
        fun link(): String {
            val uri = intent?.data ?: return ""
            intent.data = null
            val address = uri.getQueryParameter("a").orEmpty()
            val token = uri.getQueryParameter("t").orEmpty()
            // Home network addresses only, whatever page opened the link.
            if (!LAN.matches(address) || !Regex("[0-9a-f]{64}").matches(token)) return ""
            return JSONObject().put("address", address).put("name", uri.getQueryParameter("n").orEmpty().take(60)).put("token", token).toString()
        }

        @JavascriptInterface
        fun discover() = runOnUiThread { startDiscovery() }

        @JavascriptInterface
        fun stopDiscover() = runOnUiThread { stopDiscovery() }
    }

    // ---- TVs on the network -------------------------------------------------

    private fun nsd() = getSystemService(Context.NSD_SERVICE) as NsdManager

    private fun startDiscovery() {
        stopDiscovery()
        val listener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(type: String) {}
            override fun onDiscoveryStopped(type: String) {}
            override fun onStartDiscoveryFailed(type: String, error: Int) {}
            override fun onStopDiscoveryFailed(type: String, error: Int) {}
            override fun onServiceLost(info: NsdServiceInfo) {}
            override fun onServiceFound(info: NsdServiceInfo) = runOnUiThread {
                found.addLast(info)
                resolveNext()
            }
        }
        try {
            nsd().discoverServices(SERVICE, NsdManager.PROTOCOL_DNS_SD, listener)
            discovery = listener
        } catch (_: RuntimeException) {
            // Discovery unavailable: the address can still be typed.
        }
    }

    private fun stopDiscovery() {
        discovery?.let { try { nsd().stopServiceDiscovery(it) } catch (_: RuntimeException) {} }
        discovery = null
        found.clear()
    }

    /** Android resolves one service at a time. */
    @Suppress("DEPRECATION")
    private fun resolveNext() {
        if (resolving) return
        val info = found.removeFirstOrNull() ?: return
        resolving = true
        nsd().resolveService(info, object : NsdManager.ResolveListener {
            override fun onResolveFailed(i: NsdServiceInfo, error: Int) = done()
            override fun onServiceResolved(i: NsdServiceInfo) {
                val host = i.host
                if (host is Inet4Address) {
                    emit(JSONObject().put("type", "tv").put("name", i.serviceName).put("address", "${host.hostAddress}:${i.port}"))
                }
                done()
            }

            private fun done() = runOnUiThread {
                resolving = false
                resolveNext()
            }
        })
    }

    companion object {
        const val SERVICE = "_lumen-remote._tcp."
        private const val SPEECH = 1
        private const val MIC = 2
        private const val NOTIFY = 3
        private val LAN = Regex("(10\\.\\d{1,3}|192\\.168|172\\.(1[6-9]|2\\d|3[01]))\\.\\d{1,3}\\.\\d{1,3}:\\d{1,5}")
        private const val BG = 0xFF07060D.toInt()
    }
}
