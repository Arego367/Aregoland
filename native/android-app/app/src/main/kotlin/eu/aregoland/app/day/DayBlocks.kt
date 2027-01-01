package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.people.NameFacts
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * A type a block can have: its [icon]'s key, its [color] when it brings one,
 * and its name — written by the person ([text]) or a key of the app's texts
 * ([key]). An [own] one was made by the person; [appKey] = the app's name of a
 * built-in one, also when the person renamed it. [locks] = an appointment that
 * crosses such a block is a fixed one (5.10.7).
 */
data class BlockType(
    val id: String,
    val icon: String?,
    val color: String?,
    val text: String?,
    val key: String?,
    val own: Boolean = false,
    val appKey: String? = null,
    val locks: Boolean = false,
)

/** What „Typen verwalten" writes. */
data class TypeFields(val name: String, val icon: String, val color: String, val locks: Boolean)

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
    val pauses: List<BlockPause>,
    val quiet: BlockQuiet,
    /** Preset and, for „custom", its minutes. */
    val reminders: List<Pair<String, Int?>>,
)

/** Days a block does not hold (5.10.3), both `YYYY-MM-DD`; [substitute] = the block that stands there instead; [event] = the appointment that made this pause. */
data class BlockPause(val id: String, val from: String, val to: String, val substitute: String? = null, val event: String? = null) {
    val valid: Boolean get() = from.isNotEmpty() && to >= from
}

/** A block made for a holiday, stored together with the block it stands in for. */
data class NewSubstitute(val id: String, val name: String, val type: String, val color: String, val interruptible: Boolean)

/** The do-not-disturb of a block (5.10.5): [mode] silent/vibration/normal, [allowed] the contacts (device ids) and lists (`list:<tab>`) that get through. */
data class BlockQuiet(val on: Boolean = false, val mode: String = "silent", val allowed: List<String> = emptyList())

/** Who can be let through: a contact, or a list ([isList]) named by the person ([text]) or by a key of the app's texts ([key]). */
data class Reachable(val id: String, val isList: Boolean, val text: String?, val key: String?)

/** What the form writes; the parts it does not show stay as stored. */
data class BlockFields(
    val name: String,
    val type: String,
    val color: String,
    val days: List<Int>,
    val start: String,
    val end: String,
    val interruptible: Boolean,
    /** Minutes (none = no buffer) and what the time is for. */
    val before: Pair<Int?, String>,
    val after: Pair<Int?, String>,
    val quiet: BlockQuiet,
    val reminders: List<Pair<String, Int?>>,
    val pauses: List<BlockPause>,
    /** Made for [pauses]; what none of them names is not stored. */
    val made: List<NewSubstitute>,
)

/** The page's data: the blocks in rank order, the types to choose from, who can be let through do-not-disturb, and how a type reads that is gone ([neutral]). */
data class BlocksPage(val blocks: List<BlockRow>, val types: List<BlockType>, val reach: List<Reachable>, val neutral: BlockType)

/**
 * The person's time blocks (card 5 5.10, 4477abb) — the web's
 * `time-blocks-store.ts` with `block-types.ts`. Reading, the rank, what a
 * block needs and what a removed one leaves behind are the core's (part
 * `blocks`: `storedList`, `put`, `remove`, `move`, `types`, `putType`,
 * `removeType`); a change is noted here
 * for the own devices. Reminders of a block are not planned natively yet
 * (cover 4480).
 *
 * Blocking (core store): off the main thread.
 */
class DayBlocks internal constructor(private val core: AppCore, private val day: DayView, private val names: NameFacts, private val unknownName: String) {

    fun page(): BlocksPage {
        val types = core.askDay("blocks", "types") as? JSONArray ?: JSONArray()
        val blocks = day.timeBlocks().map(::row)
        val neutral = type(core.askDay("blocks", "type", JSONObject()) as? JSONObject ?: JSONObject())
        return BlocksPage(blocks, (0 until types.length()).mapNotNull { types.optJSONObject(it) }.map(::type), reach(blocks.flatMap { it.quiet.allowed }), neutral)
    }

    /**
     * The lists first, then the contacts. A list is a category contacts carry
     * or an own tab of „Menschen" (card 4 `categories` `known`, the web's
     * `categoryChoices`), so none is offered that can hold nobody. What of
     * [kept] has no name here any more — a deleted contact, a tab of another
     * device — stands behind them as „Unbekannt", never as a raw id.
     */
    private fun reach(kept: List<String>): List<Reachable> {
        val tabs = JSONArray(core.ask(CARD_PEOPLE, "menschen", JSONObject().put("q", "tabs")) as String)
        val own = (0 until tabs.length()).mapNotNull { tabs.optJSONObject(it) }.filter { !it.optBoolean("isDefault") }.associate { it.optString("id") to it.optString("label").trim() }
        val keep = kept.filter { it.startsWith(LIST) }.map { it.removePrefix(LIST) } + own.keys
        val known = JSONArray(core.ask(CARD_PEOPLE, "categories", JSONObject().put("q", "known").put("keep", JSONArray(keep).toString())) as String)
        val lists = (0 until known.length()).map { known.optString(it) }.mapNotNull { id ->
            when {
                id in own -> own[id]?.takeIf { it.isNotEmpty() }?.let { Reachable(LIST + id, true, it, null) }
                id.startsWith(OWN_TAB) -> null
                else -> Reachable(LIST + id, true, null, "menschen.categories.$id")
            }
        }
        val people = names.contacts().mapNotNull { c ->
            val id = c.optString("deviceId")
            if (id.isEmpty()) null else Reachable(id, false, names.peerLabel(id, unknownName, c.member("displayName") as? String), null)
        }
        val there = (lists + people).map { it.id }.toSet()
        val lost = kept.distinct().filter { it !in there }.map { Reachable(it, it.startsWith(LIST), if (it.startsWith(LIST)) unknownName else names.peerLabel(it, unknownName), null) }
        return lists + people + lost
    }

