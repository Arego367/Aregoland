package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.RequestAnswer
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The child status the server names at sign-in, on the native app (card 11,
 * cover 4478u) — the web's `auth_ok` branch in `use-inbox-listener.ts`
 * (287/834/605b/441l, 1346). Without it card 2 `identity` q `guardians`
 * stays empty and `confirmedByServer` false on an Android child, and every
 * guardian frame ([ChildRevoke], [ChildSettings], the relay) is dropped.
 *
 * Every rule is the core's:
 *
 *  * `is_child` present (the server sent the sensitive fields, the owner's
 *    proof held): card 2 `identity` `serverChild` with the claimed guardians
 *    and the ones anchored on this device out of band (card 4 `family` q
 *    `anchored`). Only anchored guardians are taken (834); on „no child" the
 *    guardians that stood come back as `grandfather` and are anchored (card 4
 *    `family` `addAnchor`), so a transient false heals with the next sign-in;
 *    a real loss of a child state relocks (card 0 `fsk` `relock`, 441l).
 *  * `guardian_confirmed` (1346): card 2 `identity` `setConfirmed`.
 *
 *  * An account that is a child already (4476el, the web's 448ax): a guardian
 *    the server names, anchored here and missing in the list, is added (card 2
 *    `identity` `setKind`), an open request to it is settled (`childLinkPending`
 *    `clear`), and who was named without an anchor is noted for „Deine Familie"
 *    (`guardianNotes`). The same again when an anchor arrives from an own
 *    device ([GuardianAnchors.onTaken]): on a phone the child connected itself
 *    it comes after the sign-in. The answer's `guardian_confirmed` stays
 *    (`named`), and the guardian is asked for what he holds ([onLate], 4477apn).
 *  * `family_contacts` (1021k): every one passes the child's lock (card 2
 *    `guardianLock` `approve`), and becomes a contact once its key is known
 *    (374/454ax: the id is the key's own fingerprint, a foreign key never fits).
 *
 * Not here: the account's age level and AL-ID from the server (the web asks
 * them over `/whoami` with the owner's proof, 1301b — the native account
 * truth is its own piece), and the linking moment (`child_linked`, with the
 * pull once the guardian is confirmed) — a native child account cannot be
 * linked yet (4478b).
 */
class ChildStatus internal constructor(private val core: AppCore, private val answers: () -> RequestAnswer) {
    private val anchors = GuardianAnchors(core)
    private val facts = GuardianFacts(core)

    /** The guardians of the last proven sign-in answer; null when none named them or a link ended since. */
    private var named: JSONArray? = null

    init {
        GuardianAnchors.onTaken = {
            safely("anchor") {
                val before = facts.guardians()
                synchronized(this) { named?.let { guardians(true, it) } }
                if (facts.guardians() != before) onLate()
            }
        }
    }

    /**
     * The line's frames ([ServerFrames]): only the sign-in answer. Taken on the
     * reader's own thread and listened FIRST, so the guardians stand before
     * any other listener reads them for the same `auth_ok` (the kept settings'
     * replay, [ChildSettings]).
     */
    fun onFrame(type: String, frame: JSONObject) {
        when (type) {
            "auth_ok" -> {
                safely("status") { synchronized(this) { take(frame) } }
                safely("family contacts") { familyContacts(frame) }
            }
            // A guardian who went must not come back with an anchor that arrives later; the next sign-in names who is left.
            "child_unlinked", "child_detached" -> synchronized(this) { named = null }
        }
    }

    private fun take(msg: JSONObject) {
        if (msg.has("is_child")) {
            val isChild = when (val v = msg.opt("is_child")) {
                is Boolean -> v
                is Number -> v.toDouble() != 0.0
                is String -> v.isNotEmpty()
                JSONObject.NULL, null -> false
                else -> true
            }
            val claimed = msg.optJSONArray("guardians") ?: JSONArray()
            named = claimed.takeIf { isChild }
            guardians(isChild, claimed)
        }
        val confirmed = msg.opt("guardian_confirmed")
        if (confirmed is Boolean) act(CARD_ACCOUNT, "identity", JSONObject().put("op", "setConfirmed").put("value", confirmed))
    }

