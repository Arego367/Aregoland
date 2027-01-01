package eu.aregoland.app.house

import android.util.Log
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayTasks
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.HouseTaskState
import eu.aregoland.app.day.InvitePeople
import eu.aregoland.app.day.PutOff
import eu.aregoland.app.day.TaskEditing
import eu.aregoland.app.day.TaskDepends
import eu.aregoland.app.day.TaskFor
import eu.aregoland.app.day.TaskPhoto
import eu.aregoland.app.day.TaskReminderRow
import eu.aregoland.app.day.TaskSubLine
import eu.aregoland.app.day.TaskSwitches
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
import org.json.JSONTokener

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

/** One task of a template; [days] after the chosen day it is due, [role] = who gets it (empty = nobody), [points] null = what the house gives. */
data class HouseTemplateItem(val title: String, val description: String, val days: Int?, val role: String, val points: Int?)

/** A template of a house (6.34g); an empty [id] = a new one. */
data class HouseTemplate(val id: String, val name: String, val description: String, val items: List<HouseTemplateItem>)

data class HouseRoleMember(val id: String, val name: String, val role: String?)

/** The templates and what they choose from; [points] = what the house gives per task, null without points. */
data class HouseTemplates(val list: List<HouseTemplate>, val roles: List<String>, val members: List<HouseRoleMember>, val points: Int?)

/** What the tab shows; [create] = I may make tasks here. */
data class HouseTasksView(val open: Int, val total: Int, val create: Boolean, val tasks: List<HouseTaskItem>, val templates: HouseTemplates, val stage: HouseStage)

/**
 * What „Neue Aufgabe" / „Aufgabe bearbeiten" shows for a task of [house] (its
 * name): [of] = the task in the page's shape, [people] = the members it can be
 * for, [visible] = everybody in the house sees it, [points] = what the house
 * gives per task (null = none), [reward] = the task's own count.
 */
data class HouseTaskEditing(val house: String, val of: TaskEditing, val people: InvitePeople, val visible: Boolean, val points: Int?, val reward: Int?)

