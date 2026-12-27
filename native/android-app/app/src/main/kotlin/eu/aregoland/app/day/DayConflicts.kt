package eu.aregoland.app.day

import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** One of two clashing appointments as the page shows it. */
data class ClashSide(val title: String, val startTime: String, val fixed: Boolean)

/**
 * Two appointments at the same time on [date] (5.52). „Ablehnen" and
 * „Alternative" go to [target]; [declines] and [proposes] say whether each is
 * offered. A counter-proposal starts from the target's day, time and length.
 */
data class Clash(
    val key: String,
    val date: String,
    val kind: String,
    val a: ClashSide,
    val b: ClashSide,
    val target: ClashSide,
    val targetDate: String,
    val targetMinutes: Int,
    val declines: Boolean,
    val proposes: Boolean,
)

/**
 * What an invitee sent over a clash on his side: a counter-proposal
 * ([counter]) or that he cannot. [fits] is `ok` (it can be taken over),
 * `series` (it does not say which day of the series) or `gone`; null on a decline.
 */
data class CounterProposal(
    val id: String,
    val counter: Boolean,
    val from: String,
    val date: String?,
    val startTime: String?,
    val minutes: Int?,
    val note: String?,
    val fits: String?,
)

/**
 * The clashes of my appointments and the counter-proposals others sent me
 * (4477acl; the web's `ConflictModal` in CalendarScreen.tsx). Which two
 * clash, which of them an answer goes to, whether a counter-proposal still
 * fits and what it makes of the appointment are card 5's (`frame`
 * `conflicts`, `alt`); here only the sending ([CalendarSend]) and the save.
 */
