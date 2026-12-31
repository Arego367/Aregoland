package eu.aregoland.app.account

import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.live.syncChanged
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The guardians witnessed out of band (card 4 part `family`, 834) — the web's
 * `guardian-anchors.ts`: a guardian the server names counts only when its id
 * stands here. An anchor set here goes to the own devices over the pot
 * `guardian_anchor`; one that comes from them is taken with its own time
 * ([take]), and [onTaken] looks again at the guardians the server named
 * before it came (4476el). Never removed because the server says so.
 */
internal class GuardianAnchors(private val core: AppCore) {

    fun anchored(id: String): Boolean =
        id.isNotEmpty() && core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "anchored").put("id", id)) == true

    /** `addGuardianAnchor`: stored first, then told to the own devices. False when the store refused it. */
    fun add(id: String, now: Long = System.currentTimeMillis()): Boolean {
        val r = act(JSONObject().put("op", "addAnchor").put("id", id).put("now", now)) as? JSONObject ?: return false
        (r.opt("entry") as? String)?.let {
            val entry = JSONObject(it)
            core.syncChanged(POT, id, entry.optString("updatedAt"), entry)
        }
        return r.optBoolean("ok")
    }

    fun list(): List<JSONObject> {
        val all = JSONArray(core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "anchors")).toString())
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }
    }

    /** An own device's anchor: newer wins, the core's rule. True when it lies here now. */
    fun take(item: JSONObject): Boolean {
        val taken = act(JSONObject().put("op", "takeAnchor").put("entry", item.toString())) == true
        if (taken) onTaken()
        return taken
    }

    /** An own device took back an anchor nobody confirmed (2943 D14). */
    fun drop(id: String): Boolean = act(JSONObject().put("op", "revokeAnchor").put("id", id).put("guardian", false)) == true

    private fun act(action: JSONObject): Any? =
        JSONTokener(core.act(CARD_PEOPLE, JSONObject().put("family", action).toString())).nextValue()

    companion object {
        const val POT = "guardian_anchor"

        /** Set by [ChildStatus]; called on the own-device sync's thread. */
        @Volatile var onTaken: () -> Unit = {}
    }
}
