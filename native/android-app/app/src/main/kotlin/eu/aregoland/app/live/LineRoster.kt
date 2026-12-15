package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.NameFacts
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * A contact's device roster coming in on the native line (card 0 0.135,
 * cover 6147, part 6147ci) — the web's `onDeviceRoster` (p2p-manager.ts),
 * its handler in `use-p2p-handlers.ts`, `handleIncomingDeviceRoster`
 * (`device-roster-share.ts`) and `saveContactRoster`
 * (`contact-device-rosters.ts`). Every decision is the core's:
 *
 * * whose key-succession chain is taken (card 0 `signalrx` `lineage`,
 *   1843s), learned under the line's peer (card 2 `lineage` absorb);
 * * who is a roster peer (a contact, a child of mine, a guardian of mine);
 * * the guardian line (834o: card 2 `rosterTrust` `guardian`, no TOFU), else
 *   the contact line: TOFU of the account key (`learn`, bound through card 4
 *   `contacts` `bindKey`), the signatures (`incoming`), the pin (`pinned`), the
 *   profiles only on the family line (`profiles`);
 * * storing (card 2 `rosters` `gate`, `stale`/`upgrade`, `save`), the proof
 *   (`rosterTrust` `attest`) and the self-certified entries (`rosterTrust`
 *   `kept`);
 * * the receipt (1817w): the STATE is acknowledged — `_obAttested` when every
 *   listed device is proven here, else `_ob` when a list of the contact lies
 *   here.
 *
 * Not on native yet, named in the trail: the names a guardian gives my
 * devices (941, `applyIncomingPeerProfiles`), a contact's Nest card
 * (4220az, part 6147l), the seal certificates (sealed sends are not on
 * native), and the guardian relay flush (4477cq).
 *
 * The session's proven ids per contact ([proven]) are this run's conclusion,
 * never read from disk (1606m), as on the web.
 */
class LineRoster(private val core: AppCore) {
    private val names = NameFacts(core)

    /**
     * Takes a roster that came over [room] from [peer]; answers the receipt
     * id to acknowledge (the packet ack), or null.
     */
    fun take(room: String, peer: String, text: String): String? {
        val msg = JSONObject(text)
        learnLineage(room, peer, msg)
        if (!isRosterPeer(peer)) {
            log(room, "roster from a peer that is no contact, child or guardian: not taken")
            return null
        }
        val saved = handle(room, peer, msg)
        val reported = strings(msg.optJSONArray("devices") ?: JSONArray()) { (it as? JSONObject)?.optString("deviceId")?.ifEmpty { null } }
        val attested = rows(rosters(JSONObject().put("q", "attested").put("contact", peer).put("ids", JSONArray(proven[peer].orEmpty()))))
            .mapNotNull { it.optString("deviceId").ifEmpty { null } }.toSet()
        val proved = reported.isNotEmpty() && reported.all { it in attested }
        val lies = proved || rows(rosters(JSONObject().put("q", "devices").put("contact", peer))).isNotEmpty()
        log(room, "roster ${if (saved) "stored" else "not stored"}; ${attested.size} proven")
        if (!lies) return null
        return msg.opt(if (proved) "_obAttested" else "_ob") as? String
    }

    /** 1843s: the chain is taken only from a peer this device has a relation to. */
    private fun learnLineage(room: String, peer: String, msg: JSONObject) {
        val lineage = msg.opt("accountKeyLineage")
        val ask = { f: JSONObject? ->
            val a = JSONObject().put("peer", true).put("lineage", lineage ?: JSONObject.NULL)
            if (f != null) a.put("f", f)
            core.ask(CARD_APP, "signalrx", JSONObject().put("q", "lineage").put("a", a.toString())) as JSONObject
        }
        var v = ask(null)
        if (v.has("need")) {
            val f = JSONObject().put("rosterPeer", isRosterPeer(peer))
            v = ask(f)
            if (v.has("need")) v = ask(f.put("contactDevice", findContact(peer) != null))
        }
        if (v.optString("v") == "absorb") absorb(peer, msg)
        else if (v.optString("v") == "stranger") log(room, "key chain from a stranger: not taken")
    }

