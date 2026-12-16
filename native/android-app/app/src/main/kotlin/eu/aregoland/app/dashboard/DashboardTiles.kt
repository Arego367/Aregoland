package eu.aregoland.app.dashboard

import android.util.Log
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.core.AppCore
import eu.aregoland.core.ChangeListener
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * What the native start page shows, all read from the core (card 3 3.3 „Tile
 * configuration", 0.1.22; cover 4477d) — the same questions as the web's
 * `DashboardScreen`:
 *
 *  * the person's tile list per device (card 3 part `tiles`, `prefs`; the
 *    device id is card 2's identity, none without one → the default list);
 *  * the column count (`columns`, 2 or 3);
 *  * card 0's tile gate (part `fsk`, `tileShown`) with the inputs that other
 *    cards own (`childWorldOff` card 2 `guardianLock`, `spacesTileHidden`
 *    card 6 `roles`); `appleApp` is always false here.
 *
 * [shown] is the grid: visible by the person's choice AND let through by the
 * gate. A tile the gate holds back is not drawn at all (no grey tile, FSK).
 * Like the web's gate this is hiding, not protection.
 */
class DashboardTiles(private val core: AppCore) {

    /** One entry of the person's list (`DashboardTilePref`). */
    data class Tile(
        val id: String,
        val visible: Boolean,
        /** Own name, already trimmed and capped by the core; null = the module's name. */
        val customLabel: String? = null,
        /** One of the 8 palette tones; null = the module's tone. */
        val customTone: String? = null,
        /** A key of the curated icon set; null = the module's glyph. */
        val customIcon: String? = null,
        val hasImage: Boolean = false,
    )

    /** The other cards' reasons the gate takes as inputs (card 0 `TileInputs`). */
    data class GateInputs(val childWorldOff: Boolean, val spacesTileHidden: Boolean, val appleApp: Boolean = false)

    /** The person's list in its order, hidden tiles included. */
    fun prefs(): List<Tile> {
        val text = ask(CARD_DASHBOARD, JSONObject().put("tiles", JSONObject().put("q", "prefs").put("device", deviceId() ?: JSONObject.NULL))) as String
        val list = JSONArray(text)
        return (0 until list.length()).map { i ->
            val o = list.getJSONObject(i)
            Tile(
                id = o.getString("id"),
                visible = o.optBoolean("visible", true),
                customLabel = o.optString("customLabel").ifEmpty { null },
                customTone = o.optString("customTone").ifEmpty { null },
                customIcon = o.optString("customIcon").ifEmpty { null },
                hasImage = o.optBoolean("hasImage", false),
            )
        }
    }

    /** 2 or 3 (725), per device. */
    fun columns(): Int =
        (ask(CARD_DASHBOARD, JSONObject().put("tiles", JSONObject().put("q", "columns").put("device", deviceId() ?: JSONObject.NULL))) as Number).toInt()

    /** The gate's inputs as the core answers them now. */
    fun gateInputs(): GateInputs = GateInputs(childWorldOff = childWorldOff(), spacesTileHidden = spacesTileHidden())

    /** Would the start page show tile [id] for this account (the person's own choice aside)? */
    fun tileShown(id: String, inputs: GateInputs = gateInputs()): Boolean =
        ask(CARD_APP, JSONObject().put("fsk", JSONObject().put("q", "tileShown").put("id", id).put("inputs", inputs.json()))) == true

    /**
     * The tile the app opens on (cover 6417; card 3 `start` op `boot`, the
     * web's App.tsx): the stored start screen when the gate lets it through —
     * not past the age level, the guardian's world lever or the hidden house
     * tile (1057d, 2942j) — as its tile id. Null: the start page (nothing
     * stored, „dashboard", or a screen the gate refuses — silently, as
     * everywhere with FSK). An old stored name is written back renamed.
     */
    fun startTile(): String? = runCatching {
        val reachable = JSONArray(startChoices())
        val boot = JSONTokener(core.act(CARD_DASHBOARD, JSONObject().put("start", JSONObject().put("op", "boot").put("reachable", reachable)).toString())).nextValue() as JSONObject
        if (!boot.optBoolean("chosen")) return@runCatching null
        ask(CARD_APP, JSONObject().put("fsk", JSONObject().put("q", "tileForScreen").put("screen", boot.getString("screen")))) as? String
    }.onFailure { Log.w(TAG, "start screen unread", it) }.getOrNull()

    /**
     * The start screens this account may open, in card 3's order: its choices
     * the age level does not block and the gate lets through (`screenBlocked`,
     * `tileReachable`) — the app start's list and the settings page's
     * („App öffnet mit", 6422f: a refused screen is not offered at all).
     */
    fun startChoices(): List<String> {
        val inputs = gateInputs().json()
        val choices = ask(CARD_DASHBOARD, JSONObject().put("start", JSONObject().put("q", "choices"))) as JSONArray
        return (0 until choices.length()).map(choices::getString).filter { screen ->
            ask(CARD_APP, JSONObject().put("fsk", JSONObject().put("q", "screenBlocked").put("screen", screen))) != true &&
                ask(CARD_APP, JSONObject().put("fsk", JSONObject().put("q", "tileReachable").put("screen", screen).put("inputs", inputs))) == true
        }
    }

    /** The stored start screen through the shelf (`savedStartScreen`); null when none. */
    fun savedStartScreen(): String? = ask(CARD_DASHBOARD, JSONObject().put("start", JSONObject().put("q", "saved"))) as? String

    /** The person's own choice (`saveStartScreen`); true when it landed in the store. */
    fun saveStartScreen(screen: String): Boolean =
        JSONTokener(core.act(CARD_DASHBOARD, JSONObject().put("start", JSONObject().put("op", "save").put("screen", screen)).toString())).nextValue() == true

    private fun GateInputs.json(): JSONObject = JSONObject()
        .put("childWorldOff", childWorldOff)
        .put("spacesTileHidden", spacesTileHidden)
        .put("appleApp", appleApp)

    /** The grid: the person's visible tiles the gate lets through, in their order. */
    fun shown(): List<Tile> {
        val inputs = gateInputs()
        return prefs().filter { it.visible && tileShown(it.id, inputs) }
    }

    /**
     * Calls [onChange] whenever the core changed a card the start page reads
     * (0 gate, 2 identity/guardian, 3 tiles, 6 houses). Returns the
     * unsubscribe. The call comes on the core's thread.
     */
    fun subscribe(onChange: () -> Unit): () -> Unit {
        val id = core.subscribe(listenerFor(onChange))
        return { core.unsubscribe(id) }
    }

    /**
     * The listener [subscribe] hands to the core: it passes on only the cards
     * the start page reads. Its own function so the JVM tests can check the
     * filter — under Robolectric the core's callback table belongs to the
     * first sandbox that loaded the library, so a callback from the core into
     * a later test class finds no handle there („UniffiHandleMap: Invalid
     * handle"); on the phone there is one class loader.
     */
    internal fun listenerFor(onChange: () -> Unit): ChangeListener = object : ChangeListener {
        override fun changed(card: UByte) {
            // Nothing may leave a callback the core calls: a Throwable crossing back into Rust aborts the process (4477ay).
            if (card in WATCHED) runCatching { onChange() }
        }
    }

    // ---- the gate's inputs, each the web's own question ----

    private fun deviceId(): String? {
        val answer = JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue()
        val text = answer as? String ?: return null
        return JSONObject(text).optString("deviceId").ifEmpty { null }
    }

    private fun fsk(q: String): Any? = ask(CARD_APP, JSONObject().put("fsk", JSONObject().put("q", q)))

    private fun identity(q: String): Any? = ask(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("q", q)))

    private val own = OwnFacts(core)

    /** `isChildAccount` (child-lock.ts): the core's rule over the stored flag and the server's word. */
    private fun childAccount(): Boolean = own.childAccount()

    /** `isChildWorldOff`: the guardian's world switch reads "off" (694). */
    private fun childWorldOff(): Boolean = own.gate("worldMode") == "off"

    /**
     * `isSpacesTileHidden` (space-join-guardian.ts, 1129b): card 6 part
     * `roles`, asked again with the answers to what it needs, as the web's
     * `houseRoles` does. A need nobody here answers leaves the tile shown
     * (hiding, not protection) and is logged.
     */
    private fun spacesTileHidden(): Boolean = try {
        houseRoles("isSpacesTileHidden") == true
    } catch (t: UnansweredNeed) {
        Log.w(TAG, "spacesTileHidden: ${t.message}")
        false
    }

    internal fun houseRoles(op: String): Any? {
        val answers = JSONObject()
        repeat(MAX_ROUNDS) {
            val q = JSONObject().put("q", op).put("clock", System.currentTimeMillis().toString()).put("answers", answers)
            val done = ask(CARD_HOUSE, JSONObject().put("roles", q))
            val need = (done as? JSONObject)?.optJSONArray("need")
            if (need == null) {
                val text = done as? String ?: return null
                return JSONTokener(text).nextValue()
            }
            for (i in 0 until need.length()) {
                val n = need.getJSONObject(i)
                answers.put(n.getString("key"), houseRule(n.getString("fn")) ?: JSONObject.NULL)
            }
        }
        throw UnansweredNeed("$op still needs answers after $MAX_ROUNDS rounds")
    }

    /** The rules `LIVE_SPACE_JOIN_FACTS` answers on the web. */
    private fun houseRule(fn: String): Any? = when (fn) {
        "fsk" -> fsk("level")
        "guardians" -> JSONArray(identity("guardians") as String)
        "confirmed" -> identity("confirmed") == true
        "child" -> childAccount()
        "unverified" -> fsk("unverified") == true
        else -> throw UnansweredNeed("no answer for $fn")
    }

    internal class UnansweredNeed(message: String) : Exception(message)

    /** One question, its JSON answer read (a JSON text answer stays a String). */
    private fun ask(card: UByte, question: JSONObject): Any? =
        JSONTokener(core.query(card, question.toString())).nextValue()

    companion object {
        private const val TAG = "aregoland-dashboard"
        private const val MAX_ROUNDS = 8
        const val CARD_APP: UByte = 0u
        const val CARD_ACCOUNT: UByte = 2u
        const val CARD_DASHBOARD: UByte = 3u
        const val CARD_HOUSE: UByte = 6u
        private val WATCHED: Set<UByte> = setOf(CARD_APP, CARD_ACCOUNT, CARD_DASHBOARD, CARD_HOUSE)
    }
}
