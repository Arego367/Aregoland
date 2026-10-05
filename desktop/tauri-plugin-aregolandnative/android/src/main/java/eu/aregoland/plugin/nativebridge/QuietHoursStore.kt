package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.util.Log
import org.json.JSONArray
import java.util.Calendar

/**
 * Ruhezeiten / „Nicht stören" am gesperrten Gerät (Aufgabe 446f, portiert für
 * die Tauri-Hülle in Aufgabe 497y).
 *
 * Die WebView spiegelt die scharfen Ruhezeit-Fenster über
 * [AregolandNativePlugin.setQuietHours] hierher in app-private SharedPreferences.
 * Der FCM-Dienst (kommt mit 497p) prüft mit [isQuietNow], ob gerade eine
 * Ruhezeit greift, und unterdrückt dann die Nachrichten-Benachrichtigung — auch
 * ohne lebende WebView.
 *
 * Inhaltsfrei: nur Start-/End-Uhrzeit („HH:mm") und Wochentage (0 = Mo … 6 =
 * So), KEINE Kontakte. Über-Mitternacht-Fenster (z.B. 22:00–07:00) gehören zu
 * ihrem Start-Tag. Gleicher Prefs-Name/Key wie die alte Kotlin-Hülle, damit der
 * FCM-Dienst dieselben Werte liest.
 */
object QuietHoursStore {
    private const val PREFS = "aregoland_quiet_hours"
    private const val KEY_WINDOWS = "windows"
    private const val TAG = "AregoQuietHours"

    /** JSON-Array [{start,end,days:[…]}] aus der WebView speichern. */
    fun save(ctx: Context, windowsJson: String?) {
        val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs.edit().putString(KEY_WINDOWS, windowsJson ?: "[]").apply()
    }

    /** Läuft gerade ein Ruhezeit-Fenster? */
    fun isQuietNow(ctx: Context): Boolean {
        val raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_WINDOWS, "[]") ?: "[]"
        return try {
            val arr = JSONArray(raw)
            val cal = Calendar.getInstance()
            val mins = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
            // Calendar.DAY_OF_WEEK: So=1 … Sa=7 → unsere Konvention 0=Mo … 6=So.
            val today = (cal.get(Calendar.DAY_OF_WEEK) + 5) % 7
            val yesterday = (today + 6) % 7
            for (i in 0 until arr.length()) {
                val w = arr.optJSONObject(i) ?: continue
                val start = toMinutes(w.optString("start"))
                val end = toMinutes(w.optString("end"))
                if (start == end) continue
                val days = w.optJSONArray("days") ?: continue
                if (start < end) {
                    if (containsDay(days, today) && mins >= start && mins < end) return true
                } else {
                    if (containsDay(days, today) && mins >= start) return true
                    if (containsDay(days, yesterday) && mins < end) return true
                }
            }
            false
        } catch (t: Throwable) {
            Log.w(TAG, "isQuietNow parse failed", t)
            false
        }
    }

    /**
     * If `at` lies in a quiet period: the END of that (chained) period in ms,
     * else `null` (2944d #10, Aras: a reminder falling into quiet hours is
     * shifted to the end, not dropped). Same rule as `quietEndAt` in
     * src/app/lib/reminder-quiet.ts: windows that touch or overlap count as one
     * chain (school until 13:00, lunch rest from 13:00); at most 16 links, so a
     * gapless permanent quiet cannot loop.
     */
    fun quietEndAt(ctx: Context, at: Long): Long? {
        val raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_WINDOWS, "[]") ?: "[]"
        val arr = try { JSONArray(raw) } catch (t: Throwable) {
            Log.w(TAG, "quietEndAt parse failed", t)
            return null
        }
        if (arr.length() == 0) return null
        var t = at
        var found = false
        for (link in 0 until 16) {
            var next: Long? = null
            for (i in 0 until arr.length()) {
                val w = arr.optJSONObject(i) ?: continue
                val e = windowEndAt(w, t) ?: continue
                if (e > t && (next == null || e > next)) next = e
            }
            if (next == null) break
            found = true
            t = next
        }
        return if (found) t else null
    }

    /** End (ms) of the run of window `w` that covers `at`, or `null`. */
    private fun windowEndAt(w: org.json.JSONObject, at: Long): Long? {
        val days = w.optJSONArray("days") ?: return null
        if (days.length() == 0) return null
        val start = toMinutes(w.optString("start"))
        val end = toMinutes(w.optString("end"))
        if (start == end) return null
        val cal = Calendar.getInstance().apply { timeInMillis = at }
        val mins = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
        val today = (cal.get(Calendar.DAY_OF_WEEK) + 5) % 7
        val yesterday = (today + 6) % 7
        fun endOn(dayOffset: Int): Long {
            val d = Calendar.getInstance().apply { timeInMillis = at }
            d.add(Calendar.DAY_OF_MONTH, dayOffset)
            d.set(Calendar.HOUR_OF_DAY, 0)
            d.set(Calendar.MINUTE, 0)
            d.set(Calendar.SECOND, 0)
            d.set(Calendar.MILLISECOND, 0)
            d.add(Calendar.MINUTE, end)
            return d.timeInMillis
        }
        if (start < end) {
            return if (containsDay(days, today) && mins >= start && mins < end) endOn(0) else null
        }
        if (containsDay(days, today) && mins >= start) return endOn(1)
        if (containsDay(days, yesterday) && mins < end) return endOn(0)
        return null
    }

    private fun containsDay(days: JSONArray, day: Int): Boolean {
        for (i in 0 until days.length()) if (days.optInt(i, -1) == day) return true
        return false
    }

    private fun toMinutes(t: String?): Int {
        if (t.isNullOrBlank()) return 0
        val parts = t.split(":")
        val h = parts.getOrNull(0)?.toIntOrNull() ?: 0
        val m = parts.getOrNull(1)?.toIntOrNull() ?: 0
        return h * 60 + m
    }
}
