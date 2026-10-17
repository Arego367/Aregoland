package eu.aregoland.plugin.nativebridge

import android.app.Activity
import android.view.WindowManager

/**
 * 597ay: the vault's show view (0.1.103) holds a card or a ticket up to a
 * scanner — the window goes to full brightness while it is open and back to
 * the system's own setting when it closes. Only this window, only while asked;
 * the system setting itself is never touched (no WRITE_SETTINGS).
 *
 * Used by both Android shells (the Tauri plugin and the Kotlin shell). Must
 * run on the UI thread.
 */
object ScreenBrightness {
    fun set(activity: Activity, on: Boolean) {
        val window = activity.window ?: return
        val lp = window.attributes
        lp.screenBrightness = if (on) WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_FULL else WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        window.attributes = lp
    }
}
