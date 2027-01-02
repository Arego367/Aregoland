package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_COOKING
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.app.live.SyncPot
import eu.aregoland.app.live.ValuePot
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The calendar between the person's own devices (card 2 2.7.12; cover 4476,
 * part 4476bz) — the rows of the web's `calendar-sync.ts` `initCalendarSync`
 * and the colour row of `settings-sync.ts`. Who wins, what a deletion note
 * holds off and where it is written are the core's (card 5 part `sync`).
 * An open page reads again by itself: it listens to the store.
 *
 * The web also plans its reminders anew here; the phone plans none yet.
 */
internal fun calendarPots(core: AppCore): List<SyncPot> = listOf(
    CalendarPot(core, POT_EVENT, "id", "aregoland_calendar_events"),
    CalendarPot(core, DayBlocks.POT, "id", "aregoland_calendar_time_blocks"),
    CalendarPot(core, DayBlocks.POT_TYPE, "id", "aregoland_calendar_block_types"),
    CalendarPot(core, DayMonthSettings.POT_BIRTHDAY, "id", "aregoland_calendar_birthdays"),
    CalendarPot(core, "cal_layer", "spaceId", DayHouses.LAYERS),
    CalendarPot(core, DayEventSettings.POT_LABEL, "id", "aregoland_calendar_labels"),
    CalendarPot(core, POT_INVITATION, "eventId", null),
    ColorRowPot(core),
)

/**
 * What Alltag keeps beside the calendar (part 4476hv) — the web's
 * `tasks-sync.ts`, `shopping-list.ts`, `meal-plan.ts`, `task-rewards.ts`,
 * `day-layout.ts`, `task-places.ts` and `past.ts`. Tasks are merged by their parts, items
 * of the shopping list per field, the rest newer wins: the core's rules.
 */
internal fun alltagPots(core: AppCore): List<SyncPot> {
    val store = TaskStore(core)
    return listOf(
        TaskPot(core, store), TaskListPot(core),
        HouseholdPot(store, HouseholdList.POT_ITEM, "item", "shopItems"),
        HouseholdPot(store, "shopping_pantry", "pantry", "shopPantry"),
        HouseholdPot(store, HouseholdList.POT_MEMBER, "member", "shopMembers"),
        MealPot(core), RewardPot(core, store), LayoutPot(core), PlacesPot(core), PastPot(core, store),
    )
}

/** One store of the calendar; [key] null = the received invitations, which the core hands out itself. */
private class CalendarPot(private val core: AppCore, pot: String, private val id: String, private val key: String?) : SyncPot(pot) {
    override val late get() = true

    override fun idOf(item: JSONObject) = item.opt(id) as? String

    override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

    /** An unreadable store counts as empty here, as on the web; nothing is written for it. */
    override fun read(): List<JSONObject> {
        val all = if (key == null) core.askDay("invitations", "load") as? JSONArray
        else core.local(key)?.let { runCatching { JSONTokener(it).nextValue() }.getOrNull() } as? JSONArray
        return all.records()
    }

    override fun take(item: JSONObject): Boolean =
        core.daySync("save", JSONObject().put("pot", name).put("rec", item).put("tomb", core.tombstonedAt(name, idOf(item).orEmpty())))

    /** The engine has left the deletion note already. A block type is never taken out, it hides by its own mark. */
    override fun drop(id: String): Boolean = core.daySync("remove", JSONObject().put("pot", name).put("id", id))
}

/** The records of a stored list, as they leave the device. */
private fun JSONArray?.records(): List<JSONObject> = (0 until (this?.length() ?: 0)).mapNotNull { this?.optJSONObject(it)?.onWire() }

