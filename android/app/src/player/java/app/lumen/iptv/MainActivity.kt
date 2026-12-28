package app.lumen.iptv

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.Gravity
import android.view.KeyEvent
import android.util.Log
import android.webkit.ConsoleMessage
import android.net.Uri
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import org.json.JSONObject

/**
 * Hosts the Lumen interface (built from ../src into assets/www) in a locked
 * WebView: pages come only from the app itself, network calls go through
 * NativeProxy, playback is handed to PlayerActivity (ExoPlayer).
 */
class MainActivity : Activity(), Updater.Page {
    private lateinit var web: WebView
    private var lastBack = 0L

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        current = this
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        web = WebView(this)
        web.setBackgroundColor(getColor(R.color.ink))
        web.isFocusable = true
        web.isFocusableInTouchMode = true
        // Android 15 draws apps edge to edge: keep the page clear of the phone's
        // status and navigation bars (TVs have none). WebView ignores its own
        // padding, hence the container.
        val root = FrameLayout(this).apply { setBackgroundColor(getColor(R.color.ink)) }
        root.addView(web, FrameLayout.LayoutParams(-1, -1))
        // The logo moves until the page has drawn something.
        val density = resources.displayMetrics.density
        val loader = LogoLoader(this)
        root.addView(loader, FrameLayout.LayoutParams((78 * density).toInt(), (96 * density).toInt(), Gravity.CENTER))
        loader.show(true)
        setContentView(root)
        web.requestFocus() // keys from the phone remote need a focused view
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
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            setGeolocationEnabled(false)
            setSupportZoom(false)
            builtInZoomControls = false
            mediaPlaybackRequiresUserGesture = false // interface sounds
        }
        web.addJavascriptInterface(Bridge(this), "LumenNative")

        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val url = request.url
                if (url.host != HOST) return null // https images load normally
                if (url.path == "/proxy") return NativeProxy.handle(request)
                return WebAssets.open(this@MainActivity, url.path ?: "/")
            }

            override fun onPageFinished(view: WebView, url: String) {
                view.postVisualStateCallback(0, object : WebView.VisualStateCallback() {
                    override fun onComplete(id: Long) = loader.show(false)
                })
            }

            // Nothing but the app's own pages may ever load in this WebView.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = request.url.host != HOST
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                if (filePicker != null) return false
                val pick = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                return try {
                    filePicker = callback
                    startActivityForResult(pick, 810)
                    true
                } catch (_: android.content.ActivityNotFoundException) {
                    filePicker = null
                    false
                }
            }
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                if (BuildConfig.DEBUG) Log.d("LumenWeb", "${m.messageLevel()} ${m.message()} (${m.sourceId()}:${m.lineNumber()})")
                return true
            }
        }

        web.loadUrl("https://$HOST/index.html")
        watchFrom(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        watchFrom(intent)
    }

    /** Opened from a reminder: shows its channel once the page is ready. */
    private fun watchFrom(intent: Intent) {
        val channel = intent.getIntExtra(Reminders.CHANNEL, 0)
        intent.removeExtra(Reminders.CHANNEL)
        if (channel > 0) watch(channel)
    }

    fun watch(channel: Int, tries: Int = 0) {
        web.evaluateJavascript("window.lumenWatch ? (window.lumenWatch($channel), true) : false") { done ->
            if (done != "true" && tries < 40) web.postDelayed({ watch(channel, tries + 1) }, 250)
        }
    }

    /** Reminders are useless without this one; asked when the first is added. */
    fun askNotifications() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (keyCode != KeyEvent.KEYCODE_BACK) return super.onKeyDown(keyCode, event)
        if (event.repeatCount > 0) return true
        // The page closes its dialogs first; on the main screen, press twice to quit.
        web.evaluateJavascript("window.lumenBack ? window.lumenBack() : false") { handled ->
            if (handled == "true") return@evaluateJavascript
            val now = SystemClock.uptimeMillis()
            if (now - lastBack < 2000) {
                finish()
            } else {
                lastBack = now
                Toast.makeText(this, labelText(R.string.lumen_press_back_again_to_exit), Toast.LENGTH_SHORT).show()
            }
        }
        return true
    }

    /** Debug builds can pose as a TV: adb shell am start -n app.lumen.iptv.debug/app.lumen.iptv.MainActivity --ez tv true */
    val isTv: Boolean by lazy {
        val ui = getSystemService(Context.UI_MODE_SERVICE) as UiModeManager
        ui.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION ||
            packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
            (BuildConfig.DEBUG && intent.getBooleanExtra("tv", false))
    }

    override fun js(code: String) = web.evaluateJavascript(code, null)

    override fun onStart() {
        super.onStart()
        Reminders.onStart(this)
        Updater.onStart(this)
        if (isTv) RemoteServer.onStart(this)
    }

    override fun onStop() {
        Reminders.onStop(this)
        Updater.onStop(this)
        if (isTv) RemoteServer.onStop()
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
        PlayerActivity.takeResult()?.let {
            web.evaluateJavascript("window.lumenNativeResult && window.lumenNativeResult(${JSONObject.quote(it)})", null)
        }
    }

    override fun onPause() {
        web.onPause()
        super.onPause()
    }

    private var filePicker: ValueCallback<Array<Uri>>? = null

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != 810) return
        val uri = data?.data?.takeIf { resultCode == RESULT_OK && it.scheme == "content" }
        filePicker?.onReceiveValue(uri?.let { arrayOf(it) })
        filePicker = null
    }

    override fun onDestroy() {
        filePicker?.onReceiveValue(null)
        filePicker = null
        if (current === this) current = null
        Updater.gone(this)
        web.destroy()
        super.onDestroy()
    }

    companion object {
        private const val HOST = WebAssets.HOST

        /** The interface, while it exists: target of the phone remote. */
        var current: MainActivity? = null
            private set
    }
}
