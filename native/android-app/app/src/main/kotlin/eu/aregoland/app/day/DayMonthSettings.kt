package eu.aregoland.app.day

import eu.aregoland.core.AppCore
import org.json.JSONObject

/** A reminder that holds for every birthday: [count] [unit]s (`days`, `weeks`, `months`) before. */
data class BirthdayReminder(val count: Int, val unit: String)

/** What the page „Monatsansicht" shows; [more] = one more reminder still fits. */
data class MonthSettings(val birthdays: Boolean, val reminders: List<BirthdayReminder>, val more: Boolean)

/**
 * Alltag's settings of the month view (card 5 5.71, 4477ahe), the web's
 * `BirthdaysRows`. A change names only what changed; how many reminders there
 * may be and which number and unit count is the core's (part `layout`
 * `birthdays`). It is part of the account's one layout, so the own devices
 * get it. A write the store refused throws.
 *
 * Blocking (core store): off the main thread.
 */
class DayMonthSettings internal constructor(private val core: AppCore, private val day: DayView) {

    fun read(): MonthSettings {
        val v = core.askDay("layout", "birthdays") as? JSONObject ?: throw IllegalStateException("layout.birthdays: no record")
        val rules = v.optJSONArray("reminders")
        return MonthSettings(
            birthdays = v.member("show") != false,
            reminders = (0 until (rules?.length() ?: 0)).mapNotNull { rules?.optJSONObject(it) }.map { BirthdayReminder(it.optInt("count"), it.optString("unit")) },
            more = v.member("more") == true,
        )
    }

    /** „Geburtstage in Alltag zeigen". */
    fun birthdays(on: Boolean) = set(JSONObject().put("show", on))

    fun add() = set(JSONObject().put("add", true))

    fun count(at: Int, count: Int) = set(JSONObject().put("at", at).put("count", count))

    fun unit(at: Int, unit: String) = set(JSONObject().put("at", at).put("unit", unit))

    fun remove(at: Int) = set(JSONObject().put("at", at).put("remove", true))

    private fun set(change: JSONObject) = day.tasks.answers.store.layoutAct("birthdays", JSONObject().put("set", change))
}
