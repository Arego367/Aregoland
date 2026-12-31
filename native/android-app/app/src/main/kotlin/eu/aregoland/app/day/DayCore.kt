package eu.aregoland.app.day

import android.os.Environment
import eu.aregoland.app.core.CARD_DAY
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/*
 * The border to card 5 in the core, as the web's `askDay` (`day-core.ts`):
 * a part's question with its arguments as ONE JSON text, the answer a text
 * `{"v": …}`. A member the web held `undefined` crosses as the mark
 * `{"\u0000u":1}`; the native side hands such records back to the core as
 * they came and reads a marked member as missing ([isUndef]).
 */

/** One question to a part of card 5; its answer `v` (null when absent or `undefined` — the mark never reads as a record). */
fun AppCore.askDay(part: String, q: String, args: JSONObject = JSONObject()): Any? {
    val question = JSONObject().put(part, JSONObject().put("q", q).put("args", args.toString()))
    return dayAnswer(query(CARD_DAY, question.toString()), part, q)
}

/** Below this many free bytes an action first asks whether there is room at all. */
private const val LOW_ROOM = 32L * 1024 * 1024

/** The one action that comes with reading the day, not with a press: it mostly writes nothing and answers a refusal itself. */
private const val SETTLE_WEEKS = "rwSettleWeeks"

/**
 * One action of a part of card 5 (the web's `actDay`); its answer `v` (null
 * when absent or `undefined`). Throws when the store refused it, and on a full
 * device before it wrote anything ([needRoom]).
 */
fun AppCore.actDay(part: String, q: String, args: JSONObject = JSONObject()): Any? {
    if (q != SETTLE_WEEKS) needRoom()
    return acted(part, q, args)
}

/**
 * Throws when this device has no room left (core `frame` `room`); the card of
 * the full storage stands from then on. What a press does lies in more than
 * one place (the task, the chat, the queue out): on a full device the first
 * write can still go through, and the packet to the other person was lost
 * without a word (4477ajr). Free space is only looked at here; whether
 * something still goes in the store tries itself.
 */
fun AppCore.needRoom() {
    val free = runCatching { Environment.getDataDirectory().usableSpace }.getOrNull() ?: return
    if (free < LOW_ROOM) acted("frame", "room", JSONObject())
}

private fun AppCore.acted(part: String, q: String, args: JSONObject): Any? {
    val action = JSONObject().put(part, JSONObject().put("q", q).put("args", args.toString()))
    return dayAnswer(act(CARD_DAY, action.toString()), part, q)
}

/**
 * Card 5 answers with a JSON TEXT that holds the text `{"v": …}` (`answer` in
 * `core/src/cards/day/mod.rs`; the web reads it twice too: `queryCard`, then
 * `answered`), unlike the other cards' plain records. Any other shape breaks
 * the contract and throws: read as „no answer", it once looked like a broken
 * packet or an empty day (4477xx).
 */
private fun dayAnswer(raw: String, part: String, q: String): Any? {
    val text = JSONTokener(raw).nextValue() as? String ?: throw IllegalStateException("day $part.$q: the answer is no text")
    val answer = JSONTokener(text).nextValue() as? JSONObject ?: throw IllegalStateException("day $part.$q: the answer text holds no record")
    return answer.opt("v")?.takeUnless(::isUndef)
}

/** The border's mark for a member the web held `undefined`. */
fun isUndef(v: Any?): Boolean = v is JSONObject && v.length() == 1 && v.has("\u0000u")

/** A member as the screens read it: missing, null and the `undefined` mark are all absent. */
fun JSONObject.member(k: String): Any? = opt(k)?.takeUnless { it == JSONObject.NULL || isUndef(it) }

/** The border's mark for `undefined`, as the web's `dayText` writes it. */
fun undefMark(): JSONObject = JSONObject().put("\u0000u", 1)

/**
 * A packet as it leaves the device: without the members the core marked
 * `undefined` (the web's `JSON.stringify` drops them; an array keeps the place
 * as null). The mark is the border's alone — nobody else reads it.
 */
fun JSONObject.onWire(): JSONObject = unmarked(this) as JSONObject

private fun unmarked(v: Any?): Any? = when (v) {
    is JSONArray -> JSONArray().also { out -> for (i in 0 until v.length()) out.put(v.opt(i).takeUnless(::isUndef)?.let(::unmarked) ?: JSONObject.NULL) }
    is JSONObject -> JSONObject().also { out -> for (k in v.keys()) v.opt(k)?.takeUnless(::isUndef)?.let { out.put(k, unmarked(it)) } }
    else -> v
}

/**
 * `foreign(v, levels)` (`day-wire-guard.ts`): a foreign value as it crosses to
 * the core — a key starting with U+0000 gets one more in front, and a
 * container at the last level crosses empty.
 */
fun foreign(v: Any?, levels: Int): Any? = when (v) {
    is JSONArray -> JSONArray().also { out -> if (levels > 1) for (i in 0 until v.length()) out.put(foreign(v.opt(i), levels - 1) ?: JSONObject.NULL) }
    is JSONObject -> JSONObject().also { out ->
        if (levels > 1) for (k in v.keys()) out.put(if (k.startsWith("\u0000")) "\u0000$k" else k, foreign(v.opt(k), levels - 1) ?: JSONObject.NULL)
    }
    else -> v
}

/** `new Date().toISOString()`. */
internal fun isoNow(): String =
    java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.ROOT).apply { timeZone = java.util.TimeZone.getTimeZone("UTC") }.format(java.util.Date())

/** An ISO time with seconds, any fraction and its zone. */
private val ISO_TIME = Regex("""(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})""")

/** `Date.parse(iso) || 0` for a stored or received time (no java.time: minSdk 24). */
internal fun isoMs(iso: String): Long {
    val (seconds, fraction, zone) = ISO_TIME.matchEntire(iso)?.destructured ?: return 0L
    val whole = runCatching {
        java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", java.util.Locale.ROOT).apply { isLenient = false }.parse(seconds + zone)?.time
    }.getOrNull() ?: return 0L
    return whole + fraction.take(3).padEnd(3, '0').toLong()
}
