package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_COOKING
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/** A time block as the settings of the week view list it; [on] = its weekdays said short, null = only a substitute. */
data class WeekBlock(val id: String, val name: String, val color: String?, val on: String?, val start: String, val end: String, val fromCooking: Boolean)

/** What the page „Wochenansicht" shows; [suggest] = „Wochenplanung vorschlagen". */
data class WeekSettings(val days: DaysConfig, val suggest: Boolean, val blocks: List<WeekBlock>)

/**
 * Alltag's settings of the week view (card 5 5.71, 4477ahd), the web's
 * `WeekViewRows`. What a change does to the other values — the hours stay
 * apart, one weekday stays on — is the core's (part `days` `set`). The days
 * stay on this device; „Wochenplanung vorschlagen" is part of the account's
 * one layout ([DayWeekPlan.suggest]). A write the store refused throws.
 *
 * Blocking (core store): off the main thread.
 */
class DayWeekSettings internal constructor(private val core: AppCore, private val day: DayView) {

    /** [weekdays] = their short names from Monday on, [everyDay] = the word for all of them. */
    fun read(weekdays: List<String>, everyDay: String): WeekSettings {
        val layout = core.askDay("layout", "load") as? JSONObject
        return WeekSettings(
            days = day.daysConfig(),
            suggest = layout?.member("weekPlan") != false,
            blocks = day.timeBlocks().map { b ->
                val on = b.optJSONArray("daysOfWeek") ?: JSONArray()
                WeekBlock(
                    id = b.optString("id"),
                    name = b.optString("name"),
                    color = b.member("color") as? String,
                    on = if (on.length() == 0) null else said(on, weekdays, everyDay),
                    start = b.optString("startTime"),
                    end = b.optString("endTime"),
                    fromCooking = core.ask(CARD_COOKING, "blocks", JSONObject().put("q", "isMeal").put("id", JSONObject.quote(b.optString("id")))) == true,
                )
            },
        )
    }

    fun count(n: Int) = set("count", n)

    /** One weekday (0 = Monday) in or out. */
    fun toggle(weekday: Int) = set("toggleDay", weekday)

    fun from(hour: Int) = set("startHour", hour)

    fun to(hour: Int) = set("endHour", hour)

    fun wholeDay() = write(JSONObject().put("startHour", 0).put("endHour", 24))

    fun suggest(on: Boolean) = day.weekPlan.suggest(on)

    private fun set(name: String, value: Int) = write(JSONObject().put(name, value))

    private fun write(change: JSONObject) {
        core.actDay("days", "set", JSONObject().put("set", change))
    }

    private fun said(days: JSONArray, names: List<String>, everyDay: String): String =
        core.askDay("frame", "weekdays", JSONObject().put("selected", days).put("shortNames", JSONArray(names)).put("everyDay", everyDay)) as? String ?: ""
}