/** Reads and presses block on the core's store: off the main thread. */
class HouseTaskPage(private val core: AppCore, private val page: HousePage, private val line: HouseLine, private val outbox: HouseTaskOutbox, internal val day: DayView) {
    private val own = OwnFacts(core)
    internal val paint = DayPaint(core)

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
            templates = templates(v.getJSONObject("templates"), name),
            stage = (core.askDay("layout", "houseStage", JSONObject().put("house", house)) as? String).let { w -> HouseStage.entries.firstOrNull { it.wire == w } ?: HouseStage.NONE },
        )
    }

    private fun templates(t: JSONObject, name: (String) -> String): HouseTemplates = HouseTemplates(
        list = objects(t.getJSONArray("list")).map { o ->
            HouseTemplate(o.getString("id"), o.getString("name"), o.getString("description"), objects(o.getJSONArray("items")).map { i ->
                HouseTemplateItem(i.getString("title"), i.getString("description"), (i.member("days") as? Number)?.toInt(), i.getString("role"), (i.member("points") as? Number)?.toInt())
            })
        },
        roles = t.getJSONArray("roles").let { a -> (0 until a.length()).map(a::getString) },
        members = objects(t.getJSONArray("members")).map { m -> m.getString("id").let { HouseRoleMember(it, name(it), m.member("role") as? String) } },
        points = (t.member("points") as? Number)?.toInt(),
    )

    private fun objects(a: JSONArray): List<JSONObject> = (0 until a.length()).map(a::getJSONObject)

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

    /** The page of [task], or of a new one (null): every member is ticked. Null = the house or the task is gone. */
    fun editing(house: String, task: String?): HouseTaskEditing? {
        val v = editorOf(house) ?: return null
        val name = page.namesIn(house)
        val ids = v.getJSONArray("people").let { a -> (0 until a.length()).map(a::getString) }
        val of = day.tasks.editing(task, v.getJSONArray("tasks")) ?: return null
        return HouseTaskEditing(
            house = v.getString("name"),
            of = of.copy(people = if (task == null) ids.associateWith(name) else of.people.mapValues { (id, _) -> name(id) }),
            // A member stands in the house under one id.
            people = InvitePeople(ids.map { InvitePeople.Row(it, name(it), null) }, emptyMap()),
            visible = of.task?.member("visibleToAll") != false,
            points = (v.member("points") as? Number)?.toInt(),
            reward = (of.task?.member("rewardPoints") as? Number)?.toInt(),
        )
    }

    private fun editorOf(house: String): JSONObject? {
        val me = core.myDeviceId() ?: return null
        return JSONTokener(core.houseTaskEditing(house, me, line.side)).nextValue() as? JSONObject
    }

    fun subs(house: String, task: String): List<TaskSubLine> = editorOf(house)?.let { day.tasks.subs(task, it.getJSONArray("tasks")) }.orEmpty()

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

    /**
     * The page's fields onto [task], or a new one (null); its people get it.
     * [fields] as `DayTasks.save` takes them, [points] = the task's own count
     * (null = what the house gives). Its list, its time block and what it
     * waits for ([depends]) stay on this device (4894u). Of its [photos] the
     * task names the references; those let go and those [picked] on the page
     * that no task carries are deleted.
     */
    fun save(
        house: String, task: String?, fields: JSONObject, reminders: List<TaskReminderRow>, switches: TaskSwitches, repeats: Boolean,
        depends: TaskDepends, photos: List<TaskPhoto>, picked: List<String>, whom: TaskFor, visible: Boolean, points: Int?,
    ): Boolean {
        val due = fields.member("dueDate") as? String
        val on = switches.copy(timeBlockOn = depends.on && switches.timeBlockOn)
        val switched = day.tasks.ask("switchFields", JSONObject().put("switches", on.json()).put("hasDue", !due.isNullOrEmpty()).put("repeats", repeats)) as? JSONObject ?: return false
        val form = JSONObject()
            .put("due", due ?: JSONObject.NULL)
            .put("rows", day.tasks.rowsOf(reminders))
            .put("priority", switched.member("priority") ?: JSONObject.NULL)
            .put("approval", whom.approval).put("visible", visible)
            .put("people", JSONArray(whom.ids)).put("withMe", whom.withMe)
            .put("points", points ?: JSONObject.NULL)
            .put("photos", JSONArray(photos.map { JSONObject().put("attachmentId", it.id).put("mime", it.mime) }))
            .put(
                "own",
                JSONObject().put("listId", switched.member("listId")).put("timeBlockId", switched.member("timeBlockId"))
                    .put("dependsOn", day.tasks.waitsFor(if (depends.on && depends.waitsOn) depends.rows else emptyList())),
            )
        for (k in listOf("title", "description", "recurrence", "color")) form.put(k, fields.member(k) ?: JSONObject.NULL)
        val press = JSONObject().put("do", "save").put("form", form)
        return press(house, if (task == null) press.put("id", UUID.randomUUID().toString()) else press.put("task", task), picked)
    }

    fun addSub(house: String, parent: String, title: String): Boolean =
        press(house, JSONObject().put("do", "add-sub").put("task", parent).put("text", title).put("id", UUID.randomUUID().toString()))

    /** „Löschen": the task and its sub-tasks, for every member; their photos go from here, with those [picked] meanwhile. */
    fun remove(house: String, task: String, picked: List<String>): Boolean = press(house, JSONObject().put("do", "remove").put("task", task), picked)

    /** A template as it was typed; the core trims it and leaves out a task without a title. */
    fun saveTemplate(house: String, t: HouseTemplate): Boolean {
        val items = JSONArray()
        t.items.forEach { i ->
            items.put(JSONObject().put("title", i.title).put("description", i.description).put("days", i.days ?: JSONObject.NULL).put("role", i.role).put("points", i.points ?: JSONObject.NULL))
        }
        val form = JSONObject().put("name", t.name).put("description", t.description).put("items", items)
        return press(house, JSONObject().put("do", "template-save").put("template", t.id.ifEmpty { null } ?: JSONObject.NULL).put("form", form))
    }

    fun removeTemplate(house: String, id: String): Boolean = press(house, JSONObject().put("do", "template-remove").put("template", id))

    /** Makes the template's tasks: due from [anchor] on (`YYYY-MM-DD`), [people] = who gets each. */
    fun applyTemplate(house: String, id: String, anchor: String, people: List<List<String>>): Boolean =
        press(house, JSONObject().put("do", "template-apply").put("template", id).put("anchor", anchor).put("people", JSONArray(people.map { JSONArray(it) })))

    /** Where the house's tasks stand in my Alltag; it travels to my own devices. */
    fun stage(house: String, to: HouseStage): Boolean = stored("stage") {
        (core.actDay("layout", "houseStage", JSONObject().put("house", house).put("stage", to.wire)) as? JSONObject)
            ?.let { core.noteValue(POT_PLACES, it.toString()) }
    }

    private fun change(house: String, task: String, field: String, value: String?): Boolean =
        press(house, JSONObject().put("do", "change").put("task", task).put("patch", JSONArray().put(JSONArray().put(field).put(value?.let(JSONObject::quote) ?: JSONObject.NULL))))

    private fun press(house: String, press: JSONObject, picked: List<String> = emptyList()): Boolean = stored(press.getString("do")) {
        var gone = picked
        outbox.press(house, press) { gone = gone + it }
        if (gone.isNotEmpty()) day.tasks.photos.sweep(gone)
    }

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
