package eu.aregoland.app.house

import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.CARD_HOUSE
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.member
import eu.aregoland.app.people.PeopleList
import eu.aregoland.app.people.PeopleRow
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.app.people.ScanClassify
import eu.aregoland.core.AppCore
import eu.aregoland.core.ChangeListener
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/*
 * The list of my houses (card 6 6.18, 6.142; cover 4478a), a read model:
 * which houses stand here, their order, what a search or a tag leaves and
 * which state a tile names are the core's (`houseListRows`,
 * `houseTileState`), as on the web.
 */

/** How the list is ordered; [wire] = the core's name. */
enum class HouseSort(val wire: String) { ACTIVITY("activity"), NAME("name"), TAGS("tags"), JOINED("joined") }

/** The one state a tile names (6.125). */
enum class HouseState(val wire: String) {
    DEAD("dead"), REFUSED("refused"), FOUNDER_GONE("founderGone"), AWAITING_FOUNDER("awaitingFounder"), ANCHOR_FOREIGN("anchorForeign"), ANCHOR_PENDING("anchorPending")
}

/** The sign of a house: its picture (a data address), an emoji, else its first letter. */
sealed interface HouseIcon {
    data class Picture(val address: String) : HouseIcon
    data class Letter(val text: String) : HouseIcon
}

/** One tile. [lightInk] = the lettering on [paint]; [unread] = messages known here, [unseen] = something new without a number. */
data class HouseTile(
    val id: String,
    val name: String,
    val description: String,
    val paint: DayPaint.Paint,
    val lightInk: Boolean,
    val icon: HouseIcon,
    val state: HouseState?,
    val unread: Int,
    val unseen: Boolean,
    /** It has no server: the row says only that. */
    val waiting: HouseWaiting? = null,
)

/** What the page shows. [any] = this device holds a house at all; [tags] of all of them; [crisis] = the search is a call for help. */
data class HouseListView(
    val tiles: List<HouseTile>,
    val any: Boolean,
    val tags: List<String>,
    val crisis: Boolean,
    /** The houses without a server, by id: closed until one is connected (4478fv). */
    val waiting: Map<String, HouseWaiting> = emptyMap(),
)

/** A house without a server; [letters] = its sign, [runs] = I may connect one. */
data class HouseWaiting(val name: String, val letters: String, val runs: Boolean)

