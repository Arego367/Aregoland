package eu.aregoland.plugin.nativebridge.day

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import eu.aregoland.plugin.nativebridge.R
import org.json.JSONArray
import org.json.JSONObject

/**
 * Alltag-Widget „Monat" (Aufgabe 697). Monats-Raster 6x7 (feste Zellen
 * c0..c41): je Zelle Tageszahl + ein farbiger Punkt (Termin=violett /
 * Aufgabe=grün / Geburtstag=rosa, Priorität in dieser Reihenfolge). Der heutige
 * Tag wird in der Akzent-Farbe hervorgehoben (Vergleich gegen die Geräte-Uhr,
 * über Mitternacht stabil). Farben aus den Theme-Rollen (Erscheinungsbild).
 *
 * Bei zu kleiner Widget-Größe (schmaler/niedriger als ~3 Zellen) blendet der
 * Provider das Raster aus und zeigt die kompakte Kopf-Zusammenfassung des
 * heutigen Tages (month_widget_mini). onAppWidgetOptionsChanged rendert beim
 * Resize neu. Liest denselben Schnappschuss wie [DayWidgetProvider].
 */
class MonthWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, mgr: AppWidgetManager, ids: IntArray) {
        for (id in ids) render(context, mgr, id)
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
        private val DOT = intArrayOf(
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

            val month = snap?.optJSONObject("month")
            val today = DayWidgetShared.todayIso()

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

            val gridCells = month?.optJSONArray("cells") ?: JSONArray()
            for (i in 0 until 42) {
                val c = gridCells.optJSONObject(i)
                val day = c?.optInt("day", 0) ?: 0
                if (c == null || day <= 0) {
                    views.setTextViewText(NUM[i], "")
                    views.setViewVisibility(DOT[i], View.INVISIBLE)
                    views.setInt(CELL[i], "setBackgroundColor", Color.TRANSPARENT)
                    continue
                }
                views.setTextViewText(NUM[i], day.toString())
                val isToday = c.optString("iso") == today
                views.setTextColor(NUM[i], if (isToday) accent else text)
                when (c.optString("mark")) {
                    "event" -> markDot(views, DOT[i], eventCol)
                    "task" -> markDot(views, DOT[i], taskCol)
                    "birthday" -> markDot(views, DOT[i], bdayCol)
                    else -> views.setViewVisibility(DOT[i], View.INVISIBLE)
                }
                views.setInt(CELL[i], "setBackgroundColor", Color.TRANSPARENT)
            }

            views.setOnClickPendingIntent(
                R.id.month_widget_root, DayWidgetShared.buildOpenAppPendingIntent(context),
            )
            mgr.updateAppWidget(widgetId, views)
        }

        private fun markDot(views: RemoteViews, dotId: Int, color: Int) {
            views.setViewVisibility(dotId, View.VISIBLE)
            views.setTextViewText(dotId, "●")
            views.setTextColor(dotId, color)
        }

        /** Kompakt-Text für zu kleine Größen: heutiges Datum + Anzahl Einträge. */
        private fun miniSummary(snap: JSONObject?): String {
            val days = snap?.optJSONArray("days")
            val first = days?.optJSONObject(0) ?: return snap?.optJSONObject("month")?.optString("label", "") ?: ""
            val label = first.optString("dayLabel", "")
            val n = first.optJSONArray("items")?.length() ?: 0
            return if (n > 0) "$label — $n Einträge" else "$label — nichts geplant"
        }
    }
}
