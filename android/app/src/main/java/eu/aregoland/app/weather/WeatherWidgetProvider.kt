package eu.aregoland.app.weather

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.util.Log
import android.widget.RemoteViews
import eu.aregoland.app.MainActivity
import eu.aregoland.app.R
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Aregoland-Wetter-Widget (Aufgabe 1311).
 *
 * Standort wird von der WebView via [eu.aregoland.app.NativeBridge.setWeatherWidgetLocation]
 * in SharedPreferences gelegt — das Widget hat keinen Zugriff auf localStorage
 * der WebView, deshalb der explizite Hand-over.
 *
 * Update-Auslöser:
 *  - Android selbst alle 30 Minuten (updatePeriodMillis im weather_widget_info.xml)
 *  - WebView pusht neuen Standort → ruft [requestUpdate] via Bridge
 *  - User tippt nicht direkt aufs Widget zum Refresh, sondern öffnet die App
 *
 * Privacy:
 *  - Open-Meteo-Aufruf direkt vom Gerät, kein Aregoland-Proxy.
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

    companion object {
        private const val TAG = "WeatherWidget"
        private const val PREFS = "aregoland_weather_widget"
        private const val KEY_LOCATION = "location"      // JSON: { name, latitude, longitude, timezone? }
        private const val KEY_SNAPSHOT = "snapshot"      // JSON: { temperature, weatherCode, isDay, fetchedAt }
        const val EXTRA_OPEN_WEATHER = "aregoland_action"
        const val OPEN_WEATHER_VALUE = "open-weather"

        private val fetchExecutor = Executors.newSingleThreadExecutor()

        /** Wird von der NativeBridge aufgerufen, sobald die WebView einen neuen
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

        // ── Rendering ────────────────────────────────────────────────────

        private fun renderFromCache(
            context: Context,
            mgr: AppWidgetManager,
            widgetId: Int,
        ) {
            val views = RemoteViews(context.packageName, R.layout.weather_widget)
            val loc = loadLocation(context)
            val snap = loadSnapshot(context)

            if (loc == null) {
                views.setTextViewText(R.id.weather_widget_icon, "📍")
                views.setTextViewText(R.id.weather_widget_temp, "—")
                views.setTextViewText(
                    R.id.weather_widget_place,
                    context.getString(R.string.weather_widget_setup),
                )
                views.setTextViewText(R.id.weather_widget_updated, "")
            } else if (snap == null) {
                views.setTextViewText(R.id.weather_widget_icon, "🌡️")
                views.setTextViewText(R.id.weather_widget_temp, "—")
                views.setTextViewText(
                    R.id.weather_widget_place,
                    loc.optString("name", ""),
                )
                views.setTextViewText(
                    R.id.weather_widget_updated,
                    context.getString(R.string.weather_widget_loading),
                )
            } else {
                val code = snap.optInt("weatherCode", 0)
                val isDay = snap.optBoolean("isDay", true)
                val temp = snap.optDouble("temperature", Double.NaN)
                val fetchedAt = snap.optLong("fetchedAt", 0L)
                views.setTextViewText(R.id.weather_widget_icon, weatherEmoji(code, isDay))
                views.setTextViewText(
                    R.id.weather_widget_temp,
                    if (temp.isNaN()) "—" else "${Math.round(temp)}°",
                )
                views.setTextViewText(R.id.weather_widget_place, loc.optString("name", ""))
                views.setTextViewText(
                    R.id.weather_widget_updated,
                    if (fetchedAt > 0L) formatUpdatedAt(fetchedAt) else "",
                )
            }

            views.setOnClickPendingIntent(
                R.id.weather_widget_root,
                buildOpenAppPendingIntent(context),
            )
            mgr.updateAppWidget(widgetId, views)
        }

        private fun buildOpenAppPendingIntent(context: Context): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).apply {
                action = Intent.ACTION_MAIN
                addCategory(Intent.CATEGORY_LAUNCHER)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                putExtra(EXTRA_OPEN_WEATHER, OPEN_WEATHER_VALUE)
            }
            return PendingIntent.getActivity(
                context,
                0,
                intent,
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
         * Open-Meteo Current-Aufruf — analog zu [src/app/lib/weather.ts.fetchForecast],
         * aber reduziert auf das, was das Widget anzeigt (temperature, weather_code,
         * is_day). Volle Forecast bleibt im Web-Pfad.
         */
        private fun fetchForecast(latitude: Double, longitude: Double): JSONObject {
            val url = URL(
                "https://api.open-meteo.com/v1/forecast" +
                    "?latitude=$latitude" +
                    "&longitude=$longitude" +
                    "&current=temperature_2m,weather_code,is_day" +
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
                }
            } finally {
                conn.disconnect()
            }
        }

        // ── Format-Helpers ───────────────────────────────────────────────

        private fun formatUpdatedAt(timestampMs: Long): String {
            val fmt = SimpleDateFormat("HH:mm", Locale.getDefault())
            return "aktualisiert ${fmt.format(Date(timestampMs))}"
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
