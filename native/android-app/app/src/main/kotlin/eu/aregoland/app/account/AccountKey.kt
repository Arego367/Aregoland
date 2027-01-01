package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.isoNow
import eu.aregoland.app.live.syncChanged
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The account key (card 2 part `accountKey`, 635; cover 4476, part 4476fd) —
 * the web's `account-key.ts` and `account-key-cert.ts`: the one key pair that
 * stands for the PERSON on all their devices. Made once per account; the
 * private half leaves this device only over the own-device sync (pot
 * `account_key`, sealed with the account secret) and signs through the core
 * ([AppCore.accountKeySign]).
 *
 * Which of two keys stays, what a succession proves, what is retired and
 * every stored value are the core's (parts `accountKey`, `lineage`, `cert`).
 * Here: making the pair, the signatures with it and with the device key.
 *
 *  * [ensure]: never while the first full state is awaited — a freshly joined
 *    phone takes the account's key instead of making a second one.
 *  * [take]: a sibling's record. The older key wins; ours is then handed over
 *    with a `merge` succession both keys signed, and stays only to open.
 *  * [proofs]: the device key vouches for the account key (`cert`), the
 *    account key for this device (`binding`, 1559). Made anew when either no
 *    longer names the key in force.
 *
 * Blocking (core store, key store): off the main thread.
 */
internal class AccountKey(private val core: AppCore, private val keys: DeviceKeys) {

    /** Another key is in force, or the proofs were made: the own entry in the device list has to follow. */
    @Volatile var onChanged: () -> Unit = {}

    fun record(): JSONObject? = (key(JSONObject().put("q", "record")) as? String)?.let(::JSONObject)

    /** The stored key, or a new one when this account has none; null while the first full state is awaited or the store refused. */
    fun ensure(): JSONObject? = synchronized(LOCK) {
        record()?.let { return it }
        if (key(JSONObject().put("q", "awaiting")) == true) return null
        val (public, private) = SoftKey.generate()
        val rec = JSONObject().put("publicKeyJwk", public).put("privateKeyJwk", private).put("createdAt", isoNow())
        if (!save(rec, null)) return null
        Log.i(TAG, "account key made")
        announce(rec)
        rec
    }

    /** `mergeAccountKeyNow`: true when the sibling's key is in force here now. */
    fun take(incoming: JSONObject): Boolean {
        val taken = synchronized(LOCK) { merge(incoming) }
        if (taken) {
            Log.i(TAG, "account key taken from an own device")
            onChanged()
        }
        return taken
    }

    private fun merge(incoming: JSONObject): Boolean {
        if (key(JSONObject().put("q", "shape").put("incoming", incoming.toString())) != true) return false
        val offered = verified(incoming.optJSONArray("lineage"))
        val public = incoming.getJSONObject("publicKeyJwk")
        val local = record()
        if (local != null && matches(local.getJSONObject("publicKeyJwk"), public)) {
            val own = local.optJSONArray("lineage")
            val q = JSONObject().put("q", "chained").put("head", local.getJSONObject("publicKeyJwk").toString()).put("offered", offered.toString())
            own?.let { q.put("own", it.toString()) }
            val merged = JSONArray(key(q) as String)
            if (merged.length() != (own?.length() ?: 0) && !save(local, merged)) Log.w(TAG, "lineage not stored, the next sync brings it again")
            return false
        }
        if (!SoftKey.belong(incoming.getJSONObject("privateKeyJwk"), public)) return false
        // A key this account has left behind (a removed device kept it) is answered with ours.
        if (retired(public, offered)) {
            local?.let(::announce)
            return false
        }
        if (local != null) {
            val verdict = key(
                JSONObject().put("q", "converge").put("incoming", incoming.toString()).put("local", local.toString())
                    .put("localRetired", retired(local.getJSONObject("publicKeyJwk"), offered)),
            )
            if (verdict == "announce") announce(local)
            if (verdict != "take") return false
        }
        val merge = local?.let { succession(it, incoming) ?: return false }
        val lineage = key(
            JSONObject().put("q", "union").put("a", offered.toString()).put("b", JSONArray().apply { merge?.let(::put) }.toString()),
        ) as String
        val rec = JSONObject().put("publicKeyJwk", public).put("privateKeyJwk", incoming.getJSONObject("privateKeyJwk"))
            .put("createdAt", incoming.get("createdAt")).put("lineage", JSONArray(lineage))
        // What was sealed to the old key still opens here; it signs nothing any more.
        local?.let { act("accountKey", JSONObject().put("op", "keepRetired").put("rec", it.toString())) }
        if (!save(rec, null)) return false
        merge?.let { act("lineage", JSONObject().put("op", "absorb").put("raw", JSONArray().put(it).toString()).put("origin", "self")) }
        return true
    }

