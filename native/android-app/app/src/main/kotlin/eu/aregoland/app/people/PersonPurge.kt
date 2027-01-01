package eu.aregoland.app.people

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.live.syncRemoved
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * „Kontakt entfernen" — the web's `purgePersonLocally` (`person-purge.ts`,
 * 1589/3641; card 4 4.140, cover 4477bl): a person goes from this device,
 * with every device of the same person, not hidden but gone (R6, S12).
 *
 * Every rule is the core's:
 *
 *  * whom it takes: card 4 `persons` `targets` — the named id, every device
 *    of the same person in the PROVEN index (the shared contact device lists,
 *    the proven kinship pairs; no server family groups — the native app asks
 *    the server for none), never the empty id;
 *  * what it clears, in which order: card 4 `purge` `plan`, mode `person`.
 *
 * Each step runs on the store that holds it on this device:
 *
 *  * `contact` — the contact (`contacts` `remove`; nothing stored, nothing
 *    more), its own note (`notes` `delete`), its device list (card 2
 *    `rosters` `remove`), the removal note for my other devices (card 2
 *    `sync` `remove`, pot `contact` — `removeContact` → `syncRemove`);
 *  * `categories` — the categories (`categories` `removeLocal`) and, only when
 *    one stood, their removal note (pot `contact_category`);
 *  * `note` — the person's removal note (pot `person_removed`, 3641);
 *  * `status`, `chat` — `chats` `deleteStatus`, `remove`;
 *  * `roster` — card 2 `rosters` `remove`; `kids` — `persons` `kids`;
 *    `deviceNames` — card 2 `rosters` `forgetPeerNames`;
 *  * `consents` — the co-guardians I agreed to for a child of that id (card 2
 *    `childConsent` `forgetCoGuardianChildren`).
 *
 * A removal note is written to the core's history, its tombstone stands, and
 * it goes to the own devices where the kind has its row in the pot table
 * ([eu.aregoland.app.live.SyncPots]).
 *
 * Not on Android, because the native app holds none of these stores yet (they
 * are the web's browser storage; the native store read, card 0 `local`, is
 * read-only): the call log and its seen mark (`callLog`, `callsSeen`), the
 * 1:1 room's history (`pairRoom` — no native chat yet, 4477u), the shared
 * profile (`sharedProfile`), the guardian target (`guardianTarget`), „zuletzt
 * gesehen" (`lastSeen`), and the call grants of my children (`callGrants`,
 * and `removeContact`'s own grant revoke — the native app gives none yet,
 * 7283f). A step the plan names that this
 * list does not know throws, as on the web.
 */
class PersonPurge(private val core: AppCore) {

    /** Purges [id] and every device of the same person, with the devices the caller [knows] beside it. Returns the ids purged. */
    fun person(id: String, knows: Collection<String> = emptyList()): Set<String> {
        val ids = targets(id, knows)
        purge("person", ids)
        return ids
    }

    /**
     * `person_removed` `applyRemove`: an own device purged [id], this one clears
     * its own traces. The contact itself and the lists came as removals of
     * their own. True when something lay here.
     */
    fun sister(id: String): Boolean {
        val held = traces().any { it.optString("id") == id }
        purge("sister", setOf(id))
        return held
    }

    /** `personTraces`: what this device still holds of people, each with its latest activity (no call log here yet). */
    fun traces(): List<JSONObject> {
        val all = JSONArray(core.ask(CARD_PEOPLE, "persons", JSONObject().put("q", "traces").put("calls", "[]")) as String)
        return (0 until all.length()).map(all::getJSONObject)
    }

    private fun purge(mode: String, ids: Set<String>) {
        val me = core.myDeviceId()
        val plan = people("purge", JSONObject().put("q", "plan").put("mode", mode).put("ids", JSONArray(ids)).put("me", me ?: JSONObject.NULL)) as JSONArray
        for (i in 0 until plan.length()) {
            val step = plan.getJSONArray(i)
            val op = step.getString(0)
            val target = step.opt(1).orNull() as? String
            run(op, target, ids)
        }
    }

    /**
     * `removeContact(id, "revoke")` + `removePersistedChat(id)`: one contact
     * a guardian took back on this child account (4478k, [eu.aregoland.app.account.ChildRevoke]) —
     * the contact with its note, device list and removal note, and its chat
     * row; not the person's other devices (the web removes only this one).
     */
    fun revoked(id: String) {
        removeContact(id)
        act(CARD_PEOPLE, "chats", JSONObject().put("op", "remove").put("id", id))
    }

    private fun run(op: String, id: String?, ids: Set<String>) {
        when (op) {
            "contact" -> removeContact(id!!)
            "categories" -> if (act(CARD_PEOPLE, "categories", JSONObject().put("op", "removeLocal").put("id", id)) == true) core.syncRemoved(POT_CONTACT_CATEGORY, id!!)
            "categoriesLocal" -> act(CARD_PEOPLE, "categories", JSONObject().put("op", "removeLocal").put("id", id))
            "note" -> core.syncRemoved(POT_PERSON_REMOVED, id!!)
            "status" -> act(CARD_PEOPLE, "chats", JSONObject().put("op", "deleteStatus").put("id", id))
            "chat" -> act(CARD_PEOPLE, "chats", JSONObject().put("op", "remove").put("id", id))
            "roster" -> act(CARD_ACCOUNT, "rosters", JSONObject().put("op", "remove").put("contact", id))
            "kids" -> act(CARD_PEOPLE, "persons", JSONObject().put("op", "kids").put("ids", JSONArray(ids)))
            "deviceNames" -> act(CARD_ACCOUNT, "rosters", JSONObject().put("op", "forgetPeerNames").put("ids", JSONArray(ids)))
            "consents" -> act(CARD_ACCOUNT, "childConsent", JSONObject().put("op", "forgetCoGuardianChildren").put("drop", JSONArray(ids)))
            in NOT_HELD -> Unit
            else -> throw IllegalStateException("purge: unknown step $op")
        }
    }

    /** `removeContact(id, "purge")`: the contact, its note and device list, then its removal note. */
    private fun removeContact(id: String) {
        core.dropContact(id)
        // The removal note stands even when nothing lay here any more (`syncRemove` after the early return).
        core.syncRemoved(POT_CONTACT, id)
    }

    /** `purgeTargets(id, [], gatherPersonInputs())`: card 4 `persons` `targets` over the proven index. */
    private fun targets(id: String, knows: Collection<String>): Set<String> {
        val input = core.personInputs()
        val q = JSONObject().put("q", "targets").put("id", id).put("extra", JSONArray(knows))
            .put("rosters", input.getJSONArray("rosters").toString())
            .put("verbund", input.getJSONArray("verbund").toString())
            .put("pairs", input.getJSONArray("pairs").toString())
        val a = people("persons", q) as JSONArray
        return (0 until a.length()).map { a.getString(it) }.toCollection(LinkedHashSet())
    }

    private fun people(part: String, q: JSONObject): Any? = core.ask(CARD_PEOPLE, part, q).orNull()

    private fun act(card: UByte, part: String, action: JSONObject): Any? =
        JSONTokener(core.act(card, JSONObject().put(part, action).toString())).nextValue()

    companion object {
        private const val POT_CONTACT = "contact"
        private const val POT_CONTACT_CATEGORY = "contact_category"
        internal const val POT_PERSON_REMOVED = "person_removed"

        /** The plan's steps on stores the native app does not hold yet (see the head). */
        private val NOT_HELD = setOf("callLog", "callsSeen", "pairRoom", "sharedProfile", "guardianTarget", "lastSeen", "callGrants")
    }
}
