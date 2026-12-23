package eu.aregoland.plugin.nativebridge

import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView

/**
 * 6884: the net under `desktop/android-config-changes.mjs`. If Android rebuilds
 * the activity for a change nobody named, wry makes a new WebView and never ends
 * the old one: its page keeps the app-instance lock and the new page stands on
 * „in einem anderen Fenster offen". Here the WebView goes with its activity —
 * for every rebuild of the process, not only the first: the view is taken from
 * the activity that ends, because Tauri tells its plugins only about the first one.
 */
object RebuiltActivity {
    private var watching = false

    fun endOldPages(first: Activity, onEnd: (WebView) -> Unit) {
        if (watching) return
        watching = true
        val kind = first.javaClass
        first.application.registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
            override fun onActivityDestroyed(a: Activity) {
                if (a.javaClass != kind || !a.isChangingConfigurations) return
                for (page in pagesIn(a.window.decorView)) {
                    onEnd(page)
                    (page.parent as? ViewGroup)?.removeView(page)
                    page.destroy()
                }
            }
            override fun onActivityCreated(a: Activity, s: Bundle?) {}
            override fun onActivityStarted(a: Activity) {}
            override fun onActivityResumed(a: Activity) {}
            override fun onActivityPaused(a: Activity) {}
            override fun onActivityStopped(a: Activity) {}
            override fun onActivitySaveInstanceState(a: Activity, s: Bundle) {}
        })
    }

    private fun pagesIn(view: View): List<WebView> = when (view) {
        is WebView -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { pagesIn(view.getChildAt(it)) }
        else -> emptyList()
    }
}
