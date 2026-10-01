package eu.aregoland.shell

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.TextView
import eu.aregoland.shell.core.AppStore
import eu.aregoland.shell.core.NativeHttp
import java.io.File

/**
 * The Kotlin shell, stage 1 (cover sheet 2711): one WebView carrying the
 * embedded bundle under http://tauri.localhost, the seam answered by [IpcBridge]
 * and [Commands]. Plan: Doku/Operations/Native-Shells.md; contract: 0.91.
 */
class MainActivity : Activity() {

    private var webView: WebView? = null
    private var bridge: IpcBridge? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (!IpcBridge.isSupported()) {
            setContentView(TextView(this).apply {
                setText(R.string.webview_too_old)
                gravity = Gravity.CENTER
                setPadding(48, 48, 48, 48)
            })
            return
        }

        val store = AppStore(File(applicationContext.dataDir, AppStore.DIR_NAME))
        val ipc = IpcBridge(Commands(store, NativeHttp()))
        val bundle = BundleAssets(assets, BuildConfig.CONTENT_SECURITY_POLICY)

        val view = WebView(this)
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            // The page is served by the shell, not read from files.
            allowFileAccess = false
            allowContentAccess = false
            // Calls start audio without a tap on the media element itself.
            mediaPlaybackRequiresUserGesture = false
            setSupportMultipleWindows(false)
        }
        view.webViewClient = ShellClient(bundle)

        ipc.install(view, resources.openRawResource(R.raw.ipc_shim).bufferedReader().use { it.readText() })

        webView = view
        bridge = ipc
        setContentView(view)

        if (savedInstanceState == null || view.restoreState(savedInstanceState) == null) {
            view.loadUrl(BundleAssets.START_URL)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView?.saveState(outState)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val view = webView
        if (view != null && view.canGoBack()) view.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        webView?.destroy()
        webView = null
        bridge?.shutdown()
        bridge = null
        super.onDestroy()
    }

    private inner class ShellClient(private val bundle: BundleAssets) : WebViewClient() {

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            if (url.scheme == BundleAssets.SCHEME && url.host == BundleAssets.HOST && url.port == -1) {
                return bundle.serve(url.encodedPath)
            }
            // Everything else (signaling WebSocket, images by URL) goes to the
            // network as in any WebView; backend calls come through native_http_request.
            return null
        }

        /** The WebView stays on the bundle's origin; any other link opens outside. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url
            if (url.scheme == BundleAssets.SCHEME && url.host == BundleAssets.HOST && url.port == -1) return false
            if (url.scheme == "https" || url.scheme == "http" || url.scheme == "mailto" || url.scheme == "tel") {
                openOutside(url)
            }
            return true
        }
    }

    private fun openOutside(url: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {
            // No app for the link — the page stays where it is.
        }
    }
}
