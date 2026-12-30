package eu.aregoland.app.day

import eu.aregoland.app.core.local
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.TimeZone
import java.util.UUID

/** An appointment of a picked file; [stored] = the calendar has it already. */
data class FileEvent(val id: String, val title: String, val date: String, val time: String, val allDay: Boolean, val series: Boolean, val place: String, val stored: Boolean)

/**
 * What a picked file holds: [events] by day and time, [cut] = it had more than
 * are read, [blocked] = the stored calendar does not read, nothing may be
 * written over it.
 */
class CalendarFile internal constructor(internal val records: Map<String, JSONObject>, val events: List<FileEvent>, val cut: Boolean, val blocked: Boolean)

/** The span an export covers, both ends `YYYY-MM-DD`. */
data class ExportRange(val start: String, val end: String)

/**
 * Appointments from and to a calendar file (.ics; card 5 5.19 and 5.42,
 * 4477ahj). Reading, taking in and writing are the core's (part `ics`,
 * `events` `takeIn`); here only the platform's share: the time zone of the
 * device and the ids of entries that bring none.
 *
 * Blocking (core store): off the main thread.
 */
class DayCalendarFiles internal constructor(private val core: AppCore) {

    /** Null when [text] is no calendar file. */
    fun read(text: String, untitled: String): CalendarFile? {
        val args = JSONObject().put("text", text).put("zone", zone(text)).put("untitled", untitled)
        val found = core.askDay("ics", "import", args) as? JSONObject ?: return null
        val events = found.optJSONArray("events") ?: return null
        val fresh = found.optJSONArray("fresh") ?: JSONArray()
        for (i in 0 until fresh.length()) events.optJSONObject(fresh.optInt(i))?.put("id", "ics:${UUID.randomUUID()}")
        val calendar = core.askDay("events", "strict") as? JSONArray
        val stored = (0 until (calendar?.length() ?: 0)).mapNotNullTo(HashSet()) { calendar?.optJSONObject(it)?.member("id") as? String }
        val records = LinkedHashMap<String, JSONObject>()
        for (i in 0 until events.length()) events.optJSONObject(i)?.let { records[it.optString("id")] = it }
        val shown = records.values.map { ev ->
            FileEvent(
                id = ev.optString("id"),
                title = ev.optString("title"),
                date = ev.optString("date"),
                time = ev.optString("startTime"),
                allDay = ev.member("duration") == "allday",
                series = !(ev.member("rrule") as? String).isNullOrEmpty(),
                place = ev.member("address") as? String ?: "",
                stored = ev.optString("id") in stored,
            )
        }
        return CalendarFile(records, shown.sortedWith(compareBy({ it.date }, { it.time })), found.optBoolean("truncated"), blocked = calendar == null)
    }

    /** Takes the picked ones in and notes each for the own devices; false when the stored calendar does not read. A write the store refused throws. */
    fun take(file: CalendarFile, ids: Collection<String>): Boolean {
        val picked = JSONArray(ids.mapNotNull { file.records[it] })
        val written = core.actDay("events", "takeIn", JSONObject().put("events", picked)) as? JSONArray ?: return false
        for (i in 0 until written.length()) written.optJSONObject(i)?.optJSONObject("ev")?.let(core::noteEvent)
        return true
    }

    /** [preset] = `thisYear`, `last12` or `next12`, counted from today. */
    fun range(preset: String): ExportRange {
        val today = Calendar.getInstance()
        val args = JSONObject().put("preset", preset).put("y", today.get(Calendar.YEAR)).put("m", today.get(Calendar.MONTH)).put("d", today.get(Calendar.DAY_OF_MONTH))
        val r = core.askDay("ics", "preset", args) as? JSONObject
        return ExportRange(r?.optString("start") ?: "", r?.optString("end") ?: "")
    }

    /**
     * The file's text with my own entries of [range]; [content] of `events`,
     * `birthdays`, `blocks`. The houses' appointments come with the native
     * house (4477ahi).
     */
    fun export(content: Set<String>, range: ExportRange): String {
        val args = JSONObject()
            .put("ownEvents", core.askDay("events", "load") as? JSONArray ?: JSONArray())
            .put("spaceEvents", JSONArray())
            .put("birthdays", stored(BIRTHDAYS))
            .put("blocks", stored(BLOCKS))
            .put("contentTypes", JSONArray(content))
            .put("selectedLayerIds", JSONArray().put("personal"))
            .put("rangeStart", range.start)
            .put("rangeEnd", range.end)
            .put("now", System.currentTimeMillis())
        return core.askDay("ics", "export", args) as? String ?: throw IllegalStateException("ics export: no text")
    }

    private fun stored(key: String): JSONArray = runCatching { JSONArray(core.local(key) ?: "[]") }.getOrNull() ?: JSONArray()

    /** `icsZone(text)`: this device's offsets where [text] names UTC times. */
    private fun zone(text: String): JSONArray {
        val span = core.askDay("ics", "instants", JSONObject().put("text", text)) as? JSONArray ?: return JSONArray()
        val from = span.optLong(0) - 2 * DAY_MS
        val to = span.optLong(1) + 2 * DAY_MS
        return zoneTable(from, to, maxOf(DAY_MS, (to - from) / 200_000 + 1))
    }

    /** `localZoneTable`: `[since, minutes]` for each change of the offset, to the millisecond. */
    private fun zoneTable(from: Long, to: Long, step: Long): JSONArray {
        val zone = TimeZone.getDefault()
        fun at(t: Long) = zone.getOffset(t)
        val out = JSONArray()
        fun put(t: Long) = out.put(JSONArray().put(t).put(at(t) / 60_000.0))
        put(from)
        var before = at(from)
        var t = from + step
        while (t <= to + step) {
            if (at(t) != before) {
                var lo = t - step
                var hi = t
                while (hi - lo > 1) {
                    val mid = lo + (hi - lo) / 2
                    if (at(mid) == before) lo = mid else hi = mid
                }
                put(hi)
                before = at(hi)
            }
            t += step
        }
        return out
    }

    companion object {
        /** The most a file may weigh; years of appointments stay well under it. */
        const val MAX_MB = 10

        /** The most appointments read of one file (`ics.rs` `MAX_EVENTS`). */
        const val MAX_EVENTS = 5_000
        private const val BIRTHDAYS = "aregoland_calendar_birthdays"
        private const val BLOCKS = "aregoland_calendar_time_blocks"
        private const val DAY_MS = 86_400_000L
    }
}