    /** `handleIncomingDeviceRoster`: true when the list was written. */
    private fun handle(room: String, peer: String, msg: JSONObject): Boolean {
        absorb(peer, msg)
        val wire = msg.toString()
        if (peer in guardians()) {
            if (msg.optString("senderDeviceId") != peer) return false.also { log(room, "guardian roster from another sender: dropped (834o)") }
            if (trust(JSONObject().put("q", "guardian").put("contact", peer).put("msg", wire)) != true) {
                return false.also { log(room, "guardian roster without a valid chain: dropped (834o)") }
            }
            val withProfiles = trust(JSONObject().put("q", "profiles").put("msg", wire).put("trusted", true)) == true
            log(room, "guardian roster: device names for my devices wait for their part (941)")
            // 4220az: the chain bound the account key to the guardian — it may name the Nest.
            takeNest(room, peer, msg)
            return save(peer, msg, withProfiles).also { forgetOutdatedNames(peer, msg, withProfiles) }
        }
        learnKey(peer, msg)
        val t = trust(JSONObject().put("q", "incoming").put("msg", wire)) as? JSONObject ?: return false
        if (!t.optBoolean("ok")) return false.also { log(room, "roster without a signature that holds: dropped (691)") }
        val key = msg.opt("accountKeyJwk") as? JSONObject
        val keyTrusted = t.optBoolean("accountKeyTrusted") && key != null && pinned(peer, key, msg.opt("accountKeyLineage"))
        val withProfiles = isMyChild(peer) && trust(JSONObject().put("q", "profiles").put("msg", wire).put("trusted", keyTrusted)) == true
        // 4220az: a Nest card counts only under the account key pinned to this contact.
        if (keyTrusted) takeNest(room, peer, msg)
        return save(peer, msg, withProfiles).also { forgetOutdatedNames(peer, msg, withProfiles) }
    }

    /** `absorbContactNestCard` (6147de): the core checks the card under the sent account key and keeps it. */
    private fun takeNest(room: String, peer: String, msg: JSONObject) {
        val nest = msg.opt("nest")?.orNull() ?: return
        val key = msg.opt("accountKeyJwk")?.orNull()
        val changed = runCatching {
            parse(core.act(CARD_CLOUD, JSONObject().put("nestCard", JSONObject().put("op", "absorb").put("contact", peer)
                .put("card", if (nest is String) JSONObject.quote(nest) else nest.toString()).put("key", key?.toString() ?: "null")).toString())) == true
        }.getOrElse { log(room, "Nest card not taken: ${it.message}"); false }
        if (changed) log(room, "contact Nest card kept (6147de)")
    }

    /** `learnAccountKeyFromRoster` (TOFU): only while no key is bound to the contact. */
    private fun learnKey(peer: String, msg: JSONObject) {
        if (storedKey(peer) != null) return
        val bind = trust(JSONObject().put("q", "learn").put("contact", peer).put("msg", msg.toString())) as? JSONObject ?: return
        val me = identityId()
        val a = JSONObject().put("op", "bindKey").put("id", peer).put("jwk", bind.getString("jwk"))
            .put("cert", JSONTokener(bind.getString("cert")).nextValue() as? String ?: return).put("me", me ?: JSONObject.NULL)
        core.act(CARD_PEOPLE, JSONObject().put("contacts", a).toString())
    }

    /** `accountKeyPinnedFor`: the bound key's verdict is `same` or `successor`. */
    private fun pinned(peer: String, key: JSONObject, lineage: Any?): Boolean {
        val stored = storedKey(peer) ?: return false
        val q = JSONObject().put("q", "pinned").put("key", key.toString()).put("stored", stored.toString())
        if (lineage is JSONArray) q.put("lineage", lineage.toString())
        return trust(q) == true
    }

    /** `saveContactRoster`: the gate, the proof, then upgrade or save. */
    private fun save(peer: String, msg: JSONObject, withProfiles: Boolean): Boolean {
        val wire = msg.toString()
        if (rosters(JSONObject().put("q", "gate").put("contact", peer).put("msg", wire)) != true) return false
        val attested = parse(core.act(CARD_ACCOUNT, JSONObject().put("rosterTrust", JSONObject()
            .put("op", "attest").put("contact", peer).put("msg", wire)).toString())) as? JSONArray ?: JSONArray()
        val stale = rosters(JSONObject().put("q", "stale").put("contact", peer).put("updatedAt", quoted(msg.opt("updatedAt"))))
        val ids = if (stale == true) {
            rostersAct(JSONObject().put("op", "upgrade").put("contact", peer).put("msg", wire).put("attested", attested)
                .put("before", JSONArray(proven[peer].orEmpty())))
        } else {
            val kept = trust(JSONObject().put("q", "kept").put("devices", (msg.optJSONArray("devices") ?: JSONArray()).toString()).put("withProfiles", withProfiles)) as? JSONArray
            if (kept == null || kept.length() == 0) return false
            rostersAct(JSONObject().put("op", "save").put("contact", peer).put("msg", wire).put("kept", kept).put("attested", attested))
        } as? JSONArray ?: return false
        val before = proven[peer].orEmpty()
        val now = strings(ids) { it as? String }
        proven[peer] = now
        // 2952/3356c (`noteProven`): which devices of this contact became proven just now — the core's.
        onProven?.let { tell ->
            val added = rosters(JSONObject().put("q", "added").put("contact", peer).put("before", JSONArray(before)).put("ids", JSONArray(now))) as? JSONArray
            if (added != null && added.length() > 0) tell(peer, strings(added) { it as? String })
        }
        return true
    }

