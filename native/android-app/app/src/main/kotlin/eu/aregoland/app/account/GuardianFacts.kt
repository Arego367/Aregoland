package eu.aregoland.app.account

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.personInputs
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * What a child device knows about the guardians who send it something (card
 * 11, covers 4478k/4478q) — the web's `isMyGuardianDevice`,
 * `isClaimedGuardianDevice` (`share-consent.ts`), `isVerwalterConfirmedByServer`
 * (`identity.ts`) and `resolveGuardianPublicKey` (`use-child-actions.ts`).
 * Every rule is the core's; this class only gathers the facts it asks with.
 * Blocking (core store): off the main thread.
 */
class GuardianFacts(private val core: AppCore) {
    private val own = OwnFacts(core)

    /** `getVerwalter`: the guardian ids the account stores. */
    internal fun guardians(): List<String> {
        val a = (core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "guardians")) as? String)?.let(::JSONArray) ?: return emptyList()
        return (0 until a.length()).mapNotNull { a.opt(it)?.takeIf { v -> v != JSONObject.NULL }?.toString() }
    }

    /**
     * `accountGuardianNames`: the guardians by name, never by id (P14); who has
     * no name here is left out. [shareable] is the form for a text that leaves
     * the phone: without my own nickname for them (0.84, 1727al).
     */
    fun names(shareable: Boolean): List<String> {
        val facts = NameFacts(core)
        return guardians().mapNotNull { id ->
            facts.known(id, withLocalNickname = !shareable)
                ?: (facts.fact("deviceRoster", id) as? String)?.let { facts.known(it, withLocalNickname = !shareable) }
        }.distinct()
    }

    /**
     * `isMyGuardianDevice`: card 4 `consent` q `device` — each guardian with
     * its anchor and whether [signer] is of the same person (card 4 `persons`
     * `targets` over the proven index, the native `isSenderAccountProven`).
     */
    fun myGuardian(signer: String): Boolean {
        if (signer.isEmpty()) return false
        val facts = JSONArray()
        for (id in guardians()) {
            val anchored = core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "anchored").put("id", id)) == true
            val proven = id == signer || samePerson(id).contains(signer)
            facts.put(JSONObject().put("id", id).put("anchored", anchored).put("proven", proven))
        }
        return core.ask(
            CARD_PEOPLE, "consent",
            JSONObject().put("q", "device").put("signer", JSONObject.quote(signer)).put("child", own.childAccount()).put("guardians", facts.toString()),
        ) == true
    }

    /**
     * `isSenderMyGuardian`: card 4 `consent` q `guardian` — an anchored
     * guardian of this child account whom [proven] places on the line.
     */
    fun guardianOnLine(proven: (String) -> Boolean): Boolean {
        val facts = JSONArray()
        for (id in guardians()) {
            val anchored = core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "anchored").put("id", id)) == true
            facts.put(JSONObject().put("id", id).put("anchored", anchored).put("proven", proven(id)))
        }
        return core.ask(CARD_PEOPLE, "consent", JSONObject().put("q", "guardian").put("child", own.childAccount()).put("guardians", facts.toString())) == true
    }

    /** `isClaimedGuardianDevice`: a device a roster of my guardians names, proven or not (card 4 `consent` q `claimed`). */
    fun claimed(id: String): Boolean {
        if (id.isEmpty()) return false
        val rosters = JSONArray()
        for (g in guardians()) {
            val devices = (core.ask(CARD_ACCOUNT, "rosters", JSONObject().put("q", "devices").put("contact", g)) as? String)?.let(::JSONArray) ?: JSONArray()
            val ids = JSONArray()
            for (i in 0 until devices.length()) ids.put(devices.optJSONObject(i)?.opt("deviceId")?.takeIf { it is String } ?: JSONObject.NULL)
            rosters.put(JSONArray().put(g).put(ids))
        }
        return core.ask(CARD_PEOPLE, "consent", JSONObject().put("q", "claimed").put("id", JSONObject.quote(id)).put("rosters", rosters.toString())) == true
    }

    /** `isVerwalterConfirmedByServer` (1346): card 2 `identity` q `confirmedByServer`. */
    fun confirmed(): Boolean = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "confirmedByServer")) == true

    private fun samePerson(id: String): Set<String> {
        val input = core.personInputs()
        val q = JSONObject().put("q", "targets").put("id", id).put("extra", JSONArray())
            .put("rosters", input.getJSONArray("rosters").toString())
            .put("verbund", input.getJSONArray("verbund").toString())
            .put("pairs", input.getJSONArray("pairs").toString())
        val a = core.ask(CARD_PEOPLE, "persons", q).orNull() as? JSONArray ?: return emptySet()
        return (0 until a.length()).map { a.getString(it) }.toSet()
    }

    /** `resolveGuardianPublicKey` before the frame's own key: the contact's, else the learned one. */
    fun knownKey(id: String): JSONObject? {
        if (id.isEmpty()) return null
        NameFacts(core).contacts().firstOrNull { it.optString("deviceId") == id }?.optJSONObject("publicKeyJwk")?.let { return it }
        return (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "learned").put("device", id)).orNull() as? String)?.let(::JSONObject)
    }

    /**
     * `resolveGuardianPublicKey`: the known key, else the frame's own [fallback]
     * when it certifies itself for [id] (card 2 `sealKeys` q `keyFits`) — then
     * learned. Null when neither holds.
     */
    fun resolveKey(id: String, fallback: JSONObject?): JSONObject? {
        knownKey(id)?.let { return it }
        if (id.isEmpty() || fallback == null) return null
        val fits = core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "keyFits").put("device", id).put("jwk", fallback.toString())) == true
        if (!fits) return null
        learn(id, fallback)
        return fallback
    }

    /** `storeLearnedIdentityKey`: a self-certifying key (checked before). */
    fun learn(id: String, jwk: JSONObject) {
        runCatching { core.act(CARD_ACCOUNT, JSONObject().put("sealKeys", JSONObject().put("op", "store").put("device", id).put("jwk", jwk.toString())).toString()) }
    }
}
