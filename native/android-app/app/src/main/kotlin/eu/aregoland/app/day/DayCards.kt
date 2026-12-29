package eu.aregoland.app.day

import eu.aregoland.app.people.NameFacts
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/*
 * What the view „Tag" (card 5 5.37, cover 4477qw) shows, card by card — the
 * web's `DayView.tsx`. Which cards stand, in which order and how they start
 * is card 5 `layout` (Einstellungen › Alltag › Tagesansicht); what stands on
 * the day comes from [DayView]. A read model: nothing is written here.
 */

/** The cards of „Tag" in the person's order: the shown ones, each with whether it starts open. [cooking] = Alltag uses Kochen („Kochen nutzen"), [suggest] = and suggests its recipes. */
data class DayLayout(val shown: List<Card>, val cooking: Boolean = false, val suggest: Boolean = false) {
    data class Card(val key: String, val open: Boolean)
}

/** One appointment row: the entry a tap opens, and what the row says. */
data class DayEventRow(val entry: DayEntry, val allDay: Boolean, val from: String, val to: String, val place: String?)

/** A heading with its rows; [group] = the group's name, null = „Eigene Termine", empty = a group nothing names. */
data class DayEventSection(val group: String?, val rows: List<DayEventRow>)

/** A birthday of the day; [age] 0 = no year known (or the day of birth itself). */
data class DayBirthday(val name: String, val age: Int)

/** The card „Termine"; [headed] = a group's appointment stands here, so every section carries its heading. */
data class DayEvents(
    val birthdays: List<DayBirthday>,
    val sections: List<DayEventSection>,
    val headed: Boolean,
    /** The deleted ones whose cancellation is on its way; they do not count. */
    val withdrawn: List<DayEntry> = emptyList(),
) {
    val count: Int get() = birthdays.size + sections.sumOf { it.rows.size }
}

class DayCards internal constructor(private val core: AppCore, private val day: DayView, private val names: NameFacts) {

    /**
     * The rows of the settings without the cards that are „Aus" (card 5
     * `layout` `cards`), so „every card is off" means the same in both: the
     * children's card is none without a linked child (4477ahh).
     */
    fun layout(): DayLayout {
        val layout = core.askDay("layout", "load") as? JSONObject ?: return DayLayout(emptyList())
        val rows = core.askDay("layout", "cards", JSONObject().put("children", linkedChildren(core).isNotEmpty())) as? JSONArray ?: JSONArray()
        val cooking = layout.optJSONObject("cooking")
        val used = cooking?.member("use") == true
        return DayLayout(
            (0 until rows.length()).mapNotNull { rows.optJSONObject(it) }
                .filter { it.optString("state") != "off" }
                .map { DayLayout.Card(it.optString("key"), open = it.optString("state") == "open") },
            cooking = used,
            suggest = used && cooking?.member("suggest") == true,
        )
    }

    /**
     * The day's „Termine": the birthdays, then the own appointments, the
     * house layers and the invitations (`dayEvents`), all-day ones first,
     * then by start time. A group's appointment stands by the person's stage
     * for the group, under the group's name after „Eigene Termine" (4699).
     * Two pieces of one appointment on the same day are two rows.
     */
    fun events(date: String): DayEvents {
        val groups = day.eventGroups()
        val all = day.days(date, date)[date].orEmpty()
        val entries = all
            .filter { it.source == DaySource.OWN || (it.source in LISTED && day.shownInAlltag(it.event, groups)) }
            // `sortedWith` is stable: equal starts keep the order they came in.
            .sortedWith(compareBy({ if (allDay(it.event)) 0 else 1 }, { if (allDay(it.event)) "" else it.event.optString("startTime") }))
        val bySection = LinkedHashMap<String, MutableList<DayEventRow>>()
        bySection[OWN] = ArrayList()
        for (e in entries) {
            val gid = (e.event.member("groupId") as? String)?.takeIf { it.isNotEmpty() }?.let(day::currentGroupId)
            bySection.getOrPut(gid ?: OWN) { ArrayList() }.add(row(e))
        }
        val year = date.take(4).toIntOrNull() ?: 0
        val birthdays = day.birthdays(date, date)[date].orEmpty().map { b ->
            // The age reached on the SHOWN day (2944b #20), never below zero.
            val born = (b.member("year") as? Number)?.toInt() ?: 0
            DayBirthday(b.optString("name"), if (born == 0) 0 else (year - born).coerceAtLeast(0))
        }
        val headed = bySection.size > 1
        return DayEvents(birthdays, bySection.map { (k, rows) -> DayEventSection(if (k == OWN) null else groupName(k), rows) }, headed, all.filter { it.source == DaySource.WITHDRAWN })
    }

    /** The end is the one the opened appointment names (`windowEndTime`): past midnight the next day's time. */
    private fun row(e: DayEntry): DayEventRow {
        val whole = e.event.optJSONObject(WINDOW) ?: e.event
        val minutes = day.durationMinutes(whole.optString("duration"), (whole.member("customDurationMinutes") as? Number)?.toInt()).coerceAtLeast(0)
        val total = minutesOfDay(whole.optString("startTime")) + minutes
        val end = core.askDay("span", "fromMinutes", JSONObject().put("min", if (total > DAY) total - DAY else total)) as? String
        return DayEventRow(e, allDay(e.event), e.event.optString("startTime"), end.orEmpty(), (e.event.member("address") as? String)?.trim()?.takeIf { it.isNotEmpty() })
    }

    /** The group's own name from the chats; empty when nothing names it. */
    internal fun groupName(id: String): String {
        val chats = names.fact("chat", id) as? JSONArray ?: return ""
        return (0 until chats.length()).mapNotNull { chats.optJSONObject(it) }.firstOrNull { it.member("isGroup") == true }?.member("name") as? String ?: ""
    }

    private fun allDay(ev: JSONObject): Boolean = ev.optString("duration") == "allday"

    private fun minutesOfDay(clock: String): Int {
        val p = clock.split(":")
        return (p.getOrNull(0)?.toIntOrNull() ?: 0) * 60 + (p.getOrNull(1)?.toIntOrNull() ?: 0)
    }

    companion object {
        /** The whole appointment's window on a piece's display copy ([DayView.at]). */
        internal const val WINDOW = "window"
        private const val OWN = ""
        private const val DAY = 24 * 60
        private val LISTED = setOf(DaySource.HOUSE, DaySource.INVITATION)
    }
}