class DayConflicts internal constructor(
    private val core: AppCore,
    private val day: DayView,
    private val names: NameFacts,
    private val unknownName: String,
    private val calendar: CalendarSend?,
) {
    /** Every pair not put away, from today on. */
    fun open(): List<Clash> = day.conflicts().map(::clash)

    /** What came in and is not settled. */
    fun inbox(): List<CounterProposal> {
        val waiting = records().filter { it.member("resolved") != true }
        if (waiting.isEmpty()) return emptyList()
        val own = own()
        return waiting.map { p ->
            val counter = p.optString("kind") == COUNTER
            CounterProposal(
                id = p.optString("proposalId"),
                counter = counter,
                from = names.peerLabel(p.optString("fromDeviceId"), unknownName, p.member("fromName") as? String),
                date = p.member("counterDate") as? String,
                startTime = p.member("counterStartTime") as? String,
                minutes = (p.member("counterDurationMinutes") as? Number)?.toInt()?.takeIf { it > 0 },
                note = (p.member("note") as? String)?.ifEmpty { null },
                fits = if (counter) fits(own, p) else null,
            )
        }
    }

    /** „Annehmen" and „Ignorieren": both stay as they are, the clash is put away on this device. */
    fun dismiss(key: String) {
        core.actDay("alt", "dismiss", JSONObject().put("key", key))
    }

    /** „Ablehnen" (`declineConflictEvent`, 1988): my answer to the organizer, or my no to everybody else invited; then put away. */
    fun decline(key: String) {
        val (found, ev) = targetOf(key) ?: return
        val plan = core.askDay("alt", "declineWay", JSONObject().put("ev", ev).put("me", core.myDeviceId() ?: undefMark())) as? JSONObject
        val send = calendar
        if (plan != null && send != null) {
            if (plan.optString("way") == "answer") core.answerInvitation(send, plan.optString("id"), "declined")
            val to = plan.member("targets") as? JSONArray ?: JSONArray()
            for (i in 0 until to.length()) {
                val no = JSONObject().put("eventId", ev.optString("id")).put("proposalId", UUID.randomUUID().toString()).put("kind", "decline")
                send.alternative(no, to.optString(i))
            }
        }
        dismiss(found.key)
    }

    /**
     * „Alternative" to the organizer of the invitation: another day or time.
     * At a series it names the day the clash was about — only that one moves
     * (audit P6-3). Then put away.
     */
    fun propose(key: String, date: String, startTime: String, minutes: Int, note: String) {
        val (found, ev) = targetOf(key) ?: return
        val organizer = ev.member("organizerDeviceId") as? String
        if (!organizer.isNullOrEmpty() && organizer != core.myDeviceId()) {
            val counter = JSONObject().put("eventId", ev.optString("id").replaceFirst("invite-", "")).put("proposalId", UUID.randomUUID().toString())
                .put("kind", COUNTER).put("counterDate", date).put("counterStartTime", startTime).put("counterDurationMinutes", minutes)
            if (ev.member("rrule") != null) {
                counter.put("occurrenceDate", (ev.member("segment") as? JSONObject)?.member("instanceDate") ?: ev.optString("date"))
            }
            note.trim().ifEmpty { null }?.let { counter.put("note", it) }
            calendar?.alternative(counter, organizer)
        }
        dismiss(found.key)
    }

    /** „Übernehmen": my appointment moves there and everybody invited gets its new state; false when it no longer fits. */
    fun takeOver(id: String): Boolean {
        val p = records().firstOrNull { it.optString("proposalId") == id } ?: return false
        val own = own()
        if (fits(own, p) != OK) return false
        val ev = own.firstOrNull { it.optString("id") == p.optString("eventId") } ?: return false
        val taken = core.askDay("alt", "applied", JSONObject().put("ev", ev).put("prop", p)) as? JSONObject ?: return false
        val moved = taken.optJSONObject("event") ?: return false
        day.saveEvent(moved, taken.member("scope") as? String, taken.member("instanceDate") as? String, taken.member("originalMasterId") as? String)
        settle(id)
        return true
    }

    /** „Verwerfen": the counter-proposal is settled, nothing moves. */
    fun settle(id: String) {
        core.actDay("alt", "resolve", JSONObject().put("id", id))
    }

    /** `altApplyState`: whose the invitees are is card 4's proven index, asked for those the core names. */
    private fun fits(own: List<JSONObject>, p: JSONObject): String {
        val args = JSONObject().put("events", JSONArray(own)).put("prop", p)
        val first = core.askDay("alt", "applyState", args)
        val need = (first as? JSONObject)?.optJSONArray("need") ?: return first as? String ?: GONE
        val same = core.provenOn(p.optString("fromDeviceId"))
        val proven = JSONArray()
        for (i in 0 until need.length()) proven.put((need.opt(i) as? String)?.let(same) ?: false)
        return core.askDay("alt", "applyState", args.put("proven", proven)) as? String ?: GONE
    }

    private fun targetOf(key: String): Pair<DayView.Conflict, JSONObject>? {
        val c = day.conflicts().firstOrNull { it.key == key } ?: return null
        return c to if (way(c).optString("target") == "a") c.a else c.b
    }

    private fun way(c: DayView.Conflict): JSONObject {
        fun side(ev: JSONObject) = JSONObject().also { o -> for (k in SIDE) o.put(k, ev.opt(k) ?: undefMark()) }
        val args = JSONObject().put("a", side(c.a)).put("b", side(c.b)).put("kind", c.kind).put("me", core.myDeviceId() ?: undefMark())
        return core.askDay("alt", "target", args) as? JSONObject ?: JSONObject()
    }

    private fun clash(c: DayView.Conflict): Clash {
        val way = way(c)
        val target = if (way.optString("target") == "a") c.a else c.b
        return Clash(
            key = c.key,
            date = c.date,
            kind = c.kind,
            a = side(c.a),
            b = side(c.b),
            target = side(target),
            targetDate = target.optString("date"),
            targetMinutes = day.durationMinutes(target.optString("duration"), (target.member("customDurationMinutes") as? Number)?.toInt()),
            declines = way.optBoolean("decline"),
            proposes = way.optBoolean("propose"),
        )
    }

    private fun side(ev: JSONObject) = ClashSide(ev.optString("title"), ev.optString("startTime"), ev.member("priority") == "fixed")

    private fun own(): List<JSONObject> = records("events")

    private fun records(part: String = "alt"): List<JSONObject> {
        val list = core.askDay(part, "load") as? JSONArray ?: return emptyList()
        return (0 until list.length()).mapNotNull { list.optJSONObject(it) }
    }

    private companion object {
        const val COUNTER = "counter"
        const val OK = "ok"
        const val GONE = "gone"
        val SIDE = listOf("organizerDeviceId", "invitees", "priority")
    }
}
