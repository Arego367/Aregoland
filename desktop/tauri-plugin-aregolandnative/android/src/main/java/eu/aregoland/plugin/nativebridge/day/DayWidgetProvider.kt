package eu.aregoland.plugin.nativebridge.day

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.text.SpannableString
import android.text.Spannable
import android.text.style.StyleSpan
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import eu.aregoland.plugin.nativebridge.R
import org.json.JSONArray
import org.json.JSONObject

/**
 * Alltag-Widget „Heute" (Aufgabe 697). Zeigt die heutige (und je nach Tage-
 * Konfiguration folgende) Agenda: Termine, Geburtstage und offene Aufgaben.
 *
 * RemoteViews kann keine Views dynamisch einfügen — das Layout hat einen festen
 * 10-Zeilen-Pool (day_row_0..9). Der Provider flacht die Tage aus dem
 * Schnappschuss in eine Zeilenfolge (bei mehreren Tagen je Tag ein Kopf, dann
 * seine Einträge) und füllt die Slots; Rest über „+N mehr". Wie viele Zeilen
 * gezeigt werden, hängt an der Widget-Höhe (onAppWidgetOptionsChanged rendert
 * beim Resize neu). Farben kommen aus den Theme-Rollen (Erscheinungsbild).
 */
class DayWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, mgr: AppWidgetManager, ids: IntArray) {
        for (id in ids) render(context, mgr, id)
        DayWidgetShared.scheduleDayRoll(context)
    }

    /** 2944d #12: the day-change alarm re-renders both widgets (and sets the next one). */
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == DayWidgetShared.ACTION_DAY_ROLL) {
            DayWidgetShared.requestUpdateAll(context)
            return
        }
        super.onReceive(context, intent)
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
        private const val ROW_COUNT = 10
        private val ROWS = intArrayOf(
            R.id.day_row_0, R.id.day_row_1, R.id.day_row_2, R.id.day_row_3, R.id.day_row_4,
            R.id.day_row_5, R.id.day_row_6, R.id.day_row_7, R.id.day_row_8, R.id.day_row_9,
        )
        private val ROW_LEAD = intArrayOf(
            R.id.day_row_0_lead, R.id.day_row_1_lead, R.id.day_row_2_lead, R.id.day_row_3_lead,
            R.id.day_row_4_lead, R.id.day_row_5_lead, R.id.day_row_6_lead, R.id.day_row_7_lead,
            R.id.day_row_8_lead, R.id.day_row_9_lead,
        )
        private val ROW_MAIN = intArrayOf(
            R.id.day_row_0_main, R.id.day_row_1_main, R.id.day_row_2_main, R.id.day_row_3_main,
            R.id.day_row_4_main, R.id.day_row_5_main, R.id.day_row_6_main, R.id.day_row_7_main,
            R.id.day_row_8_main, R.id.day_row_9_main,
        )

        /** Eine vorbereitete Zeile: Führungstext (Zeit/Symbol) + Haupttext + Farben.
         *  `isHeader` = Abschnitts-Überschrift („Termine"/„Aufgaben"/Listen-Name bzw.
         *  Tages-Kopf): bündig links (ohne Führungsspalte), fett, etwas Abstand nach
         *  oben — bildet die Sektionen der App-Tagesansicht ab (Forgejo #58). */
        private data class Row(
            val lead: String,
            val leadColor: Int,
            val main: String,
            val mainColor: Int,
            val isHeader: Boolean = false,
        )

        private fun boldText(s: String): CharSequence {
            val sp = SpannableString(s)
            sp.setSpan(StyleSpan(Typeface.BOLD), 0, s.length, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
            return sp
        }

        fun requestUpdate(context: Context) {
            val ctx = context.applicationContext
            val mgr = AppWidgetManager.getInstance(ctx)
            val ids = mgr.getAppWidgetIds(ComponentName(ctx, DayWidgetProvider::class.java))
            for (id in ids) render(ctx, mgr, id)
        }

        private fun maxRowsFor(mgr: AppWidgetManager, widgetId: Int): Int {
            val opts = mgr.getAppWidgetOptions(widgetId)
            val h = DayWidgetShared.cells(opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0))
            return when {
                h <= 1 -> 2
                h == 2 -> 5
                h == 3 -> 8
                else -> ROW_COUNT
            }.coerceAtMost(ROW_COUNT)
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
            val listCol = DayWidgetShared.color(theme, "list", Color.parseColor("#FBBF24"))
            val bdayCol = DayWidgetShared.color(theme, "birthday", Color.parseColor("#F472B6"))

            val views = RemoteViews(context.packageName, R.layout.day_widget)
            views.setInt(R.id.day_widget_root, "setBackgroundColor", bg)
            views.setTextColor(R.id.day_widget_title, text)
            views.setTextColor(R.id.day_widget_updated, muted)
            views.setTextColor(R.id.day_widget_empty, muted)
            views.setTextColor(R.id.day_widget_more, muted)

            val today = DayWidgetShared.todayIso()
            // 2944d #12: only today and later (the snapshot may be from yesterday).
            val days = DayWidgetShared.visibleDays(snap)

            // 2944d #17: the widget's own sentences in the app language.
            DayWidgetShared.text(snap, "title", "").takeIf { it.isNotEmpty() }?.let {
                views.setTextViewText(R.id.day_widget_title, it)
            }
            DayWidgetShared.text(snap, "empty", "").takeIf { it.isNotEmpty() }?.let {
                views.setTextViewText(R.id.day_widget_empty, it)
            }

            // Kopf: Datum des ersten Tages, in Akzent-Farbe wenn es heute ist.
            val firstDay = days.firstOrNull()
            val headerDate = firstDay?.optString("dayLabel", "") ?: ""
            views.setTextViewText(R.id.day_widget_date, headerDate)
            views.setTextColor(
                R.id.day_widget_date,
                if (firstDay?.optString("date") == today) accent else muted,
            )
            views.setTextViewText(
                R.id.day_widget_updated,
                DayWidgetShared.formatUpdatedAt(context, snap?.optLong("updatedAt", 0L) ?: 0L, snap),
            )

            // Tage → flache Zeilenfolge. Bei mehreren Tagen bekommt jeder weitere
            // Tag einen Kopf (Akzent). Der erste Tag steht schon im Widget-Kopf.
            val flat = ArrayList<Row>()
            for ((di, day) in days.withIndex()) {
                if (di > 0) {
                    val isToday = day.optString("date") == today
                    flat.add(Row("", accent, day.optString("dayLabel", ""), if (isToday) accent else text, isHeader = true))
                }
                val items = day.optJSONArray("items") ?: JSONArray()
                for (ii in 0 until items.length()) {
                    val it = items.optJSONObject(ii) ?: continue
                    flat.add(itemRow(it, text, eventCol, taskCol, listCol, bdayCol))
                }
            }

            val maxRows = maxRowsFor(mgr, widgetId)
            if (flat.isEmpty()) {
                views.setViewVisibility(R.id.day_widget_empty, View.VISIBLE)
            } else {
                views.setViewVisibility(R.id.day_widget_empty, View.GONE)
            }

            var shown = flat.size.coerceAtMost(maxRows)
            // Nicht auf einer nackten Überschrift enden (deren Einträge abgeschnitten
            // wären) — dann lieber ganz in den „+N mehr"-Überlauf schieben.
            if (shown in 1..flat.size && flat[shown - 1].isHeader) shown--

            val headerTopPx = (6f * context.resources.displayMetrics.density).toInt()
            for (i in 0 until ROW_COUNT) {
                if (i < shown) {
                    val r = flat[i]
                    views.setViewVisibility(ROWS[i], View.VISIBLE)
                    if (r.isHeader) {
                        // Bündig links (Führungsspalte weg), fett, etwas größer, mit
                        // Abstand nach oben zur Gruppen-Trennung — wie App-Sektion.
                        views.setViewVisibility(ROW_LEAD[i], View.GONE)
                        views.setTextViewText(ROW_MAIN[i], boldText(r.main))
                        views.setTextColor(ROW_MAIN[i], r.mainColor)
                        views.setTextViewTextSize(ROW_MAIN[i], TypedValue.COMPLEX_UNIT_SP, 14f)
                        views.setViewPadding(ROWS[i], 0, if (i == 0) 0 else headerTopPx, 0, 0)
                    } else {
                        views.setViewVisibility(ROW_LEAD[i], View.VISIBLE)
                        views.setTextViewText(ROW_LEAD[i], r.lead)
                        views.setTextColor(ROW_LEAD[i], r.leadColor)
                        views.setTextViewText(ROW_MAIN[i], r.main)
                        views.setTextColor(ROW_MAIN[i], r.mainColor)
                        views.setTextViewTextSize(ROW_MAIN[i], TypedValue.COMPLEX_UNIT_SP, 13f)
                        views.setViewPadding(ROWS[i], 0, 0, 0, 0)
                    }
                } else {
                    views.setViewVisibility(ROWS[i], View.GONE)
                }
            }
            val overflow = flat.size - shown
            if (overflow > 0) {
                views.setViewVisibility(R.id.day_widget_more, View.VISIBLE)
                views.setTextViewText(
                    R.id.day_widget_more,
                    DayWidgetShared.text(snap, "more", "+{n} mehr").replace("{n}", overflow.toString()),
                )
            } else {
                views.setViewVisibility(R.id.day_widget_more, View.GONE)
            }

            views.setOnClickPendingIntent(
                R.id.day_widget_root,
                DayWidgetShared.buildOpenAppPendingIntent(context),
            )
            mgr.updateAppWidget(widgetId, views)
        }

        // Jede Art trägt ein eigenes Führungs-Symbol UND eine eigene Farbe, damit
        // Termin/Aufgabe/Liste/Geburtstag klar unterscheidbar sind (Forgejo #58):
        //   Termin  → Uhrzeit (bzw. „•" ganztägig), violett
        //   Aufgabe → „○" (offener Kreis), grün
        //   Liste   → „≡" (Listen-Striche), bernstein
        //   Geburtstag → „🎂", rosa
        private fun itemRow(
            it: JSONObject,
            text: Int,
            eventCol: Int,
            taskCol: Int,
            listCol: Int,
            bdayCol: Int,
        ): Row = when (it.optString("kind")) {
            "header" -> {
                // Abschnitts-Überschrift in der Kategorie-Farbe (Forgejo #58).
                val col = when (it.optString("role")) {
                    "task" -> taskCol
                    "list" -> listCol
                    else -> eventCol
                }
                Row("", col, it.optString("title"), col, isHeader = true)
            }
            "birthday" -> Row("🎂", bdayCol, it.optString("title"), text)
            "task" -> Row("○", taskCol, it.optString("title"), text)
            "list" -> Row("≡", listCol, it.optString("title"), text)
            else -> { // event
                val lead = it.optString("lead", "").ifEmpty { "•" }
                Row(lead, eventCol, it.optString("title"), text)
            }
        }
    }
}
