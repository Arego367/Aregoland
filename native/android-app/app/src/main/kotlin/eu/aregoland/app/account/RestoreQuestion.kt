package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import eu.aregoland.core.ChangeListener
import eu.aregoland.core.CoreFault
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * „What should come back?" after this device joined an account (869; the web's
 * `restore-choice.ts`, card 2 Account Module.md part `restore`): whether the
 * question is open, what the own devices offer, and the choice. Until it is
 * made nothing is fetched. [onChosen] asks the own devices at once.
 */
class RestoreQuestion(private val core: AppCore, private val onChosen: () -> Unit) {

    /** One kind of data: how much of it, and which devices have it. */
    class Row(val id: String, val items: Long, val bytes: Long, val devices: List<String>)

    class Shown(val devices: Int, val rows: List<Row>)

    fun isOpen(): Boolean = question(JSONObject().put("q", "open")) == true

    /** The kinds a person may leave out; what always comes along has no row. */
    fun kinds(): List<String> {
        val groups = (question(JSONObject().put("q", "table")) as JSONObject).getJSONArray("groups")
        return (0 until groups.length()).map(groups::getJSONObject).filterNot { it.optBoolean("always") }.map { it.getString("id") }
    }

    /** Null once the question is answered. [unnamed] stands for a device without a name (1187). */
    fun read(unnamed: String): Shown? {
        if (!isOpen()) return null
        val offers = question(JSONObject().put("q", "offers")) as? String ?: "[]"
        val sums = JSONArray(question(JSONObject().put("q", "summary").put("offers", offers).put("unnamed", unnamed)) as String)
        val kinds = kinds().toSet()
        val rows = (0 until sums.length()).map(sums::getJSONObject).filter { it.optString("id") in kinds }.map { s ->
            val names = s.optJSONArray("devices") ?: JSONArray()
            Row(s.getString("id"), s.optLong("items"), s.optLong("bytes"), (0 until names.length()).map(names::getString))
        }
        val count = JSONArray(offers).length()
        // Once a device answered, only what it has stands there; a row left out stays chosen, it is empty.
        return Shown(count, if (count == 0) rows else rows.filter { it.items > 0 }.ifEmpty { rows })
    }

    /** False when the choice could not be stored: the question stays, otherwise everything would be fetched (1409f). */
    fun choose(kinds: List<String>, days: Int?): Boolean {
        val save = JSONObject().put("op", "save").put("groups", JSONArray(kinds)).put("days", days ?: JSONObject.NULL).put("now", System.currentTimeMillis())
        val stored = try {
            (JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("restore", save).toString())).nextValue() as JSONObject).opt("ret") == true
        } catch (e: CoreFault) {
            Log.w("RestoreQuestion", "choice not stored: ${e::class.simpleName}")
            false
        }
        if (stored) onChosen()
        return stored
    }

    /** Offers and the question itself lie in the account card; the call comes on the core's thread. */
    fun subscribe(onChange: () -> Unit): () -> Unit {
        val id = core.subscribe(object : ChangeListener {
            override fun changed(card: UByte) {
                if (card == CARD_ACCOUNT) onChange()
            }
        })
        return { core.unsubscribe(id) }
    }

    private fun question(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "restore", q)
}
