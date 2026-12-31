package eu.aregoland.app.house

import android.util.Log
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.day.DayTasks
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.HouseTaskState
import eu.aregoland.app.day.PutOff
import eu.aregoland.app.day.actDay
import eu.aregoland.app.day.askDay
import eu.aregoland.app.day.isoNow
import eu.aregoland.app.day.linkedChildren
import eu.aregoland.app.day.member
import eu.aregoland.app.day.noteValue
import eu.aregoland.app.live.HouseTaskOutbox
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/*
 * The tasks of one house (card 6 6.34a; cover 4478au): which stand there, in
 * which order and what I am to each is the core's ([AppCore.houseTasksPage]);
 * here the ids get their names. A press goes through [HouseTaskOutbox], which
 * stores it and sends it to the members and the house's node.
 */

/** A comment under a task; [at] = when (ms), null = unreadable. */
data class HouseTaskComment(val id: String, val author: String, val at: Long?, val text: String)

/**
 * One task card. [under] = a sub-task under its task; [people] = who does it,
 * the others first; [children] = my linked children among them. [mine] = it is
 * mine to do, [creator] = I made it. [confirms] = my done is a report its
 * creator confirms, [reported] = it is reported done and waits for that.
 */
data class HouseTaskItem(
    val id: String,
    val title: String,
    val under: Boolean,
    val series: Boolean,
    val due: String?,
    val state: HouseTaskState,
    val people: List<String>,
    val children: List<String>,
    val mine: Boolean,
    val creator: Boolean,
    val confirms: Boolean,
    val reported: Boolean,
    val photos: List<String>,
    val comments: List<HouseTaskComment>,
) {
    val finished: Boolean get() = state == HouseTaskState.DONE || state == HouseTaskState.REJECTED
}

/** Where the house's tasks stand in my Alltag (`AlltagStage`); [wire] = the stored word. */
enum class HouseStage(internal val wire: String) { NONE("none"), MINE("mine"), ALL("all") }

/** What the tab shows; [create] = I may make tasks here. */
data class HouseTasksView(val open: Int, val total: Int, val create: Boolean, val tasks: List<HouseTaskItem>, val stage: HouseStage)

/** Reads and presses block on the core's store: off the main thread. */
class HouseTaskPage(private val core: AppCore, private val page: HousePage, private val line: HouseLine, private val outbox: HouseTaskOutbox, internal val day: DayView) {
    private val own = OwnFacts(core)

    /** Null = this device does not hold the house. */
    fun read(house: String): HouseTasksView? {
        val v = page.tasksOf(house) ?: return null
        val name = page.namesIn(house)
        val children = linkedChildren(core).mapNotNull { it.member("childId") as? String }.toSet()
        val tasks = v.getJSONArray("tasks")
        return HouseTasksView(
            open = v.getInt("open"),
            total = v.getInt("total"),
            create = v.getBoolean("create"),
            tasks = (0 until tasks.length()).map { item(tasks.getJSONObject(it), name, children) },
            stage = (core.askDay("layout", "houseStage", JSONObject().put("house", house)) as? String).let { w -> HouseStage.entries.firstOrNull { it.wire == w } ?: HouseStage.NONE },
        )
    }

    private fun item(t: JSONObject, name: (String) -> String, children: Set<String>): HouseTaskItem {
        val people = t.getJSONArray("people").let { a -> (0 until a.length()).map(a::getString) }
        val comments = t.getJSONArray("comments")
        val photos = t.getJSONArray("photos")
        return HouseTaskItem(
            id = t.getString("id"),
            title = t.getString("title"),
            under = t.getBoolean("under"),
            series = t.getBoolean("series"),
            due = t.member("due") as? String,
            state = when (t.getString("status")) {
                "in_progress" -> HouseTaskState.IN_PROGRESS
                "done" -> HouseTaskState.DONE
                "rejected" -> HouseTaskState.REJECTED
                else -> HouseTaskState.OPEN
            },
            people = people.map(name),
            children = people.filter { it in children }.map(day::childNameOf),
            mine = t.getBoolean("mine"),
            creator = t.getBoolean("creator"),
            confirms = t.getBoolean("confirms"),
            reported = t.getBoolean("reported"),
            photos = (0 until photos.length()).map(photos::getString),
            comments = (0 until comments.length()).map { i ->
                val c = comments.getJSONObject(i)
                HouseTaskComment(c.getString("id"), name(c.getString("author")), (c.member("at") as? String)?.let(DayTasks::stampMs), c.getString("text"))
            },
        )
    }

    fun picture(id: String): ByteArray? = day.tasks.photos.bytes(id)

    // ── presses; false = the store refused. A task gone meanwhile is none. ──

    /** „Erledigt": a series moves on to its next day (1172b). */
    fun done(house: String, task: String): Boolean = press(house, JSONObject().put("do", "done").put("task", task))

    fun state(house: String, task: String, to: HouseTaskState): Boolean = change(
        house, task, "status",
        when (to) {
            HouseTaskState.OPEN -> "open"
            HouseTaskState.IN_PROGRESS -> "in_progress"
            HouseTaskState.DONE -> "done"
            HouseTaskState.REJECTED -> "rejected"
        },
    )

    /** „Ablehnen": the reason goes along as a comment. */
    fun decline(house: String, task: String, reason: String): Boolean =
        state(house, task, HouseTaskState.REJECTED).also { if (it && reason.isNotBlank()) comment(house, task, reason) }

    /** „Verschieben": counted from its day, or from today when that has passed. */
    fun putOff(house: String, task: String, due: String?, to: PutOff): Boolean {
        val today = DayView.today()
        return change(house, task, "dueDate", day.tasks.putOffDay(if (due != null && due > today) due else today, to) ?: return false)
    }

    /** „Erledigung melden" ([on]), and taking the report back or declining it. */
    fun report(house: String, task: String, on: Boolean): Boolean = change(house, task, "reportedAt", if (on) isoNow() else null)

    fun comment(house: String, task: String, text: String): Boolean =
        stored("comment") { outbox.press(house, JSONObject().put("do", "comment").put("task", task).put("text", text).put("id", UUID.randomUUID().toString())) }

    /** Where the house's tasks stand in my Alltag; it travels to my own devices. */
    fun stage(house: String, to: HouseStage): Boolean = stored("stage") {
        (core.actDay("layout", "houseStage", JSONObject().put("house", house).put("stage", to.wire)) as? JSONObject)
            ?.let { core.noteValue(POT_PLACES, it.toString()) }
    }

    private fun change(house: String, task: String, field: String, value: String?): Boolean =
        press(house, JSONObject().put("do", "change").put("task", task).put("patch", JSONArray().put(JSONArray().put(field).put(value?.let(JSONObject::quote) ?: JSONObject.NULL))))

    private fun press(house: String, press: JSONObject): Boolean = stored(press.getString("do")) { outbox.press(house, press) }

    private fun stored(what: String, act: () -> Unit): Boolean = try {
        act()
        true
    } catch (e: Exception) {
        Log.w(TAG, "$what not stored: ${e.javaClass.simpleName}")
        false
    }

    private companion object {
        const val TAG = "HouseTaskPage"
        const val POT_PLACES = "setting_task_places"
    }
}
