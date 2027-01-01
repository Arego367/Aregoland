package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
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
 * What a person does to a task — tick, put off, call off, open again — goes
 * through [TaskAnswers], on a shared one to its people too (4477uq). Counting
 * is one action of the same part each (4477qy), and so are the pages
 * „Neue Aufgabe" and „Aufgabe bearbeiten" ([editing], [save], [remove],
 * 4477qz), a task for others included (4477sw); what the core names beside
 * it is done by [TaskStore]: the change is noted for the own devices. The
 * task's pictures: [photos] (4477sr). A group's task has its members, the
 * turns and who else sees it (4477vv); somebody else's opens to look at
 * (4477vw), „Löschen" there leaves it. Where the creator confirms, the tick asks
 * for the report ([reporting], [report], 4477rc); as its creator the person
 * checks it ([checking], [decide], 4477wx). Not yet here: the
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
 * [people] = who else gets it, by id with the name shown, [withMe] = I do it
 * too (5.66), [approval] = I confirm its done (5.60). [group] = the Kreis
 * group it was made in, [turns] = the order it goes round in (5267x).
 * [locked] = somebody else's content (163b), [viewOnly] = I only look at it.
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
    val people: Map<String, String>,
    val withMe: Boolean,
    val approval: Boolean,
    val group: String?,
    val turns: List<String>,
    /** „Eine Person reicht" (6659l). */
    val oneEnough: Boolean,
    val locked: Boolean,
    val viewOnly: Boolean,
)

/** „Abwechselnd erledigen": [offered] from two [people] on; it goes round in [order], [first] starts. */
data class TaskTurns(val offered: Boolean, val first: String, val people: List<String>, val order: List<String>)

/**
 * Who a task is for, as its page says: [ids] without me, [names] = the name
 * each row goes by on the wire, [withMe] and [approval] as at [TaskEditing].
 * [viewers] = who else of its group sees it, null = it has no group.
 */
data class TaskFor(val ids: List<String>, val names: Map<String, String?>, val withMe: Boolean, val approval: Boolean, val viewers: List<String>?)

/** The days „Verschieben" offers; [key] as the core names them. */
enum class PutOff(internal val key: String) { TOMORROW("tomorrow"), WEEKEND("weekend"), NEXT_WEEK("nextWeek") }

/** A task or list whose creator deleted it or took this person out ([removed]); [id] = the stored one. It stands until „Behalten“ or „Löschen“. */
data class Withdrawn(val id: String, val removed: Boolean)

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
    val withdrawn: Withdrawn?,
    /** Of my own shared task: how far what was sent for it is; null = nothing was. */
    val sending: TaskSending?,
    /** The reports the person has to check as its creator. */
    val reports: List<ReportedDone>,
    /** Who else of the group did it, the first one first: „… hat erledigt" (6659l). */
    val doneBy: List<String>,
)

/** A heading with its cards; [group] = the group's name, null = „Eigene Aufgaben", empty = a group nothing names. */
data class TaskSection(val group: String?, val rows: List<TaskCardRow>)

/** A done to report (5.60): the task's [title] and who confirms it, null = its creator is not on it. */
data class TaskReport(val title: String, val creator: String?)

/** A done [name] reported on my task, waiting for my word (5.60); [member] = whose. */
data class ReportedDone(val member: String, val name: String)

/** The report to check: the task's [title], who reported and when (ms), the id of the [photo] given as proof. */
data class ReportCheck(val title: String, val name: String, val at: Long?, val photo: String?)
/** What a held-back task still waits for (`waitingOn`). */
sealed interface TaskWait {
    data class Event(val title: String, val date: String) : TaskWait
    data class Days(val title: String, val count: Int) : TaskWait
    data class Times(val title: String, val count: Int) : TaskWait
    data class Task(val title: String) : TaskWait
}

data class BlockedTask(val id: String, val title: String, val waits: List<TaskWait>, val opens: Boolean)

