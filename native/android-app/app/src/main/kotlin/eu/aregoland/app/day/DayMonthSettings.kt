package eu.aregoland.app.day

import eu.aregoland.core.AppCore
import org.json.JSONObject
import java.util.UUID

/** A reminder that holds for every birthday: [count] [unit]s (`days`, `weeks`, `months`) before. */
data class BirthdayReminder(val count: Int, val unit: String)

/** A birthday entered by hand: [date] as `MM-DD`, [year] when known. */
data class OwnBirthday(val id: String, val name: String, val date: String, val year: Int?)

/** What the page „Monatsansicht" shows; [more] = one more reminder still fits; [own] = the birthdays entered by hand. */
data class MonthSettings(val birthdays: Boolean, val reminders: List<BirthdayReminder>, val more: Boolean, val own: List<OwnBirthday>)

/**
 * Alltag's settings of the month view (card 5 5.71, 4477ahe), the web's
 * `BirthdaysRows`. A change names only what changed; how many reminders there
 * may be and which number and unit count is the core's (part `layout`
 * `birthdays`). It is part of the account's one layout, so the own devices
 * get it. The birthdays entered by hand are records of their own (part
 * `birthdays`, pot `cal_birthday`; 4477ahf). A write the store refused throws.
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
            own = day.ownBirthdays().map { OwnBirthday(it.optString("id"), it.optString("name"), it.optString("date"), (it.member("year") as? Number)?.toInt()?.takeIf { y -> y != 0 }) },
        )
    }

    /** „Geburtstage in Alltag zeigen". */
    fun birthdays(on: Boolean) = set(JSONObject().put("show", on))

    fun add() = set(JSONObject().put("add", true))

    fun count(at: Int, count: Int) = set(JSONObject().put("at", at).put("count", count))

    fun unit(at: Int, unit: String) = set(JSONObject().put("at", at).put("unit", unit))

    fun remove(at: Int) = set(JSONObject().put("at", at).put("remove", true))

    /**
     * A birthday as typed („TT.MM." or „TT.MM.JJJJ", the core reads it), noted
     * for the own devices. Answers why it was not entered: `name`, `date`,
     * `store`; null once it stands.
     */
    fun enter(name: String, typed: String): String? {
        val done = core.actDay(
            "birthdays", "enter",
            JSONObject().put("name", name).put("typed", typed).put("id", "bd-${UUID.randomUUID()}").put("updatedAt", isoNow()),
        ) as? JSONObject ?: return "store"
        val stored = done.optJSONObject("birthday") ?: return done.member("problem") as? String ?: "store"
        day.tasks.answers.store.noteChanged(POT_BIRTHDAY, stored)
        return null
    }

    fun forget(id: String) {
        if (core.actDay("birthdays", "remove", JSONObject().put("id", id)) == true) day.tasks.answers.store.noteRemoved(POT_BIRTHDAY, id)
    }

    private fun set(change: JSONObject) = day.tasks.answers.store.layoutAct("birthdays", JSONObject().put("set", change))

    internal companion object {
        const val POT_BIRTHDAY = "cal_birthday"
    }
}
