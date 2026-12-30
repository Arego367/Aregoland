package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * A guardian's linked children on the native app (card 11 11.75, cover
 * 4478ak) — the web's `saveLinkedChildrenFromServer`
 * (`guardian-children.ts`). Which children are linked is the server's word,
 * told only to the proven owner of the account: the list comes from the
 * `/whoami` answer [AccountEnd] asks with the owner's proof.
 *
 * The rules are the core's: the names the server does not send and the keys
 * kept from before (card 4 `family` `saveServer`, with each child's other
 * device ids, card 2 `childAliases` `aliasMap`), and the memory of the
 * children's devices over the COMPLETE new list (`remember`, 1347h). What the
 * memory learned is noted for the own devices (pot `child_alias_memory`).
 *
 * Blocking (core store): off the main thread.
 */
internal class LinkedChildren(private val core: AppCore) {
    /**
     * Takes the list from the proven answer [body]. An answer without the
     * list (the proof was not accepted, 287) leaves the stored one as it is:
     * the core would read anything but a list as „no children".
     */
    fun take(body: String) {
        val raw = (JSONTokener(body).nextValue() as? JSONObject)?.optJSONArray("linked_children") ?: run {
            Log.i(TAG, "no children list in the proven answer, the stored one stays")
            return
        }
        val rows = JSONArray(aliases(JSONObject().put("q", "rawRows").put("raw", raw)) as String)
        val done = act(
            CARD_PEOPLE, "family",
            JSONObject().put("op", "saveServer").put("raw", raw.toString())
                .put("aliases", aliases(JSONObject().put("q", "aliasMap").put("rows", rows).put("plain", false)) as String)
                .put("shared", (core.ask(CARD_PEOPLE, "sharedProfiles", JSONObject().put("q", "map")) ?: JSONObject()).toString())
                .put("me", core.myDeviceId() ?: JSONObject.NULL),
        ) as? JSONObject
        val cleaned = done?.opt("cleaned") as? String ?: return
        val learned = (act(CARD_ACCOUNT, "childAliases", JSONObject().put("op", "remember").put("rows", cleaned)) as? JSONObject)
            ?.takeIf { it.optBoolean("stored") }?.optJSONArray("learned")
        if (learned != null && learned.length() > 0) noteLearned((0 until learned.length()).mapNotNull { learned.opt(it) as? String }.toSet())
        Log.i(TAG, "linked children: ${JSONArray(cleaned).length()} devices")
    }

    /**
     * `reapplyChildOwnNamesToCache` (2958ij): the child's contact card brought
     * its name; the list, fetched right after „Bestätigen", still has none.
     */
    fun reapplyNames() {
        val rows = JSONArray(core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "children")) as String)
        act(
            CARD_PEOPLE, "family",
            JSONObject().put("op", "reapplyOwn")
                .put("aliases", aliases(JSONObject().put("q", "aliasMap").put("rows", rows).put("plain", false)) as String)
                .put("shared", (core.ask(CARD_PEOPLE, "sharedProfiles", JSONObject().put("q", "map")) ?: JSONObject()).toString())
                .put("me", core.myDeviceId() ?: JSONObject.NULL),
        )
    }

    private fun noteLearned(ids: Set<String>) {
        val memory = JSONArray(aliases(JSONObject().put("q", "memory")) as String)
        for (i in 0 until memory.length()) {
            val item = memory.optJSONObject(i) ?: continue
            val id = item.optString("childId")
            if (id in ids) core.noteForOwnDevices(POT_ALIASES, id, item.optString("changedAt"))
        }
    }

    private fun aliases(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "childAliases", q)

    private fun act(card: UByte, part: String, action: JSONObject): Any? =
        JSONTokener(core.act(card, JSONObject().put(part, action).toString())).nextValue().orNull()

    private companion object {
        const val TAG = "LinkedChildren"

        /** The pot of the children's device memory (`child-alias-memory-sync.ts`). */
        const val POT_ALIASES = "child_alias_memory"
    }
}

/** `syncUpsert`: a changed record noted in the account's history (card 2 `sync` `upsert`), as the own devices get it. */
internal fun AppCore.noteForOwnDevices(pot: String, id: String, stamp: String) {
    val origin = ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "deviceName")).orNull() as? String ?: ""
    val note = JSONObject().put("op", "upsert").put("pot", pot).put("id", id).put("stamp", stamp)
        .put("hidden", false).put("vol", false).put("origin", origin).put("resend", false)
    act(CARD_ACCOUNT, JSONObject().put("sync", note).toString())
}