/** Reads block on the core's store: off the main thread. [page] = the page of one of them. */
class HouseList(
    private val core: AppCore,
    private val paint: DayPaint,
    internal val page: HousePage,
    /** 4478dt: joining by invitation, and the reader for what the camera sees. */
    internal val join: HouseJoin,
    internal val scan: ScanClassify,
    /** 4478au: the tasks of one of them. */
    internal val tasks: HouseTaskPage,
    /** 4478av: its appointments. */
    internal val events: HouseEventPage,
    /** 6791bd: the points of one of them. */
    internal val points: HousePoints,
) {
    private val own = OwnFacts(core)

    fun read(search: String, tag: String?, sort: HouseSort): HouseListView {
        val me = core.myDeviceId()
        val houses = shown(me)
        val shut = core.housesShut()
        val rows = core.askHouse(
            "roles", "houseListRows",
            JSONObject()
                .put("houses", JSONArray().also { out ->
                    houses.forEach { h ->
                        val row = JSONObject().put("name", h.optString("name")).put("tags", JSONArray(tagsOf(h)))
                        if (sort == HouseSort.JOINED) row.put("since", since(h, me) ?: JSONObject.NULL)
                        out.put(row)
                    }
                }.toString())
                // Founding and closing a house are not native yet: no such row can stand here.
                .put("waiting", "[]").put("closing", "[]")
                .put("search", houseText(search)).put("tag", houseText(tag)).put("sort", houseText(sort.wire)),
        ) as? JSONArray ?: JSONArray()
        val tiles = (0 until rows.length()).mapNotNull { rows.optJSONArray(it) }.filter { it.optString(0) == "house" }.map { tile(houses[it.getInt(1)], me, shut) }
        val waiting = houses.mapNotNull { h -> waiting(h, shut)?.let { h.optString("id") to it } }.toMap()
        return HouseListView(tiles, any = houses.isNotEmpty(), tags = houses.flatMap(::tagsOf).distinct(), crisis = search.isNotBlank() && crisis(search), waiting = waiting)
    }

    /** My own order (`saveSpaceOrder`): [ids] of the whole list as it stands now. */
    fun place(ids: List<String>) {
        core.act(CARD_HOUSE, JSONObject().put("store", JSONObject().put("op", "saveOrder").put("ids", JSONArray(ids).toString())).toString())
    }

    /** Calls [onChange] whenever a card this list or a house's page reads changed (the points are card 11's); the answer stops it. */
    fun subscribe(onChange: () -> Unit): () -> Unit {
        val id = core.subscribe(object : ChangeListener {
            override fun changed(card: UByte) {
                // Nothing may leave a callback the core calls: a Throwable crossing back into Rust aborts the process (4477ay).
                if (card == CARD_HOUSE || card == CARD_APP || card == CARD_CIRCLE) runCatching { onChange() }
            }
        })
        return { core.unsubscribe(id) }
    }

    /** `applyOrder(loadAdmittedSpaces())` with `passesFsk`: the houses I may see, in my own order. */
    private fun shown(me: String?): List<JSONObject> {
        val text = core.ask(CARD_HOUSE, "store", JSONObject().put("q", "spaces")).orNull() as? String ?: return emptyList()
        val all = JSONTokener(text).nextValue() as? JSONArray ?: return emptyList()
        val level = own.level()
        val held = (0 until all.length()).mapNotNull { all.optJSONObject(it) }.filter { h ->
            val fails = core.askHouse("roles", "storedSpaceFailsOwnFsk", JSONObject().put("space", h.toString()).put("myDeviceId", houseText(me)).put("ownLevel", level.toString())) == true
            !fails && (isMember(h, me) || levelAllowed(h, level))
        }
        val ids = JSONArray(held.map { it.optString("id") })
        val at = core.ask(CARD_HOUSE, "store", JSONObject().put("q", "order").put("ids", ids.toString()).put("truthy", JSONArray(held.map { true }))) as? JSONArray ?: return held
        return (0 until at.length()).map { held[at.getInt(it)] }
    }

    private fun isMember(h: JSONObject, me: String?): Boolean = me != null &&
        core.askHouse("sync", "isSpaceMemberDevice", JSONObject().put("members", houseText(h.optJSONArray("members") ?: JSONArray())).put("deviceId", houseText(me))) == true

    private fun levelAllowed(h: JSONObject, level: Int): Boolean {
        val levels = core.askHouse("sync", "spaceFskLevels", JSONObject().put("space", h.toString())) as? JSONArray
        return core.ask(CARD_APP, "fsk", JSONObject().put("q", "levelAllowed").put("levels", levels ?: JSONObject.NULL).put("level", level)) == true
    }

    /** 196c: my own joining, for a house I am not in when it was made. */
    private fun since(h: JSONObject, me: String?): String? {
        val members = h.optJSONArray("members") ?: JSONArray()
        val at = core.askHouse("sync", "findSpaceMember", JSONObject().put("members", members.toString()).put("deviceId", houseText(me))) as? Number
        return (at?.let { members.optJSONObject(it.toInt()) }?.member("joinedAt") ?: h.member("createdAt")) as? String
    }

    private fun waiting(h: JSONObject, shut: Map<String, HouseShut>): HouseWaiting? {
        val why = shut[h.optString("id")] as? HouseShut.Serverless ?: return null
        val name = h.member("name") as? String ?: ""
        return HouseWaiting(name, PeopleRow.initials(name).ifEmpty { "?" }, why.runs)
    }

    private fun tile(h: JSONObject, me: String?, shut: Map<String, HouseShut>): HouseTile {
        val id = h.optString("id")
        val name = h.member("name") as? String ?: ""
        val look = (core.ask(CARD_HOUSE, "look", JSONObject().put("q", "appearance").put("id", id)).orNull() as? String)
            ?.let { runCatching { JSONTokener(it).nextValue() as? JSONObject }.getOrNull() }
        val surface = paint.houseSurface(h.member("color"), look?.member("textColor"))
        return HouseTile(
            id = id,
            name = name,
            description = h.member("description") as? String ?: "",
            paint = surface.paint,
            lightInk = surface.lightInk,
            icon = icon(look?.optJSONObject("icon"), name),
            state = state(h, id, me).let { if (shut[id] is HouseShut.Refused && it != HouseState.DEAD) HouseState.REFUSED else it },
            // Nothing new comes from a house that cannot be entered (5530ip).
            unread = if (id in shut) 0 else (h.optJSONArray("channels") ?: JSONArray()).let { own -> (0 until own.length()).sumOf { own.optJSONObject(it)?.optInt("unreadCount") ?: 0 } },
            unseen = id !in shut && core.unseenChannels(h) > 0,
            waiting = waiting(h, shut),
        )
    }

    private fun icon(stored: JSONObject?, name: String): HouseIcon {
        val value = stored?.member("value") as? String
        return when {
            value.isNullOrEmpty() -> HouseIcon.Letter(if (name.isEmpty()) "" else name.substring(0, name.offsetByCodePoints(0, 1)).uppercase())
            stored?.member("type") == "image" -> HouseIcon.Picture(value)
            else -> HouseIcon.Letter(value)
        }
    }

    private fun state(h: JSONObject, id: String, me: String?): HouseState? {
        val ref = JSONObject().put("founderId", h.opt("founderId") ?: JSONObject.NULL).put("members", h.optJSONArray("members") ?: JSONArray()).toString()
        val siblings = core.ask(CARD_ACCOUNT, "sync", JSONObject().put("q", "known").put("dedupe", false)) as? JSONArray ?: JSONArray()
        val founder = core.ask(CARD_ACCOUNT, "founder", JSONObject().put("q", "isDevice").put("space", ref).put("me", houseText(me)).put("siblings", siblings.toString())) == true
        val q = JSONObject().put("spaceId", houseText(id)).put("space", ref).put("myDeviceId", houseText(me)).put("founder", founder.toString())
        val state = core.askHouse("roles", "houseTileState", q)
        return HouseState.entries.firstOrNull { it.wire == state }
    }

    private fun tagsOf(h: JSONObject): List<String> = (h.optJSONArray("tags") ?: JSONArray()).let { t -> (0 until t.length()).mapNotNull { t.opt(it) as? String } }

    /** `isCrisisQuery` (555e). */
    private fun crisis(query: String): Boolean =
        core.ask(CARD_PEOPLE, "crisis", JSONObject().put("q", "hit").put("text", JSONObject.quote(PeopleList.crisisForm(query)))) == true
}
