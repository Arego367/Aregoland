package eu.aregoland.app

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.localbroadcastmanager.content.LocalBroadcastManager
import androidx.webkit.WebViewAssetLoader
import eu.aregoland.app.ota.BundlePathHandler
import eu.aregoland.app.ota.OtaManager
import org.json.JSONObject
import java.net.URL

class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var ota: OtaManager
    private var initialUrl: String? = null
    private var pageReady = false
    private val pendingScripts = ArrayDeque<String>()

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* keine UI-Reaktion noetig — Permission ist optional */ }

    private val fcmReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                AregolandFirebaseMessagingService.ACTION_NEW_TOKEN -> {
                    val token = intent.getStringExtra(AregolandFirebaseMessagingService.EXTRA_TOKEN) ?: return
                    dispatchEvent("aregolandnative:fcm-token-changed", JSONObject().put("token", token))
                }
                AregolandFirebaseMessagingService.ACTION_WAKEUP -> {
                    val raw = intent.getStringExtra(AregolandFirebaseMessagingService.EXTRA_PAYLOAD)
                    val payload = parseJson(raw)
                    dispatchEvent("aregolandnative:push-wakeup", payload)
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        ota = OtaManager(this, BuildConfig.WEBVIEW_URL)
        val launchSource = ota.prepareLaunchSource()

        val client = when (launchSource) {
            is OtaManager.LaunchSource.LocalBundle -> {
                val origin = URL(launchSource.originUrl)
                val assetLoader = WebViewAssetLoader.Builder()
                    .setDomain(origin.host)
                    .setHttpAllowed(false)
                    .addPathHandler("/", BundlePathHandler { launchSource.rootDir })
                    .build()
                initialUrl = launchSource.originUrl
                BundleWebViewClient(assetLoader, ::onFirstPageHealthy, ::onFirstPageReady)
            }
            is OtaManager.LaunchSource.RemoteOnly -> {
                initialUrl = launchSource.url
                BundleWebViewClient(null, ::onFirstPageHealthy, ::onFirstPageReady)
            }
        }

        webView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            addJavascriptInterface(NativeBridge(applicationContext), NativeBridge.NAME)
            webViewClient = client
        }
        setContentView(webView)

        AregolandFirebaseMessagingService.ensureChannel(applicationContext)
        maybeRequestNotificationPermission()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })

        if (savedInstanceState == null) {
            initialUrl?.let { webView.loadUrl(it) }
        }

        consumeNotificationPayload(intent)

        // Hintergrund-Update gegen den konfigurierten Endpoint.
        ota.triggerBackgroundUpdate()
    }

    override fun onStart() {
        super.onStart()
        val filter = IntentFilter().apply {
            addAction(AregolandFirebaseMessagingService.ACTION_NEW_TOKEN)
            addAction(AregolandFirebaseMessagingService.ACTION_WAKEUP)
        }
        LocalBroadcastManager.getInstance(this).registerReceiver(fcmReceiver, filter)
    }

    override fun onStop() {
        LocalBroadcastManager.getInstance(this).unregisterReceiver(fcmReceiver)
        super.onStop()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        consumeNotificationPayload(intent)
    }

    private fun onFirstPageHealthy() {
        ota.markActiveBundleHealthy()
    }

    private fun onFirstPageReady() {
        pageReady = true
        flushPendingScripts()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onRestoreInstanceState(savedInstanceState: Bundle) {
        super.onRestoreInstanceState(savedInstanceState)
        webView.restoreState(savedInstanceState)
    }

    private fun consumeNotificationPayload(intent: Intent?) {
        val raw = intent?.getStringExtra(AregolandFirebaseMessagingService.EXTRA_NOTIFICATION_PAYLOAD)
            ?: return
        val payload = parseJson(raw)
        dispatchEvent("aregolandnative:notification-clicked", payload)
    }

    private fun maybeRequestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                notifPermissionLauncher.launch(android.Manifest.permission.POST_NOTIFICATIONS)
            } catch (t: Throwable) {
                Log.w(TAG, "requestPermission failed", t)
            }
        }
    }

    private fun dispatchEvent(name: String, detail: JSONObject) {
        val script = "window.dispatchEvent(new CustomEvent(${jsString(name)}, {detail: ${detail}}));"
        if (pageReady) {
            webView.post { webView.evaluateJavascript(script, null) }
        } else {
            pendingScripts.addLast(script)
        }
    }

    private fun flushPendingScripts() {
        while (pendingScripts.isNotEmpty()) {
            val s = pendingScripts.removeFirst()
            webView.evaluateJavascript(s, null)
        }
    }

    private fun parseJson(raw: String?): JSONObject = try {
        if (raw.isNullOrEmpty()) JSONObject() else JSONObject(raw)
    } catch (_: Throwable) { JSONObject() }

    private fun jsString(s: String): String =
        '"' + s.replace("\\", "\\\\").replace("\"", "\\\"") + '"'

    companion object {
        private const val TAG = "MainActivity"
    }

    /**
     * WebViewClient mit zwei Aufgaben:
     * - shouldInterceptRequest delegiert an den AssetLoader (lokales Bundle),
     *   liefert null bei nicht-gematchten Pfaden → reguläre Network-Requests.
     * - onPageFinished beim ersten erfolgreichen Render markiert das aktive
     *   Bundle als healthy und startet die FCM-Bridge in die WebView.
     */
    private class BundleWebViewClient(
        private val assetLoader: WebViewAssetLoader?,
        private val onHealthy: () -> Unit,
        private val onReady: () -> Unit
    ) : WebViewClient() {
        private var firstFinishConsumed = false

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            return assetLoader?.shouldInterceptRequest(request.url)
        }

        @Deprecated("Deprecated in Java")
        override fun shouldInterceptRequest(view: WebView, url: String): WebResourceResponse? {
            return assetLoader?.shouldInterceptRequest(Uri.parse(url))
        }

        override fun onPageFinished(view: WebView, url: String) {
            super.onPageFinished(view, url)
            onReady()
            if (!firstFinishConsumed) {
                firstFinishConsumed = true
                onHealthy()
            }
        }
    }
}
