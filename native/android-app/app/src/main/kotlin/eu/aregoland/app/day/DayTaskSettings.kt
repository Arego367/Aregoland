package eu.aregoland.app.day

import eu.aregoland.app.settings.SettingLock
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/** A number and what stands to choose, the stored one always among them. */
data class NumberChoice(val value: Int, val choices: List<Int>)

/** The reward for done tasks; [lock] = a guardian sets it, the child sees it. */
data class RewardSettings(val enabled: Boolean, val goal: NumberChoice, val bonus: NumberChoice, val lock: SettingLock.State)

/** The group „Aufgaben" of the page „Tagesansicht". */
data class TaskSettings(val atOnce: NumberChoice, val reward: RewardSettings)

/**
 * Alltag's settings of the own tasks (card 5 5.71 and 5.60, 4477ahg), the
 * web's `OwnTasksRow` and the reward rows. What may be chosen, and that a
 * change keeps the weeks that are over, is the core's (`places.rs`,
 * `rewards.rs`). Both are values of the account, so the own devices get them.
 * A write the store refused throws.
 *
 * Blocking (core store): off the main thread.
 */
class DayTaskSettings internal constructor(private val core: AppCore, private val store: TaskStore) {
    private val locks = SettingLock(core)

    fun read(): TaskSettings? {
        val r = store.ask("rwSettings") as? JSONObject ?: return null
        return TaskSettings(
            atOnce(core) ?: return null,
            RewardSettings(r.optBoolean("enabled"), choice(r, "goal", "goals"), choice(r, "bonus", "bonuses"), locks.of("rewards")),
        )
    }

    fun atOnce(n: Int) {
        (core.actDay("layout", "atOnce", JSONObject().put("n", n)) as? JSONObject)?.let { store.valueChanged(POT_PLACES, it) }
    }

    fun reward(on: Boolean) = set("enabled", on)

    fun goal(days: Int) = set("goal", days)

    fun bonus(points: Int) = set("bonus", points)

    /** Noted for the own devices by [TaskStore] (`rewardChanged`). */
    private fun set(what: String, value: Any) {
        store.act("rwSet", JSONObject().put("set", JSONObject().put(what, value)))
    }

    internal companion object {
        private const val POT_PLACES = "setting_task_places"

        fun atOnce(core: AppCore): NumberChoice? = (core.askDay("layout", "atOnce") as? JSONObject)?.let { choice(it, "value", "choices") }

        private fun choice(o: JSONObject, value: String, choices: String): NumberChoice {
            val list = o.optJSONArray(choices) ?: JSONArray()
            return NumberChoice(o.optInt(value), (0 until list.length()).map { list.optInt(it) })
        }
    }
}
