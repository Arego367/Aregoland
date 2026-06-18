package eu.aregoland.plugin.nativebridge.weather

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.os.Bundle
import android.util.Log
import android.view.View
import android.widget.RemoteViews
import eu.aregoland.plugin.nativebridge.R
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Aregoland-Wetter-Widget — portiert in das Tauri-Native-Plugin (Aufgabe 497aq,
 * Deckblatt 497). Vorlage: die alte Kotlin-Hülle
 * android/.../weather/WeatherWidgetProvider.kt (Aufgaben 1311/411/436). Inhalt
 * und Render-Logik sind 1:1 übernommen; geändert sind nur zwei Dinge gegenüber
 * der Vorlage:
 *   - Package/R: liegt jetzt im Plugin-Modul (eu.aregoland.plugin.nativebridge),
 *     R kommt aus dem Plugin-Paket. Layouts/Strings/Drawables mergt der
 *     Manifest-/Resource-Merge ins App-Projekt (gen/android), kein Eingriff dort.
 *   - Klick-Intent: öffnet die App über getLaunchIntentForPackage statt einer
 *     direkten MainActivity-Referenz (die Tauri-Activity liegt im generierten
 *     Projekt, nicht im Plugin).
 *
 * Standort wird von der WebView via Plugin-Befehl setWeatherWidgetLocation
 * (AregolandNativePlugin) in SharedPreferences gelegt — das Widget hat keinen
 * Zugriff auf localStorage der WebView, deshalb der explizite Hand-over.
 *
 * Das Widget ist von 1x1 bis 5x5 frei skalierbar. Je nach Größe zeigt es
 * unterschiedlich viel:
 *  - SMALL  (eine Zellen-Dimension ≤ 1): Emoji + Temperatur
 *  - MEDIUM (2x2):                        + Ort + „aktualisiert"
 *  - WIDE   (≥3 breit, niedrig):          aktueller Zustand + Stunden-Verlauf
 *  - LARGE  (≥3 breit und ≥3 hoch):       + Wochenvorschau
 * Die Größe kommt aus dem AppWidget-Options-Bundle (funktioniert ab API 16),
 * deshalb auch [onAppWidgetOptionsChanged] zum Neu-Rendern beim Resize.
 *
 * Update-Auslöser:
 *  - Android selbst alle 30 Minuten (updatePeriodMillis im weather_widget_info.xml)
 *  - WebView pusht neuen Standort → ruft [requestUpdate] via Plugin-Brücke
 *  - Resize durch den Nutzer → onAppWidgetOptionsChanged
 *
 * Privacy (eiserne Regel):
 *  - Open-Meteo-Aufruf direkt vom Gerät, kein Aregoland-Proxy/-Server.
 *  - Cache nur in app-privaten SharedPreferences.
 *  - Klick öffnet App mit Extra `aregoland_action=open-weather` — kein Standort
 *    wird mit-geschickt, die App liest ihn selbst aus localStorage.
 */
class WeatherWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray,
    ) {
        for (id in appWidgetIds) {
            renderFromCache(context, appWidgetManager, id)
            scheduleFetch(context.applicationContext, appWidgetManager, id)
        }
    }

    /** Nutzer hat das Widget skaliert → neu rendern (andere Größe = anderes Layout). */
    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle,
    ) {
        renderFromCache(context, appWidgetManager, appWidgetId)
    }

    companion object {
        private const val TAG = "WeatherWidget"
        private const val PREFS = "aregoland_weather_widget"
        private const val KEY_LOCATION = "location"      // JSON: { name, latitude, longitude, timezone? }
        private const val KEY_SNAPSHOT = "snapshot"      // JSON: { temperature, weatherCode, isDay, fetchedAt, hourly[], daily[] }
        const val EXTRA_OPEN_WEATHER = "aregoland_action"
        const val OPEN_WEATHER_VALUE = "open-weather"

        private val fetchExecutor = Executors.newSingleThreadExecutor()

        private enum class Kind { SMALL, MEDIUM, WIDE, LARGE }

        // Slot-IDs der Stunden-Spalten / Wochen-Zeilen — RemoteViews kann nicht
        // dynamisch Views einfügen, darum feste Plätze im Layout, die je nach
        // Datenmenge gefüllt oder ausgeblendet werden.
        // Spalte: [container, time, emoji, temp]
        private val WIDE_HOURLY = arrayOf(
            intArrayOf(R.id.wide_h0, R.id.wide_h0_time, R.id.wide_h0_emoji, R.id.wide_h0_temp),
            intArrayOf(R.id.wide_h1, R.id.wide_h1_time, R.id.wide_h1_emoji, R.id.wide_h1_temp),
            intArrayOf(R.id.wide_h2, R.id.wide_h2_time, R.id.wide_h2_emoji, R.id.wide_h2_temp),
            intArrayOf(R.id.wide_h3, R.id.wide_h3_time, R.id.wide_h3_emoji, R.id.wide_h3_temp),
        )
        private val LARGE_HOURLY = arrayOf(
            intArrayOf(R.id.large_h0, R.id.large_h0_time, R.id.large_h0_emoji, R.id.large_h0_temp),
            intArrayOf(R.id.large_h1, R.id.large_h1_time, R.id.large_h1_emoji, R.id.large_h1_temp),
            intArrayOf(R.id.large_h2, R.id.large_h2_time, R.id.large_h2_emoji, R.id.large_h2_temp),
            intArrayOf(R.id.large_h3, R.id.large_h3_time, R.id.large_h3_emoji, R.id.large_h3_temp),
            intArrayOf(R.id.large_h4, R.id.large_h4_time, R.id.large_h4_emoji, R.id.large_h4_temp),
        )
        // Zeile: [container, day, emoji, temp]
        private val LARGE_WEEKLY = arrayOf(
            intArrayOf(R.id.large_d0, R.id.large_d0_day, R.id.large_d0_emoji, R.id.large_d0_temp),
            intArrayOf(R.id.large_d1, R.id.large_d1_day, R.id.large_d1_emoji, R.id.large_d1_temp),
            intArrayOf(R.id.large_d2, R.id.large_d2_day, R.id.large_d2_emoji, R.id.large_d2_temp),
            intArrayOf(R.id.large_d3, R.id.large_d3_day, R.id.large_d3_emoji, R.id.large_d3_temp),
            intArrayOf(R.id.large_d4, R.id.large_d4_day, R.id.large_d4_emoji, R.id.large_d4_temp),
            intArrayOf(R.id.large_d5, R.id.large_d5_day, R.id.large_d5_emoji, R.id.large_d5_temp),
        )

        /** Wird von der Plugin-Brücke aufgerufen, sobald die WebView einen neuen
         *  Standort speichert. JSON-Schema siehe [KEY_LOCATION]. */
        fun saveLocation(context: Context, json: String?) {
            val prefs = prefs(context)
            if (json.isNullOrEmpty()) {
                prefs.edit().remove(KEY_LOCATION).remove(KEY_SNAPSHOT).apply()
            } else {
                // Wechselt der Standort (andere Koordinaten), den alten Snapshot
                // mit-löschen — sonst zeigt renderFromCache sofort den NEUEN
                // Ortsnamen mit Temperatur/Uhrzeit des ALTEN Orts, bis der
                // asynchrone Forecast durchläuft (offline bliebe das dauerhaft
                // falsch stehen). Bei gleichem Ort den Snapshot behalten, um
                // unnötiges Flackern zu vermeiden (Audit 113/3.16).
                val prev = prefs.getString(KEY_LOCATION, null)
                val editor = prefs.edit().putString(KEY_LOCATION, json)
                if (locationChanged(prev, json)) editor.remove(KEY_SNAPSHOT)
                editor.apply()
            }
            requestUpdate(context)
        }

        /** True, wenn sich die Koordinaten gegenüber dem gespeicherten Standort
         *  geändert haben (oder vorher keiner gesetzt war). */
        private fun locationChanged(prevJson: String?, nextJson: String): Boolean {
            if (prevJson.isNullOrEmpty()) return true
            return try {
                val prev = JSONObject(prevJson)
                val next = JSONObject(nextJson)
                prev.optDouble("latitude", Double.NaN) != next.optDouble("latitude", Double.NaN) ||
                    prev.optDouble("longitude", Double.NaN) != next.optDouble("longitude", Double.NaN)
            } catch (_: Throwable) {
                true
            }
        }

        /** Stoesst ein sofortiges Update aller installierten Widgets an. */
        fun requestUpdate(context: Context) {
            val ctx = context.applicationContext
            val mgr = AppWidgetManager.getInstance(ctx)
            val ids = mgr.getAppWidgetIds(ComponentName(ctx, WeatherWidgetProvider::class.java))
            if (ids.isEmpty()) return
            for (id in ids) {
                renderFromCache(ctx, mgr, id)
                scheduleFetch(ctx, mgr, id)
            }
        }

        private fun prefs(context: Context): SharedPreferences =
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        private fun loadLocation(context: Context): JSONObject? {
            val raw = prefs(context).getString(KEY_LOCATION, null) ?: return null
            return try { JSONObject(raw) } catch (_: Throwable) { null }
        }

        private fun loadSnapshot(context: Context): JSONObject? {
            val raw = prefs(context).getString(KEY_SNAPSHOT, null) ?: return null
            return try { JSONObject(raw) } catch (_: Throwable) { null }
        }

        private fun saveSnapshot(context: Context, snap: JSONObject) {
            prefs(context).edit().putString(KEY_SNAPSHOT, snap.toString()).apply()
        }

        // ── Größen-Erkennung ─────────────────────────────────────────────

        /** Zellen aus der dp-Breite/Höhe des Options-Bundles. Standard-Raster:
         *  n Zellen ≈ 70*n - 30 dp. Vor der ersten Messung (dp ≤ 0) auf 2 (Default-2x2). */
        private fun cells(dp: Int): Int {
            if (dp <= 0) return 2
            return ((dp + 30) / 70).coerceAtLeast(1)
        }

        private fun kindFor(mgr: AppWidgetManager, widgetId: Int): Kind {
            val opts = mgr.getAppWidgetOptions(widgetId)
            val w = cells(opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0))
            val h = cells(opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0))
            return when {
                w <= 1 || h <= 1 -> Kind.SMALL
                w >= 3 && h >= 3 -> Kind.LARGE
                w >= 3 -> Kind.WIDE
                else -> Kind.MEDIUM
            }
        }

        private fun widthCells(mgr: AppWidgetManager, widgetId: Int): Int =
            cells(mgr.getAppWidgetOptions(widgetId).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0))

        // ── Rendering ────────────────────────────────────────────────────

        private fun renderFromCache(
            context: Context,
            mgr: AppWidgetManager,
            widgetId: Int,
        ) {
            val loc = loadLocation(context)
            val snap = loadSnapshot(context)
            val views = when (kindFor(mgr, widgetId)) {
                Kind.SMALL -> renderSmall(context, loc, snap, widthCells(mgr, widgetId))
                Kind.MEDIUM -> renderMedium(context, loc, snap)
                Kind.WIDE -> renderWide(context, loc, snap)
                Kind.LARGE -> renderLarge(context, loc, snap)
            }
            views.setOnClickPendingIntent(
                R.id.weather_widget_root,
                buildOpenAppPendingIntent(context),
            )
            mgr.updateAppWidget(widgetId, views)
        }

        private fun renderSmall(
            context: Context,
            loc: JSONObject?,
            snap: JSONObject?,
            wCells: Int,
        ): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.weather_widget_small)
            when {
                loc == null -> {
                    views.setTextViewText(R.id.small_emoji, "📍")
                    views.setTextViewText(R.id.small_temp, "—")
                    views.setViewVisibility(R.id.small_place, View.GONE)
                }
                snap == null -> {
                    views.setTextViewText(R.id.small_emoji, "🌡️")
                    views.setTextViewText(R.id.small_temp, "—")
                    setPlace(views, R.id.small_place, loc, wCells >= 2)
                }
                else -> {
                    views.setTextViewText(R.id.small_emoji, currentEmoji(snap))
                    views.setTextViewText(R.id.small_temp, tempLabel(snap.optDouble("temperature", Double.NaN)))
                    setPlace(views, R.id.small_place, loc, wCells >= 2)
                }
            }
            return views
        }

        private fun renderMedium(
            context: Context,
            loc: JSONObject?,
            snap: JSONObject?,
        ): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.weather_widget)
            when {
                loc == null -> {
                    views.setTextViewText(R.id.weather_widget_icon, "📍")
                    views.setTextViewText(R.id.weather_widget_temp, "—")
                    views.setTextViewText(R.id.weather_widget_place, context.getString(R.string.weather_widget_setup))
                    views.setTextViewText(R.id.weather_widget_updated, "")
                }
                snap == null -> {
                    views.setTextViewText(R.id.weather_widget_icon, "🌡️")
                    views.setTextViewText(R.id.weather_widget_temp, "—")
                    views.setTextViewText(R.id.weather_widget_place, loc.optString("name", ""))
                    views.setTextViewText(R.id.weather_widget_updated, context.getString(R.string.weather_widget_loading))
                }
                else -> {
                    views.setTextViewText(R.id.weather_widget_icon, currentEmoji(snap))
                    views.setTextViewText(R.id.weather_widget_temp, tempLabel(snap.optDouble("temperature", Double.NaN)))
                    views.setTextViewText(R.id.weather_widget_place, loc.optString("name", ""))
                    val fetchedAt = snap.optLong("fetchedAt", 0L)
                    views.setTextViewText(
                        R.id.weather_widget_updated,
                        if (fetchedAt > 0L) formatUpdatedAt(fetchedAt) else "",
                    )
                }
            }
            return views
        }

        private fun renderWide(
            context: Context,
            loc: JSONObject?,
            snap: JSONObject?,
        ): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.weather_widget_wide)
            if (loc == null) {
                views.setTextViewText(R.id.wide_emoji, "📍")
                views.setTextViewText(R.id.wide_temp, "—")
                views.setTextViewText(R.id.wide_place, context.getString(R.string.weather_widget_setup))
                views.setViewVisibility(R.id.wide_hourly, View.GONE)
                return views
            }
            views.setTextViewText(R.id.wide_place, loc.optString("name", ""))
            if (snap == null) {
                views.setTextViewText(R.id.wide_emoji, "🌡️")
                views.setTextViewText(R.id.wide_temp, "—")
                views.setViewVisibility(R.id.wide_hourly, View.GONE)
                return views
            }
            views.setTextViewText(R.id.wide_emoji, currentEmoji(snap))
            views.setTextViewText(R.id.wide_temp, tempLabel(snap.optDouble("temperature", Double.NaN)))
            views.setViewVisibility(R.id.wide_hourly, View.VISIBLE)
            fillHourly(views, WIDE_HOURLY, snap.optJSONArray("hourly"))
            return views
        }

        private fun renderLarge(
            context: Context,
            loc: JSONObject?,
            snap: JSONObject?,
        ): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.weather_widget_large)
            if (loc == null) {
                views.setTextViewText(R.id.large_emoji, "📍")
                views.setTextViewText(R.id.large_temp, "—")
                views.setTextViewText(R.id.large_place, context.getString(R.string.weather_widget_setup))
                views.setTextViewText(R.id.large_cond, "")
                views.setViewVisibility(R.id.large_hourly, View.GONE)
                views.setViewVisibility(R.id.large_weekly, View.GONE)
                return views
            }
            views.setTextViewText(R.id.large_place, loc.optString("name", ""))
            if (snap == null) {
                views.setTextViewText(R.id.large_emoji, "🌡️")
                views.setTextViewText(R.id.large_temp, "—")
                views.setTextViewText(R.id.large_cond, context.getString(R.string.weather_widget_loading))
                views.setViewVisibility(R.id.large_hourly, View.GONE)
                views.setViewVisibility(R.id.large_weekly, View.GONE)
                return views
            }
            views.setTextViewText(R.id.large_emoji, currentEmoji(snap))
            views.setTextViewText(R.id.large_temp, tempLabel(snap.optDouble("temperature", Double.NaN)))
            val fetchedAt = snap.optLong("fetchedAt", 0L)
            views.setTextViewText(R.id.large_cond, if (fetchedAt > 0L) formatUpdatedAt(fetchedAt) else "")
            val hourly = snap.optJSONArray("hourly")
            val daily = snap.optJSONArray("daily")
            if (hourly != null && hourly.length() > 0) {
                views.setViewVisibility(R.id.large_hourly, View.VISIBLE)
                fillHourly(views, LARGE_HOURLY, hourly)
            } else {
                views.setViewVisibility(R.id.large_hourly, View.GONE)
            }
            if (daily != null && daily.length() > 0) {
                views.setViewVisibility(R.id.large_weekly, View.VISIBLE)
                fillWeekly(context, views, LARGE_WEEKLY, daily)
            } else {
                views.setViewVisibility(R.id.large_weekly, View.GONE)
            }
            return views
        }

        private fun fillHourly(
            views: RemoteViews,
            slots: Array<IntArray>,
            hours: JSONArray?,
        ) {
            for (i in slots.indices) {
                val s = slots[i]
                val item = hours?.optJSONObject(i)
                if (item == null) {
                    views.setViewVisibility(s[0], View.GONE)
                    continue
                }
                views.setViewVisibility(s[0], View.VISIBLE)
                views.setTextViewText(s[1], item.optString("t"))
                views.setTextViewText(s[2], weatherEmoji(item.optInt("code", 0), item.optBoolean("day", true)))
                views.setTextViewText(s[3], tempLabel(item.optDouble("temp", Double.NaN)))
            }
        }

        private fun fillWeekly(
            context: Context,
            views: RemoteViews,
            slots: Array<IntArray>,
            days: JSONArray?,
        ) {
            for (i in slots.indices) {
                val s = slots[i]
                val item = days?.optJSONObject(i)
                if (item == null) {
                    views.setViewVisibility(s[0], View.GONE)
                    continue
                }
                views.setViewVisibility(s[0], View.VISIBLE)
                val label = if (i == 0) context.getString(R.string.weather_widget_today)
                    else weekdayLabel(item.optString("date"))
                views.setTextViewText(s[1], label)
                views.setTextViewText(s[2], weatherEmoji(item.optInt("code", 0), true))
                val max = item.optDouble("max", Double.NaN)
                val min = item.optDouble("min", Double.NaN)
                views.setTextViewText(s[3], "${tempLabel(max)} / ${tempLabel(min)}")
            }
        }

        private fun setPlace(views: RemoteViews, viewId: Int, loc: JSONObject, show: Boolean) {
            if (show) {
                views.setTextViewText(viewId, loc.optString("name", ""))
                views.setViewVisibility(viewId, View.VISIBLE)
            } else {
                views.setViewVisibility(viewId, View.GONE)
            }
        }

        private fun currentEmoji(snap: JSONObject): String =
            weatherEmoji(snap.optInt("weatherCode", 0), snap.optBoolean("isDay", true))

        private fun tempLabel(temp: Double): String =
            if (temp.isNaN()) "—" else "${Math.round(temp)}°"

        /**
         * Klick-Intent: öffnet die installierte App über den Launcher-Intent des
         * Pakets (statt einer direkten MainActivity-Referenz — die Tauri-Activity
         * liegt im generierten gen/android-Projekt, nicht im Plugin). Das Extra
         * `aregoland_action=open-weather` bleibt erhalten (kein Standort wird
         * mitgeschickt); wertet die App es aus, springt sie direkt zum Wetter.
         */
        private fun buildOpenAppPendingIntent(context: Context): PendingIntent {
            val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
                ?.apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                    putExtra(EXTRA_OPEN_WEATHER, OPEN_WEATHER_VALUE)
                }
                ?: Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            return PendingIntent.getActivity(
                context,
                0,
                launch,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        // ── Netzwerk-Fetch ───────────────────────────────────────────────

        private fun scheduleFetch(
            context: Context,
            mgr: AppWidgetManager,
            widgetId: Int,
        ) {
            val loc = loadLocation(context) ?: return
            val lat = loc.optDouble("latitude", Double.NaN)
            val lon = loc.optDouble("longitude", Double.NaN)
            if (lat.isNaN() || lon.isNaN()) return

            fetchExecutor.execute {
                try {
                    val snap = fetchForecast(lat, lon)
                    saveSnapshot(context, snap)
                    // Render auf Main-Thread durch AppWidgetManager — der ist threadsafe.
                    renderFromCache(context, mgr, widgetId)
                } catch (t: Throwable) {
                    Log.w(TAG, "fetchForecast failed", t)
                    // Cache-Render bleibt was es war; nichts weiter zu tun.
                }
            }
        }

        /**
         * Open-Meteo-Aufruf — analog zu [src/app/lib/weather.ts.fetchForecast].
         * Liefert aktuellen Zustand + Stunden-Verlauf (nächste 5 Stunden) +
         * Wochenvorschau (6 Tage) für das große Widget. Volle Forecast bleibt im Web-Pfad.
         */
        private fun fetchForecast(latitude: Double, longitude: Double): JSONObject {
            val url = URL(
                "https://api.open-meteo.com/v1/forecast" +
                    "?latitude=$latitude" +
                    "&longitude=$longitude" +
                    "&current=temperature_2m,weather_code,is_day" +
                    "&hourly=temperature_2m,weather_code,is_day" +
                    "&daily=weather_code,temperature_2m_max,temperature_2m_min" +
                    "&forecast_days=7" +
                    "&timezone=auto"
            )
            val conn = url.openConnection() as HttpURLConnection
            conn.connectTimeout = 8_000
            conn.readTimeout = 8_000
            conn.requestMethod = "GET"
            conn.setRequestProperty("Accept", "application/json")
            try {
                val code = conn.responseCode
                if (code !in 200..299) throw RuntimeException("HTTP $code")
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val json = JSONObject(body)
                val current = json.optJSONObject("current") ?: JSONObject()
                return JSONObject().apply {
                    put("temperature", current.optDouble("temperature_2m", Double.NaN))
                    put("weatherCode", current.optInt("weather_code", 0))
                    put("isDay", current.optInt("is_day", 1) == 1)
                    put("fetchedAt", System.currentTimeMillis())
                    put("hourly", buildHourly(json.optJSONObject("hourly"), current.optString("time", "")))
                    put("daily", buildDaily(json.optJSONObject("daily")))
                }
            } finally {
                conn.disconnect()
            }
        }

        /** Stunden-Verlauf ab der nächsten vollen Stunde (max 5 Einträge). */
        private fun buildHourly(hourly: JSONObject?, currentTime: String): JSONArray {
            val out = JSONArray()
            if (hourly == null) return out
            val times = hourly.optJSONArray("time") ?: return out
            val temps = hourly.optJSONArray("temperature_2m")
            val codes = hourly.optJSONArray("weather_code")
            val isDay = hourly.optJSONArray("is_day")
            // Index der aktuellen Stunde finden; ab der NÄCHSTEN Stunde anzeigen.
            var start = 0
            for (i in 0 until times.length()) {
                if (times.optString(i) == currentTime) { start = i + 1; break }
                if (times.optString(i) > currentTime) { start = i; break }
            }
            var added = 0
            var i = start
            while (i < times.length() && added < 5) {
                val t = times.optString(i)
                out.put(JSONObject().apply {
                    put("t", if (t.length >= 13) t.substring(11, 13) else t)
                    put("temp", temps?.optDouble(i, Double.NaN) ?: Double.NaN)
                    put("code", codes?.optInt(i, 0) ?: 0)
                    put("day", (isDay?.optInt(i, 1) ?: 1) == 1)
                })
                added++
                i++
            }
            return out
        }

        /** Wochenvorschau ab heute (max 6 Tage). */
        private fun buildDaily(daily: JSONObject?): JSONArray {
            val out = JSONArray()
            if (daily == null) return out
            val dates = daily.optJSONArray("time") ?: return out
            val codes = daily.optJSONArray("weather_code")
            val maxs = daily.optJSONArray("temperature_2m_max")
            val mins = daily.optJSONArray("temperature_2m_min")
            var i = 0
            while (i < dates.length() && i < 6) {
                out.put(JSONObject().apply {
                    put("date", dates.optString(i))
                    put("code", codes?.optInt(i, 0) ?: 0)
                    put("max", maxs?.optDouble(i, Double.NaN) ?: Double.NaN)
                    put("min", mins?.optDouble(i, Double.NaN) ?: Double.NaN)
                })
                i++
            }
            return out
        }

        // ── Format-Helpers ───────────────────────────────────────────────

        private fun formatUpdatedAt(timestampMs: Long): String {
            val fmt = SimpleDateFormat("HH:mm", Locale.getDefault())
            return "aktualisiert ${fmt.format(Date(timestampMs))}"
        }

        /** ISO-Datum „yyyy-MM-dd" → kurzer Wochentag in Geräte-Sprache. */
        private fun weekdayLabel(isoDate: String): String {
            return try {
                val parser = SimpleDateFormat("yyyy-MM-dd", Locale.US)
                val date = parser.parse(isoDate) ?: return isoDate
                SimpleDateFormat("EE", Locale.getDefault()).format(date)
            } catch (_: Throwable) {
                isoDate
            }
        }

        /**
         * WMO-Codes → Emoji. Spiegelt [src/app/lib/weather.ts.weatherCodeEmoji]
         * 1:1, damit Widget und App dasselbe Bild zeigen.
         */
        private fun weatherEmoji(code: Int, isDay: Boolean): String = when {
            code == 0 -> if (isDay) "☀️" else "🌙"
            code == 1 -> if (isDay) "🌤️" else "🌙"
            code == 2 -> "⛅"
            code == 3 -> "☁️"
            code == 45 || code == 48 -> "🌫️"
            code in 51..57 -> "🌦️"
            code in 61..67 -> "🌧️"
            code in 71..77 -> "🌨️"
            code in 80..82 -> "🌧️"
            code == 85 || code == 86 -> "🌨️"
            code == 95 -> "⛈️"
            code == 96 || code == 99 -> "⛈️"
            else -> "🌡️"
        }
    }
}
