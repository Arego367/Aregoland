package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/*
 * What the card „Aufgaben" of the view „Tag" shows (card 5 5.37, cover
 * 4477qx) — the web's `ContainerBubble` in card mode. Which tasks stand on
 * the day, in which order, what is finished or held back and what a card says
 * is card 5 `tasks` in the core (`dayRows`, `waitingOn`, `cardFacts`); here
 * stand only the names, the group's stage and the sections.
 *
 * What a person does to an own task (4477qy) — tick, count, put off, call
 * off, open again — is one action of the same part each, and so are the pages
 * „Neue Aufgabe" and „Aufgabe bearbeiten" ([editing], [save], [remove],
 * 4477qz); what the core names beside it is done here ([replay]): the change
 * is noted for the own devices. The task's pictures: [photos] (4477sr). Not
 * yet here: a shared task (its state has to travel, 4477rb), the
 * reminders and the notices of a task let go or finished by its last sub-task
 * (cover 4480).
 */

/** A task's time block: its name, its colour as stored and the key of its type's icon. */
data class TaskBlock(val name: String, val color: String?, val icon: String?)

/** Who is up on the day and who after. */
data class TaskTurn(val up: String, val next: String)

/** An open sub-task on its parent's card; [acts] = its „Erledigt" stands, [opens] = a tap opens its page. */
data class SubTask(val id: String, val title: String, val acts: Boolean, val opens: Boolean)

/** One row of „Erinnerung" on the task page (4894): [choice] due/day1/week1/custom/date, [minutes] of the day, [n] and [unit] (days/weeks) of „Eigene", [date] of its own day. */
data class TaskReminderRow(val choice: String, val minutes: Int, val n: Int, val unit: String, val date: String)

/** The switches of „Weitere Angaben" (5267), each with what lies under it; one turned off keeps it here, saving drops it. */
data class TaskSwitches(
    val dueTimeOn: Boolean,
    val dueTime: String,
    val priorityOn: Boolean,
    val priority: Int,
    val rises: Boolean,
    val multiOn: Boolean,
    val timesPerDay: Int,
    val timeBlockOn: Boolean,
    val timeBlockId: String,
    val listOn: Boolean,
    val listId: String,
) {
    fun json(): JSONObject = JSONObject()
        .put("dueTimeOn", dueTimeOn).put("dueTime", dueTime)
        .put("priorityOn", priorityOn).put("priority", priority).put("rises", rises)
        .put("multiOn", multiOn).put("timesPerDay", timesPerDay)
        .put("timeBlockOn", timeBlockOn).put("timeBlockId", timeBlockId)
        .put("listOn", listOn).put("listId", listId)

    companion object {
        fun of(o: JSONObject) = TaskSwitches(
            o.optBoolean("dueTimeOn"), o.optString("dueTime"),
            o.optBoolean("priorityOn"), o.optInt("priority"), o.optBoolean("rises"),
            o.optBoolean("multiOn"), o.optInt("timesPerDay"),
            o.optBoolean("timeBlockOn"), o.optString("timeBlockId"),
            o.optBoolean("listOn"), o.optString("listId"),
        )
    }
}

/**
 * One row of „Wartet auf …" as the core names it (`task_editor.rs`): a task
 * or list entry, over [times] done or [days] after the last time ([byDays]),
 * or an appointment, over once it is past. [title] null = its source is gone;
 * [listId] = the entry's list, [date] = the appointment's day, [held] = the
 * one a series keeps.
 */