/** A finished task: when (ms, null = no stamp), whether it was called off, by whom when it was somebody else, whether „Wieder öffnen" stands, and who else did it ([TaskCardRow.doneBy]). */
data class FinishedTask(val id: String, val title: String, val at: Long?, val calledOff: Boolean, val by: String?, val reopens: Boolean, val doneBy: List<String>)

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
    private val send: TaskSend?,
) {
    internal val answers = TaskAnswers(core, send)
    private val store = answers.store

    /** What is on its way of the person's own shared tasks and lists (4477vi). */
    val signs = TaskSigns(core, answers, send)

    /** The tasks' pictures on this device. */
    val photos = TaskPhotos(core, store)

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
        val facts = { item: JSONObject -> ask("cardFacts", args().put("item", item).put("now", now)) as? JSONObject ?: JSONObject() }

        // The web's order: „Eigene Aufgaben" always stands, then each group as its first task comes — held-back and finished ones name it too.
        val bySection = LinkedHashMap<String, MutableList<TaskCardRow>>()
        bySection[OWN] = ArrayList()
        for (row in rows) row.group?.let { bySection.getOrPut(it) { ArrayList() } }
        val blocks = lazy { day.timeBlocks() }
        val said = active.map { facts(it.item) }
        val sent = signs.states(said.mapNotNull(signs::ofFacts).distinct())
        active.forEachIndexed { i, row -> bySection.getValue(row.group ?: OWN).add(cardRow(row.item, said[i], sent, facts, own, blocks)) }

        val events = lazy { core.askDay("events", "load") as? JSONArray ?: JSONArray() }
        return DayTaskCard(
            sections = bySection.filter { (k, list) -> k == OWN || list.isNotEmpty() }
                .map { (k, list) -> TaskSection(if (k == OWN) null else day.cards.groupName(k), list) },
            blocked = held.map { blocked(it.item, events.value, date, today) },
            finished = finished.map { finishedRow(it.item, facts(it.item), own) },
            open = visible.count { it.of.optString("status") != "done" && !truthy(it.item.member("cancelledAt")) },
            total = visible.size,
            atOnce = DayTaskSettings.atOnce(core)?.value ?: AT_ONCE_DEFAULT,
        )
    }

    /** A held-back task with what it waits for on [date]. */
    internal fun blocked(item: JSONObject, events: JSONArray, date: String, today: String): BlockedTask {
        val q = JSONObject().put("task", item).put("events", events).put("today", date).put("localToday", today)
        return BlockedTask(item.optString("id"), title(item), records(ask("waitingOn", q) as? JSONArray).mapNotNull { w -> waitOf(w) }, opens(item))
    }

    private class Row(val item: JSONObject, val group: String?, val of: JSONObject)

    /** The card of [item] with its facts [f]; [facts] asks those of a sub-task. */
    private fun cardRow(
        item: JSONObject, f: JSONObject, sent: Map<Shared, TaskSending>, facts: (JSONObject) -> JSONObject, own: Collection<String>, blocks: Lazy<List<JSONObject>>,
    ): TaskCardRow {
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
                SubTask(sub.optString("id"), title(sub), acts && acts(facts(sub)), opens(sub))
            },
            subsDone = f.optInt("subsDone"),
            acts = acts,
            opens = opens(item),
            photos = photosOn(item).map { it.id },
            withdrawn = withdrawn(f),
            sending = signs.ofFacts(f)?.let { sent[it] },
            reports = reports(f, own),
            doneBy = doneBy(f, own),
        )
    }

    /** Who reported a done that waits for the person, by the core's facts [f]. */
    internal fun reports(f: JSONObject, own: Collection<String>): List<ReportedDone> =
        records(f.optJSONArray("reports")).map { r -> ReportedDone(r.optString("id"), memberName(r.optString("id"), r.member("name") as? String, own)) }

    private fun doneBy(f: JSONObject, own: Collection<String>): List<String> =
        records(f.optJSONArray("doneBy")).map { m -> memberName(m.optString("id"), m.member("name") as? String, own) }

    private fun photosOn(task: JSONObject?): List<TaskPhoto> = records(task?.member("photos") as? JSONArray).mapNotNull { p ->
        (p.member("attachmentId") as? String)?.takeIf { it.isNotEmpty() }?.let { TaskPhoto(it, p.member("mime") as? String ?: "") }
    }

    private fun finishedRow(item: JSONObject, f: JSONObject, own: Collection<String>): FinishedTask {
        val by = f.member("calledOffBy") as? JSONObject
        val calledOff = truthy(item.member("cancelledAt"))
        return FinishedTask(
            id = item.optString("id"),
            title = title(item),
            at = (f.member("stamp") as? String)?.let { stampMs(it) },
            calledOff = calledOff,
            by = by?.let { names.peerLabel(it.optString("id"), unknownName, it.member("name") as? String) },
            // Of a shared one a call-off is everybody's to lift, a done only my own — or anybody's where one person is enough (6659l).
            reopens = !f.optBoolean("viewOnly") && (calledOff || !f.optBoolean("shared") || f.optBoolean("oneEnough") || (acts(f) && !f.optBoolean("byApproval"))),
            doneBy = if (calledOff) emptyList() else doneBy(f, own),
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

    /** The stages of groups and houses in Alltag, as stored on this device. */
    internal fun places(): JSONObject? = core.local(TASK_PLACES)?.let { runCatching { JSONObject(it) }.getOrNull() }

    internal fun ownIds(me: String?): Set<String> = store.ownIds(me)

    /** The buttons stand: the task is the person's to act on. */
    internal fun acts(facts: JSONObject): Boolean = facts.optBoolean("acts")

    /** What the core's facts say of a withdrawn task. */
    internal fun withdrawn(facts: JSONObject): Withdrawn? =
        (facts.member("withdrawn") as? JSONObject)?.let { Withdrawn(it.optString("id"), it.member("origin") == "removed") }

    /** A tap opens its page, somebody else's to look at; not one withdrawn and not decided yet (its card asks). */
    internal fun opens(item: JSONObject): Boolean = item.member("revoked") !is JSONObject

    /** Whether „Für alle in der Gruppe sichtbar" opens on; [left] = the group's people who do not get the [task]. */
    fun visibleStart(task: JSONObject?, left: List<String>): Boolean =
        ask("visibleStart", JSONObject().put("task", task ?: undefMark()).put("left", JSONArray(left))) == true

    /** Who takes turns among [people] (without me) and me, when I do it too; [first] = who was chosen to start. */
    fun turns(people: List<String>, withMe: Boolean, first: String): TaskTurns {
        val q = JSONObject().put("myDeviceId", core.myDeviceId() ?: undefMark()).put("includeSelf", withMe).put("people", JSONArray(people)).put("first", first)
        val said = ask("turnsFor", q) as? JSONObject ?: JSONObject()
        return TaskTurns(said.optBoolean("offered"), said.member("first") as? String ?: "", ids(said.optJSONArray("people")), ids(said.optJSONArray("order")))
    }

    private fun ids(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { a?.opt(it) as? String }

    /** What the page opens with: [id] = a stored task (an occurrence opens its series), null = a new one; null when it is gone or withdrawn ([opens]). */
    fun editing(id: String?, among: JSONArray? = null): TaskEditing? {
        val me = core.myDeviceId()
        val mineIds = ownIds(me)
        val own = JSONArray(mineIds)
        val said = ask("editing", JSONObject().put("id", id ?: undefMark()).put("myDeviceId", me ?: undefMark()).put("own", own).within(among)) as? JSONObject
            ?: return null
        val task = said.member("task") as? JSONObject
        if (task != null && !opens(task)) return null
        val (mine, others) = records(task?.member("invitedMembers") as? JSONArray).partition { it.optString("deviceId") in mineIds }
        val sw = ask("switches", JSONObject().put("task", task ?: undefMark()).put("today", DayView.today())) as? JSONObject ?: return null
        val switches = TaskSwitches.of(sw)
        val today = DayView.today()
        // A house's task waits for one of the house or of my own.
        val sources = among?.let { JSONArray((records(it) + records(ask("load", JSONObject()) as? JSONArray))) }
        // Without appointments handed in the core reads the stored ones.
        val waits = ask("waitRows", JSONObject().put("task", task ?: undefMark()).within(sources)) as? JSONArray
        val choices = ask("waitChoices", JSONObject().put("id", task?.optString("id") ?: undefMark()).put("own", own).put("today", today).put("localToday", today).within(sources)) as? JSONArray
        val byName = java.text.Collator.getInstance(java.util.Locale.getDefault())
        val lists = records(ask("lists", JSONObject()) as? JSONArray)
        // Not one only looked at or withdrawn: its people are not mine to reach; the one it already lies in stays named.
        val open = lists.filter { it.member("viewer") != true && it.member("revoked") !is JSONObject }
        return TaskEditing(
            task = task,
            reminders = records(said.optJSONArray("rows")).map(::reminderRow),
            switches = switches,
            raised = (sw.member("raised") as? Number)?.toInt(),
            waits = records(waits).map(TaskWaitRow::of),
            choices = records(choices).map(TaskWaitRow::of)
                .sortedWith(compareBy<TaskWaitRow> { it.event }.thenBy { it.date.orEmpty() }.thenBy(byName) { it.title.orEmpty() }),
            blocks = day.timeBlocks().map { it.optString("id") to "${it.optString("name")} · ${it.optString("startTime")}–${it.optString("endTime")}" },
            lists = lists.filter { it in open || it.optString("id") == switches.listId }.map { it.optString("id") to title(it) },
            ownLists = open.map { it.optString("id") to title(it) },
            listNames = lists.associate { it.optString("id") to title(it) },
            holdsSubs = said.optBoolean("holdsSubs"),
            photos = photosOn(task),
            people = others.associate { m -> m.optString("deviceId").let { it to memberName(it, m.member("name") as? String, mineIds) } },
            withMe = others.isEmpty() || mine.isNotEmpty(),
            approval = task?.member("requiresApproval") == true,
            group = (task?.member("groupId") as? String)?.takeIf { it.isNotEmpty() },
            turns = ids((task?.member("turns") as? JSONObject)?.optJSONArray("order")),
            oneEnough = task?.member("oneEnough") == true,
            locked = said.optBoolean("locked"),
            viewOnly = task?.member("viewer") == true,
        )
    }

    /** The sub-tasks of the stored task [id], the oldest first. */
    fun subs(id: String, among: JSONArray? = null): List<TaskSubLine> {
        val me = core.myDeviceId()
        val own = ownIds(me)
        val said = ask("editing", JSONObject().put("id", id).put("myDeviceId", me ?: undefMark()).put("own", JSONArray(own)).within(among)) as? JSONObject
        return records(said?.optJSONArray("subs")).map { TaskSubLine(it.optString("id"), title(it), it.member("status") == "done", opens(it)) }
    }

    /** [among] = the tasks the id is looked for in (a house's), null = my own. */
    private fun JSONObject.within(among: JSONArray?): JSONObject = apply { among?.let { put("allTasks", it) } }

    /** „+ Sub-Aufgabe": stands at once, before the page is saved. */
    fun addSub(parent: String, title: String): Boolean = withId("add", JSONObject().put("input", JSONObject().put("title", title).put("parentTaskId", parent))) != null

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
     * page, those no task carries afterwards are deleted. [whom] = who it is
     * for; they, the people of its list and who may look at it get it
     * ([TaskAnswers.saveTask]).
     */
    fun save(
        id: String?, fields: JSONObject, reminders: List<TaskReminderRow>, switches: TaskSwitches, repeats: Boolean, depends: TaskDepends,
        pictures: List<TaskPhoto>, picked: List<String>, whom: TaskFor,
    ) {
        val had = id?.let(photos::of).orEmpty()
        val patch = JSONObject(fields.toString()).put("reminderRows", rowsOf(reminders))
        val hasDue = !(fields.member("dueDate") as? String).isNullOrEmpty()
        val switched = ask("switchFields", JSONObject().put("switches", switches.copy(timeBlockOn = depends.on && switches.timeBlockOn).json()).put("hasDue", hasDue).put("repeats", repeats)) as? JSONObject ?: return
        for (k in switched.keys()) patch.put(k, switched.get(k))
        val rowsOn = if (depends.on && depends.waitsOn) depends.rows else emptyList()
        val made = (if (depends.on && depends.beforeOn) depends.drafts else emptyList()).mapNotNull { d ->
            // An entry of a shared list goes to its people; a list gone meanwhile leaves a task of its own.
            val made = d.listId.takeIf { it.isNotEmpty() }?.let { answers.addEntry(it, d.title) }
            (made ?: answers.saveTask(null, JSONObject().put("title", d.title), null, null, null))?.let(TaskWaitRow::once)
        }
        val waits = waitsFor(rowsOn + made)
        patch.put("photos", if (pictures.isEmpty()) undefMark() else JSONArray(pictures.map { JSONObject().put("attachmentId", it.id).put("mime", it.mime) }))
        patch.put("dependsOn", waits?.takeIf { it.length() > 0 } ?: undefMark())
        patch.put("requiresApproval", if (whom.approval && whom.ids.isNotEmpty()) true else undefMark())
        // With nobody picked its list alone says whether I do it too.
        answers.saveTask(id, patch, whom.ids.map { it to day.inviteeName(it, whom.names[it]) }, whom.withMe.takeIf { whom.ids.isNotEmpty() }, whom.viewers)
        photos.sweep(had + picked)
    }

    /** The rows of „Wartet auf …" as they are stored. */
    internal fun waitsFor(rows: List<TaskWaitRow>): JSONArray? = ask("waitDeps", JSONObject().put("rows", JSONArray(rows.map { it.json() }))) as? JSONArray

    /** The reminder rows as the core reads them. */
    internal fun rowsOf(reminders: List<TaskReminderRow>): JSONArray = JSONArray(
        reminders.map { JSONObject().put("choice", it.choice).put("minutes", it.minutes).put("customN", it.n).put("customUnit", it.unit).put("date", it.date) },
    )

    /** A new task: the core asks for its id first, then makes it; the task as stored. */
    internal fun withId(q: String, args: JSONObject): JSONObject? {
        val first = act(q, args) as? JSONObject
        return if (first?.optBoolean("needId") == true) act(q, args.put("newId", java.util.UUID.randomUUID().toString())) as? JSONObject else first
    }

    /** „Löschen": the task with its sub-tasks and their pictures, a series as a whole ([id] = the stored task's); its people hear of it, somebody else's is left; [picked] = what its page took meanwhile. */
    fun remove(id: String, picked: List<String>) {
        val had = photos.of(id)
        act("remove", JSONObject().put("id", id))
        photos.sweep(had + picked)
    }

    /** „Behalten" at a withdrawn task: it becomes the person's own (817g). */
    fun keepWithdrawn(id: String) { act("keepRevoked", JSONObject().put("taskId", id)) }

    /** „Löschen" there: it goes with its pictures, a late invitation is held off; nobody hears of it. */
    fun deleteWithdrawn(id: String) {
        val had = photos.of(id)
        act("deleteRevoked", JSONObject().put("taskId", id))
        photos.sweep(had)
    }

    /**
     * The tick of a card, a sub-task or an entry: done, or open again, or a
     * waiting report taken back, its photo with it. True = nothing was done,
     * the done has to be reported first ([reporting]).
     */
    fun tick(id: String): Boolean {
        val had = photos.of(id)
        val state = answers.answer("tick", id)
        if (state == "open" && had.isNotEmpty()) photos.sweep(had)
        return state == "report"
    }

    /** What „Erledigung melden" says of [id]; null when the task is gone. */
    fun reporting(id: String): TaskReport? {
        val own = ownIds(core.myDeviceId())
        val task = store.task(id.substringBefore('@')) ?: return null
        val by = task.member("invitedBy") as? String
        val creator = records(task.member("invitedMembers") as? JSONArray).firstOrNull { it.optString("deviceId") == by }
        return TaskReport(title(task), creator?.let { memberName(it.optString("deviceId"), it.member("name") as? String, own) })
    }

    /** Reports the done of [id] to its creator, with the proof [photo]; one that cannot be reported any more leaves nothing behind. */
    fun report(id: String, photo: TaskPhoto?) {
        val had = photos.of(id)
        answers.answer("report", id, photo = photo)
        photos.sweep(had + listOfNotNull(photo?.id))
    }

    /** The report of [member] on [id] as the page „Erledigung prüfen" shows it; null when none waits any more. */
    fun checking(id: String, member: String): ReportCheck? {
        val me = core.myDeviceId()
        val own = ownIds(me)
        val task = store.task(id.substringBefore('@')) ?: return null
        val day = id.substringAfter('@', "").ifEmpty { null }
        val q = JSONObject().put("task", task).put("day", day ?: undefMark()).put("myDeviceId", me ?: undefMark()).put("own", JSONArray(own))
        val r = records(ask("reports", q) as? JSONArray).firstOrNull { it.optString("id") == member } ?: return null
        return ReportCheck(
            title(task), memberName(member, r.member("name") as? String, own), (r.member("at") as? String)?.let { stampMs(it) },
            (r.member("attachmentId") as? String)?.takeIf { it.isNotEmpty() },
        )
    }

    /** „Bestätigen" or „Ablehnen" of that report; a declined one is open again, with [why] as a message in the chat. Its proof goes with it. */
    fun decide(id: String, member: String, approved: Boolean, why: String) {
        val had = photos.of(id)
        val said = checking(id, member) ?: return
        val task = store.task(id.substringBefore('@')) ?: return
        val state = answers.answer(if (approved) "approve" else "reject", id, member = member)
        photos.sweep(had)
        if (state == "rejected" && why.isNotBlank()) answers.tell(member, said.name, why.trim(), task)
    }

    /** One more on a counted habit. */
    fun more(id: String) { act("done", JSONObject().put("id", id)) }

    /** One less. */
    fun less(id: String) { act("unmark", JSONObject().put("id", id)) }

    /** „Absagen": out of the day, not counted as done; a shared one for everybody. */
    fun callOff(id: String) { answers.answer("callOff", id) }

    /** „Wieder öffnen" and „Rückgängig". */
    fun reopen(id: String) { answers.answer("reopen", id) }

    /** „Verschieben" from the shown day [from]. */
    fun putOff(id: String, from: String, to: PutOff) {
        answers.answer("putOff", id, putOffDay(from, to) ?: return)
    }

    /** The day „Verschieben" means, counted from [from]. */
    internal fun putOffDay(from: String, to: PutOff): String? = (ask("putOffDays", JSONObject().put("day", from)) as? JSONObject)?.member(to.key) as? String

    /** One action of the tasks part with what it names beside the change; nothing is written while the core still asks. */
    internal fun act(q: String, args: JSONObject): Any? = store.act(q, args)

    /** One question of the tasks part. */
    internal fun ask(q: String, args: JSONObject): Any? = store.ask(q, args)

    internal fun title(o: JSONObject): String = o.member("title") as? String ?: ""

    internal fun records(a: JSONArray?): List<JSONObject> = (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) }

    internal fun truthy(v: Any?): Boolean = v != null && v != false && v != "" && v != 0

    companion object {
        private const val OWN = ""
        private const val TASK_PLACES = "aregoland_task_places"
        /** Only where the core gives no answer. */
        private const val AT_ONCE_DEFAULT = 3

        /** This device's wall clock as `YYYY-MM-DDTHH:MM`. */
        fun localNow(): String = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm", java.util.Locale.ROOT).format(java.util.Date())

        /** `Date.parse` of a stamp in the shapes the app stores ([DayView.localDay] reads the same); null where it does not read. */
        internal fun stampMs(t: String): Long? = DayView.parseStamp(t)?.time
    }
}
