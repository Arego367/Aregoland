package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.NameFacts
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The border to card 5's part `tasks` (the web's `tasksCall` in `tasks.ts`):
 * one question or action, the platform's clock and the line's proof answered
 * until the core stops asking, and what an action names beside its change done
 * here ([replay]). The screens reach it through [DayTasks], the packets of
 * others through [ReceivedTasks].
 */
internal class TaskStore(
    private val core: AppCore,
    /** A shared task that was deleted here (`inviteRemoval`): its people have to hear of it. */
    private val removed: (JSONObject) -> Unit = {},
    /** My shared list was deleted here, or people were taken out of it (`listRevoke`: `list`, `origin`, `ids`). */
    private val listLeft: (JSONObject) -> Unit = {},
    /** What became of my task, for those who may only look at it (`viewers`, 6659l): the task and their ids. */
    private val viewers: (JSONObject, List<String>) -> Unit = { _, _ -> },
    /** What the shopping list's actions name beside their change (`shop…`, [HouseholdList]). */
    private val other: (JSONObject) -> Unit = {},
) {
    private val names = NameFacts(core)

    /** One question. */
    fun ask(q: String, args: JSONObject = JSONObject(), proven: (String) -> Boolean = NOBODY): Any? = answered(args, MAX_ROUNDS, proven) { core.askDay("tasks", q, it) }?.member("ret")

    /** One action; nothing is written while the core still asks. */
    fun act(q: String, args: JSONObject): Any? = written(q, args, MAX_ROUNDS, NOBODY)?.member("ret")

    /**
     * A write another person's packet asks for ([proven] = whether an id is
     * the person on its line). Throws when nothing came of it, so its receipt
     * is not given.
     */
    fun received(q: String, args: JSONObject, proven: (String) -> Boolean): Any? {
        val done = written(q, args, RECEIVED_ROUNDS, proven) ?: throw IllegalStateException("tasks $q: the core kept asking")
        done.member("error")?.let { throw IllegalStateException("tasks $q: $it") }
        return done.member("ret")
    }

    /** `loadTasks()`, `loadTaskLists()`: the stored record with [id]. */
    fun task(id: String): JSONObject? = stored("load", id)

    fun list(id: String): JSONObject? = stored("lists", id)

    private fun stored(q: String, id: String): JSONObject? {
        val all = ask(q) as? JSONArray ?: return null
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }.firstOrNull { it.member("id") == id }
    }

    /** `ownDeviceIds`: this device and the person's linked ones (native has no further profiles). */
    fun ownIds(me: String?): Set<String> {
        val linked = names.fact("ownDevices", "") as? JSONArray
        return LinkedHashSet<String>().apply {
            me?.let(::add)
            for (i in 0 until (linked?.length() ?: 0)) (linked?.opt(i) as? String)?.takeIf { it.isNotEmpty() }?.let(::add)
        }
    }

    private fun written(q: String, args: JSONObject, rounds: Int, proven: (String) -> Boolean): JSONObject? {
        val today = DayView.today()
        val done = answered(args.put("today", today).put("localToday", today), rounds, proven) { core.actDay("tasks", q, it) }
        replay(done?.optJSONArray("fx"))
        return done
    }

    /** `replayTaskEffects`: `saved` is the store's own change event; the rest that can come here waits for cover 4480. */
    private fun replay(effects: JSONArray?) {
        for (i in 0 until (effects?.length() ?: 0)) {
            val e = effects?.optJSONObject(i) ?: continue
            when (e.optString("e")) {
                "upsert" -> e.optJSONObject("task")?.let { noteChanged(POT_TASK, it) }
                "remove" -> (e.member("id") as? String)?.let { noteRemoved(POT_TASK, it) }
                "inviteRemoval" -> e.optJSONObject("task")?.let(removed)
                "listRevoke" -> listLeft(e)
                "viewers" -> e.optJSONObject("task")?.let { task ->
                    val to = e.optJSONArray("to")
                    viewers(task, (0 until (to?.length() ?: 0)).mapNotNull { to?.opt(it) as? String })
                }
                "listUpsert" -> e.optJSONObject("list")?.let { noteChanged(POT_LIST, it) }
                "listRemove" -> (e.member("id") as? String)?.let { noteRemoved(POT_LIST, it) }
                "rewardChanged" -> rewardChanged()
                // The deletion notes hold off a late invitation; its pots are named as the store names them.
                "tombMark" -> sync(JSONObject().put("op", "mark").put("pot", e.optString("pot")).put("id", e.member("id") as? String ?: "").put("at", e.opt("at")))
                "tombClear" -> (e.member("id") as? String)?.let { sync(JSONObject().put("op", "clear").put("pot", e.optString("pot")).put("id", it)) }
                else -> other(e)
            }
        }
    }

    /** `broadcastTaskUpsert`, `broadcastListUpsert`: the change in the account's history (card 2 `sync` `upsert`), as the own devices get it; the family points' pot too ([FamilyPoints]). */
    internal fun noteChanged(pot: String, record: JSONObject) = noteChanged(pot, record.optString("id"), record.member("updatedAt") as? String ?: "")

    internal fun noteChanged(pot: String, id: String, stamp: String) = sync(
        JSONObject().put("op", "upsert").put("pot", pot).put("id", id)
            .put("stamp", stamp).put("hidden", false).put("vol", false).put("origin", deviceName()).put("resend", false),
    )

    /** `broadcastTaskRemove`, `broadcastListRemove`: the deletion in the account's history, so no device brings it back; the meal plan's pot too ([DayMeals]). */
    internal fun noteRemoved(pot: String, id: String) = sync(
        JSONObject().put("op", "remove").put("pot", pot).put("ids", JSONArray().put(id)).put("many", false)
            .put("origin", deviceName()).put("at", System.currentTimeMillis()).put("hidden", JSONArray().put(false)),
    )

    private fun sync(note: JSONObject): String = core.act(CARD_ACCOUNT, JSONObject().put("sync", note).toString())

    /** `syncValueChanged("reward_config")`: the reward's setting and its settled weeks are one value of the account — its stamp, then the note. */
    private fun rewardChanged() {
        valueChanged(POT_REWARD, ask("rwLoad") as? JSONObject ?: return)
    }

    /** `updateDayLayout`: one change of the settings of Alltag (card 5 `layout`), noted for the own devices. */
    internal fun layoutChange(change: (JSONObject) -> JSONObject) {
        val layout = core.askDay("layout", "load") as? JSONObject ?: return
        val done = core.actDay("layout", "save", JSONObject().put("value", change(layout))) as? JSONObject ?: return
        if (done.member("ok") == true) done.optJSONObject("layout")?.let { valueChanged(POT_LAYOUT, it) }
    }

    /** The same through an action of the core that names only what changed and answers the layout (4477ahe). */
    internal fun layoutAct(q: String, args: JSONObject) {
        (core.actDay("layout", q, args) as? JSONObject)?.let { valueChanged(POT_LAYOUT, it) }
    }

    /** `syncValueChanged(pot)`: a setting that is one value of the account — its stamp when [value] is new, then the note for the own devices. */
    internal fun valueChanged(pot: String, value: JSONObject) {
        val plan = JSONTokener(
            sync(JSONObject().put("op", "valueSend").put("pot", pot).put("key", "aregoland_sync_at_$pot").put("ser", value.toString())),
        ).nextValue().orNull() as? JSONObject
        if (plan?.optBoolean("send") != true) return
        noteChanged(pot, VALUE_ID, plan.optString("updatedAt"))
    }

    private fun deviceName(): String = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "deviceName")).orNull() as? String ?: ""

    /** One [call], asked again with what it needs (`tasksCall`); null when it never stops asking. */
    private fun answered(args: JSONObject, rounds: Int, proven: (String) -> Boolean = NOBODY, call: (JSONObject) -> Any?): JSONObject? {
        val clock = TaskClock(proven)
        repeat(rounds) {
            val done = call(args.put("clock", clock.facts)) as? JSONObject ?: return null
            clock.answer(done.optJSONArray("need") ?: return done)
        }
        return null
    }

    companion object {
        /** `POT_TASK` (`tasks-sync.ts`). */
        const val POT_TASK = "task"
        /** `POT_TASK_LIST`. */
        const val POT_LIST = "task_list"
        /** The reward's setting (`task-rewards.ts`); a value's one entry has the id `v` (`sync-engine.ts`). */
        private const val POT_REWARD = "reward_config"
        private const val VALUE_ID = "v"
        private const val POT_LAYOUT = "setting_day_layout"
        private const val MAX_ROUNDS = 10
        /** A list comes with all its entries, each with questions of its own. */
        private const val RECEIVED_ROUNDS = 40
        /** An action of my own has no line. */
        private val NOBODY: (String) -> Boolean = { false }
    }
}