    private fun guardians(isChild: Boolean, claimed: JSONArray) {
        val ids = (0 until claimed.length()).mapNotNull { (claimed.opt(it) as? String)?.ifEmpty { null } }
        val anchored = ids.filter(anchors::anchored)
        val r = act(CARD_ACCOUNT, "identity", JSONObject().put("op", "serverChild").put("isChild", isChild).put("guardians", claimed).put("anchors", JSONArray(anchored))) as? JSONObject
        val grandfather = r?.optJSONArray("grandfather") ?: JSONArray()
        for (i in 0 until grandfather.length()) anchors.add(grandfather.getString(i))
        if (r?.optBoolean("lost") == true) {
            Log.i(TAG, "status: guardian lost, relock")
            act(CARD_APP, "fsk", JSONObject().put("op", "relock"))
        }
        if (isChild) {
            val held = facts.guardians()
            for (id in anchored) if (id !in held) act(CARD_ACCOUNT, "identity", JSONObject().put("op", "setKind").put("id", id).put("named", true))
            for (id in ids) act(CARD_ACCOUNT, "childLinkPending", JSONObject().put("op", "clear").put("parent", id))
            act(CARD_ACCOUNT, "guardianNotes", JSONObject().put("op", "noteClaimed").put("claimed", claimed).put("anchored", JSONArray(anchored)))
        } else {
            act(CARD_ACCOUNT, "guardianNotes", JSONObject().put("op", "clearDropped"))
        }
        Log.i(TAG, "status: child=$isChild anchored=${anchored.size}/${claimed.length()}")
    }

    /** `syncFamilyContacts` (417k/1021k): guardian and child know each other without a request. */
    private fun familyContacts(msg: JSONObject) {
        val list = msg.optJSONArray("family_contacts") ?: return
        val me = core.myDeviceId() ?: return
        val live = msg.optJSONObject("keys")
        val stored = NameFacts(core).contacts().associateBy { it.optString("deviceId") }
        for (i in 0 until list.length()) {
            val person = list.optJSONObject(i) ?: continue
            val id = (person.opt("deviceId") as? String)?.takeIf { it.isNotEmpty() && it != me } ?: continue
            act(CARD_ACCOUNT, "guardianLock", JSONObject().put("op", "approve").put("id", id))
            val alId = (person.opt("al_id") as? String)?.ifEmpty { null }
            // 1187: a device id is no name; without one the row says the AL-ID.
            val name = (person.opt("displayName") as? String)?.takeIf { it.isNotEmpty() && core.ask(CARD_PEOPLE, "small", JSONObject().put("q", "isDeviceId").put("id", it)) != true } ?: alId.orEmpty()
            val contact = stored[id]
            if (contact == null) {
                val key = facts.resolveKey(id, person.optJSONObject("publicKeyJwk") ?: live?.optJSONObject(id)) ?: continue
                answers().takePairing(JSONObject().put("deviceId", id).put("displayName", name).put("publicKeyJwk", key), alId)
            } else if (name.isNotEmpty() && (contact.opt("displayName") as? String).orEmpty().trim().let { it.isEmpty() || it == id }) {
                act(CARD_PEOPLE, "contacts", JSONObject().put("op", "updateName").put("id", id).put("name", JSONObject.quote(name)).put("me", me))
            }
        }
    }

    private fun safely(what: String, run: () -> Unit) {
        try {
            run()
        } catch (e: Exception) {
            Log.w(TAG, "$what failed: ${e.javaClass.simpleName}")
        }
    }

    private fun act(card: UByte, part: String, action: JSONObject): Any? =
        JSONTokener(core.act(card, JSONObject().put(part, action).toString())).nextValue()

    companion object {
        private const val TAG = "ChildStatus"

        /** Set by [ChildPulls]: a guardian stands since his anchor came, after the sign-in that named him. */
        @Volatile internal var onLate: () -> Unit = {}
    }
}
