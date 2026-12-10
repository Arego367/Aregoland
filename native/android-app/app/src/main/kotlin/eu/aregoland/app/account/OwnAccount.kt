package eu.aregoland.app.account

import eu.aregoland.app.help.NetProbe
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerLine
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.security.SecureRandom
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Door A of the first run without its screens: „my own account" (card 2
 * „Erststart", 2.2; card 0.135 „The own account"; cover 4476y). The same steps
 * as the web's `createOwnAccount` (fsk-actions.ts) and the Android half of
 * `createIdentityAndroidKeystore`, over the core:
 *
 *  1. the server's attestation nonce (`POST /attestation/challenge`, an open
 *     route, 589e) — 32 random bytes when it does not answer within 10 s, as
 *     the web: the key is made anyway, the server then counts its attestation
 *     as unverified;
 *  2. the device key ([DeviceKeys.ensure]: a stored identity is never
 *     replaced; a new key's chain is kept in the core);
 *  3. the account anchor: the stored one, else a new candidate (32 random
 *     bytes, hex — the web's `generateEudiHashCandidate`, until the EUDI
 *     wallet gives it);
 *  4. the account secret (662): the stored one, else a new one (32 random
 *     bytes, base64url) — it never leaves the device;
 *  5. the anchor stored locally (card 2 part identity `anchor`, also into the
 *     age-level record when there is one) and offered to the server:
 *     `POST /eudi/register` through the core's [ServerLine], signed by the
 *     device key. A kept attestation chain rides along once; when that
 *     request fails, once more without it (the server's body cap may cut a
 *     long chain off), and the chain goes only after a 2xx (2942d).
 *
 * As on the web, a refused or unreachable registration does not undo
 * anything: the anchor stays local and is offered again (611j). What the web
 * also does on a new secret — forgetting its cloud backup state — has nothing
 * to forget here: the native app has no cloud backup yet.
 *
 * Blocking (the key store and the server line both are): call it off the
 * main thread.
 */
class OwnAccount(
    private val core: AppCore,
    private val keys: DeviceKeys,
    private val line: ServerLine,
    private val random: SecureRandom = SecureRandom(),
    /** How long the nonce may take before the random fall-back (the web's 10 s). */
    private val challengeWaitMs: Long = 10_000,
) {
    sealed interface Result {
        /** The account stands locally; [registered] = the server answered 2xx (else it is offered again). */
        class Done(val anchor: String, val identity: DeviceKeys.Identity, val registered: Boolean, val status: Int?) : Result
        /** A stored identity does not read: nothing was made or changed (2942, the boot's quarantine). */
        object Unreadable : Result
    }

    /** [name] is the typed name ("" = none, 961). Throws [DeviceKeys.NotStored] when the store refuses the identity (1445). */
    fun create(name: String): Result {
        val identity = when (val made = keys.ensure(name, challenge())) {
            is DeviceKeys.Made.Existing -> made.identity
            is DeviceKeys.Made.Created -> made.identity
            DeviceKeys.Made.Unreadable -> return Result.Unreadable
        }
        val candidate = storedAnchor() ?: hex(bytes(32))
        ensureAccountSecret()
        val anchored = account(JSONObject().put("op", "anchor").put("hash", candidate))
        val anchor = (anchored as? JSONObject)?.getString("hash") ?: candidate
        noteInAgeLevel(anchor)
        val status = register(identity, anchor)
        return Result.Done(anchor, identity, status != null && status in 200..299, status)
    }

    /** The nonce as bytes; 32 random ones when the server does not give one in time. */
    fun challenge(): ByteArray {
        val pool = Executors.newSingleThreadExecutor { r -> Thread(r, "attestation-challenge").apply { isDaemon = true } }
        return try {
            val answer = pool.submit(Callable {
                NetProbe.timed("attestation-challenge", "[]") { line.call("attestation-challenge", "", emptyList(), "[]", "[]", null, null, keys.signer(NO_KEY)) }
            }).get(challengeWaitMs, TimeUnit.MILLISECONDS)
            val nonce = if (answer.status.toInt() in 200..299) {
                (JSONTokener(answer.body).nextValue() as? JSONObject)?.optString("challenge").orEmpty()
            } else ""
            if (nonce.isNotEmpty()) KeyMath.unb64(nonce) else bytes(32)
        } catch (_: Exception) {
            bytes(32)
        } finally {
            pool.shutdownNow()
        }
    }

    /**
     * `registerEudiHash`'s server half: the HTTP status of the last request,
     * or null when none went out (no answer, or the signer said no).
     */
    private fun register(identity: DeviceKeys.Identity, anchor: String): Int? {
        val chain = if (identity.keyType == "android-keystore") pendingChain() else null
        val withChain = chain?.let { send(identity, anchor, it) }
        val status = if (withChain != null && withChain in 200..299) withChain else send(identity, anchor, null)
        if (chain != null && status != null && status in 200..299) {
            account(JSONObject().put("op", "dropChain"))
        }
        return status
    }

    private fun send(identity: DeviceKeys.Identity, anchor: String, chain: JSONArray?): Int? {
        // The proof fields (device_id, public_key_jwk, signature, timestamp)
        // are the core's (route `eudi-register`); the rest in the web's order.
        val body = JSONArray()
            .put(JSONArray().put("eudi_hash").put(anchor))
            .put(JSONArray().put("key_material").put(identity.keyMaterial ?: "software"))
        identity.hardwareSecurityLevel?.let { body.put(JSONArray().put("hardware_security_level").put(it)) }
        chain?.let { body.put(JSONArray().put("attestation_chain").put(it)) }
        return try {
            NetProbe.timed("eudi-register", body.toString()) { line.call("eudi-register", identity.deviceId, emptyList(), "[]", body.toString(), identity.publicKeyJwk, null, keys.signer(identity)) }
                .status.toInt()
        } catch (_: CoreFault) {
            null
        }
    }

    private fun pendingChain(): JSONArray? = account(JSONObject().put("op", "pendingChain")) as? JSONArray

    private fun storedAnchor(): String? {
        val q = JSONObject().put("identity", JSONObject().put("q", "eudiHash"))
        return (JSONTokener(core.query(DeviceKeys.CARD_ACCOUNT, q.toString())).nextValue() as? String)?.ifEmpty { null }
    }

    /** `ensureAccountSecret`: the stored secret, or a new one written. */
    private fun ensureAccountSecret() {
        val q = JSONObject().put("secret", JSONObject().put("q", "current"))
        val current = JSONTokener(core.query(DeviceKeys.CARD_ACCOUNT, q.toString())).nextValue() as? String
        if (!current.isNullOrEmpty()) return
        val fresh = KeyMath.b64url(bytes(32))
        core.act(DeviceKeys.CARD_ACCOUNT, JSONObject().put("secret", JSONObject().put("op", "put").put("secret", fresh)).toString())
    }

    /** The web keeps the anchor in the age-level record too (`fsk.eudiHash`), when there is one. */
    private fun noteInAgeLevel(anchor: String) {
        val q = JSONObject().put("fsk", JSONObject().put("q", "load"))
        val record = JSONTokener(core.query(DeviceKeys.CARD_APP, q.toString())).nextValue() as? JSONObject ?: return
        record.put("eudiHash", anchor)
        core.act(DeviceKeys.CARD_APP, JSONObject().put("fsk", JSONObject().put("op", "save").put("record", record.toString())).toString())
    }

    private fun account(op: JSONObject): Any? =
        JSONTokener(core.act(DeviceKeys.CARD_ACCOUNT, JSONObject().put("identity", op).toString())).nextValue()

    private fun bytes(n: Int) = ByteArray(n).also { random.nextBytes(it) }

    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it.toInt() and 0xff) }

    private companion object {
        /** The open route asks no signer; this one could not sign anyway. */
        val NO_KEY = DeviceKeys.Identity("", null, null, "")
    }
}