/** One action of card 5's part `sync`, asked again with the times it cannot read itself (`callSync`); nothing is written while it still asks. */
private fun AppCore.daySync(q: String, args: JSONObject): Boolean {
    val parses = JSONArray()
    repeat(SYNC_ROUNDS) {
        val done = actDay("sync", q, args.put("facts", JSONObject().put("parses", parses).put("provens", JSONArray()))) as? JSONObject ?: return false
        val need = done.optJSONObject("need")?.optJSONArray("parses")
        if (need == null) {
            val fx = done.optJSONArray("fx")
            for (i in 0 until (fx?.length() ?: 0)) {
                val e = fx?.optJSONObject(i)?.takeIf { it.optString("e") == "tombClear" } ?: continue
                (e.member("id") as? String)?.let { syncNote(JSONObject().put("op", "clear").put("pot", e.optString("pot")).put("id", it)) }
            }
            return done.member("ret") == true
        }
        for (i in 0 until need.length()) need.optString(i).let { parses.put(JSONArray().put(it).put(DayTasks.stampMs(it) ?: JSONObject.NULL)) }
    }
    return false
}

private const val SYNC_ROUNDS = 4

/** `setting_calendar_colors` (4115, 0.1.42): the person's own quick colours, the last one set wins. */
private class ColorRowPot(private val core: AppCore) : ValuePot(core, DayPaint.POT_ROW, DayPaint.ROW_STAMP_KEY) {
    override val late get() = true

    override fun value(): String {
        val stored = core.local(DayPaint.COLOR_ROW_KEY) ?: return NONE
        return settings(stored, null) ?: NONE
    }

    /** What the core does not take for a row changes nothing (`internalApplyColorRow`). */
    override fun store(value: String): Boolean {
        val next = settings(value, value()) ?: return true
        val save = JSONObject().put("colorRow", JSONObject().put("op", "save").put("value", next))
        return JSONTokener(core.act(CARD_APP, save.toString())).nextValue() is String
    }

    /** The core's `colorRowApply`: [value] cleaned, or null where it is none. */
    private fun settings(value: String, current: String?): String? {
        val q = JSONObject().put("q", "colorRowApply").put("value", value).put("current", current ?: JSONObject.NULL)
        return core.ask(CARD_APP, "settings", q).orNull() as? String
    }
}

/** `task`: the stored task is the merge of both replicas (2944 e9), so an older one can still bring a day or a member. */
private class TaskPot(private val core: AppCore, store: TaskStore) : SyncPot(TaskStore.POT_TASK) {
    private val photos = TaskPhotos(core, store)

    override val late get() = true

    override fun idOf(item: JSONObject) = item.opt("id") as? String

    override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

    override fun read() = core.taskRecords("aregoland_tasks")

    override fun take(item: JSONObject) = core.daySync("taskSave", JSONObject().put("rec", item).put("tomb", core.tombstonedAt(name, idOf(item).orEmpty())))

    /** Its proof photos go with it here too (2944 e12). */
    override fun drop(id: String): Boolean {
        val had = photos.of(id)
        if (!core.daySync("taskRemove", JSONObject().put("id", id))) return false
        if (had.isNotEmpty()) photos.sweep(had)
        return true
    }
}

private class TaskListPot(private val core: AppCore) : SyncPot(TaskStore.POT_LIST) {
    override val late get() = true

    override fun idOf(item: JSONObject) = item.opt("id") as? String

    override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

    override fun read() = core.taskRecords("aregoland_task_lists")

    override fun take(item: JSONObject) = core.daySync("listSave", JSONObject().put("rec", item).put("tomb", core.tombstonedAt(name, idOf(item).orEmpty())))

    override fun drop(id: String) = core.daySync("listRemove", JSONObject().put("id", id))
}

/** `readTaskStore`: an unreadable store is put aside by the core and counts as empty. */
private fun AppCore.taskRecords(key: String): List<JSONObject> =
    ((askDay("sync", "taskStore", JSONObject().put("key", key)) as? JSONObject)?.member("ret") as? JSONArray).records()

/** One kind of the household's shopping list; what comes from an own device is not sent to the household again. */
private class HouseholdPot(private val store: TaskStore, pot: String, private val kind: String, private val list: String) : SyncPot(pot) {
    override val late get() = true

    override fun idOf(item: JSONObject) = item.opt(if (kind == "member") "deviceId" else "id") as? String

