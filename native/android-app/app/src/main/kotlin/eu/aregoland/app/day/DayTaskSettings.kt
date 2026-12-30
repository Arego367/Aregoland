package eu.aregoland.app.day

import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/** A number and what stands to choose, the stored one always among them. */
data class NumberChoice(val value: Int, val choices: List<Int>) {
    internal companion object {
        /** The number under [value] and the list under [choices], as the core's settings answer them. */
        fun of(o: JSONObject, value: String, choices: String): NumberChoice {
            val list = o.optJSONArray(choices) ?: JSONArray()
            return NumberChoice(o.optInt(value), (0 until list.length()).map { list.optInt(it) })
        }
    }
}

/** The group „Aufgaben" of the page „Tagesansicht"; [points] = they are collected (a child decides it itself, Regel 330). */
data class TaskSettings(val atOnce: NumberChoice, val points: Boolean)

/**
 * Alltag's settings of the own tasks (card 5 5.71 and 5.60, 4477ahg), the
 * web's `OwnTasksRow` and the switch of the points; how those are counted
 * stands on their own page ([OwnPoints]). What may be chosen is the core's
 * (`places.rs`). Both are values of the account, so the own devices get them.
 * A write the store refused throws.
 *
 * Blocking (core store): off the main thread.
 */
class DayTaskSettings internal constructor(private val core: AppCore, private val store: TaskStore) {
    fun read(): TaskSettings? {
        val r = store.ask("rwSettings") as? JSONObject ?: return null
        return TaskSettings(atOnce(core) ?: return null, r.optBoolean("enabled"))
    }

    fun atOnce(n: Int) {
        (core.actDay("layout", "atOnce", JSONObject().put("n", n)) as? JSONObject)?.let { store.valueChanged(POT_PLACES, it) }
    }

    /** Noted for the own devices by [TaskStore] (`rewardChanged`). */
    fun points(on: Boolean) {
        store.act("rwSet", JSONObject().put("set", JSONObject().put("enabled", on)))
    }

    internal companion object {
        private const val POT_PLACES = "setting_task_places"

        fun atOnce(core: AppCore): NumberChoice? = (core.askDay("layout", "atOnce") as? JSONObject)?.let { NumberChoice.of(it, "value", "choices") }
    }
}
