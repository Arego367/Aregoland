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
 * stand only the names, the group's stage and the sections. Nothing is
 * written.
 */

/** A task's time block: its name, its colour as stored and the key of its type's icon. */
data class TaskBlock(val name: String, val color: String?, val icon: String?)

/** Who is up on the day and who after. */
data class TaskTurn(val up: String, val next: String)

/** One task card. [people] = who does it, the others first; [count] = the taps of a counted habit, 0 = none. */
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
    val subs: List<String>,
    val subsDone: Int,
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

data class BlockedTask(val id: String, val title: String, val waits: List<TaskWait>)

/** A finished task: when (ms, null = no stamp), whether it was called off, and by whom when it was somebody else. */
data class FinishedTask(val id: String, val title: String, val at: Long?, val calledOff: Boolean, val by: String?)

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
        return BlockedTask(item.optString("id"), title(item), records(ask("waitingOn", q) as? JSONArray).mapNotNull { w -> waitOf(w) })
    }

    private class Row(val item: JSONObject, val group: String?, val of: JSONObject)

    private fun cardRow(item: JSONObject, f: JSONObject, own: Collection<String>, blocks: Lazy<List<JSONObject>>): TaskCardRow {
        val members = records(item.member("invitedMembers") as? JSONArray)
        val (mine, others) = members.partition { it.optString("deviceId") in own }
        val series = f.optBoolean("series")
        val turn = f.member("turn") as? JSONObject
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
            subs = records(f.optJSONArray("subs")).map { title(it) },
            subsDone = f.optInt("subsDone"),
        )
    }

    private fun finishedRow(item: JSONObject, f: JSONObject): FinishedTask {
        val by = f.member("calledOffBy") as? JSONObject
        return FinishedTask(
            id = item.optString("id"),
            title = title(item),
            at = (f.member("stamp") as? String)?.let { stampMs(it) },
            calledOff = truthy(item.member("cancelledAt")),
            by = by?.let { names.peerLabel(it.optString("id"), unknownName, it.member("name") as? String) },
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

    /** One question of the tasks part, the platform's clock answered until the core stops asking (`tasksCall`). */
    internal fun ask(q: String, args: JSONObject): Any? {
        val clock = JSONObject().put("walls", JSONObject()).put("days", JSONObject()).put("parses", JSONObject()).put("provens", JSONObject())
        repeat(MAX_ROUNDS) {
            val done = core.askDay("tasks", q, args.put("clock", clock)) as? JSONObject ?: return null
            val need = done.optJSONArray("need") ?: return done.member("ret")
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
