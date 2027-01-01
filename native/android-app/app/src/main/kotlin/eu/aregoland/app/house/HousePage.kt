package eu.aregoland.app.house

import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_HOUSE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayTasks
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.member
import eu.aregoland.app.live.syncChanged
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/*
 * The page of one house (card 6 6.23, 6.46, 6.62, 6.84; cover 4478aq), a read
 * model: who I am here, which channels I see, the house's proven AL-ID, how a
 * member is called and which state stands above it all are the core's.
 */

/** One row of „Mitglieder". [role] = the role's stored name, [joined] = when (ms), null = unknown. */
data class HouseMember(val id: String, val name: String, val me: Boolean, val role: String, val joined: Long?)

/** What the page shows. [goneAt] = the day a house without its founder ends, null = not known here. */
data class HouseView(
    val id: String,
    val name: String,
    val description: String,
    val paint: DayPaint.Paint,
    val lightInk: Boolean,
    val alId: String?,
    val dead: Boolean,
    val awaitsFounder: Boolean,
    val guest: Boolean,
    val founderGone: Boolean,
    val goneAt: Long?,
    val channels: Int,
    val tags: List<String>,
    val members: List<HouseMember>,
    /** The house's tasks I see, open and all; null = the house has none switched on. */
    val tasks: Pair<Int, Int>?,
    /** Its appointments I see, those to come and all; null = the house has none switched on. */
    val events: Pair<Int, Int>?,
    /** Its server refuses me (4478gb); never of a closed house. */
    val refused: HouseShut.Refused? = null,
)

/** Reads block on the core's store: off the main thread. */
class HousePage(private val core: AppCore, private val paint: DayPaint, private val line: HouseLine, private val unknown: String) {
    private val names = NameFacts(core)

    /** The page of [id] opened or closed: an open house asks its founder and tells what it lacks of me. One that refuses me gets nothing. */
    fun opened(id: String) {
        if (core.housesShut()[id] == null) line.opened(id)
    }

    fun closed(id: String) = line.closed(id)

    /** A closed house taken off my list (6.98). */
    fun remove(id: String) = core.houseClear(id, line.side)

    /**
     * I leave [id] (6.99): signed, then the house goes from here and from my
     * other devices, and those who may take me out hear it. [refused]: its
     * server refuses me. The answer is the core's word; `left` when it is gone.
     */
    fun leave(id: String, refused: Boolean): String {
        val done = JSONObject(core.houseLeave(id, refused, line.side))
        (done.opt("item") as? String)?.let(::JSONObject)?.let { core.syncChanged(POT_OWN_HOUSE, id, it.optString("updatedAt"), it) }
        val result = done.getString("result")
        if (result == "left") line.left()
        return result
    }

    /** Null = this device does not hold the house (any more). */
    fun read(id: String): HouseView? {
        val h = stored(id) ?: return null
        val me = core.myDeviceId()
        val rows = rowsOf(h)
        val mine = rows.firstOrNull { has(it, me) }
        val roles = core.askHouse("sync", "memberRoleList", JSONObject().put("member", (mine ?: JSONObject().put("role", "guest")).toString())) ?: JSONArray().put("guest")
        val channels = (h.optJSONArray("channels") ?: JSONArray()).let { c -> (0 until c.length()).mapNotNull { c.optJSONObject(it) } }
        val dead = core.askHouse("roles", "isSpaceDead", JSONObject().put("spaceId", houseText(id))) == true
        val refused = if (dead) null else core.housesShut()[id] as? HouseShut.Refused
        // A house from before the switches has them all on.
        fun on(feature: String) = !dead && refused == null && h.optJSONObject("features")?.optBoolean(feature, true) != false
        val gone = if (dead) null else core.askHouse("roles", "founderGoneFor", JSONObject().put("spaceId", houseText(id))) as? JSONObject
        val look = (core.ask(CARD_HOUSE, "look", JSONObject().put("q", "appearance").put("id", id)).orNull() as? String)
            ?.let { runCatching { JSONTokener(it).nextValue() as? JSONObject }.getOrNull() }
        val surface = paint.houseSurface(h.member("color"), look?.member("textColor"))
        val since = h.member("createdAt") as? String
        return HouseView(
            id = id,
            name = h.member("name") as? String ?: "",
            description = h.member("description") as? String ?: "",
            paint = surface.paint,
            lightInk = surface.lightInk,
            alId = core.askHouse("roles", "spaceAlIdForDisplay", JSONObject().put("space", h.toString()).put("myDeviceId", houseText(me))) as? String,
            dead = dead,
            awaitsFounder = core.askHouse("sync", "spaceAwaitsFounder", JSONObject().put("space", h.toString()).put("myDeviceId", houseText(me))) == true,
            guest = mine?.member("role") == "guest",
            founderGone = gone != null,
            goneAt = (gone?.member("graceEndsAt") as? String)?.let(DayTasks::stampMs),
            channels = channels.count { core.askHouse("sync", "canSeeChannel", JSONObject().put("role", roles.toString()).put("channel", it.toString())) == true },
            tags = (h.optJSONArray("tags") ?: JSONArray()).let { t -> (0 until t.length()).mapNotNull { t.opt(it) as? String } },
            members = rows.map { m ->
                val joined = m.member("joinedAt") as? String ?: since
                HouseMember(m.optString("deviceId"), nameOf(m, me), has(m, me), m.member("role") as? String ?: "guest", joined?.let(DayTasks::stampMs))
            },
            tasks = if (on("tasks")) tasksOf(id)?.let { it.getInt("open") to it.getInt("total") } else null,
            events = if (on("events")) eventsOf(id)?.let { it.getInt("tile") to it.getInt("total") } else null,
            refused = refused,
        )
    }

