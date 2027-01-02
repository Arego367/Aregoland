package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.app.live.NotYet
import eu.aregoland.app.live.syncChanged
import eu.aregoland.app.live.syncRemoved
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
 * Who else is guardian of a child stands only in this raw answer, no store
 * keeps it: [others] is what the last proven answer of this run said (cover
 * 7283c), so „nobody else" is never claimed from memory.
 *
 * Blocking (core store): off the main thread.
 */
internal class LinkedChildren(private val core: AppCore) {
    /** The guardians beside me on one child device; [senior] = those who are it longer than I am. */
    class Others(val ids: List<String>, val senior: Set<String>)

    @Volatile
    private var guardians: Map<String, Others> = emptyMap()

    /** Null: no proven answer of this run named the child yet. */
    fun others(child: String): Others? = guardians[child]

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
        guardians = othersOf(raw)
        val rows = JSONArray(aliases(JSONObject().put("q", "rawRows").put("raw", raw)) as String)
        val done = act(
            CARD_PEOPLE, "family",
            JSONObject().put("op", "saveServer").put("raw", raw.toString())
                .put("aliases", aliases(JSONObject().put("q", "aliasMap").put("rows", rows).put("plain", false)) as String)
                .put("shared", (core.ask(CARD_PEOPLE, "sharedProfiles", JSONObject().put("q", "map")) ?: JSONObject()).toString())
                .put("me", core.myDeviceId() ?: JSONObject.NULL),
        ) as? JSONObject
        val cleaned = done?.opt("cleaned") as? String ?: return
        remember(cleaned)
        keepYeses(cleaned, raw.length())
        Log.i(TAG, "linked children: ${JSONArray(cleaned).length()} devices")
    }

    private fun othersOf(raw: JSONArray): Map<String, Others> = buildMap {
        for (i in 0 until raw.length()) {
            val row = raw.optJSONObject(i) ?: continue
            val id = (row.opt("child_id") as? String)?.ifEmpty { null } ?: continue
            // A server that does not say leaves it unknown.
            val ids = row.optJSONArray("co_guardians") ?: continue
            put(id, Others(texts(ids), texts(row.optJSONArray("co_guardians_senior")).toSet()))
        }
    }

    private fun texts(list: JSONArray?): List<String> = (0 until (list?.length() ?: 0)).mapNotNull { list!!.opt(it) as? String }

    /** `removeLinkedChildFromCache` and `removeChildProfile`: a child device that is no longer mine leaves this device. */
    fun remove(child: String) {
        val left = act(CARD_PEOPLE, "family", JSONObject().put("op", "removeChild").put("id", child)) as? String ?: return
        remember(left)
        act(CARD_PEOPLE, "family", JSONObject().put("op", "removeProfile").put("id", child))
        core.syncRemoved(POT_PROFILES, child)
        guardians = guardians - child
    }

    /**
     * My yeses to a co-guardian witness only for a child of mine (4616a): those
     * of a child the proven list no longer names go. Which ids stay is the
     * core's rule; null = the server has children and this device lists none,
     * then nothing is touched.
     */
    private fun keepYeses(cleaned: String, serverChildren: Int) {
        val rows = JSONArray(cleaned)
        val earlier = JSONObject(aliases(JSONObject().put("q", "aliasMap").put("rows", rows).put("plain", false)) as String)
        val known = JSONArray()
        for (i in 0 until rows.length()) {
            val row = rows.getJSONObject(i)
            known.put(JSONObject().put("groupId", row.opt("groupId") ?: JSONObject.NULL).put("aliases", earlier.optJSONArray(row.optString("childId")) ?: JSONArray()))
        }
        val keep = core.ask(CARD_ACCOUNT, "guardianMirror", JSONObject().put("q", "keepIds").put("rows", known).put("serverChildCount", serverChildren)).orNull() as? JSONArray ?: return
        act(CARD_ACCOUNT, "childConsent", JSONObject().put("op", "forgetCoGuardianChildren").put("keep", keep))
    }

    /** `rememberChildAliases` over the complete list [rows]; what the memory learned is noted for the own devices. */
    private fun remember(rows: String) {
        val learned = (act(CARD_ACCOUNT, "childAliases", JSONObject().put("op", "remember").put("rows", rows)) as? JSONObject)
            ?.takeIf { it.optBoolean("stored") }?.optJSONArray("learned") ?: return
        if (learned.length() > 0) noteLearned(texts(learned).toSet())
    }

    /**
     * `reapplyChildOwnNamesToCache` (2958ij): the child's contact card, its
     * contact entry from an own device or its profile brought its name; the
     * list, fetched before that (after „Bestätigen", on joining), still has none.
     */
    fun reapplyNames() {
        val rows = JSONArray(core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "children")) as String)
        if (rows.length() == 0) return
        act(
            CARD_PEOPLE, "family",
            JSONObject().put("op", "reapplyOwn")
                .put("aliases", aliases(JSONObject().put("q", "aliasMap").put("rows", rows).put("plain", false)) as String)
                .put("shared", (core.ask(CARD_PEOPLE, "sharedProfiles", JSONObject().put("q", "map")) ?: JSONObject()).toString())
                .put("me", core.myDeviceId() ?: JSONObject.NULL),
        )
    }

    /** The memory of the children's devices, one entry per child device (`readChildAliasMemory`). */
    fun memory(): List<JSONObject> {
        val all = JSONArray(aliases(JSONObject().put("q", "memory")) as String)
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }
    }

    /**
     * An own device's entry (pot [POT_ALIASES], 4476bs): folded in, never
     * replaced, the core's rule (`mergeChildAliasMemory`). A new way may open
     * a name filed under the child's old device (`reapplyChildProfilesToCache`).
     */
    fun takeMemory(item: JSONObject): Boolean {
        val done = act(CARD_ACCOUNT, "childAliases", JSONObject().put("op", "merge").put("item", item.toString())) as? JSONObject
        if (done?.optBoolean("merged") != true) return false
        if (!done.optBoolean("stored")) throw NotYet()
        val rows = JSONArray(core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "children")) as String)
        act(
            CARD_PEOPLE, "family",
            JSONObject().put("op", "reapplyProfiles").put("aliases", aliases(JSONObject().put("q", "aliasMap").put("rows", rows).put("plain", false)) as String),
        )
        return true
    }

    private fun noteLearned(ids: Set<String>) {
        for (item in memory()) {
            val id = item.optString("childId")
            if (id in ids) core.noteForOwnDevices(POT_ALIASES, id, item.optString("changedAt"))
        }
    }

    private fun aliases(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "childAliases", q)

    private fun act(card: UByte, part: String, action: JSONObject): Any? =
        JSONTokener(core.act(card, JSONObject().put(part, action).toString())).nextValue().orNull()

    companion object {
        private const val TAG = "LinkedChildren"

        /** The pot of the children's device memory (`child-alias-memory-sync.ts`). */
        const val POT_ALIASES = "child_alias_memory"

        /** The pot of the children's profiles (`child-profile-sync.ts`). */
        const val POT_PROFILES = "child_profile"
    }
}

/** `syncUpsert`: a changed record goes to the own devices. */
internal fun AppCore.noteForOwnDevices(pot: String, id: String, stamp: String) = syncChanged(pot, id, stamp)
