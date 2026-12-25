package eu.aregoland.app.core

import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener

/*
 * Small helpers every native read model uses to talk to the core (card 0
 * 0.135): a question and its JSON answer read (a JSON text answer stays a
 * String, null is JSONObject.NULL), and the native store read (card 0 part
 * `local`, 4477w) — the web's `readLocal`.
 */

const val CARD_APP: UByte = 0u
const val CARD_ACCOUNT: UByte = 2u
const val CARD_DASHBOARD: UByte = 3u
const val CARD_PEOPLE: UByte = 4u
const val CARD_DAY: UByte = 5u
const val CARD_HOUSE: UByte = 6u
const val CARD_CLOUD: UByte = 10u
const val CARD_CIRCLE: UByte = 11u
const val CARD_COOKING: UByte = 14u

/** One question, its JSON answer read. */
fun AppCore.ask(card: UByte, question: JSONObject): Any? = JSONTokener(query(card, question.toString())).nextValue()

/** One question to a part: `{part: question}`. */
fun AppCore.ask(card: UByte, part: String, question: JSONObject): Any? = ask(card, JSONObject().put(part, question))

/** A stored text by its declared key name, or null when nothing is stored (card 0 part `local`). */
fun AppCore.local(key: String): String? =
    ask(CARD_APP, "local", JSONObject().put("q", "get").put("key", key)) as? String

/** A JSON null read as Kotlin null. */
fun Any?.orNull(): Any? = if (this == JSONObject.NULL) null else this