data class TaskWaitRow(
    val event: Boolean,
    val id: String,
    val byDays: Boolean,
    val times: Int,
    val days: Int,
    val resolved: String?,
    val title: String?,
    val listId: String?,
    val date: String?,
    val held: String?,
) {
    /** One per source: none is offered or added twice. */
    val key: String get() = (if (event) "event:" else "task:") + id

    fun json(): JSONObject = if (event) {
        JSONObject().put("kind", "event").put("sourceEventId", id).put("sourceEventDate", held).put("title", title).put("date", date)
    } else {
        JSONObject().put("kind", "task").put("sourceTaskId", id).put("mode", if (byDays) "TIME" else "COUNT")
            .put("threshold", times).put("intervalDays", days).put("lastResolvedAt", resolved).put("title", title).put("listId", listId)
    }

    companion object {
        fun of(o: JSONObject): TaskWaitRow {
            val event = o.optString("kind") == "event"
            return TaskWaitRow(
                event, o.optString(if (event) "sourceEventId" else "sourceTaskId"),
                o.optString("mode") == "TIME", o.optInt("threshold", 1), o.optInt("intervalDays", 1), o.member("lastResolvedAt") as? String,
                o.member("title") as? String, o.member("listId") as? String, o.member("date") as? String, o.member("sourceEventDate") as? String,
            )
        }

        /** The row of a task just made: done once is enough. */
        fun once(id: String) = TaskWaitRow(false, id, false, 1, 1, null, null, null, null, null)
    }
}

/** „Vorher eine andere Aufgabe anlegen": made when the page is saved, in the list [listId] (empty = none). */
data class TaskDraft(val title: String, val listId: String)

/**
 * „Hängt von etwas ab" (5.58, 805): [on] stands around the time block, the
 * [rows] behind [waitsOn] and the [drafts] behind [beforeOn]; what lies under
 * a switch that is off is not saved, nor is [typed], the draft not added yet.
 */
data class TaskDepends(
    val on: Boolean,
    val waitsOn: Boolean,
    val rows: List<TaskWaitRow>,
    val beforeOn: Boolean = false,
    val drafts: List<TaskDraft> = emptyList(),
    val typed: TaskDraft = TaskDraft("", ""),
)

/** A sub-task on its parent's page (5.49); [opens] = a tap opens its page. */
data class TaskSubLine(val id: String, val title: String, val done: Boolean, val opens: Boolean)

/**
 * What the task page opens with: the stored [task] (null = a new one), its
 * reminder rows and switches; [raised] = the priority missed days lifted it
 * to; [waits] = what it waits for, [choices] = what else it can wait for (by
 * name, the appointments by day); [blocks] (`name · from–to`) and [lists] =
 * what it can be put into, by id, [ownLists] = where a new task goes,
 * [listNames] = every list's name. [holdsSubs] = it can have sub-tasks.
 */
data class TaskEditing(
    val task: JSONObject?,
    val reminders: List<TaskReminderRow>,
    val switches: TaskSwitches,
    val raised: Int?,
    val waits: List<TaskWaitRow>,
    val choices: List<TaskWaitRow>,
    val blocks: List<Pair<String, String>>,
    val lists: List<Pair<String, String>>,
    val ownLists: List<Pair<String, String>>,
    val listNames: Map<String, String>,
    val holdsSubs: Boolean,
    val photos: List<TaskPhoto>,
)

/** The days „Verschieben" offers; [key] as the core names them. */
enum class PutOff(internal val key: String) { TOMORROW("tomorrow"), WEEKEND("weekend"), NEXT_WEEK("nextWeek") }

/** One task card. [acts] = its buttons stand, [opens] = a tap opens its page. [people] = who does it, the others first; [count] = the taps of a counted habit, 0 = none. */
data class TaskCardRow(
    val id: String,
    val title: String,
    val series: Boolean,
    val reminder: Boolean,
    val people: List<String>,
    val due: String?,
    val color: String?,
    val block: TaskBlock?,
    val pending: Boolean,
    val isNew: Boolean,
    val onlySet: Boolean,
    val viewOnly: Boolean,
    val turn: TaskTurn?,
    /** „Bis" when it was missed, told to its creator only. */
    val missed: String?,
    val count: Int,
    val subs: List<SubTask>,
    val subsDone: Int,
    val acts: Boolean,
    val opens: Boolean,
    /** The ids of its photos, in order. */
    val photos: List<String>,
)

