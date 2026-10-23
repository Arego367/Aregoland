package eu.aregoland.shell

import android.app.Activity
import android.content.Context
import android.view.WindowManager
import android.webkit.WebView

/**
 * The test app's variant (3653d, card 0.130; Aras 3653a: „die Test-App nur
 * nachbauen vom Original und diese eine Funktion einfügen"). Its own package
 * (`….test`), so the system keeps it apart from the store app — its own file
 * store, Keystore, wake key and push token. The one function: the page is
 * https://dev.aregoland.eu, the test server's, never the embedded bundle; the
 * page learns it is the test app from `get_world` = `test`. A test device is
 * read from a distance: the WebView is debuggable over the cable and the
 * screen stays on while the app is in front.
 */
object AppVariant {
    const val TEST_APP = true

    const val PAGE_ORIGIN = "https://dev.aregoland.eu"
    const val START_URL = "$PAGE_ORIGIN/"

    /** Only https, only dev.aregoland.eu, default port. */
    fun isPageOrigin(scheme: String?, host: String?, port: Int): Boolean =
        scheme == "https" && host == "dev.aregoland.eu" && (port == -1 || port == 443)

    fun hostCommand(cmd: String, call: Call): Boolean = when (cmd) {
        "get_world" -> { call.resolve("test"); true }
        else -> false
    }

    fun onWebViewMade(activity: Activity, view: WebView) {
        WebView.setWebContentsDebuggingEnabled(true)
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    @Suppress("UNUSED_PARAMETER")
    fun onStart(ctx: Context) {}
}
