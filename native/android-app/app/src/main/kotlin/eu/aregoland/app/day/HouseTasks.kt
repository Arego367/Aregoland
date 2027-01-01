package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_HOUSE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/*
 * The house tasks „Tag" shows (card 6 6.34b, 6.34d; card 5 5.37; cover
 * 4477rd): each house's by the stage the person set for it, under „Aufgaben"
 * or in an own list, and „Aufgaben für <Kind>". Which stand where is the
 * core's (card 5 `tasks` `houseRows`); whose they are and in which order is
 * card 6's (`loadMyAssignedRoomTasks`, `loadChildrenAssignedRoomTasks`).
 *
 * A read model: what is pressed there goes through the house's own page
 * (`house/HouseTaskPage.kt`), which stores it and sends it to the members.
 */

/** How far a house task is. */
enum class HouseTaskState { OPEN, IN_PROGRESS, DONE, REJECTED }

/** What I may do to a house's task in „Tag" (card 5 `tasks` `house_presses`); [wire] = the core's word. */
enum class HousePress(internal val wire: String) { ACCEPT("accept"), DECLINE("decline"), DONE("done"), REPORT("report"), WITHDRAW("withdraw") }

/** The house a task lies in: its name and colour as stored (null = none); [lightInk] = the lettering it chose for it, null = none. */
data class TaskHouse(val id: String, val name: String, val color: String?, val lightInk: Boolean?)

/** One house task. [due] = its day; [block] = the time block this device put it into; [presses] = its buttons, the main one first. */
data class HouseTaskRow(
    val id: String,
    val title: String,
    val house: TaskHouse,
    val series: Boolean,
    val due: String?,
    val state: HouseTaskState,
    val block: TaskBlock?,
    val presses: List<HousePress>,
) {
    /** One per task of a house: two houses may hold the same id. */
    val key: String get() = "house:${house.id}:$id"
}

/** „Aufgaben für <Kind>": the open house tasks of one linked child. */
data class ChildTasks(val id: String, val name: String, val rows: List<HouseTaskRow>)

/** What „Tag" shows of the houses: [houses] under „Aufgaben", each with its tasks, [inLists] by the list they were put into, [children]. */
data class DayHouseTasks(val houses: List<Pair<TaskHouse, List<HouseTaskRow>>>, val inLists: Map<String, List<HouseTaskRow>>, val children: List<ChildTasks>) {
    val count: Int get() = houses.sumOf { it.second.size }

    companion object { val NONE = DayHouseTasks(emptyList(), emptyMap(), emptyList()) }
}

class HouseTasks internal constructor(private val core: AppCore, private val day: DayView, private val tasks: DayTasks) {
    /** The house tasks on [date]: they stand whatever day they are due; only what one waits for depends on the day. */
    fun read(date: String, today: String = DayView.today()): DayHouseTasks {
        val me = core.myDeviceId() ?: return DayHouseTasks.NONE
        val (houses, inLists) = mine(me, date, today)
        return DayHouseTasks(houses, inLists, children(me))
    }

    private fun mine(me: String, date: String, today: String): Pair<List<Pair<TaskHouse, List<HouseTaskRow>>>, Map<String, List<HouseTaskRow>>> {
        val stages = tasks.places()?.optJSONObject("houses") ?: return emptyList<Pair<TaskHouse, List<HouseTaskRow>>>() to emptyMap()
        val assigned = lazy { tasks.records(day.houseRoles("loadMyAssignedRoomTasks", JSONObject().put("myId", JSONObject.quote(me))) as? JSONArray) }
        val of = LinkedHashMap<String, TaskHouse>()
        val given = HashMap<Pair<String, String>, JSONObject>()
        val own = HashMap<String, JSONObject>()
        val asked = JSONArray()
        for (space in stored()) {
            val id = (space.member("id") as? String)?.takeIf { it.isNotEmpty() } ?: continue
            val stage = stages.optJSONObject(id)?.member("stage") as? String ?: continue
            if (stage == "none") continue
            val mine = if (stage == "mine") assigned.value.filter { it.optJSONObject("space")?.member("id") == id }.mapNotNull { it.optJSONObject("task") } else emptyList()
            val all = if (stage == "mine") emptyList() else tasks.records(day.houseRoles("loadRoomTasks", JSONObject().put("spaceId", JSONObject.quote(id))) as? JSONArray)
            of[id] = house(space)
            (mine + all).forEach { given[id to it.optString("id")] = it }
            own[id] = core.local(OWN_CHOICES + id)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: JSONObject()
            asked.put(JSONObject().put("id", id).put("stage", stage).put("me", myIds(id, me)).put("mine", slim(mine)).put("all", slim(all)).put("own", own[id]))
        }
        if (asked.length() == 0) return emptyList<Pair<TaskHouse, List<HouseTaskRow>>>() to emptyMap()
        val blocks = lazy { day.timeBlocks() }
        val houses = LinkedHashMap<String, MutableList<HouseTaskRow>>()
        val inLists = HashMap<String, MutableList<HouseTaskRow>>()
        val q = JSONObject().put("houses", asked).put("day", date).put("today", today).put("localToday", today)
        for (r in tasks.records(tasks.ask("houseRows", q) as? JSONArray)) {
            val house = of[r.optString("house")] ?: continue
            val task = given[house.id to r.optString("id")] ?: continue
            val list = r.member("listId") as? String
            (if (list != null) inLists.getOrPut(list) { ArrayList() } else houses.getOrPut(house.id) { ArrayList() }).add(row(task, house, tasks.blockOf(r, blocks), pressesOf(r)))
        }
        return houses.map { (id, rows) -> of.getValue(id) to rows } to inLists
    }

