package eu.aregoland.plugin.nativebridge.day

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.graphics.Color
import android.os.Bundle
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import eu.aregoland.plugin.nativebridge.NotifTextsStore
import eu.aregoland.plugin.nativebridge.R
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

/**
 * Alltag-Widget „Monat" (Aufgabe 697). Monats-Raster 6x7 (feste Zellen
 * c0..c41): je Zelle Tageszahl + der Titel des ersten Eintrags (Termin=violett /
 * Aufgabe=grün / Geburtstag=rosa, Priorität in dieser Reihenfolge), in der
 * Kategorie-Farbe. Der Titel bleibt einzeilig und kürzt sich per ellipsize am
 * Ende mit „…" auf die Zellbreite (kleine Zelle → erste Buchstaben, kein
 * Zeilenumbruch). Fehlt ausnahmsweise ein Titel,
 * fällt die Zelle auf einen farbigen Punkt zurück. Der heutige Tag wird in der
 * Akzent-Farbe hervorgehoben (Vergleich gegen die Geräte-Uhr, über Mitternacht
 * stabil). Farben aus den Theme-Rollen (Erscheinungsbild).
 *
 * Text-/Größen-Anpassung an die Widget-Größe: RemoteViews kann kein echtes
 * Autosize, darum leitet der Provider die Schriftgröße (Tageszahl + Titel) aus
 * den Widget-Maßen (OPTION_APPWIDGET_MIN_*) ab — je größer der Nutzer das
 * Widget zieht, desto größer die Schrift. Der Titel bleibt dabei einzeilig.
 *
 * Bei zu kleiner Widget-Größe (schmaler/niedriger als ~3 Zellen) blendet der
 * Provider das Raster aus und zeigt die kompakte Kopf-Zusammenfassung des
 * heutigen Tages (month_widget_mini). onAppWidgetOptionsChanged rendert beim
 * Resize neu. Liest denselben Schnappschuss wie [DayWidgetProvider].
 */
class MonthWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, mgr: AppWidgetManager, ids: IntArray) {
        for (id in ids) render(context, mgr, id)
        DayWidgetShared.scheduleDayRoll(context) // 2944d #12: today mark moves at midnight
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        mgr: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle,
    ) {
        render(context, mgr, appWidgetId)
    }

    companion object {
        private val WEEKDAYS = intArrayOf(
            R.id.month_wd0, R.id.month_wd1, R.id.month_wd2, R.id.month_wd3,
            R.id.month_wd4, R.id.month_wd5, R.id.month_wd6,
        )
        private val CELL = intArrayOf(
        R.id.month_c0, R.id.month_c1, R.id.month_c2, R.id.month_c3, R.id.month_c4,
        R.id.month_c5, R.id.month_c6, R.id.month_c7, R.id.month_c8, R.id.month_c9,
        R.id.month_c10, R.id.month_c11, R.id.month_c12, R.id.month_c13, R.id.month_c14,
        R.id.month_c15, R.id.month_c16, R.id.month_c17, R.id.month_c18, R.id.month_c19,
        R.id.month_c20, R.id.month_c21, R.id.month_c22, R.id.month_c23, R.id.month_c24,
        R.id.month_c25, R.id.month_c26, R.id.month_c27, R.id.month_c28, R.id.month_c29,
        R.id.month_c30, R.id.month_c31, R.id.month_c32, R.id.month_c33, R.id.month_c34,
        R.id.month_c35, R.id.month_c36, R.id.month_c37, R.id.month_c38, R.id.month_c39,
        R.id.month_c40, R.id.month_c41
        )
        private val NUM = intArrayOf(
        R.id.month_c0_num, R.id.month_c1_num, R.id.month_c2_num, R.id.month_c3_num,
        R.id.month_c4_num, R.id.month_c5_num, R.id.month_c6_num, R.id.month_c7_num,
        R.id.month_c8_num, R.id.month_c9_num, R.id.month_c10_num, R.id.month_c11_num,
        R.id.month_c12_num, R.id.month_c13_num, R.id.month_c14_num, R.id.month_c15_num,
        R.id.month_c16_num, R.id.month_c17_num, R.id.month_c18_num, R.id.month_c19_num,
        R.id.month_c20_num, R.id.month_c21_num, R.id.month_c22_num, R.id.month_c23_num,
        R.id.month_c24_num, R.id.month_c25_num, R.id.month_c26_num, R.id.month_c27_num,
        R.id.month_c28_num, R.id.month_c29_num, R.id.month_c30_num, R.id.month_c31_num,
        R.id.month_c32_num, R.id.month_c33_num, R.id.month_c34_num, R.id.month_c35_num,
        R.id.month_c36_num, R.id.month_c37_num, R.id.month_c38_num, R.id.month_c39_num,
        R.id.month_c40_num, R.id.month_c41_num
        )
        // Zweite Zeile je Zelle: Termin-/Aufgaben-/Geburtstags-Titel (früher nur
        // ein Punkt). Die Layout-IDs heißen weiter `_dot`.
        private val TITLE = intArrayOf(
        R.id.month_c0_dot, R.id.month_c1_dot, R.id.month_c2_dot, R.id.month_c3_dot,
        R.id.month_c4_dot, R.id.month_c5_dot, R.id.month_c6_dot, R.id.month_c7_dot,
        R.id.month_c8_dot, R.id.month_c9_dot, R.id.month_c10_dot, R.id.month_c11_dot,
        R.id.month_c12_dot, R.id.month_c13_dot, R.id.month_c14_dot, R.id.month_c15_dot,
        R.id.month_c16_dot, R.id.month_c17_dot, R.id.month_c18_dot, R.id.month_c19_dot,
        R.id.month_c20_dot, R.id.month_c21_dot, R.id.month_c22_dot, R.id.month_c23_dot,
        R.id.month_c24_dot, R.id.month_c25_dot, R.id.month_c26_dot, R.id.month_c27_dot,
        R.id.month_c28_dot, R.id.month_c29_dot, R.id.month_c30_dot, R.id.month_c31_dot,
        R.id.month_c32_dot, R.id.month_c33_dot, R.id.month_c34_dot, R.id.month_c35_dot,
        R.id.month_c36_dot, R.id.month_c37_dot, R.id.month_c38_dot, R.id.month_c39_dot,
        R.id.month_c40_dot, R.id.month_c41_dot
        )
        private val DEFAULT_WEEKDAYS = arrayOf("Mo", "Di", "Mi", "Do", "Fr", "Sa", "So")

        fun requestUpdate(context: Context) {
            val ctx = context.applicationContext
            val mgr = AppWidgetManager.getInstance(ctx)
            val ids = mgr.getAppWidgetIds(ComponentName(ctx, MonthWidgetProvider::class.java))
            for (id in ids) render(ctx, mgr, id)
        }

        private fun render(context: Context, mgr: AppWidgetManager, widgetId: Int) {
            val snap = DayWidgetShared.loadSnapshot(context)
            val theme = DayWidgetShared.theme(snap)
            val bg = DayWidgetShared.color(theme, "bg", Color.parseColor("#111827"))
            val text = DayWidgetShared.color(theme, "text", Color.WHITE)
            val muted = DayWidgetShared.color(theme, "textMuted", Color.parseColor("#9CA3AF"))
            val accent = DayWidgetShared.color(theme, "accent", Color.parseColor("#3B82F6"))
            val eventCol = DayWidgetShared.color(theme, "event", Color.parseColor("#A78BFA"))
            val taskCol = DayWidgetShared.color(theme, "task", Color.parseColor("#34D399"))
            val bdayCol = DayWidgetShared.color(theme, "birthday", Color.parseColor("#F472B6"))

            val views = RemoteViews(context.packageName, R.layout.month_widget)
            views.setInt(R.id.month_widget_root, "setBackgroundColor", bg)

            val today = DayWidgetShared.todayIso()
            val month = monthOfToday(context, snap, today)

            views.setTextViewText(R.id.month_widget_label, month?.optString("label", "") ?: "")
            views.setTextColor(R.id.month_widget_label, text)

            // Rohe dp-Maße: bei der ersten onUpdate direkt nach dem Platzieren ist
            // das Options-Bundle oft leer (0). Dann NICHT als „zu klein" werten —
            // die Ziel-Größe ist 4x3, also das Raster zeigen; onAppWidgetOptionsChanged
            // rendert mit echten Maßen sofort nach (kein Mini-Flackern am Anfang).
            val opts = mgr.getAppWidgetOptions(widgetId)
            val rawW = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0)
            val rawH = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0)
            val tooSmall = month == null ||
                (rawW > 0 && DayWidgetShared.cells(rawW) < 3) ||
                (rawH > 0 && DayWidgetShared.cells(rawH) < 3)

            if (tooSmall) {
                views.setViewVisibility(R.id.month_widget_grid, View.GONE)
                views.setViewVisibility(R.id.month_widget_mini, View.VISIBLE)
                views.setTextColor(R.id.month_widget_mini, muted)
                views.setTextViewText(R.id.month_widget_mini, miniSummary(snap))
                views.setOnClickPendingIntent(
                    R.id.month_widget_root, DayWidgetShared.buildOpenAppPendingIntent(context),
                )
                mgr.updateAppWidget(widgetId, views)
                return
            }

            views.setViewVisibility(R.id.month_widget_mini, View.GONE)
            views.setViewVisibility(R.id.month_widget_grid, View.VISIBLE)

            val weekdays = month?.optJSONArray("weekdays")
            for (i in 0 until 7) {
                val label = weekdays?.optString(i, DEFAULT_WEEKDAYS[i]) ?: DEFAULT_WEEKDAYS[i]
                views.setTextViewText(WEEKDAYS[i], label)
                views.setTextColor(WEEKDAYS[i], muted)
            }

            // Adaptive Größen aus den Widget-Maßen (RemoteViews kann kein echtes
            // Autosize): je größer das Widget, desto größer Tageszahl + Titel.
            // Leeres Options-Bundle (erste onUpdate) → Mittelwerte für die
            // 4x3-Zielgröße. 7 Spalten, 8 Reihen (Monats-Label + Wochentags-Kopf
            // + 6 Wochen). Der Titel bleibt immer einzeilig und schneidet am Ende
            // mit „…" ab (kein Zeilenumbruch) — mehr Höhe fließt in größere
            // Schrift, nicht in Umbruch.
            val colDp = if (rawW > 0) rawW / 7f else 48f
            val rowDp = if (rawH > 0) rawH / 8f else 34f
            val numSp = (colDp * 0.30f).coerceIn(11f, 18f)
            val titleSp = (colDp * 0.20f).coerceIn(7f, 12f) +
                (rowDp - 34f).coerceIn(0f, 20f) * 0.15f

            val gridCells = month?.optJSONArray("cells") ?: JSONArray()
            for (i in 0 until 42) {
                val c = gridCells.optJSONObject(i)
                val day = c?.optInt("day", 0) ?: 0
                if (c == null || day <= 0) {
                    views.setTextViewText(NUM[i], "")
                    views.setViewVisibility(TITLE[i], View.INVISIBLE)
                    views.setInt(CELL[i], "setBackgroundColor", Color.TRANSPARENT)
                    continue
                }
                views.setTextViewText(NUM[i], day.toString())
                views.setTextViewTextSize(NUM[i], TypedValue.COMPLEX_UNIT_SP, numSp)
                val isToday = c.optString("iso") == today
                views.setTextColor(NUM[i], if (isToday) accent else text)
                val markCol = when (c.optString("mark")) {
                    "event" -> eventCol
                    "task" -> taskCol
                    "birthday" -> bdayCol
                    else -> null
                }
                if (markCol != null) {
                    markCell(views, TITLE[i], markCol, c.optString("title", ""), titleSp)
                } else {
                    views.setViewVisibility(TITLE[i], View.INVISIBLE)
                }
                views.setInt(CELL[i], "setBackgroundColor", Color.TRANSPARENT)
            }

            views.setOnClickPendingIntent(
                R.id.month_widget_root, DayWidgetShared.buildOpenAppPendingIntent(context),
            )
            mgr.updateAppWidget(widgetId, views)
        }

        /**
         * 2944s (4): the grid that contains today. The snapshot carries the
         * current and the next month; after a month change without the app
         * being opened, `nextMonth` is the one. Is neither (app closed for more
         * than a month), a bare grid of the current month is built here —
         * numbers and the today mark only, the entries come with the next
         * snapshot. Without any snapshot: null (mini summary as before).
         */
        private fun monthOfToday(context: Context, snap: JSONObject?, today: String): JSONObject? {
            if (snap == null) return null
            val ym = today.substring(0, 7)
            for (key in arrayOf("month", "nextMonth")) {
                val m = snap.optJSONObject(key) ?: continue
                val cells = m.optJSONArray("cells") ?: continue
                for (i in 0 until cells.length()) {
                    if (cells.optJSONObject(i)?.optString("iso", "")?.startsWith(ym) == true) return m
                }
            }
            val cal = Calendar.getInstance()
            cal.set(Calendar.DAY_OF_MONTH, 1)
            val year = cal.get(Calendar.YEAR)
            val monthNo = cal.get(Calendar.MONTH) + 1
            // Monday first, as getMonthGrid in the app.
            val lead = (cal.get(Calendar.DAY_OF_WEEK) + 5) % 7
            val length = cal.getActualMaximum(Calendar.DAY_OF_MONTH)
            val cells = JSONArray()
            for (i in 0 until 42) {
                val d = i - lead + 1
                val cell = JSONObject()
                if (d in 1..length) {
                    cell.put("day", d)
                    cell.put("iso", String.format(Locale.US, "%04d-%02d-%02d", year, monthNo, d))
                } else {
                    cell.put("day", 0)
                }
                cells.put(cell)
            }
            val out = JSONObject()
            out.put("label", SimpleDateFormat("LLLL yyyy", NotifTextsStore.locale(context)).format(cal.time))
            snap.optJSONObject("month")?.optJSONArray("weekdays")?.let { out.put("weekdays", it) }
            out.put("cells", cells)
            return out
        }

        /**
         * Zweite Zellzeile setzen: den Termin-/Aufgaben-/Geburtstags-Titel in der
         * Kategorie-Farbe, Schriftgröße aus der Widget-Größe. Der Titel bleibt
         * immer einzeilig (setMaxLines 1) und kürzt sich per ellipsize="end"
         * (Layout) am Ende mit „…" auf die Zellbreite — kein Zeilenumbruch. Ohne
         * Titel bleibt der frühere farbige Punkt als Fallback.
         */
        private fun markCell(
            views: RemoteViews,
            id: Int,
            color: Int,
            title: String,
            titleSp: Float,
        ) {
            views.setViewVisibility(id, View.VISIBLE)
            views.setTextColor(id, color)
            views.setInt(id, "setMaxLines", 1)
            if (title.isNotBlank()) {
                views.setTextViewText(id, title)
                views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_SP, titleSp)
            } else {
                views.setTextViewText(id, "●")
                views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_SP, 9f)
            }
        }

        /** Kompakt-Text für zu kleine Größen: heutiges Datum + Anzahl Einträge. */
        private fun miniSummary(snap: JSONObject?): String {
            // 2944d #12: today's entry, not simply the first (may be yesterday).
            val first = DayWidgetShared.visibleDays(snap).firstOrNull()
                ?: return snap?.optJSONObject("month")?.optString("label", "") ?: ""
            val label = first.optString("dayLabel", "")
            // Section headers are no entries.
            val items = first.optJSONArray("items")
            var n = 0
            if (items != null) {
                for (i in 0 until items.length()) {
                    if (items.optJSONObject(i)?.optString("kind") != "header") n++
                }
            }
            // 2944d #17: words in the app language from the snapshot.
            val count = when {
                n == 0 -> DayWidgetShared.text(snap, "nothingPlanned", "nichts geplant")
                n == 1 -> DayWidgetShared.text(snap, "entriesOne", "1 Eintrag")
                else -> DayWidgetShared.text(snap, "entriesMany", "{n} Einträge").replace("{n}", n.toString())
            }
            return "$label — $count"
        }
    }
}
