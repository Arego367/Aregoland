package eu.aregoland.app.house

import android.util.Log
import eu.aregoland.app.account.OwnSession
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.InvitePeople
import eu.aregoland.app.day.member
import eu.aregoland.app.live.LineWake
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/*
 * The appointments of one house (card 6 6.55 „Native", cover 4478av): which I
 * see, in which order and which of them I may change is the core's
 * ([AppCore.houseEventsPage]). A press is stored by the core
 * ([AppCore.houseEventDo]); then the house's line says that it changed
 * ([HouseLine.changed]) and a new one wakes who may see it.
 */

/** One appointment; [end] only behind [date] (`YYYY-MM-DD`), [time] null = the whole day. [manage] = I may change it, [web] = it stands on the house's web page where the house has one. */
data class HouseEventItem(
    val id: String,
    val title: String,
    val text: String,
    val date: String,
    val end: String?,
    val time: String?,
    val place: String?,
    val coming: Boolean,
    val manage: Boolean,
    val web: Boolean,
)

/** What the tab shows; [create] = I may make appointments here. */
data class HouseEventsView(val upcoming: Int, val total: Int, val create: Boolean, val events: List<HouseEventItem>)

/** What the appointment window shows for a house (its [name]): [event] = the stored one (null = new), [people] = the members without me, [web] null = the house has no page. */
data class HouseEventEditing(val name: String, val people: InvitePeople, val event: JSONObject?, val visible: Boolean, val web: Boolean?)

/** Reads and presses block on the core's store, [hasPage] and [editing] on the net: off the main thread. */
class HouseEventPage(
    private val core: AppCore,
    private val page: HousePage,
    private val line: HouseLine,
    private val session: OwnSession,
    private val wake: LineWake,
    internal val day: DayView,
) {
    internal val paint = DayPaint(core)

    /** Null = this device does not hold the house. */
    fun read(house: String): HouseEventsView? {
        val v = page.eventsOf(house) ?: return null
        val events = v.getJSONArray("events")
        return HouseEventsView(
            upcoming = v.getInt("upcoming"),
            total = v.getInt("total"),
            create = v.getBoolean("create"),
            events = (0 until events.length()).map(events::getJSONObject).map { e ->
                HouseEventItem(
                    id = e.getString("id"),
                    title = e.getString("title"),
                    text = e.getString("text"),
                    date = e.getString("date"),
                    end = e.member("end") as? String,
                    time = e.member("time") as? String,
                    place = e.member("place") as? String,
                    coming = e.getBoolean("coming"),
                    manage = e.getBoolean("manage"),
                    web = e.getBoolean("web"),
                )
            },
        )
    }

    /** Whether the house has a web page; without the server it counts as none. */
    fun hasPage(house: String): Boolean = runCatching { session.ensure()?.let { core.houseHasPage(house, it, line.side) } }.getOrNull() ?: false

    /** The window of [event], or of a new one (null). Null = the house or the appointment is gone, or it is not mine to change. */
    fun editing(house: String, event: String?): HouseEventEditing? {
        val me = core.myDeviceId() ?: return null
        val v = JSONTokener(core.houseEventEditing(house, me, event, line.side)).nextValue() as? JSONObject ?: return null
        val name = page.namesIn(house)
        val people = v.getJSONArray("people")
        return HouseEventEditing(
            name = v.getString("name"),
            // A member stands in the house under one id.
            people = InvitePeople((0 until people.length()).map(people::getString).map { InvitePeople.Row(it, name(it), null) }, emptyMap()),
            event = v.optJSONObject("event"),
            visible = v.optBoolean("visible", true),
            web = if (hasPage(house)) v.optBoolean("web") else null,
        )
    }

    /** [window] = the appointment as the window holds it; [event] = the one it changes, null = a new one. False = not stored. */
    fun save(house: String, event: String?, window: JSONObject, visible: Boolean, web: Boolean?, untitled: String): Boolean {
        val press = JSONObject().put("do", "save").put("window", window.toString()).put("visible", visible).put("untitled", untitled)
        event?.let { press.put("event", it) }
        web?.let { press.put("web", it) }
        return press(house, press) == null
    }

    /** For every member; one that is gone already counts as removed. */
    fun remove(house: String, event: String): Boolean = press(house, JSONObject().put("do", "remove").put("event", event)).let { it == null || it == "gone" }

    /** Null = stored, else why not. */
    private fun press(house: String, press: JSONObject): String? {
        val done = try {
            JSONObject(core.houseEventDo(house, press.toString(), core.myDeviceId() ?: return "identity", line.side))
        } catch (e: Exception) {
            Log.w(TAG, "${press.getString("do")} not stored: ${e.javaClass.simpleName}")
            return "store"
        }
        if (!done.getBoolean("done")) return done.optString("why").also { Log.i(TAG, "${house.takeLast(8)} ${press.getString("do")} refused: $it") }
        line.changed(house)
        val targets = done.optJSONArray("wake") ?: JSONArray()
        for (i in 0 until targets.length()) runCatching { wake.wake(targets.getString(i), "space", null) }
        return null
    }

    private companion object {
        const val TAG = "HouseEventPage"
    }
}