/** The platform's answers to the task session's questions (`answerClock`): a wall time, a stamp's local day, `Date.parse`, the line's person, the stores in the language's order. */
internal class TaskClock(private val proven: (String) -> Boolean) {
    val facts: JSONObject = JSONObject().put("walls", JSONObject()).put("days", JSONObject()).put("parses", JSONObject()).put("provens", JSONObject()).put("orders", JSONObject())

    fun answer(need: JSONArray) {
        places(need)
        for (i in 0 until need.length()) {
            val n = need.optJSONObject(i) ?: continue
            val t = n.member("t") as? String ?: continue
            when (n.optString("k")) {
                "day" -> facts.getJSONObject("days").put(t, DayView.localDay(t) ?: JSONObject.NULL)
                "wall" -> facts.getJSONObject("walls").put(t, DayTasks.stampMs(t) ?: JSONObject.NULL)
                "parse" -> facts.getJSONObject("parses").put(t, DayTasks.stampMs(t) ?: JSONObject.NULL)
                "proven" -> facts.getJSONObject("provens").put(t, proven(t))
            }
        }
    }

    /** `collationPlaces`: the stores' places, asked all at once; names the language takes for equal share one. */
    private fun places(need: JSONArray) {
        val stores = (0 until need.length()).mapNotNull { need.optJSONObject(it) }.filter { it.optString("k") == "order" }.mapNotNull { it.member("t") as? String }
        if (stores.isEmpty()) return
        val order = java.text.Collator.getInstance()
        var place = -1
        var before: String? = null
        for (name in stores.distinct().sortedWith(order)) {
            if (before == null || order.compare(before, name) != 0) place++
            facts.getJSONObject("orders").put(name, place)
            before = name
        }
    }
}
