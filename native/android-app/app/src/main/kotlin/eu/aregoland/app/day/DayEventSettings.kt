package eu.aregoland.app.day

import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/** One suggestion of the appointment's duration field; a [builtin] one cannot be removed. */
data class DurationChoice(val minutes: Int, val builtin: Boolean)

/** One saved appointment label with its stored colour. */
data class EventLabel(val id: String, val name: String, val color: String)

/** What the page „Neuer Termin" of the settings shows. */
data class EventSettings(val durations: List<DurationChoice>, val labels: List<EventLabel>)

/**
 * The settings of a new appointment (card 5 5.4, 4477ahk), the web's
 * `CalendarSettingsTab` page `newEvent`: the person's own duration suggestions
 * (core part `choices`; they stay on this device) and the saved labels (part
 * `labels`, pot `cal_label`). A write the store refused throws.
 *
 * Blocking (core store) except [valid] and [label]: off the main thread.
 */
class DayEventSettings internal constructor(private val core: AppCore, private val day: DayView) {

    fun read(): EventSettings {
        val builtin = minutes("builtins").toSet()
        return EventSettings(
            durations = minutes("all").map { DurationChoice(it, it in builtin) },
            labels = day.labels().map { EventLabel(it.optString("id"), it.optString("name"), it.optString("color")) },
        )
    }

    /** From one minute to a whole day; the rule is the core's. */
    fun valid(minutes: Int): Boolean = core.askDay("choices", "valid", mins(minutes)) == true

    /** „1 Std 30 Min", the units as the caller words them. */
    fun label(minutes: Int, hour: String, min: String): String =
        core.askDay("choices", "label", mins(minutes).put("hour", hour).put("min", min)) as? String ?: ""

    fun addDuration(minutes: Int) {
        core.actDay("choices", "add", mins(minutes))
    }

    fun removeDuration(minutes: Int) {
        core.actDay("choices", "remove", mins(minutes))
    }

    /** Removed here and, through the account's history, on the own other devices. */
    fun removeLabel(id: String) {
        core.actDay("labels", "remove", JSONObject().put("id", id))
        day.tasks.answers.store.noteRemoved(POT_LABEL, id)
    }

    private fun mins(minutes: Int): JSONObject = JSONObject().put("mins", minutes)

    private fun minutes(question: String): List<Int> {
        val all = core.askDay("choices", question) as? JSONArray ?: throw IllegalStateException("choices.$question: no list")
        return (0 until all.length()).map { all.optInt(it) }
    }

    internal companion object {
        const val POT_LABEL = "cal_label"
    }
}
