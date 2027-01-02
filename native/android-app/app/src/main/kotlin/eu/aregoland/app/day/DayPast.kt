package eu.aregoland.app.day

import eu.aregoland.app.live.siblingHeard
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** The three tabs of „Vergangenes"; [key] as the core names them. */
enum class PastTab(val key: String) { EVENTS("events"), TASKS("tasks"), LISTS("lists") }

/** One row, days as YYYY-MM-DD. */
sealed interface PastEntry {
    val id: String
    val title: String

    /** [date] = the start of the time it stands for, [endDate] its last day, [time] = HH:MM, null = all day. */
    data class Event(override val id: String, override val title: String, val date: String, val endDate: String, val time: String?, val color: String, val repeated: Boolean) : PastEntry

    /** [id] of a repeated one with its day; [reopens] = whether I may open it again. */
    data class Task(override val id: String, override val title: String, val day: String, val repeated: Boolean, val calledOff: Boolean, val reopens: Boolean) : PastEntry

    data class TickedList(override val id: String, override val title: String, val day: String, val total: Int) : PastEntry
}

/** One month (`YYYY-MM`) of a tab. */
data class PastMonth(val month: String, val rows: List<PastEntry>)

/** The deletion by age; [seen] = „Verstanden" was tapped. */
data class PastSettings(val on: Boolean, val months: Int, val seen: Boolean, val choices: List<Int>)

/** How many of each kind a period would delete at once. */
data class PastCounts(val events: Int, val tasks: Int, val lists: Int) {
    val all: Int get() = events + tasks + lists
}

/**
 * „Vergangenes" (card 5 5.89, 7048; the web's `lib/past.ts`): what is over, by
 * month, and the deletion of what is older than the person's period — for the
 * person alone. Every rule is the core's (part `tasks`, `past…`); handed in
 * are the invitations as appointments, the clock, the own devices and the
 * lists an open house task stands in.
 *
 * Blocking (core store): off the main thread. A write that was refused throws.
 */
class DayPast internal constructor(private val core: AppCore, private val day: DayView, private val store: TaskStore) {
    fun settings(): PastSettings? {
        val s = store.ask("pastSettings") as? JSONObject ?: return null
        val choices = s.optJSONArray("choices")
        return PastSettings(s.optBoolean("on"), s.optInt("months"), s.optBoolean("seen"), (0 until (choices?.length() ?: 0)).map { choices!!.optInt(it) })
    }

    fun months(tab: PastTab): List<PastMonth> {
        val q = asker().put("tab", tab.key).put("invited", if (tab == PastTab.EVENTS) JSONArray(day.invitations()) else JSONArray())
            .put("now", SimpleDateFormat("HH:mm", Locale.ROOT).format(Date()))
        return records(store.ask("pastRows", q) as? JSONArray).map { m -> PastMonth(m.optString("month"), records(m.optJSONArray("rows")).map { row(tab, it) }) }
    }

    fun going(months: Int): PastCounts = counts(store.ask("pastGoing", asker().put("months", months)))

    /** The switch and the period; both count as set by a person. */
    fun set(on: Boolean, months: Int? = null) = change(JSONObject().put("on", on).apply { if (months != null) put("months", months) })

    fun understood() = change(JSONObject().put("seen", true))

    /** Deletes what is due now; nothing while it is switched off. */
    fun sweep(): PastCounts = counts(store.act("pastSweep", asker()))

    /**
     * The run of its own accord; false = not yet. With other own devices it
     * waits for the first answer of one since the start: the setting may have
     * changed there (pot `setting_past`), and a deletion here reaches them all.
     */
    fun sweepByItself(): Boolean {
        val me = core.myDeviceId()
        if (store.ownIds(me).any { it != me } && !core.siblingHeard()) return false
        sweep()
        return true
    }

    /** The appointment of [row] as the calendar holds it, on the time the row stands for. */
    fun entry(row: PastEntry.Event): DayEntry? {
        val own = records(core.askDay("events", "load") as? JSONArray).firstOrNull { it.optString("id") == row.id }
        val ev = own ?: day.invitations().firstOrNull { it.optString("id") == row.id } ?: return null
        return DayEntry(JSONObject(ev.toString()).put("date", row.date), if (own != null) DaySource.OWN else DaySource.INVITATION)
    }

    private fun change(set: JSONObject) {
        core.needRoom()
        store.act("pastSet", JSONObject().put("set", set))
    }

    private fun asker(): JSONObject {
        val me = core.myDeviceId()
        return JSONObject().put("myDeviceId", me ?: undefMark()).put("own", JSONArray(store.ownIds(me)))
            .put("held", JSONArray(day.houses.heldLists())).put("localToday", DayView.today())
    }

    private fun row(tab: PastTab, r: JSONObject): PastEntry = when (tab) {
        PastTab.EVENTS -> PastEntry.Event(r.optString("id"), text(r, "title"), r.optString("date"), r.optString("endDate"), r.member("startTime") as? String, text(r, "color"), r.optBoolean("repeated"))
        PastTab.TASKS -> PastEntry.Task(r.optString("id"), text(r, "title"), r.optString("day"), r.optBoolean("repeated"), r.optBoolean("calledOff"), r.optBoolean("acts"))
        PastTab.LISTS -> PastEntry.TickedList(r.optString("id"), text(r, "title"), r.optString("day"), r.optInt("total"))
    }

    private fun text(r: JSONObject, key: String): String = r.member(key) as? String ?: ""

    private fun counts(v: Any?): PastCounts = (v as? JSONObject).let { PastCounts(it?.optInt("events") ?: 0, it?.optInt("tasks") ?: 0, it?.optInt("lists") ?: 0) }

    private fun records(all: JSONArray?): List<JSONObject> = (0 until (all?.length() ?: 0)).mapNotNull { all?.optJSONObject(it) }
}
