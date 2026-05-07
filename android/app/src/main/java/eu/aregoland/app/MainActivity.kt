package eu.aregoland.app

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.ViewGroup
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.localbroadcastmanager.content.LocalBroadcastManager
import org.json.JSONObject

class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private var pageReady = false
    private val pendingScripts = ArrayDeque<String>()

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* keine UI-Reaktion noetig — Permission ist optional */ }

    private val fcmReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                AregoFirebaseMessagingService.ACTION_NEW_TOKEN -> {
                    val token = intent.getStringExtra(AregoFirebaseMessagingService.EXTRA_TOKEN) ?: return
                    dispatchEvent("aregonative:fcm-token-changed", JSONObject().put("token", token))
                }
                AregoFirebaseMessagingService.ACTION_WAKEUP -> {
                    val raw = intent.getStringExtra(AregoFirebaseMessagingService.EXTRA_PAYLOAD)
                    val payload = parseJson(raw)
                    dispatchEvent("aregonative:push-wakeup", payload)
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            addJavascriptInterface(NativeBridge(applicationContext), NativeBridge.NAME)
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    pageReady = true
                    flushPendingScripts()
                }
            }
        }
        setContentView(webView)

        AregoFirebaseMessagingService.ensureChannel(applicationContext)
        maybeRequestNotificationPermission()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })

        if (savedInstanceState == null) {
            webView.loadUrl(BuildConfig.WEBVIEW_URL)
        }

        consumeNotificationPayload(intent)
    }

    override fun onStart() {
        super.onStart()
        val filter = IntentFilter().apply {
            addAction(AregoFirebaseMessagingService.ACTION_NEW_TOKEN)
            addAction(AregoFirebaseMessagingService.ACTION_WAKEUP)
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

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onRestoreInstanceState(savedInstanceState: Bundle) {
        super.onRestoreInstanceState(savedInstanceState)
        webView.restoreState(savedInstanceState)
    }

    private fun consumeNotificationPayload(intent: Intent?) {
        val raw = intent?.getStringExtra(AregoFirebaseMessagingService.EXTRA_NOTIFICATION_PAYLOAD)
            ?: return
        val payload = parseJson(raw)
        dispatchEvent("aregonative:notification-clicked", payload)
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
}
