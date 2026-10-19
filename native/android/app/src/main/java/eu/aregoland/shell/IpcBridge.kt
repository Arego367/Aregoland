package eu.aregoland.shell

import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import eu.aregoland.shell.core.ShellWorld
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * The bridge between the page and [Commands] (0.91 „The permission model").
 *
 * Only the bundle's own page gets it, by construction:
 *   - the shim (native/shared/ipc-shim.js) and the message object are injected
 *     for the origin http://tauri.localhost only — a page the WebView navigated
 *     to elsewhere has neither; in the test world (3461w) for
 *     https://dev.aregoland.eu only, and then never for the bundle;
 *   - a message from any frame but the main frame is dropped (the shim does not
 *     even install itself in a frame).
 * There is deliberately no fallback to `addJavascriptInterface`: that exposes
 * the object to every page loaded in the WebView, with the file store and the
 * hardware key behind it. A WebView too old for the two features gets a notice
 * instead (MainActivity).
 *
 * Every command runs off the UI thread; its one reply goes back on the UI
 * thread through the reply proxy of the frame that asked. The same proxy is
 * where [ShellEvents] sends events.
 */
class IpcBridge(private val commands: Commands, private val events: ShellEvents, private val world: ShellWorld) {

    private val main = Handler(Looper.getMainLooper())
    // Backend calls, file reads, key generation and permission waits block; none
    // of them may block the UI thread, and a slow upload must not hold up a
    // storage write behind it.
    private val worker: ExecutorService = Executors.newCachedThreadPool()

    /** Before the first loadUrl — the shim must be there at document start. */
    fun install(webView: WebView, shimSource: String) {
        // 3461w: ONE origin per start — the bundle's in the real world, dev's in
        // the test world (ShellWorld). The other world's page never gets the bridge.
        val origins = setOf(if (world == ShellWorld.TEST) ShellWorld.TEST_ORIGIN else BundleAssets.ORIGIN)
        WebViewCompat.addWebMessageListener(webView, OBJECT_NAME, origins) { _, message, sourceOrigin, isMainFrame, replyProxy ->
            if (!isMainFrame) return@addWebMessageListener
            val own = if (world == ShellWorld.TEST) {
                ShellWorld.isTestOrigin(sourceOrigin.scheme, sourceOrigin.host, sourceOrigin.port)
            } else {
                sourceOrigin.scheme == BundleAssets.SCHEME && sourceOrigin.host == BundleAssets.HOST && sourceOrigin.port == -1
            }
            if (!own) return@addWebMessageListener
            val raw = message.data ?: return@addWebMessageListener
            events.attach(replyProxy)
            worker.execute {
                commands.handle(raw) { reply -> main.post { replyProxy.postMessage(reply) } }
            }
        }
        WebViewCompat.addDocumentStartJavaScript(webView, shimSource, origins)
    }

    fun shutdown() {
        worker.shutdown()
    }

    companion object {
        /** The name the shim looks for (`window.__aregolandIpc`). */
        const val OBJECT_NAME = "__aregolandIpc"

        fun isSupported(): Boolean =
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
                WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
    }
}
