package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_DAY
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener

/*
 * The border to card 5 in the core, as the web's `askDay` (`day-core.ts`):
 * a part's question with its arguments as ONE JSON text, the answer a text
 * `{"v": …}`. A member the web held `undefined` crosses as the mark
 * `{"\u0000u":1}`; the native side hands such records back to the core as
 * they came and reads a marked member as missing ([isUndef]).
 */

/** One question to a part of card 5; its answer `v` (null when absent). */
fun AppCore.askDay(part: String, q: String, args: JSONObject = JSONObject()): Any? {
    val question = JSONObject().put(part, JSONObject().put("q", q).put("args", args.toString()))
    val answer = JSONTokener(query(CARD_DAY, question.toString())).nextValue() as? JSONObject ?: return null
    return answer.opt("v")
}

/** The border's mark for a member the web held `undefined`. */
fun isUndef(v: Any?): Boolean = v is JSONObject && v.length() == 1 && v.has("\u0000u")

/** A member as the screens read it: missing, null and the `undefined` mark are all absent. */
fun JSONObject.member(k: String): Any? = opt(k)?.takeUnless { it == JSONObject.NULL || isUndef(it) }