    /** The own lists an open house task stands in (this device's choice, 4894u; the web's `heldLists`). */
    fun heldLists(): Set<String> {
        val stages = tasks.places()?.optJSONObject("houses") ?: return emptySet()
        val held = LinkedHashSet<String>()
        for (id in stages.keys()) {
            if ((stages.optJSONObject(id)?.member("stage") as? String ?: "none") == "none") continue
            val own = core.local(OWN_CHOICES + id)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: continue
            for (t in tasks.records(day.houseRoles("loadRoomTasks", JSONObject().put("spaceId", JSONObject.quote(id))) as? JSONArray)) {
                val list = own.optJSONObject(t.optString("id"))?.member("listId") as? String
                if (!list.isNullOrEmpty() && t.member("status") != "done") held += list
            }
        }
        return held
    }

    /** `loadChildrenAssignedRoomTasks`: my linked children's open tasks in the houses we share, each child's by due day. */
    private fun children(me: String): List<ChildTasks> = day.childTaskBundles(me).mapNotNull { (child, items) ->
        val id = (child.member("childId") as? String)?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
        val rows = items.mapNotNull { e ->
            val space = e.optJSONObject("space") ?: return@mapNotNull null
            e.optJSONObject("task")?.let { row(it, house(space), null, emptyList()) }
        }
        if (rows.isEmpty()) return@mapNotNull null
        ChildTasks(id, day.childNameOf(id), rows)
    }

    /** Every id of mine in the house [id] (`houseMyIds`): I may have joined with another device. */
    private fun myIds(id: String, me: String): JSONArray =
        (day.houseRoles("roomTaskMe", JSONObject().put("spaceId", JSONObject.quote(id)).put("me", JSONObject.quote(me))) as? JSONObject)?.optJSONArray("ids") ?: JSONArray()

    private fun pressesOf(row: JSONObject): List<HousePress> {
        val words = row.optJSONArray("presses") ?: return emptyList()
        return (0 until words.length()).mapNotNull { i -> HousePress.entries.firstOrNull { it.wire == words.opt(i) } }
    }

    private fun row(task: JSONObject, house: TaskHouse, block: TaskBlock?, presses: List<HousePress>) = HouseTaskRow(
        id = task.optString("id"),
        title = tasks.title(task),
        house = house,
        series = tasks.truthy(task.member("recurrence")),
        due = (task.member("dueDate") as? String)?.takeIf { it.isNotEmpty() },
        state = when (task.member("status")) {
            "in_progress" -> HouseTaskState.IN_PROGRESS
            "done" -> HouseTaskState.DONE
            "rejected" -> HouseTaskState.REJECTED
            else -> HouseTaskState.OPEN
        },
        block = block,
        presses = presses,
    )

    /** The lettering is the house's look on this device (card 6 `look` `textColor`), for every stage alike. */
    private fun house(space: JSONObject): TaskHouse {
        val id = space.optString("id")
        val ink = (core.ask(CARD_HOUSE, "look", JSONObject().put("q", "textColor").put("id", id)).orNull() as? String)
            ?.let { runCatching { JSONTokener(it).nextValue() }.getOrDefault(it) }
        return TaskHouse(
            id = id,
            name = (space.member("name") as? String)?.takeIf { it.isNotEmpty() } ?: id,
            color = (space.member("color") as? String)?.takeIf { it.isNotEmpty() },
            lightInk = when (ink) { "light" -> true; "dark" -> false; else -> null },
        )
    }

    private fun stored(): List<JSONObject> {
        val text = core.ask(CARD_HOUSE, "store", JSONObject().put("q", "spaces")).orNull() as? String ?: return emptyList()
        return tasks.records(runCatching { JSONTokener(text).nextValue() as? JSONArray }.getOrNull())
    }

    /** What the core needs to place a task and to say what I may do to it. */
    private fun slim(list: List<JSONObject>) = JSONArray().also { out ->
        list.forEach { t ->
            val o = JSONObject().put("id", t.optString("id")).put("status", t.member("status") ?: undefMark())
            for (k in PRESS_FACTS) t.member(k)?.let { o.put(k, it) }
            out.put(o)
        }
    }

    private companion object {
        /** `loadRoomTaskOwn`: list, time block and „Wartet auf …" of a house's tasks, this device's alone. */
        const val OWN_CHOICES = "aregoland_room_task_own_"

        val PRESS_FACTS = listOf("assignedTo", "createdBy", "requiresApproval", "reportedAt", "proofRequired")
    }
}
