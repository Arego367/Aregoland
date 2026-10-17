package eu.aregoland.plugin.nativebridge

import android.app.Activity
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView

/**
 * The native first frame (cover sheet 3378): the boot splash of index.html —
 * wordmark and spinner on the boot colour — drawn by the shell itself the moment
 * the WebView exists, before a single byte of the page is parsed.
 *
 * Without it the window showed nothing but its black background for as long as
 * the WebView needed for its first picture (engine start, bundle, a renderer that
 * is slow or stuck). The cover lies over the WebView and goes once the page has
 * loaded and the WebView reports that picture as drawn (postVisualStateCallback);
 * the page's own splash stands underneath in the same colours, so the hard swap
 * (0.1.76: no fade on this screen) is not seen. It never holds the app hidden: after [MAX_MS] it goes regardless.
 *
 * Colours follow the system's dark mode (the page's own choice lives in its
 * storage, out of reach here) — the same pairs as public/boot-theme.js.
 */
object BootCover {

    private const val POLL_MS = 100L
    private const val MAX_MS = 20_000L

    fun show(activity: Activity, container: ViewGroup, webView: WebView) {
        val dark = (activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val bg = Color.parseColor(if (dark) "#1c1c1c" else "#fafafa")
        val fg = Color.parseColor(if (dark) "#f2f2f2" else "#1e1e1e")
        val accent = Color.parseColor(if (dark) "#6ea0ff" else "#2d5fd0")
        val density = activity.resources.displayMetrics.density

        // The window itself and the WebView's empty canvas get the boot colour too:
        // nothing between the system's starting window and the cover is black.
        activity.window?.decorView?.setBackgroundColor(bg)
        webView.setBackgroundColor(bg)

        val column = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            addView(TextView(activity).apply {
                text = "Aregoland"
                setTextColor(fg)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
                typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
                letterSpacing = 0.02f
            })
            addView(
                ProgressBar(activity).apply {
                    isIndeterminate = true
                    indeterminateTintList = ColorStateList.valueOf(accent)
                },
                LinearLayout.LayoutParams((28 * density).toInt(), (28 * density).toInt()).apply {
                    topMargin = (20 * density).toInt()
                },
            )
        }
        val cover = FrameLayout(activity).apply {
            setBackgroundColor(bg)
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            // Taps on the cover do not fall through to a page that is not drawn yet.
            isClickable = true
            addView(column, FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER,
            ))
        }
        container.addView(cover, ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        ))

        val handler = Handler(Looper.getMainLooper())
        val shownAt = SystemClock.elapsedRealtime()
        var gone = false
        fun remove() {
            if (gone) return
            gone = true
            (cover.parent as? ViewGroup)?.removeView(cover)
        }
        var asked = false
        val poll = object : Runnable {
            override fun run() {
                if (gone) return
                if (SystemClock.elapsedRealtime() - shownAt >= MAX_MS) {
                    remove()
                    return
                }
                if (!asked && webView.progress >= 100) {
                    asked = true
                    try {
                        webView.postVisualStateCallback(0L, object : WebView.VisualStateCallback() {
                            override fun onComplete(requestId: Long) {
                                handler.post { remove() }
                            }
                        })
                    } catch (_: Throwable) {
                        remove()
                        return
                    }
                }
                handler.postDelayed(this, POLL_MS)
            }
        }
        handler.postDelayed(poll, POLL_MS)
    }
}
