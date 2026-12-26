package eu.aregoland.app.day

import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * An appointment deleted here whose cancellation is not over there yet (2076,
 * card 0 0.1.68): its title, the day and time it stood at and how far the
 * cancellation is — [state] `in-delivery` or `not-delivered`; [resends] =
 * „Erneut senden" has someone to go to. Never who, never why.
 */
data class WithdrawnEvent(val id: String, val title: String, val date: String, val startTime: String, val allDay: Boolean, val state: String, val resends: Boolean)

/**
 * The Nachklang of a deleted appointment (4477jk, the web's
 * `calendar-withdrawn-bridge.ts` and `WithdrawnEventModal`): a snapshot this
 * device keeps until the cancellation is over there (card 0 `echo`), shown at
 * its day by card 5 `frame` `withdrawn`. It stays on this device.
 */
class DayEchoes internal constructor(private val core: AppCore, private val send: TaskSend?, private val calendar: CalendarSend?) {

    /** `noteWithdrawalEcho` of the appointment [gone], opened at [date]; before its cancellation goes. */
    internal fun note(gone: JSONObject, date: String?, cancel: JSONObject) {
        val snapshot = JSONObject().put("object", OBJECT).put("id", cancel.optString("eventId")).put("title", gone.optString("title"))
            .put("at", System.currentTimeMillis()).put("date", date ?: gone.optString("date")).put("cancel", cancel)
        for (k in listOf("startTime", "duration", "customDurationMinutes")) gone.member(k)?.let { snapshot.put(k, it) }
        send?.noteEcho(snapshot)
    }

    /** `withdrawnCalendarEntries`: one display entry per cancelled appointment still on its way. */
    internal fun entries(): List<JSONObject> {
        val shown = shown()
        if (shown.isEmpty()) return emptyList()
        val list = core.askDay("frame", "withdrawn", JSONObject().put("echoes", JSONArray(shown))) as? JSONArray ?: return emptyList()
        return (0 until list.length()).mapNotNull { list.optJSONObject(it) }
    }

    /** The one behind the display entry [entryId]; null once its cancellation is over there. */
    fun of(entryId: String): WithdrawnEvent? {
        val e = behind(entryId) ?: return null
        return WithdrawnEvent(
            id = e.optString("id"),
            title = e.optString("title"),
            date = e.optString("date"),
            startTime = e.optString("startTime"),
            allDay = e.optString("duration") == "allday",
            state = e.optString("state"),
            resends = ended(e).isNotEmpty(),
        )
    }

    /** „Erneut senden" there: the same cancellation, to those it did not reach. */
    fun resend(entryId: String) {
        val e = behind(entryId) ?: return
        val cancel = e.optJSONObject("cancel") ?: return
        val to = ended(e)
        if (to.isNotEmpty()) {
            calendar?.cancel(cancel.optString("eventId"), to, cancel.optString("origin"), cancel.optString("senderDeviceId"), cancel.optString("deletedAt"))
        }
    }

    /** When the clock alone changes one of them; null = nothing stands or nothing will. */
    fun nextChangeAt(): Long? = (send?.echoes()?.member("nextChangeAt") as? Number)?.toLong()

    private fun behind(entryId: String): JSONObject? {
        val id = core.askDay("frame", "withdrawnId", JSONObject().put("id", entryId)) as? String ?: return null
        return shown().firstOrNull { it.optString("id") == id }
    }

    private fun shown(): List<JSONObject> {
        val all = send?.echoes()?.optJSONArray("echoes") ?: return emptyList()
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }.filter { it.optString("object") == OBJECT }
    }

    private fun ended(e: JSONObject): List<String> {
        val a = e.optJSONArray("endedTargets") ?: return emptyList()
        return (0 until a.length()).mapNotNull { a.opt(it) as? String }
    }

    private companion object {
        const val OBJECT = "event"
    }
}
