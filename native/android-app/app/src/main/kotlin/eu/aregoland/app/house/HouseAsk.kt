package eu.aregoland.app.house

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_HOUSE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayTasks
import eu.aregoland.app.day.DayView
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * One question to card 6 that may need answers only the platform has — the
 * web's `houseRoles` ([part] `roles`) and `houseSync` (`sync`): asked again
 * with what it needs until it answers. [args] hold JSON texts ([houseText]).
 * A need nobody here answers throws.
 */
internal fun AppCore.askHouse(part: String, op: String, args: JSONObject = JSONObject()): Any? {
    val answers = JSONObject()
    val clock = System.currentTimeMillis().toString()
    repeat(MAX_ROUNDS) {
        val q = JSONObject(args.toString()).put("q", op).put("answers", answers)
        if (part == "roles") q.put("clock", clock)
        val done = ask(CARD_HOUSE, part, q).orNull()
        val need = (done as? JSONObject)?.optJSONArray("need") ?: return (done as? String)?.let { JSONTokener(it).nextValue().orNull() }
        for (i in 0 until need.length()) {
            val n = need.getJSONObject(i)
            answers.put(n.getString("key"), houseRule(n.getString("fn"), n.optJSONArray("args") ?: JSONArray()) ?: JSONObject.NULL)
        }
    }
    throw IllegalStateException("house $part: $op keeps asking")
}

/** `houseText`: a value as JSON text. */
internal fun houseText(v: Any?): String = when (v) {
    null, JSONObject.NULL -> "null"
    is String -> JSONObject.quote(v)
    else -> v.toString()
}

/** What a house's colour paints: the ground and whether the lettering on it is white (0.1.42, the web's `spaceSurfacePaint`). */
data class HouseSurface(val paint: DayPaint.Paint, val lightInk: Boolean)

/** 4319: the lettering the house chose, else white on a tone and by contrast on a free colour. */
internal fun DayPaint.houseSurface(color: Any?, textColor: Any?): HouseSurface {
    val ground = of(color)
    val light = when (textColor) {
        "light" -> true
        "dark" -> false
        else -> (ground as? DayPaint.Paint.Free)?.whiteInk ?: true
    }
    return HouseSurface(ground, light)
}

/** How many channels of a house and of its rooms (old records: `subrooms`) hold something new here (873u). */
internal fun AppCore.unseenChannels(house: JSONObject): Int {
    val channels = JSONArray()
    fun add(list: JSONArray?) {
        for (i in 0 until (list?.length() ?: 0)) {
            list?.optJSONObject(i)?.let { c -> channels.put(JSONObject().put("id", c.opt("id")).put("lastMessageTime", c.opt("lastMessageTime"))) }
        }
    }
    add(house.optJSONArray("channels"))
    val rooms = house.optJSONArray("rooms") ?: house.optJSONArray("subrooms") ?: JSONArray()
    for (i in 0 until rooms.length()) add(rooms.optJSONObject(i)?.optJSONArray("channels"))
    return (askHouse("roles", "countUnseenChannels", JSONObject().put("channels", channels.toString())) as? Number)?.toInt() ?: 0
}

private fun AppCore.houseRule(fn: String, args: JSONArray): Any? {
    val first = (args.opt(0) as? String)?.let { JSONTokener(it).nextValue() }
    return when (fn) {
        "dateParse" -> (first as? String)?.let { DayTasks.stampMs(it) }
        "collate" -> DayView.collate(first as? JSONArray ?: JSONArray())
        "accountDevices" -> JSONArray().also { out ->
            val list = JSONArray(ask(CARD_ACCOUNT, "roster", JSONObject().put("q", "list")) as String)
            for (i in 0 until list.length()) (list.optJSONObject(i)?.opt("deviceId") as? String)?.takeIf { it.isNotEmpty() }?.let(out::put)
        }
        // The native app binds no profile to a house.
        "hausDevice" -> null
        else -> throw IllegalStateException("house: no answer for $fn")
    }
}

private const val MAX_ROUNDS = 8
