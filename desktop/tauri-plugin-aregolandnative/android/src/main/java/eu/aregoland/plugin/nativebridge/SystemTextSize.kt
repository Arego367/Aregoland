package eu.aregoland.plugin.nativebridge

import android.content.res.Configuration
import android.webkit.WebView
import kotlin.math.roundToInt

/**
 * 6884: the page follows the phone's font size while the app stays open.
 *
 * A WebView reads the system's font size once, when it is made. The activity
 * handles the change itself (no rebuild, `desktop/android-config-changes.mjs`),
 * so the shell hands the new size on. Shared by both Android shells.
 */
object SystemTextSize {
    fun follow(webView: WebView?, config: Configuration) {
        val zoom = (config.fontScale * 100).roundToInt()
        val settings = webView?.settings ?: return
        if (zoom > 0 && settings.textZoom != zoom) settings.textZoom = zoom
    }
}