    /** A new block at the end of the list; its id, null when it could not be stored. */
    fun add(f: BlockFields): String? {
        return newId().takeIf { put(it, f) }
    }

    /** The stored block [id] with [f]; false when it could not be stored. */
    fun change(id: String, f: BlockFields): Boolean = put(id, f)

    fun remove(id: String): Boolean = written("remove", JSONObject().put("id", id))

    /** The block [id] at the place [to], 0 = first: the order says which one holds where two cross. */
    fun move(id: String, to: Int): Boolean = written("move", JSONObject().put("id", id).put("to", to))

    /**
     * The type [id] with [f], a new one of the person without it; false when it
     * could not be stored. [said] = the app's name of a built-in type as it is
     * shown: left as it is, the type goes on being translated.
     */
    fun putType(id: String?, f: TypeFields, said: String): Boolean = written(
        "putType",
        JSONObject().put("id", id ?: "custom-${newId()}").put("said", said)
            .put("fields", JSONObject().put("name", f.name).put("icon", f.icon).put("color", f.color).put("locksPriority", f.locks)),
        POT_TYPE,
    )

    /** An own type gone; blocks that have it read as [BlocksPage.neutral]. */
    fun removeType(id: String): Boolean = written("removeType", JSONObject().put("id", id), POT_TYPE)

    private fun put(id: String, f: BlockFields) = written(
        "put",
        JSONObject().put("id", id).put("fields", f.json()).put(
            "created",
            JSONArray(f.made.map { m -> JSONObject().put("id", m.id).put("name", m.name).put("blockType", m.type).put("color", m.color).put("isInterruptible", m.interruptible) }),
        ),
    )

    private fun written(q: String, args: JSONObject, pot: String = POT): Boolean {
        val stamp = isoNow()
        val done = core.actDay("blocks", q, args.put("stamp", stamp)) as? JSONObject ?: return false
        if (done.member("ok") != true) return false
        val store = day.tasks.answers.store
        ids(done.optJSONArray("changed")).forEach { store.noteChanged(pot, it, stamp) }
        ids(done.optJSONArray("removed")).forEach { store.noteRemoved(pot, it) }
        return true
    }

    private fun BlockFields.json() = JSONObject()
        .put("name", name).put("blockType", type).put("color", color).put("daysOfWeek", JSONArray(days)).put("startTime", start).put("endTime", end)
        .put("isInterruptible", interruptible).put("bufferBefore", buffer(before)).put("bufferAfter", buffer(after))
        .put("doNotDisturb", JSONObject().put("enabled", quiet.on).put("allowedContacts", JSONArray(quiet.allowed)).put("notificationMode", quiet.mode))
        .put("reminders", JSONArray(reminders.map { (preset, own) -> JSONObject().put("preset", preset).apply { if (own != null) put("customMinutes", own) } }))
        .put(
            "exceptions",
            JSONArray(
                pauses.map { p ->
                    JSONObject().put("id", p.id).put("startDate", p.from).put("endDate", p.to).apply {
                        if (p.substitute != null) put("substituteBlockId", p.substitute)
                        if (p.event != null) put("eventId", p.event)
                    }
                },
            ),
        )

    /** What says nothing — no minutes, no name — the core drops. */
    private fun buffer(b: Pair<Int?, String>) = JSONObject().put("minutes", b.first ?: JSONObject.NULL).put("name", b.second)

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
            pauses = b.optJSONArray("exceptions").let { a -> (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) } }.map { e ->
                fun text(k: String) = (e.member(k) as? String).orEmpty()
                BlockPause(text("id"), text("startDate"), text("endDate"), text("substituteBlockId").ifEmpty { null }, text("eventId").ifEmpty { null })
            },
            quiet = (b.member("doNotDisturb") as? JSONObject)?.let { d ->
                BlockQuiet(d.member("enabled") == true, d.member("notificationMode") as? String ?: "silent", ids(d.optJSONArray("allowedContacts")))
            } ?: BlockQuiet(),
            reminders = b.optJSONArray("reminders").let { a -> (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) } }
                .map { r -> (r.member("preset") as? String ?: "10min") to (r.member("customMinutes") as? Number)?.toInt() },
        )
    }

    private fun buffer(v: Any?): Pair<Int, String?>? =
        (v as? JSONObject)?.let { b -> ((b.member("minutes") as? Number)?.toInt() ?: 0) to (b.member("name") as? String)?.takeIf { it.isNotEmpty() } }

    private fun type(def: JSONObject): BlockType {
        val said = core.askDay("blocks", "typeLabel", JSONObject().put("def", def)) as? JSONObject
        return BlockType(
            def.optString("id"), def.member("icon") as? String, def.member("color") as? String, said?.member("text") as? String, said?.member("key") as? String,
            own = def.member("builtin") != true, appKey = def.member("i18nKey") as? String, locks = def.member("locksPriority") == true,
        )
    }

    companion object {
        /** A new block's id, as the web makes it. */
        fun newId() = "${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(4)}"

        /** The own devices' pot (`calendar-sync.ts` `POT_BLOCK`). */
        internal const val POT = "cal_block"

        /** The types' pot; a removed one travels as a change (`deleted`). */
        internal const val POT_TYPE = "cal_block_type"

        /** A whole list in `allowedContacts`. */
        private const val LIST = "list:"

        /** An own tab's id (`menschen-tabs.ts`): without its tab here it has no name. */
        private const val OWN_TAB = "user-"
    }
}
