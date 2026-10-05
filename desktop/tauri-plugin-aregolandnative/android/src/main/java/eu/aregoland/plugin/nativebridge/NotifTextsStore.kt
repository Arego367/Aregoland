package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.util.Log
import org.json.JSONObject

/**
 * Notification texts in the language of the page (2958).
 *
 * The shell's string resources exist in German only. The WebView pushes the
 * texts of its current language via [AregolandNativePlugin.setNotifTexts],
 * keyed by the resource NAME (`wakeup_text_message`, `call_accept`, … — the
 * table is `src/app/lib/notif-text-table.ts`). Whoever builds a notification
 * asks [text] with the resource id it would have read anyway; a pushed text
 * wins, otherwise the German resource stands.
 *
 * Every push replaces the whole set — a key the new language does not carry
 * falls back to German instead of keeping the previous language's text.
 * Interface texts only, nothing about the user.
 */
object NotifTextsStore {
    private const val PREFS = "aregoland_notif_texts"
    private const val TAG = "AregoNotifTexts"
    /** Same bound as NOTIF_TEXT_MAX in the table — a notification line. */
    private const val MAX_LEN = 300
    private val KEY_PATTERN = Regex("^[a-z][a-z0-9_]{0,63}$")

    fun save(ctx: Context, textsJson: String?) {
        if (textsJson == null) return
        try {
            val o = JSONObject(textsJson)
            val edit = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear()
            val keys = o.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val v = o.optString(k, "")
                if (KEY_PATTERN.matches(k) && v.isNotBlank() && v.length <= MAX_LEN) edit.putString(k, v)
            }
            edit.apply()
        } catch (t: Throwable) {
            Log.w(TAG, "save failed", t)
        }
    }

    /**
     * The text for a string resource: pushed if there is one, else the German
     * resource. With [args] the pushed text is formatted like the resource
     * (`%1$s`); a pushed text that lost its placeholder or does not format
     * falls back to German rather than dropping the name.
     */
    fun text(ctx: Context, resId: Int, vararg args: Any): String {
        val pushed = try {
            val name = ctx.resources.getResourceEntryName(resId)
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(name, null)
        } catch (t: Throwable) {
            null
        }
        if (!pushed.isNullOrBlank()) {
            if (args.isEmpty()) return pushed
            if (pushed.contains("%1\$s")) {
                try {
                    return String.format(pushed, *args)
                } catch (t: Throwable) {
                    Log.w(TAG, "format failed", t)
                }
            }
        }
        return if (args.isEmpty()) ctx.getString(resId) else ctx.getString(resId, *args)
    }
}
