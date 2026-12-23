package eu.aregoland.plugin.nativebridge.day

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.util.Log
import eu.aregoland.plugin.nativebridge.NotifTextsStore
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/**
 * Gemeinsame Basis der beiden Alltag-Homescreen-Widgets (Aufgabe 697):
 *  - [DayWidgetProvider]   „Heute" — Agenda (Termine/Geburtstage/Aufgaben)
 *  - [MonthWidgetProvider] „Monat" — Monats-Raster mit Punkten
 *
 * Beide lesen denselben Schnappschuss aus app-privaten SharedPreferences
 * (`aregoland_day_widget`, Key `snapshot`). Der Web-Kern rechnet ihn aus
 * localStorage (Termine/Geburtstage/Aufgaben/Tage-Konfiguration) und spiegelt
 * ihn über den Plugin-Befehl `setDayWidgetData` — das Widget hat keinen Zugriff
 * auf localStorage der WebView (eiserne Regel: nichts über den Server, alles
 * lokal). Farben kommen als aufgelöste `#RRGGBB` aus den Theme-Rollen mit
 * (Erscheinungsbild), damit das Widget dem Nutzer-Theme folgt.
 *
 * Schnappschuss-Schema:
 * {
 *   "updatedAt": <ms>,
 *   "theme": { "bg","surface","text","textMuted","accent",
 *              "event"(violett),"task"(grün),"list"(bernstein),
 *              "birthday"(rosa) },  // alle #RRGGBB; fehlt, wenn Theme noch nicht bereit
 *   "days": [ { "date":"YYYY-MM-DD","dayLabel":"Sonntag, 6. Juli",
 *               // items nur der Arten, die der Nutzer im Widget-Filter aktiv hat
 *               // (Termine/Aufgaben/Listen); vergangene Termine von HEUTE fehlen.
 *               "items":[ {"kind":"event","lead":"09:00","title":"…"},
 *                         {"kind":"birthday","title":"…"},
 *                         {"kind":"task","title":"…"},
 *                         {"kind":"list","title":"…"} ] } ],
 *   "month": { "label":"Juli 2026","weekdays":["Mo",…,"So"],
 *              "cells":[ {"day":0} | {"day":6,"iso":"2026-07-06","mark":"event|task|birthday|",
 *                         "title":"Zahnarzt"} … bis 42 ] }, // title = erster Eintrag des Tages
 *   "showDays": 1,   // 2944d #12: how many of `days` to show; `days` carries one more
 *   "texts": { "title","empty","updated"("… {time}"),"more"("+{n} …"),
 *              "entriesOne","entriesMany"("{n} …"),"nothingPlanned" }
 *              // 2944d #17: rendered in the app language; missing → German fallback
 * }
 *
 * 2944d #12: after midnight (app closed) the widget drops days before today
 * itself ([visibleDays]) and re-renders at each day change via its own
 * inexact alarm ([scheduleDayRoll]) — before, it showed yesterday until the
 * app was opened again.
 * 2944d #13: titles are neutral words unless the user switched on "names in
 * widget"; a locked device sends an empty snapshot (decided in day-widget.ts).
 */
object DayWidgetShared {
    const val PREFS = "aregoland_day_widget"
    const val KEY_SNAPSHOT = "snapshot"
    const val EXTRA_ACTION = "aregoland_action"
    const val OPEN_DAY_VALUE = "open-day"

    /** Zellgröße aus dp (Standard-Raster ≈ 70*n − 30 dp). */
    fun cells(dp: Int): Int {
        if (dp <= 0) return 2
        return ((dp + 30) / 70).coerceAtLeast(1)
    }

    fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun loadSnapshot(context: Context): JSONObject? {
        val raw = prefs(context).getString(KEY_SNAPSHOT, null) ?: return null
        return try { JSONObject(raw) } catch (_: Throwable) { null }
    }

    /** Vom Plugin gerufen, sobald die WebView neue Alltag-Daten spiegelt. */
    fun save(context: Context, json: String?) {
        val prefs = prefs(context)
        if (json.isNullOrEmpty()) prefs.edit().remove(KEY_SNAPSHOT).apply()
        else prefs.edit().putString(KEY_SNAPSHOT, json).apply()
        requestUpdateAll(context)
    }

    /** Beide Alltag-Widgets sofort neu rendern. */
    fun requestUpdateAll(context: Context) {
        DayWidgetProvider.requestUpdate(context)
        MonthWidgetProvider.requestUpdate(context)
        scheduleDayRoll(context)
    }

    fun theme(snap: JSONObject?): JSONObject = snap?.optJSONObject("theme") ?: JSONObject()

