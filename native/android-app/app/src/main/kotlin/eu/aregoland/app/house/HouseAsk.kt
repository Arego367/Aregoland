package eu.aregoland.app.house

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayTasks
import eu.aregoland.app.day.DayView
import eu.aregoland.app.live.LineProfile
import eu.aregoland.core.AppCore
import eu.aregoland.core.PeerOlm
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * One question to card 6 that may need answers of other cards — the web's
 * `houseRoles` ([part] `roles`) and `houseSync` (`sync`). The core asks the
 * other cards itself ([AppCore.houseRun], 4478cw); what only the platform
 * knows is answered here. [args] hold JSON texts ([houseText]).
 * [rules] answers it where a page knows more. A need nobody answers throws.
 */
internal fun AppCore.askHouse(part: String, op: String, args: JSONObject = JSONObject(), rules: (String, JSONArray) -> Any? = ::houseRule): Any? =
    (runHouse(part, op, args, rules = rules) as? String)?.let { JSONTokener(it).nextValue().orNull() }

/** [askHouse] with the rule's answer as it stands; [act] runs it as an action. */
internal fun AppCore.runHouse(part: String, op: String, args: JSONObject = JSONObject(), act: Boolean = false, olm: PeerOlm? = null, rules: (String, JSONArray) -> Any? = ::houseRule): Any? {
    val asked = JSONObject(args.toString())
    if (part == "roles") asked.put("clock", System.currentTimeMillis().toString())
    val text = asked.toString()
    return housePlatform(rules) { answers -> houseRun(part, op, text, act, answers, olm) }
}

/** Calls [run] again with what it needs of the platform until it answers. */
internal fun AppCore.housePlatform(rules: (String, JSONArray) -> Any? = ::houseRule, run: (String) -> String): Any? {
    var answers = JSONObject()
    repeat(MAX_ROUNDS) {
        val done = JSONObject(run(answers.toString()))
        val need = done.optJSONArray("need") ?: return done.opt("ret").orNull()
        answers = done.optJSONObject("answers") ?: JSONObject()
        for (i in 0 until need.length()) {
            val n = need.getJSONObject(i)
            answers.put(n.getString("key"), rules(n.getString("fn"), n.optJSONArray("args") ?: JSONArray()) ?: JSONObject.NULL)
        }
    }
    throw IllegalStateException("house: a rule keeps asking")
}

/** This account's public key as JSON text (card 2 `accountKey`), null before there is one. */
internal fun AppCore.ownAccountKey(): String? =
    ask(CARD_ACCOUNT, "accountKey", JSONObject().put("q", "publicJwk")) as? String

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

/** What the core cannot say: a stamp that is no ISO text, the order of names, the one shape of an AL-ID beyond ASCII. */
internal fun houseRule(fn: String, args: JSONArray): Any? {
    val first = (args.opt(0) as? String)?.let { JSONTokener(it).nextValue() }
    return when (fn) {
        "dateParse" -> (first as? String)?.let { DayTasks.stampMs(it) }
        "collate" -> DayView.collate(first as? JSONArray ?: JSONArray())
        "alId" -> LineProfile.alIdShape(first)
        // The native app binds no profile to a house.
        "hausDevice" -> null
        else -> throw IllegalStateException("house: no answer for $fn")
    }
}

private const val MAX_ROUNDS = 8
