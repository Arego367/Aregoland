package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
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
 * Not here: the account's age level and AL-ID from the server (the web asks
 * them over `/whoami` with the owner's proof, 1301b — the native account
 * truth is its own piece), and the linking moment (`child_linked`, with the
 * pull once the guardian is confirmed) — a native child account cannot be
 * linked yet (4478b).
 */
class ChildStatus(private val core: AppCore) {
    /**
     * The line's frames ([ServerFrames]): only the sign-in answer. Taken on the
     * reader's own thread and listened FIRST, so the guardians stand before
     * any other listener reads them for the same `auth_ok` (the kept settings'
     * replay, [ChildSettings]).
     */
    fun onFrame(type: String, frame: JSONObject) {
        if (type != "auth_ok") return
        try {
            take(frame)
        } catch (e: Exception) {
            Log.w(TAG, "status failed: ${e.javaClass.simpleName}")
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
            val anchors = JSONArray()
            for (i in 0 until claimed.length()) {
                val id = claimed.opt(i) as? String ?: continue
                if (id.isNotEmpty() && core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "anchored").put("id", id)) == true) anchors.put(id)
            }
            val r = act(CARD_ACCOUNT, "identity", JSONObject().put("op", "serverChild").put("isChild", isChild).put("guardians", claimed).put("anchors", anchors)) as? JSONObject
            val grandfather = r?.optJSONArray("grandfather") ?: JSONArray()
            for (i in 0 until grandfather.length()) {
                act(CARD_PEOPLE, "family", JSONObject().put("op", "addAnchor").put("id", grandfather.getString(i)).put("now", System.currentTimeMillis()))
            }
            if (r?.optBoolean("lost") == true) {
                Log.i(TAG, "status: guardian lost, relock")
                act(CARD_APP, "fsk", JSONObject().put("op", "relock"))
            }
            Log.i(TAG, "status: child=$isChild anchored=${anchors.length()}/${claimed.length()}")
        }
        val confirmed = msg.opt("guardian_confirmed")
        if (confirmed is Boolean) act(CARD_ACCOUNT, "identity", JSONObject().put("op", "setConfirmed").put("value", confirmed))
    }

    private fun act(card: UByte, part: String, action: JSONObject): Any? =
        JSONTokener(core.act(card, JSONObject().put(part, action).toString())).nextValue()

    private companion object {
        const val TAG = "ChildStatus"
    }
}
