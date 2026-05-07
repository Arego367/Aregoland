package eu.aregoland.app

import android.annotation.SuppressLint
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.webkit.WebViewAssetLoader
import eu.aregoland.app.ota.BundlePathHandler
import eu.aregoland.app.ota.OtaManager
import java.net.URL

class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var ota: OtaManager
    private var initialUrl: String? = null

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
                BundleWebViewClient(assetLoader, ::onFirstPageHealthy)
            }
            is OtaManager.LaunchSource.RemoteOnly -> {
                initialUrl = launchSource.url
                BundleWebViewClient(null, ::onFirstPageHealthy)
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
            webViewClient = client
        }
        setContentView(webView)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })

        if (savedInstanceState == null) {
            initialUrl?.let { webView.loadUrl(it) }
        }

        // Hintergrund-Update gegen den konfigurierten Endpoint.
        ota.triggerBackgroundUpdate()
    }

    private fun onFirstPageHealthy() {
        ota.markActiveBundleHealthy()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onRestoreInstanceState(savedInstanceState: Bundle) {
        super.onRestoreInstanceState(savedInstanceState)
        webView.restoreState(savedInstanceState)
    }

    /**
     * WebViewClient mit zwei Aufgaben:
     * - shouldInterceptRequest delegiert an den AssetLoader (lokales Bundle),
     *   liefert null bei nicht-gematchten Pfaden → reguläre Network-Requests.
     * - onPageFinished beim ersten erfolgreichen Render markiert das aktive
     *   Bundle als healthy (deaktiviert den Crash-Marker für diese Session).
     */
    private class BundleWebViewClient(
        private val assetLoader: WebViewAssetLoader?,
        private val onHealthy: () -> Unit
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
            if (!firstFinishConsumed) {
                firstFinishConsumed = true
                onHealthy()
            }
        }
    }
}