    /** 941: the owner named one of its devices anew — my older own name for it goes. */
    private fun forgetOutdatedNames(peer: String, msg: JSONObject, withProfiles: Boolean) {
        if (!withProfiles) return
        val own = setOf(peer) + rows(rosters(JSONObject().put("q", "attested").put("contact", peer).put("ids", JSONArray(proven[peer].orEmpty()))))
            .mapNotNull { it.optString("deviceId").ifEmpty { null } }
        val devices = msg.optJSONArray("devices") ?: return
        for (i in 0 until devices.length()) {
            val d = devices.optJSONObject(i) ?: continue
            val id = d.optString("deviceId").ifEmpty { null } ?: continue
            if (id !in own) continue
            val a = JSONObject().put("op", "dropPeerName").put("deviceId", id)
            (d.opt("profileAt") as? String)?.let { a.put("other", it) }
            rostersAct(a)
        }
    }

    // ── facts ────────────────────────────────────────────────────────────────

    /** `isRosterPeer`: a contact, a child of mine or a guardian of mine. */
    private fun isRosterPeer(peer: String): Boolean =
        peer.isNotEmpty() && (names.contacts().any { it.optString("deviceId") == peer } || isMyChild(peer) || peer in guardians())

    private fun isMyChild(peer: String): Boolean =
        rows(core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "children")).orNull() as? String).any { it.optString("childId") == peer }

    private fun guardians(): Set<String> =
        (core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "guardians")).orNull() as? String)
            ?.let { strings(JSONArray(it)) { x -> x as? String } }?.toSet().orEmpty()

    /** The account key bound to the contact (its record's `accountKeyJwk`). */
    private fun storedKey(peer: String): JSONObject? =
        names.contacts().firstOrNull { it.optString("deviceId") == peer }?.optJSONObject("accountKeyJwk")

    private fun findContact(device: String): String? {
        val p = JSONObject()
        for ((k, v) in proven) p.put(k, JSONArray(v))
        return rosters(JSONObject().put("q", "find").put("deviceId", device).put("proven", p.toString())).orNull() as? String
    }

    private fun identityId(): String? =
        (JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue() as? String)
            ?.let { JSONObject(it).optString("deviceId").ifEmpty { null } }

    private fun absorb(peer: String, msg: JSONObject) {
        val lineage = msg.opt("accountKeyLineage") as? JSONArray ?: return
        runCatching {
            core.act(CARD_ACCOUNT, JSONObject().put("lineage", JSONObject().put("op", "absorb").put("raw", lineage.toString()).put("origin", peer)).toString())
        }
    }

    // ── the core ─────────────────────────────────────────────────────────────

    private fun rosters(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "rosters", q)
    private fun rostersAct(a: JSONObject): Any? = parse(core.act(CARD_ACCOUNT, JSONObject().put("rosters", a).toString()))
    private fun trust(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "rosterTrust", q).orNull()

    private fun parse(text: String): Any? = runCatching { JSONTokener(text).nextValue().orNull() }.getOrNull()
    private fun quoted(v: Any?): String = if (v == null || v == JSONObject.NULL) "null" else JSONObject.quote(v.toString())
    private fun rows(text: Any?): List<JSONObject> {
        val s = text as? String ?: return emptyList()
        val a = runCatching { JSONArray(s) }.getOrNull() ?: return emptyList()
        return (0 until a.length()).mapNotNull { a.optJSONObject(it) }
    }
    private fun strings(a: JSONArray, pick: (Any?) -> String?): List<String> = (0 until a.length()).mapNotNull { pick(a.opt(it)) }
    private fun log(room: String, text: String) = Log.i(TAG, "${room.takeLast(8)} $text")

    companion object {
        private const val TAG = "LineRoster"

        /** 1606m: the proven ids per contact of THIS run (never from disk). */
        val proven: MutableMap<String, List<String>> = java.util.concurrent.ConcurrentHashMap()

        /** `CONTACT_DEVICES_PROVEN_EVENT`: a contact and its devices proven just now (4478m: the child's pull). */
        @Volatile var onProven: ((contact: String, added: List<String>) -> Unit)? = null
    }
}