    /** A tick is a change too, though it leaves an item's own stamp alone. */
    override fun stampOf(item: JSONObject) =
        (if (kind == "item") store.ask("shopChangedAt", JSONObject().put("item", item)) else item.opt("updatedAt")) as? String ?: ""

    override fun read() = (store.ask(list, JSONObject().put("scope", JSONObject.NULL)) as? JSONArray).records()

    override fun take(item: JSONObject) = act("householdTake", JSONObject().put("entry", item))

    override fun drop(id: String) = act("householdDrop", JSONObject().put("id", id))

    private fun act(q: String, args: JSONObject) = store.received(q, args.put("kind", kind)) { false } == true
}

/** `meal_plan`: what was planned for a day. */
private class MealPot(private val core: AppCore) : SyncPot(DayMeals.POT) {
    override val late get() = true

    override fun idOf(item: JSONObject) = item.opt("id") as? String

    override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

    override fun read() = (core.ask(CARD_COOKING, "mealPlan", JSONObject().put("q", "list")) as? String)?.let(::JSONArray).records()

    override fun take(item: JSONObject) = act(JSONObject().put("op", "take").put("record", item.toString()))

    override fun drop(id: String) = act(JSONObject().put("op", "remove").put("id", JSONObject.quote(id)))

    private fun act(a: JSONObject): Boolean {
        val done = JSONTokener(core.act(CARD_COOKING, JSONObject().put("mealPlan", a).toString())).nextValue() as? JSONObject
        if (done?.optBoolean("wrote") != true) return false
        if (!done.optBoolean("ok")) throw CoreFault.Store("meal plan not stored")
        return true
    }
}

/** `reward_config`: switch and rule as sent, the settled weeks of both devices together. */
private class RewardPot(core: AppCore, private val store: TaskStore) : ValuePot(core, TaskStore.POT_REWARD) {
    override val late get() = true

    override fun value() = (store.ask("rwLoad") as? JSONObject)?.onWire()?.toString() ?: NONE

    override fun store(value: String): Boolean {
        store.received("rwApplyIncoming", JSONObject().put("value", JSONTokener(value).nextValue())) { false }
        return true
    }
}

/** `setting_day_layout`: how Alltag is set up. */
private class LayoutPot(private val core: AppCore) : ValuePot(core, TaskStore.POT_LAYOUT) {
    override val late get() = true

    override fun value() = (core.askDay("layout", "load") as? JSONObject)?.onWire()?.toString() ?: NONE

    override fun store(value: String) =
        (core.actDay("layout", "save", JSONObject().put("value", JSONTokener(value).nextValue())) as? JSONObject)?.member("ok") == true
}

/** `setting_past`: the deletion by age of „Vergangenes" (5.89); the core joins both devices' values, „Verstanden" stays once tapped. */
private class PastPot(core: AppCore, private val store: TaskStore) : ValuePot(core, TaskStore.POT_PAST) {
    override val late get() = true

    override fun value() = (store.ask("pastValue") as? JSONObject)?.onWire()?.toString() ?: NONE

    override fun store(value: String): Boolean {
        store.received("pastApply", JSONObject().put("value", JSONTokener(value).nextValue())) { false }
        return true
    }
}

/** `setting_task_places`: where tasks of groups and houses stand in Alltag; nothing chosen = no value. */
private class PlacesPot(private val core: AppCore) : ValuePot(core, DayTaskSettings.POT_PLACES) {
    override val late get() = true

    override fun value(): String {
        val v = core.local("aregoland_task_places")?.let { runCatching { JSONTokener(it).nextValue() }.getOrNull() } as? JSONObject ?: return NONE
        val chosen = v.opt("alltagAtOnce") is Number || listOf("groups", "houses", "eventGroups").any { (v.optJSONObject(it)?.length() ?: 0) > 0 }
        return if (chosen) v.toString() else NONE
    }

    override fun store(value: String) = core.actDay("layout", "placesTake", JSONObject().put("value", JSONTokener(value).nextValue())) is JSONObject
}
