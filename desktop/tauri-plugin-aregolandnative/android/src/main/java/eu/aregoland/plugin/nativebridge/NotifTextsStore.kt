package eu.aregoland.plugin.nativebridge

import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.util.Log
import eu.aregoland.plugin.nativebridge.weather.WeatherWidgetProvider
import org.json.JSONObject
import java.util.Locale

/**
 * Notification texts in the language of the page (2958).
 *
 * The app's language can differ from the phone's, and most of the shell's
 * string resources exist in German only. The WebView pushes the
 * texts of its current language via [AregolandNativePlugin.setNotifTexts],
 * keyed by the resource NAME (`wakeup_text_message`, `call_accept`, … — the
 * table is `src/app/lib/notif-text-table.ts`). Whoever builds a notification
 * asks [text] with the resource id it would have read anyway; a pushed text
 * wins, otherwise the resource stands. 6785: so do the windows and widgets the
 * system draws for the app (vault, passkeys, weather); their resources exist in
 * every language, in the phone's language until the page has run once.
 *
 * Every push replaces the whole set — a key the new language does not carry
 * falls back to its resource instead of keeping the previous language's text.
 * Interface texts only, nothing about the user.
 */
object NotifTextsStore {
    private const val PREFS = "aregoland_notif_texts"
    /** Pushed beside the texts by `notif-texts.ts`, a language tag. */
    private const val KEY_LOCALE = "app_locale"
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
            followChannels(ctx)
            // 6785: a placed weather widget keeps its drawn words until it is drawn again.
            WeatherWidgetProvider.redraw(ctx)
        } catch (t: Throwable) {
            Log.w(TAG, "save failed", t)
        }
    }

    /**
     * 6785: a notification channel keeps the name it was made with, so the phone's
     * settings went on showing the old language (or German). Every channel that
     * exists takes the current name and description; the person's own choices on it
     * (sound, importance) stay — an existing id only takes over these two texts.
     */
    private fun followChannels(ctx: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        try {
            val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            for ((id, texts) in channelTexts()) {
                val channel = nm.getNotificationChannel(id) ?: continue
                val name = text(ctx, texts.first)
                val desc = text(ctx, texts.second)
                if (channel.name?.toString() == name && channel.description == desc) continue
                channel.name = name
                channel.description = desc
                nm.createNotificationChannel(channel)
            }
        } catch (t: Throwable) {
            Log.w(TAG, "channel texts failed", t)
        }
    }

    /** The language chosen in the app, for weekdays and times; the phone's until the page has run. */
    fun locale(ctx: Context): Locale {
        val tag = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_LOCALE, null)
        if (tag.isNullOrBlank()) return Locale.getDefault()
        val locale = Locale.forLanguageTag(tag)
        return if (locale.language.isEmpty()) Locale.getDefault() else locale
    }

    /** Channel id → its name and description resource. */
    private fun channelTexts(): Map<String, Pair<Int, Int>> {
        val out = mutableMapOf(
            IncomingCallNotifier.CALL_CHANNEL_ID to (R.string.call_channel_name to R.string.call_channel_desc),
            IncomingCallNotifier.CALL_CHANNEL_SILENT_ID to (R.string.call_channel_silent_name to R.string.call_channel_silent_desc),
            MissedCallNotifier.MISSED_CHANNEL_ID to (R.string.missed_call_channel_name to R.string.missed_call_channel_desc),
            CallForegroundService.CHANNEL_ID to (R.string.call_ongoing_channel_name to R.string.call_ongoing_channel_desc),
            WakeFetchService.CHANNEL_ID to (R.string.wake_fetch_channel_name to R.string.wake_fetch_channel_desc),
        )
        for (c in WakeupNotifier.Category.values()) {
            out[c.loudId] = c.loudNameRes to c.descRes
            out[c.silentId] = c.silentNameRes to c.descRes
        }
        return out
    }

    /**
     * The text for a string resource: pushed if there is one, else the
     * resource. With [args] the pushed text is formatted like the resource
     * (`%1$s`); a pushed text that lost its placeholder or does not format
     * falls back to the resource rather than dropping the name.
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