    /** Theme-Rolle als ARGB-Int; fällt bei fehlendem/ungültigem Wert auf [fallback]. */
    fun color(theme: JSONObject, key: String, fallback: Int): Int {
        val hex = theme.optString(key, "")
        if (hex.isEmpty()) return fallback
        return try { Color.parseColor(hex) } catch (_: Throwable) { fallback }
    }

    /** Geräte-heutiges Datum als YYYY-MM-DD (lokale Zeit) — für die „heute"-
     *  Markierung, unabhängig vom Schnappschuss-Alter (über Mitternacht stabil). */
    fun todayIso(): String {
        val c = Calendar.getInstance()
        return String.format(
            Locale.US, "%04d-%02d-%02d",
            c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH),
        )
    }

    fun formatUpdatedAt(context: Context, timestampMs: Long, snap: JSONObject? = null): String {
        if (timestampMs <= 0L) return ""
        val fmt = SimpleDateFormat("HH:mm", NotifTextsStore.locale(context))
        return text(snap, "updated", "aktualisiert {time}").replace("{time}", fmt.format(Date(timestampMs)))
    }

    /** A widget sentence from the snapshot (app language, 2944d #17), or [fallback]. */
    fun text(snap: JSONObject?, key: String, fallback: String): String =
        snap?.optJSONObject("texts")?.optString(key, "")?.takeIf { it.isNotEmpty() } ?: fallback

    /**
     * The days to show NOW (2944d #12): entries before today are dropped (the
     * snapshot may be from yesterday), then at most `showDays`. Old snapshots
     * without `showDays` show what is left.
     */
    fun visibleDays(snap: JSONObject?): List<JSONObject> {
        val days = snap?.optJSONArray("days") ?: return emptyList()
        val today = todayIso()
        val limit = (snap?.optInt("showDays", days.length()) ?: days.length()).coerceAtLeast(1)
        val out = ArrayList<JSONObject>()
        for (i in 0 until days.length()) {
            val d = days.optJSONObject(i) ?: continue
            val date = d.optString("date", "")
            if (date.isNotEmpty() && date < today) continue
            out.add(d)
            if (out.size >= limit) break
        }
        return out
    }

    /** Own action of the day-change alarm (explicit intent to [DayWidgetProvider]). */
    const val ACTION_DAY_ROLL = "eu.aregoland.plugin.nativebridge.day.DAY_ROLL"
    private const val REQ_DAY_ROLL = 0x7510
    private const val TAG = "AregoDayWidget"

    /** Is any Alltag widget on a home screen? */
    fun anyWidget(context: Context): Boolean {
        val ctx = context.applicationContext
        val mgr = AppWidgetManager.getInstance(ctx)
        return mgr.getAppWidgetIds(ComponentName(ctx, DayWidgetProvider::class.java)).isNotEmpty() ||
            mgr.getAppWidgetIds(ComponentName(ctx, MonthWidgetProvider::class.java)).isNotEmpty()
    }

    /**
     * Inexact, non-waking alarm shortly after the next local midnight (2944d
     * #12). `updatePeriodMillis` cannot do this (30-min minimum, not aligned);
     * DATE_CHANGED reaches no manifest receiver since Android 8. Non-waking:
     * a sleeping phone renders when it wakes, which is when someone looks.
     * Without any widget the alarm is cancelled.
     */
    fun scheduleDayRoll(context: Context) {
        val ctx = context.applicationContext
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val intent = Intent(ctx, DayWidgetProvider::class.java).setAction(ACTION_DAY_ROLL)
        val pi = PendingIntent.getBroadcast(
            ctx, REQ_DAY_ROLL, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        try {
            if (!anyWidget(ctx)) {
                am.cancel(pi)
                return
            }
            val c = Calendar.getInstance()
            c.add(Calendar.DAY_OF_MONTH, 1)
            c.set(Calendar.HOUR_OF_DAY, 0)
            c.set(Calendar.MINUTE, 0)
            c.set(Calendar.SECOND, 30)
            c.set(Calendar.MILLISECOND, 0)
            am.set(AlarmManager.RTC, c.timeInMillis, pi)
        } catch (t: Throwable) {
            Log.w(TAG, "day roll alarm failed", t)
        }
    }

    /** Klick öffnet die App über den Launcher-Intent (die Tauri-MainActivity liegt
     *  im generierten Projekt, keine direkte Referenz). Extra für spätere Deep-Links. */
    fun buildOpenAppPendingIntent(context: Context): PendingIntent {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
            ?.apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                putExtra(EXTRA_ACTION, OPEN_DAY_VALUE)
            }
            ?: Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        return PendingIntent.getActivity(
            context,
            0,
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}