    private fun stored(id: String): JSONObject? {
        val text = core.ask(CARD_HOUSE, "store", JSONObject().put("q", "spaces")).orNull() as? String ?: return null
        val all = JSONTokener(text).nextValue() as? JSONArray ?: return null
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }.firstOrNull { it.optString("id") == id }
    }

    private fun rowsOf(house: JSONObject): List<JSONObject> =
        (house.optJSONArray("members") ?: JSONArray()).let { m -> (0 until m.length()).mapNotNull { m.optJSONObject(it) } }

    /** The house's tasks as the core lists them for me (4478au). */
    internal fun tasksOf(id: String): JSONObject? {
        val me = core.myDeviceId() ?: return null
        return JSONTokener(core.houseTasksPage(id, me, OwnFacts(core).childAccount(), line.side)).nextValue() as? JSONObject
    }

    /** The house's appointments as the core lists them for me (4478av). */
    internal fun eventsOf(id: String): JSONObject? {
        val me = core.myDeviceId() ?: return null
        return JSONTokener(core.houseEventsPage(id, me, DayView.today(), line.side)).nextValue() as? JSONObject
    }

    /** How the members of [id] are called, by their id; who is not in it (any more) by what this device knows. */
    internal fun namesIn(id: String): (String) -> String {
        val me = core.myDeviceId()
        val names = HashMap<String, String>()
        stored(id)?.let(::rowsOf)?.forEach { names[it.optString("deviceId")] = nameOf(it, me) }
        return { who -> names.getOrPut(who) { nameOf(JSONObject().put("deviceId", who), me) } }
    }

    /** `memberHasDevice`: a member's row stands for each of its proven devices. */
    private fun has(member: JSONObject, device: String?): Boolean = device != null &&
        core.askHouse("sync", "memberHasDevice", JSONObject().put("member", member.toString()).put("deviceId", houseText(device))) == true

    /** `memberDisplayName`: the nickname I gave, the member's own name, what this device knows, the AL-ID, else the placeholder. */
    private fun nameOf(member: JSONObject, me: String?): String {
        val m = JSONObject()
        for (k in listOf("deviceId", "displayName", "alId")) member.member(k)?.let { m.put(k, it) }
        val info = core.askHouse("sync", "memberNameInfo", JSONObject().put("member", m.toString()).put("me", houseText(me)).put("unknown", houseText(unknown))) { rule, args ->
            val id = (args.opt(0) as? String)?.let { JSONTokener(it).nextValue() as? String }.orEmpty()
            when (rule) {
                "nick" -> names.names("nick", JSONObject().put("id", id), id)
                // No further identity on this device: the app holds one per profile (4476).
                "ownName" -> null
                "known" -> names.names("memberKnown", JSONObject().put("id", id).put("me", me.orEmpty()), id)
                else -> houseRule(rule, args)
            }
        } as? JSONObject
        return info?.member("name") as? String ?: unknown
    }

    companion object {
        /** By name in the platform's order, or by the day of joining; [up] = ascending. */
        fun sorted(members: List<HouseMember>, byName: Boolean, up: Boolean): List<HouseMember> {
            val at = if (byName) DayView.collate(JSONArray(members.map { it.name })).let { r -> members.indices.map { r.getLong(it) } } else members.map { it.joined ?: 0L }
            val order = members.indices.sortedWith { a, b -> at[a].compareTo(at[b]).let { if (up) it else -it } }
            return order.map { members[it] }
        }
    }
}
