package eu.aregoland.app.day

import eu.aregoland.app.core.local
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/** „Woche planen": the week's days, its time blocks (id to „name · from–to"), and whether Alltag uses Kochen. */
data class WeekPlan(val days: List<String>, val blocks: List<Pair<String, String>>, val cooking: Boolean)

/** A task the page has just made; [block] = its time block. */
data class WeekPlanTask(val id: String, val title: String, val block: TaskBlock?)

/**
 * The week-plan help (card 5 5.63, 4477zl), the web's `week-plan.ts` and
 * `WeekPlanDialog`. When it asks, which week a day belongs to and what the
 * marker keeps are the core's (part `weekPlan`); the marker stays on this
 * device. Its tasks are saved like any other ([TaskAnswers.saveTask]).
 *
 * Blocking (core store): off the main thread.
 */
class DayWeekPlan internal constructor(private val core: AppCore, private val day: DayView) {

    /** Whether „Neue Woche – kurz planen?" stands on [date]. */
    fun due(date: String): Boolean {
        val layout = core.askDay("layout", "load") as? JSONObject
        if (layout?.member("weekPlan") != true) return false
        val list = core.local(HANDLED)?.let { runCatching { JSONArray(it) }.getOrNull() } ?: JSONArray()
        return core.askDay("weekPlan", "impulseDue", JSONObject().put("list", list).put("day", date).put("today", today())) == true
    }

    /** „Los geht's" and „Später": the week of [date] asks no more. */
    fun handled(date: String) {
        core.actDay("weekPlan", "handle", JSONObject().put("day", date).put("today", today()))
    }

    fun read(date: String): WeekPlan {
        val days = core.askDay("weekPlan", "weekDays", JSONObject().put("day", date)) as? JSONArray ?: JSONArray()
        return WeekPlan(
            days = (0 until days.length()).map { days.optString(it) },
            blocks = day.timeBlocks().map { it.optString("id") to "${it.optString("name")} · ${it.optString("startTime")}–${it.optString("endTime")}" },
            cooking = day.cards.layout().cooking,
        )
    }

    /** A task of my own on [date] ("" = without a day), in [block] ("" = in none); null when it was not stored. */
    fun add(title: String, date: String, block: String): WeekPlanTask? {
        val said = title.trim().ifEmpty { return null }
        val patch = JSONObject().put("title", said)
        if (date.isNotEmpty()) patch.put("dueDate", date)
        if (block.isNotEmpty()) patch.put("timeBlockId", block)
        val id = day.tasks.answers.saveTask(null, patch, null, null, null) ?: return null
        return WeekPlanTask(id, said, day.tasks.blockOf(JSONObject().put("timeBlockId", block), lazy { day.timeBlocks() }))
    }

    /** Whether „Neue Woche – kurz planen?" comes at all („Wochenplanung vorschlagen", 5.71). */
    fun suggest(on: Boolean) = day.tasks.answers.store.layoutChange { it.put("weekPlan", on) }

    /** „Kochen in Alltag einschalten". */
    fun useCooking() = day.tasks.answers.store.layoutChange { l -> l.put("cooking", (l.optJSONObject("cooking") ?: JSONObject()).put("use", true)) }

    private fun today(): String = DayTasks.localNow().take(10)

    private companion object {
        const val HANDLED = "aregoland_week_plan_handled"
    }
}