/** A heading with its cards; [group] = the group's name, null = „Eigene Aufgaben", empty = a group nothing names. */
data class TaskSection(val group: String?, val rows: List<TaskCardRow>)

/** What a held-back task still waits for (`waitingOn`). */
sealed interface TaskWait {
    data class Event(val title: String, val date: String) : TaskWait
    data class Days(val title: String, val count: Int) : TaskWait
    data class Times(val title: String, val count: Int) : TaskWait
    data class Task(val title: String) : TaskWait
}

data class BlockedTask(val id: String, val title: String, val waits: List<TaskWait>, val opens: Boolean)

/** A finished task: when (ms, null = no stamp), whether it was called off, by whom when it was somebody else, and whether „Wieder öffnen" stands. */
data class FinishedTask(val id: String, val title: String, val at: Long?, val calledOff: Boolean, val by: String?, val reopens: Boolean)

/** The card „Aufgaben": [open] of [total] count what no trigger holds back; [atOnce] cards are visible, the rest scrolls. */
data class DayTaskCard(
    val sections: List<TaskSection>,
    val blocked: List<BlockedTask>,
    val finished: List<FinishedTask>,
    val open: Int,
    val total: Int,
    val atOnce: Int,
)

class DayTasks internal constructor(
    private val core: AppCore,
    private val day: DayView,
    private val names: NameFacts,
    private val unknownName: String,
) {
    /** The tasks' pictures on this device. */
    val photos = TaskPhotos(core, this)

    /** The card of [date]; [today] and [now] (`YYYY-MM-DDTHH:MM`) are this device's clock. */
    fun card(date: String, today: String = DayView.today(), now: String = localNow()): DayTaskCard {
        val me = core.myDeviceId()
        val own = ownIds(me)
        val args = {
            JSONObject().put("day", date).put("today", today).put("localToday", today)
                .put("myDeviceId", me ?: undefMark()).put("own", JSONArray(own))
        }
        val places = places()
        val rows = records(ask("dayRows", args()) as? JSONArray).mapNotNull { r ->
            val item = r.optJSONObject("item") ?: return@mapNotNull null
            val raw = (item.member("groupId") as? String)?.takeIf { it.isNotEmpty() }
            val gid = raw?.let(day::currentGroupId)
            if (gid != null && !shown(places?.optJSONObject("groups")?.optJSONObject(gid)?.member("stage"), r.optBoolean("takesPart"))) return@mapNotNull null
            Row(item, gid, r)
        }
        val (visible, held) = rows.partition { it.of.optBoolean("visible") }
        val (finished, active) = visible.partition { it.of.optBoolean("finished") }
        val facts = { row: Row -> ask("cardFacts", args().put("item", row.item).put("now", now)) as? JSONObject ?: JSONObject() }

        // The web's order: „Eigene Aufgaben" always stands, then each group as its first task comes — held-back and finished ones name it too.
        val bySection = LinkedHashMap<String, MutableList<TaskCardRow>>()
        bySection[OWN] = ArrayList()
        for (row in rows) row.group?.let { bySection.getOrPut(it) { ArrayList() } }
        val blocks = lazy { day.timeBlocks() }
        for (row in active) bySection.getValue(row.group ?: OWN).add(cardRow(row.item, facts(row), own, blocks))

        val events = lazy { core.askDay("events", "load") as? JSONArray ?: JSONArray() }
        return DayTaskCard(
            sections = bySection.filter { (k, list) -> k == OWN || list.isNotEmpty() }
                .map { (k, list) -> TaskSection(if (k == OWN) null else day.cards.groupName(k), list) },
            blocked = held.map { blocked(it.item, events.value, date, today) },
            finished = finished.map { finishedRow(it.item, facts(it)) },
            open = visible.count { it.of.optString("status") != "done" && !truthy(it.item.member("cancelledAt")) },
            total = visible.size,
            atOnce = (places?.member("alltagAtOnce") as? Number)?.toInt()?.takeIf { it in AT_ONCE } ?: AT_ONCE_DEFAULT,
        )
    }

    /** A held-back task with what it waits for on [date]. */
    internal fun blocked(item: JSONObject, events: JSONArray, date: String, today: String): BlockedTask {
        val q = JSONObject().put("task", item).put("events", events).put("today", date).put("localToday", today)
        return BlockedTask(item.optString("id"), title(item), records(ask("waitingOn", q) as? JSONArray).mapNotNull { w -> waitOf(w) }, opens(item))
    }

    private class Row(val item: JSONObject, val group: String?, val of: JSONObject)

    private fun cardRow(item: JSONObject, f: JSONObject, own: Collection<String>, blocks: Lazy<List<JSONObject>>): TaskCardRow {
        val members = records(item.member("invitedMembers") as? JSONArray)
        val (mine, others) = members.partition { it.optString("deviceId") in own }
        val series = f.optBoolean("series")
        val turn = f.member("turn") as? JSONObject
        val acts = acts(f)
        return TaskCardRow(
            id = item.optString("id"),
            title = title(item),
            series = series,
            reminder = truthy(item.member("reminder")),
            people = if (members.isEmpty()) listOf(day.ownName()) else (others + mine).map { memberName(it.optString("deviceId"), members, own) },
            // An occurrence stands on the shown day; only a one-off names its own.
            due = if (series) null else (item.member("dueDate") as? String)?.takeIf { it.isNotEmpty() },
            color = item.member("color") as? String,
            block = blockOf(item, blocks),
            pending = f.optBoolean("pending"),
            isNew = f.optBoolean("isNew"),
            onlySet = f.optBoolean("onlySet"),
            viewOnly = f.optBoolean("viewOnly"),
            turn = turn?.let { TaskTurn(memberName(it.optString("up"), members, own), memberName(it.optString("next"), members, own)) },
            missed = if (f.optBoolean("late")) item.member("dueTime") as? String else null,
            count = f.optInt("count"),
            subs = records(f.optJSONArray("subs")).map { sub ->
                val shared = records(sub.member("invitedMembers") as? JSONArray).isNotEmpty()
                SubTask(sub.optString("id"), title(sub), acts && !shared && sub.member("viewer") != true, opens(sub))
            },
            subsDone = f.optInt("subsDone"),
            acts = acts,
            opens = opens(item),
            photos = photosOn(item).map { it.id },
        )
    }

    private fun photosOn(task: JSONObject?): List<TaskPhoto> = records(task?.member("photos") as? JSONArray).mapNotNull { p ->
        (p.member("attachmentId") as? String)?.takeIf { it.isNotEmpty() }?.let { TaskPhoto(it, p.member("mime") as? String ?: "") }
    }

    private fun finishedRow(item: JSONObject, f: JSONObject): FinishedTask {
        val by = f.member("calledOffBy") as? JSONObject
        return FinishedTask(
            id = item.optString("id"),
            title = title(item),
            at = (f.member("stamp") as? String)?.let { stampMs(it) },
            calledOff = truthy(item.member("cancelledAt")),
            by = by?.let { names.peerLabel(it.optString("id"), unknownName, it.member("name") as? String) },
            reopens = !f.optBoolean("shared") && !f.optBoolean("viewOnly"),
        )
    }

    private fun waitOf(p: JSONObject): TaskWait? {
        val source = title(p)
        return when (p.optString("k")) {
            "event" -> TaskWait.Event(source, p.member("date") as? String ?: "")
            "days" -> TaskWait.Days(source, p.optInt("count"))
            "times" -> TaskWait.Times(source, p.optInt("count"))
            "task" -> TaskWait.Task(source)
            else -> null
        }
    }

    /** The task's time block; none when the block is gone or somebody else's. */
    internal fun blockOf(item: JSONObject, blocks: Lazy<List<JSONObject>>): TaskBlock? =
        (item.member("timeBlockId") as? String)?.let { id -> blocks.value.firstOrNull { it.optString("id") == id } }?.let { b -> blockOf(b) }

    /** The block's type names its icon (card 5 `blocks` `type`); a block without one reads as the web's `effectiveBlockType`. */
    private fun blockOf(block: JSONObject): TaskBlock {
        val type = block.member("blockType") as? String ?: if (truthy(block.member("isInterruptible"))) "work" else "fixed_meeting"
        val def = core.askDay("blocks", "type", JSONObject().put("id", type)) as? JSONObject
        return TaskBlock(block.optString("name"), block.member("color") as? String, def?.member("icon") as? String)
    }

    /** A member by the shared label (never the raw id); any device of mine by my own name. */
    private fun memberName(id: String, members: List<JSONObject>, own: Collection<String>): String =
        memberName(id, members.firstOrNull { it.optString("deviceId") == id }?.member("name") as? String, own)

    /** The same with the name the member's device sent along ([wire]). */
    internal fun memberName(id: String, wire: String?, own: Collection<String>): String =
        if (id in own) day.ownName() else names.peerLabel(id, unknownName, wire)

    /** A group's task stands by the person's stage for it (card 11 `alltagShown`); without one it does not (4698). */
    private fun shown(stage: Any?, takesPart: Boolean): Boolean {
        val q = JSONObject().put("q", "alltagShown").put("grouped", true).put("attending", takesPart).put("viewOnly", false)
            .put("stage", stage as? String ?: "none")
        return core.ask(CARD_CIRCLE, "round", q) == true
    }

    private fun places(): JSONObject? = core.local(TASK_PLACES)?.let { runCatching { JSONObject(it) }.getOrNull() }

    /** `ownDeviceIds`: this device and the person's linked ones (native has no further profiles). */
    internal fun ownIds(me: String?): Set<String> {
        val linked = names.fact("ownDevices", "") as? JSONArray
        return LinkedHashSet<String>().apply {
            me?.let(::add)
            for (i in 0 until (linked?.length() ?: 0)) (linked?.opt(i) as? String)?.takeIf { it.isNotEmpty() }?.let(::add)
        }
    }

    /** The buttons stand: the task is the person's to act on, and its state has nobody else to reach (4477rb). */
    internal fun acts(facts: JSONObject): Boolean = facts.optBoolean("acts") && !facts.optBoolean("shared")

    /** A tap opens its page: the task is the person's alone — an edit of a shared one has to travel (4477rb). */
    internal fun opens(item: JSONObject): Boolean = item.member("viewer") != true &&
        (item.member("invitedBy") as? String).isNullOrEmpty() &&
        SHARED_WITH.all { ((item.member(it) as? JSONArray)?.length() ?: 0) == 0 }

    /** What the page opens with: [id] = a stored task (an occurrence opens its series), null = a new one; null when it is gone or not the person's alone. */
    fun editing(id: String?): TaskEditing? {
        val me = core.myDeviceId()
        val own = JSONArray(ownIds(me))
        val said = ask("editing", JSONObject().put("id", id ?: undefMark()).put("myDeviceId", me ?: undefMark()).put("own", own)) as? JSONObject
            ?: return null
        if (said.optBoolean("locked") || said.optBoolean("shared")) return null
        val task = said.member("task") as? JSONObject
        val sw = ask("switches", JSONObject().put("task", task ?: undefMark()).put("today", DayView.today())) as? JSONObject ?: return null
        val switches = TaskSwitches.of(sw)
        val today = DayView.today()
        // Without appointments handed in the core reads the stored ones.
        val waits = ask("waitRows", JSONObject().put("task", task ?: undefMark())) as? JSONArray
        val choices = ask("waitChoices", JSONObject().put("id", task?.optString("id") ?: undefMark()).put("own", own).put("today", today).put("localToday", today)) as? JSONArray
        val byName = java.text.Collator.getInstance(java.util.Locale.getDefault())
        val lists = records(ask("lists", JSONObject()) as? JSONArray)
        // An entry of a shared list goes to its members, which has to travel (4477rb); the one it already lies in stays named.
        val mine = lists.filter { opens(it) }
        return TaskEditing(
            task = task,
            reminders = records(said.optJSONArray("rows")).map(::reminderRow),
            switches = switches,
            raised = (sw.member("raised") as? Number)?.toInt(),
            waits = records(waits).map(TaskWaitRow::of),
            choices = records(choices).map(TaskWaitRow::of)
                .sortedWith(compareBy<TaskWaitRow> { it.event }.thenBy { it.date.orEmpty() }.thenBy(byName) { it.title.orEmpty() }),
            blocks = day.timeBlocks().map { it.optString("id") to "${it.optString("name")} · ${it.optString("startTime")}–${it.optString("endTime")}" },
            lists = lists.filter { it in mine || it.optString("id") == switches.listId }.map { it.optString("id") to title(it) },
            ownLists = mine.map { it.optString("id") to title(it) },
            listNames = lists.associate { it.optString("id") to title(it) },
            holdsSubs = said.optBoolean("holdsSubs"),
            photos = photosOn(task),
        )
    }

    /** The sub-tasks of the stored task [id], the oldest first. */
    fun subs(id: String): List<TaskSubLine> {
        val me = core.myDeviceId()
        val said = ask("editing", JSONObject().put("id", id).put("myDeviceId", me ?: undefMark()).put("own", JSONArray(ownIds(me)))) as? JSONObject
        return records(said?.optJSONArray("subs")).map { TaskSubLine(it.optString("id"), title(it), it.member("status") == "done", opens(it)) }
    }

    /** „+ Sub-Aufgabe": stands at once, before the page is saved. */
    fun addSub(parent: String, title: String) { withId("add", JSONObject().put("input", JSONObject().put("title", title).put("parentTaskId", parent))) }

    /** The row „Erinnerung hinzufügen" adds. */
    fun newReminder(): TaskReminderRow = reminderRow(ask("reminderRow", JSONObject()) as? JSONObject ?: JSONObject())

    private fun reminderRow(r: JSONObject) = TaskReminderRow(
        r.member("choice") as? String ?: "due", r.optInt("minutes"), r.optInt("customN", 1), r.member("customUnit") as? String ?: "days", r.member("date") as? String ?: "",
    )

    /**
     * What the page hands back: [fields] onto the task [id], or a new one
     * (null). A field not named stays as stored, one marked `undefined` goes
     * (core `task_editor.rs`). What the [switches] save is the core's too;
     * [repeats] = the task has a repetition. The tasks to be made before it
     * ([depends]) come first, then it waits for them. Its [pictures] go onto
     * it as references; of these, the ones it had and the ones [picked] on the
     * page, those no task carries afterwards are deleted.
     */
    fun save(
        id: String?, fields: JSONObject, reminders: List<TaskReminderRow>, switches: TaskSwitches, repeats: Boolean, depends: TaskDepends,
        pictures: List<TaskPhoto>, picked: List<String>,
    ) {
        val had = id?.let(photos::of).orEmpty()
        val rows = reminders.map {
            JSONObject().put("choice", it.choice).put("minutes", it.minutes).put("customN", it.n).put("customUnit", it.unit).put("date", it.date)
        }
        val patch = JSONObject(fields.toString()).put("reminderRows", JSONArray(rows))
        val hasDue = !(fields.member("dueDate") as? String).isNullOrEmpty()
        val switched = ask("switchFields", JSONObject().put("switches", switches.copy(timeBlockOn = depends.on && switches.timeBlockOn).json()).put("hasDue", hasDue).put("repeats", repeats)) as? JSONObject ?: return
        for (k in switched.keys()) patch.put(k, switched.get(k))
        val rowsOn = if (depends.on && depends.waitsOn) depends.rows else emptyList()
        val made = (if (depends.on && depends.beforeOn) depends.drafts else emptyList()).mapNotNull { d ->
            val first = JSONObject().put("title", d.title).apply { if (d.listId.isNotEmpty()) put("listId", d.listId) }
            (withId("make", JSONObject().put("patch", first))?.member("id") as? String)?.let(TaskWaitRow::once)
        }
        val waits = ask("waitDeps", JSONObject().put("rows", JSONArray((rowsOn + made).map { it.json() }))) as? JSONArray
        patch.put("photos", if (pictures.isEmpty()) undefMark() else JSONArray(pictures.map { JSONObject().put("attachmentId", it.id).put("mime", it.mime) }))
        patch.put("dependsOn", waits?.takeIf { it.length() > 0 } ?: undefMark())
        if (id == null) {
            withId("make", JSONObject().put("patch", patch))
        } else {
            val me = core.myDeviceId()
            act("change", JSONObject().put("id", id).put("patch", patch).put("myDeviceId", me ?: undefMark()).put("own", JSONArray(ownIds(me))))
        }
        photos.sweep(had + picked)
    }

    /** A new task: the core asks for its id first, then makes it; the task as stored. */
    internal fun withId(q: String, args: JSONObject): JSONObject? {
        val first = act(q, args) as? JSONObject
        return if (first?.optBoolean("needId") == true) act(q, args.put("newId", java.util.UUID.randomUUID().toString())) as? JSONObject else first
    }

    /** „Löschen": the task with its sub-tasks and their pictures, a series as a whole ([id] = the stored task's); [picked] = what its page took meanwhile. */
    fun remove(id: String, picked: List<String>) {
        val had = photos.of(id)
        act("remove", JSONObject().put("id", id))
        photos.sweep(had + picked)
    }

    /** The tick of a card, a sub-task or an entry: done, or open again. */
    fun tick(id: String) { act("tick", JSONObject().put("id", id)) }

    /** One more on a counted habit. */
    fun more(id: String) { act("done", JSONObject().put("id", id)) }

    /** One less. */
    fun less(id: String) { act("unmark", JSONObject().put("id", id)) }

    /** „Absagen": out of the day, not counted as done. */
    fun callOff(id: String) { act("cancel", JSONObject().put("id", id)) }

    /** „Wieder öffnen" and „Rückgängig". */
    fun reopen(id: String) { act("reopen", JSONObject().put("id", id)) }

    /** „Verschieben" from the shown day [from]. */
    fun putOff(id: String, from: String, to: PutOff) {
        val until = (ask("putOffDays", JSONObject().put("day", from)) as? JSONObject)?.member(to.key) as? String ?: return
        val me = core.myDeviceId()
        act("putOff", JSONObject().put("id", id).put("until", until).put("myDeviceId", me ?: undefMark()).put("own", JSONArray(ownIds(me))))
    }

    /** One action of the tasks part with what it names beside the change; nothing is written while the core still asks. */
    internal fun act(q: String, args: JSONObject): Any? {
        val today = DayView.today()
        val done = answered(args.put("today", today).put("localToday", today)) { core.actDay("tasks", q, it) }
        replay(records(done?.optJSONArray("fx")))
        return done?.member("ret")
    }

    /** `replayTaskEffects`: `saved` is the store's own change event; the rest that can come here waits for cover 4480. */
    private fun replay(effects: List<JSONObject>) {
        for (e in effects) {
            when (e.optString("e")) {
                "upsert" -> e.optJSONObject("task")?.let { noteChanged(POT_TASK, it) }
                "remove" -> (e.member("id") as? String)?.let { noteRemoved(POT_TASK, it) }
                "listUpsert" -> e.optJSONObject("list")?.let { noteChanged(POT_LIST, it) }
                "listRemove" -> (e.member("id") as? String)?.let { noteRemoved(POT_LIST, it) }
            }
        }
    }

    /** `broadcastTaskUpsert`, `broadcastListUpsert`: the change in the account's history (card 2 `sync` `upsert`), as the own devices get it. */
    private fun noteChanged(pot: String, record: JSONObject) {
        val note = JSONObject().put("op", "upsert").put("pot", pot).put("id", record.optString("id"))
            .put("stamp", record.member("updatedAt") as? String ?: "").put("hidden", false).put("vol", false).put("origin", deviceName()).put("resend", false)
        core.act(CARD_ACCOUNT, JSONObject().put("sync", note).toString())
    }

    private fun deviceName(): String = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "deviceName")).orNull() as? String ?: ""

    /** `broadcastTaskRemove`, `broadcastListRemove`: the deletion in the account's history, so no device brings it back. */
    private fun noteRemoved(pot: String, id: String) {
        val note = JSONObject().put("op", "remove").put("pot", pot).put("ids", JSONArray().put(id)).put("many", false)
            .put("origin", deviceName()).put("at", System.currentTimeMillis()).put("hidden", JSONArray().put(false))
        core.act(CARD_ACCOUNT, JSONObject().put("sync", note).toString())
    }

    /** One question of the tasks part. */
    internal fun ask(q: String, args: JSONObject): Any? = answered(args) { core.askDay("tasks", q, it) }?.member("ret")

    /** One [call], the platform's clock answered until the core stops asking (`tasksCall`). */
    private fun answered(args: JSONObject, call: (JSONObject) -> Any?): JSONObject? {
        val clock = JSONObject().put("walls", JSONObject()).put("days", JSONObject()).put("parses", JSONObject()).put("provens", JSONObject())
        repeat(MAX_ROUNDS) {
            val done = call(args.put("clock", clock)) as? JSONObject ?: return null
            val need = done.optJSONArray("need") ?: return done
            for (n in records(need)) {
                val t = n.member("t") as? String ?: continue
                when (n.optString("k")) {
                    "day" -> clock.getJSONObject("days").put(t, DayView.localDay(t) ?: JSONObject.NULL)
                    "wall" -> clock.getJSONObject("walls").put(t, stampMs(t) ?: JSONObject.NULL)
                    "parse" -> clock.getJSONObject("parses").put(t, stampMs(t) ?: JSONObject.NULL)
                }
            }
        }
        return null
    }

    internal fun title(o: JSONObject): String = o.member("title") as? String ?: ""

    internal fun records(a: JSONArray?): List<JSONObject> = (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) }

    internal fun truthy(v: Any?): Boolean = v != null && v != false && v != "" && v != 0

    companion object {
        private const val OWN = ""
        /** `POT_TASK` (`tasks-sync.ts`). */
        private const val POT_TASK = "task"
        /** `POT_TASK_LIST`. */
        private const val POT_LIST = "task_list"
        /** Who else a task goes to: its members and, in a group, who may see it. */
        private val SHARED_WITH = listOf("invitedMembers", "viewers")
        private const val TASK_PLACES = "aregoland_task_places"
        private const val MAX_ROUNDS = 10
        /** „Aufgaben auf einmal": the choices and the default (`TASKS_AT_ONCE`). */
        private val AT_ONCE = 2..5
        private const val AT_ONCE_DEFAULT = 3

        /** This device's wall clock as `YYYY-MM-DDTHH:MM`. */
        fun localNow(): String = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm", java.util.Locale.ROOT).format(java.util.Date())

        /** `Date.parse` of a stamp in the shapes the app stores ([DayView.localDay] reads the same); null where it does not read. */
        internal fun stampMs(t: String): Long? = DayView.parseStamp(t)?.time
    }
}
