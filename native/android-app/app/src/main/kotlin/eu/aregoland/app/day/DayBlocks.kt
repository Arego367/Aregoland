package eu.aregoland.app.day

import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** A type a block can have: its [icon]'s key, its [color] when it brings one, and its name — written by the person ([text]) or a key of the app's texts ([key]). */
data class BlockType(val id: String, val icon: String?, val color: String?, val text: String?, val key: String?)

/** A time block as the page „Zeitblöcke" shows it; [days] 0 = Monday, none = only a substitute (5.10.3). [type] is what its type reads as, also of one that was deleted. */
data class BlockRow(
    val id: String,
    val name: String,
    val days: List<Int>,
    val start: String,
    val end: String,
    val color: String?,
    val type: BlockType,
    val interruptible: Boolean,
    val before: Pair<Int, String?>?,
    val after: Pair<Int, String?>?,
    val pauses: Int,
    val quiet: Boolean,
)

/** What the form writes; the parts it does not show stay as stored. */
data class BlockFields(val name: String, val type: String, val color: String, val days: List<Int>, val start: String, val end: String)

/** The page's data: the blocks in rank order and the types to choose from. */
data class BlocksPage(val blocks: List<BlockRow>, val types: List<BlockType>)

/**
 * The person's time blocks (card 5 5.10, 4477abb) — the web's
 * `time-blocks-store.ts` with `block-types.ts`. Reading, the rank, what a
 * block needs and what a removed one leaves behind are the core's (part
 * `blocks`: `storedList`, `put`, `remove`, `types`); a change is noted here
 * for the own devices. Reminders of a block are not planned natively yet
 * (cover 4480).
 *
 * Blocking (core store): off the main thread.
 */
class DayBlocks internal constructor(private val core: AppCore, private val day: DayView) {

    fun page(): BlocksPage {
        val types = core.askDay("blocks", "types") as? JSONArray ?: JSONArray()
        return BlocksPage(day.timeBlocks().map(::row), (0 until types.length()).mapNotNull { types.optJSONObject(it) }.map(::type))
    }

    /** A new block at the end of the list; its id, null when it could not be stored. */
    fun add(f: BlockFields): String? {
        val id = "${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(4)}"
        return id.takeIf { put(it, f.json().put("isInterruptible", false)) }
    }

    /** The stored block [id] with [f]; false when it could not be stored. */
    fun change(id: String, f: BlockFields): Boolean = put(id, f.json())

    fun remove(id: String): Boolean = written("remove", JSONObject().put("id", id))

    private fun put(id: String, fields: JSONObject) = written("put", JSONObject().put("id", id).put("fields", fields))

    private fun written(q: String, args: JSONObject): Boolean {
        val stamp = isoNow()
        val done = core.actDay("blocks", q, args.put("stamp", stamp)) as? JSONObject ?: return false
        if (done.member("ok") != true) return false
        val store = day.tasks.answers.store
        ids(done.optJSONArray("changed")).forEach { store.noteChanged(POT, it, stamp) }
        ids(done.optJSONArray("removed")).forEach { store.noteRemoved(POT, it) }
        return true
    }

    private fun BlockFields.json() = JSONObject()
        .put("name", name).put("blockType", type).put("color", color).put("daysOfWeek", JSONArray(days)).put("startTime", start).put("endTime", end)

    private fun ids(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { a?.opt(it) as? String }

    private fun row(b: JSONObject): BlockRow {
        val days = b.optJSONArray("daysOfWeek")
        // `effectiveBlockType`: an old block without a type reads by its flag.
        val interruptible = b.member("isInterruptible") == true
        val typeId = (b.member("blockType") as? String)?.takeIf { it.isNotEmpty() } ?: if (interruptible) "work" else "fixed_meeting"
        val def = core.askDay("blocks", "type", JSONObject().put("id", typeId)) as? JSONObject ?: JSONObject()
        return BlockRow(
            id = b.optString("id"),
            name = b.member("name") as? String ?: "",
            days = (0 until (days?.length() ?: 0)).mapNotNull { (days?.opt(it) as? Number)?.toInt() }.filter { it in 0..6 },
            start = b.member("startTime") as? String ?: "",
            end = b.member("endTime") as? String ?: "",
            color = b.member("color") as? String,
            type = type(def).copy(id = typeId),
            interruptible = interruptible,
            before = buffer(b.member("bufferBefore")),
            after = buffer(b.member("bufferAfter")),
            pauses = b.optJSONArray("exceptions")?.length() ?: 0,
            quiet = (b.member("doNotDisturb") as? JSONObject)?.member("enabled") == true,
        )
    }

    private fun buffer(v: Any?): Pair<Int, String?>? =
        (v as? JSONObject)?.let { b -> ((b.member("minutes") as? Number)?.toInt() ?: 0) to (b.member("name") as? String)?.takeIf { it.isNotEmpty() } }

    private fun type(def: JSONObject): BlockType {
        val said = core.askDay("blocks", "typeLabel", JSONObject().put("def", def)) as? JSONObject
        return BlockType(def.optString("id"), def.member("icon") as? String, def.member("color") as? String, said?.member("text") as? String, said?.member("key") as? String)
    }

    private companion object {
        /** The own devices' pot (`calendar-sync.ts` `POT_BLOCK`). */
        const val POT = "cal_block"
    }
}