    /** `createAccountKeySuccession("merge", …)`: both keys say that [next] follows; null when it would not hold. */
    private fun succession(prev: JSONObject, next: JSONObject): JSONObject? {
        val from = publicOnly(prev.getJSONObject("publicKeyJwk"))
        val to = publicOnly(next.getJSONObject("publicKeyJwk"))
        val at = isoNow()
        val text = lineage(
            JSONObject().put("q", "canonical").put("kind", JSONObject.quote("merge")).put("prev", from.toString()).put("next", to.toString())
                .put("at", JSONObject.quote(at)),
        ) as? String ?: return null
        val rec = JSONObject().put("v", 1).put("kind", "merge").put("prev", from).put("next", to).put("at", at)
            .put("prevSig", SoftKey.sign(prev.getJSONObject("privateKeyJwk"), text) ?: return null)
            .put("nextSig", SoftKey.sign(next.getJSONObject("privateKeyJwk"), text) ?: return null)
        return rec.takeIf { lineage(JSONObject().put("q", "verify").put("raw", it.toString())) == true }
    }

    /** `ensureAccountKeyCert` and `ensureAccountDeviceBinding`; true when the device key's certificate is new. */
    fun proofs(): Boolean = synchronized(LOCK) {
        val me = keys.current() ?: return false
        val public = key(JSONObject().put("q", "publicJwk")) as? String ?: return false
        var made = false
        if (cert(JSONObject().put("q", "sig")) == null) {
            val text = cert(JSONObject().put("q", "payload").put("jwk", public)) as String
            keys.signer(me).sign(text)?.let {
                act("cert", JSONObject().put("op", "save").put("jwk", public).put("sig", JSONObject.quote(it)))
                made = true
            } ?: Log.w(TAG, "the device key did not sign, the next start makes up for it")
        }
        val id = JSONObject.quote(me.deviceId)
        val bound = cert(JSONObject().put("q", "bindingHeld")) == true && cert(JSONObject().put("q", "bindingSig").put("deviceId", id)) != null
        if (!bound) {
            core.accountKeySign(cert(JSONObject().put("q", "bindingPayload").put("deviceId", id)) as String)?.let {
                act("cert", JSONObject().put("op", "saveBinding").put("jwk", public).put("deviceId", id).put("sig", JSONObject.quote(it)))
            }
        }
        made
    }

    /** `getAccountKeyCertSig`: the certificate of the key in force, or null. */
    fun certificate(): String? = cert(JSONObject().put("q", "sig")) as? String

    /** `getAccountPublicKeyJwk`: the key in force as others get it, or null. */
    fun publicKey(): JSONObject? = (key(JSONObject().put("q", "publicJwk")) as? String)?.let(::JSONObject)

    /** `getAccountKeyLineage`: the chain of the keys this one follows. */
    fun chain(): JSONArray = JSONArray(key(JSONObject().put("q", "lineage")) as? String ?: "[]")

    /** Loads what this device knows about successions (`primeAccountKeyLineage`). */
    fun prime() {
        act("lineage", JSONObject().put("op", "prime"))
    }

    private fun announce(rec: JSONObject) = core.syncChanged(POT, ENTRY, rec.optString("createdAt"), rec)

    private fun save(rec: JSONObject, lineage: JSONArray?): Boolean =
        act("accountKey", JSONObject().put("op", "save").put("rec", rec.toString()).apply { lineage?.let { put("lineage", it.toString()) } }) == true

    private fun verified(chain: JSONArray?): JSONArray {
        val carried = JSONArray(lineage(JSONObject().put("q", "carried").put("chain", (chain ?: JSONArray()).toString())) as String)
        val out = JSONArray()
        for (i in 0 until carried.length()) if (lineage(JSONObject().put("q", "verify").put("raw", carried.get(i).toString())) == true) out.put(carried.get(i))
        return out
    }

    private fun retired(jwk: JSONObject, extra: JSONArray): Boolean =
        lineage(JSONObject().put("q", "retired").put("jwk", jwk.toString()).put("extra", extra.toString())) == true

    private fun matches(a: JSONObject, b: JSONObject): Boolean =
        key(JSONObject().put("q", "matches").put("a", a.toString()).put("b", b.toString())) == true

    private fun publicOnly(jwk: JSONObject) = JSONObject().apply { for (k in listOf("kty", "crv", "x", "y")) put(k, jwk.get(k)) }

    private fun key(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "accountKey", q).orNull()

    private fun lineage(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "lineage", q).orNull()

    private fun cert(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "cert", q).orNull()

    private fun act(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put(part, action).toString())).nextValue().orNull()

    companion object {
        private const val TAG = "AccountKey"

        /** The core stays open over an activity recreate: two compositions never write the key side by side. */
        private val LOCK = Any()

        const val POT = "account_key"

        /** The pot holds one entry (`ACCOUNT_KEY_ID`). */
        const val ENTRY = "v"
    }
}
