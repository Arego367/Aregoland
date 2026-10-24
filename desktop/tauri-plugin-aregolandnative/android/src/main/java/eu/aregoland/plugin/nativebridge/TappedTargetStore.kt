package eu.aregoland.plugin.nativebridge

import android.content.Context

/**
 * 3522cj: the target of the last tapped notice, until the page has it.
 *
 * WHY: a notice's tap opens the app. Where the process was ended but the app's
 * task still stands in the recent apps (Android ends background apps all the
 * time; on the test Galaxy: HOME, then `am kill`), Android re-creates the
 * activity in that task: its own intent is the OLD launcher intent, and the
 * tap's intent comes as a new intent — in the Tauri app only to plugins that
 * are loaded already, and ours loads later. The target was gone: the tapped
 * „Neue Datei" left the person on the list (P98, four runs). Now the notice
 * opens [NotificationTapActivity] first, which writes the target here; the
 * shell takes it when its page reports ready (both shells'
 * flushPendingNotificationTarget), whatever happened to the intent.
 *
 * CONTENT: the target JSON the notice itself carried — a screen, and for a
 * message/file the wake's blinded chat tags. Kept 2 minutes, taken once.
 */
object TappedTargetStore {
    private const val PREFS = "aregoland_tapped_target"
    private const val KEY_TARGET = "target"
    private const val KEY_AT = "at"
    const val TTL_MS = 120_000L

    fun put(ctx: Context, target: String) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_TARGET, target).putLong(KEY_AT, System.currentTimeMillis()).commit()
    }

    /** The stored target if it is fresh, and gone from the store either way. */
    fun take(ctx: Context): String? {
        val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val target = prefs.getString(KEY_TARGET, null) ?: return null
        val at = prefs.getLong(KEY_AT, 0L)
        prefs.edit().remove(KEY_TARGET).remove(KEY_AT).commit()
        return if (System.currentTimeMillis() - at in 0..TTL_MS && target.isNotBlank()) target else null
    }

    /** The tap's target arrived with the intent after all — the stored copy is not needed. */
    fun clear(ctx: Context) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY_TARGET).remove(KEY_AT).commit()
    }
}
