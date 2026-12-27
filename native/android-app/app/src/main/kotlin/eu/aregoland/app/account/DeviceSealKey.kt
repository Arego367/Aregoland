package eu.aregoland.app.account

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONObject
import java.security.KeyPairGenerator
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec

/**
 * This device's seal key and its certificate (card 2 „Seal certificate —
 * every other sender (2952)", native paragraph; cover 6331) — the web's
 * `device-seal-key.ts` on the native app.
 *
 * The identity key lives in the AndroidKeyStore and only signs; it cannot
 * open an envelope sealed to it (no ECDH with a keystore key). So the device
 * lays a pure seal key pair once (ECDH P-256, software) whose ONLY use is to
 * open what is sealed to this device; it signs nothing. The identity key
 * certifies it once, without a prompt (the keystore key needs no user
 * authentication): `{jwk, at, sig}` over
 * `aregoland-seal-key:v1|<deviceId>|<canonical seal JWK>|<at>`. Senders seal
 * to the certified key (`getSealingKey`), so a guardian's settings, house
 * join answers, cross-owner copies … open here.
 *
 * Every rule is the core's (card 2 part `sealKeys`, seal_keys.rs): the record
 * (`aregoland_device_seal_key`, in the sealed core store, never sent), the
 * payload, the decision whether to sign, and the certificate attached only to
 * the key it names. This class adds only the platform's half: making the pair
 * and signing with the identity key. The key is laid once and NEVER replaced —
 * an envelope already on its way could not open any more.
 *
 * Blocking (core store, key store): off the main thread.
 */
class DeviceSealKey(
    private val core: AppCore,
    private val keys: DeviceKeys.KeyMaker,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private fun ask(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "sealKeys", q).orNull()

    private fun act(a: JSONObject): String = core.act(CARD_ACCOUNT, JSONObject().put("sealKeys", a).toString())

    /** The stored record (`{publicKeyJwk, privateKeyJwk, createdAt, cert?}`), or null. */
    private fun record(): JSONObject? = (ask(JSONObject().put("q", "record")) as? String)?.let(::JSONObject)

    /**
     * The seal key's public JWK (JSON text): the stored one, or — only when
     * none is stored — a new pair laid in the core. Null when the core did
     * not keep it (P16: what was not stored did not happen).
     */
    @Synchronized
    fun ensureKey(): String? {
        record()?.let { return it.get("publicKeyJwk").toString() }
        val pair = KeyPairGenerator.getInstance("EC").run {
            initialize(ECGenParameterSpec("secp256r1"))
            generateKeyPair()
        }
        val pub = pair.public as ECPublicKey
        val x = pub.w.affineX.toByteArray()
        val y = pub.w.affineY.toByteArray()
        val d = (pair.private as ECPrivateKey).s.toByteArray()
        val public = KeyMath.jwkText(x, y)
        val private = JSONObject(public).put("d", KeyMath.b64url(KeyMath.fixed32(d))).toString()
        act(JSONObject().put("op", "lay").put("public", public).put("private", private))
        return record()?.get("publicKeyJwk")?.toString()
    }

    /**
     * The own certificate (JSON text) — the stored one while it names the
     * stored key, else the key laid if missing and certified now by the
     * identity key. Null for an identity that opens with its own software key
     * (the core answers `skip`), or when signing failed (a locked phone: the
     * key store signs only unlocked); the next call makes up for it. Never
     * throws: a missing certificate leaves envelopes sealed to the identity
     * key, it is no crash.
     */
    @Synchronized
    fun ensureCert(identity: DeviceKeys.Identity): String? = try {
        issue(identity)
    } catch (_: Throwable) {
        null
    }

    private fun issue(identity: DeviceKeys.Identity): String? {
        val plan = ask(
            JSONObject().put("q", "issue").put("device", identity.deviceId)
                // The native identity is a key store key: never a private JWK here.
                .put("hasPrivate", false)
                .apply { identity.keyType?.let { put("keyType", it) } },
        ) as? JSONObject ?: return null
        if (plan.optBoolean("skip", false)) return null
        plan.optString("existing").takeIf { it.isNotEmpty() }?.let { return it }
        // The account form (a passkey device, keyType `webauthn`) does not exist on native.
        if (plan.optString("form") != "identity") return null
        val alias = identity.keystoreAlias ?: return null
        val seal = ensureKey() ?: return null
        val at = now()
        val payload = ask(
            JSONObject().put("q", "payload").put("device", identity.deviceId).put("jwk", seal).put("at", at).put("account", false),
        ) as? String ?: return null
        val sig = KeyMath.derToRaw(keys.signDer(alias, payload.toByteArray(Charsets.UTF_8)))?.let(KeyMath::b64) ?: return null
        val out = JSONObject(
            act(
                JSONObject().put("op", "attach").put("device", identity.deviceId).put("identity", identity.publicKeyJwk)
                    .put("seal", seal).put("at", at).put("sig", sig),
            ),
        )
        return out.opt("cert").orNull() as? String
    }

    @Volatile
    private var tidied = false

    /**
     * Once per process: what was learned about people nothing here names any
     * more goes 30 days later (TS `tidyLearnedKeys`, 6930). Never throws.
     */
    fun tidyLearned() {
        if (tidied) return
        tidied = true
        runCatching { act(JSONObject().put("op", "tidy")) }
    }

    /** The seal key's public JWK (JSON text) as stored, or null; lays nothing (the relay mailbox's box, 6607c). */
    fun publicKey(): String? = record()?.opt("publicKeyJwk")?.orNull()?.toString()

    /** The own certificate as it stands (JSON text), or null; signs nothing (TS `getOwnSealCert`). */
    fun ownCert(): String? = ask(JSONObject().put("q", "own")) as? String

    /**
     * The key this device opens an envelope sealed to it with (TS
     * `getOpeningKey` on a keystore identity): the seal key's private JWK as
     * JSON text, null when none is laid (then the envelope stays shut). For
     * the core's open doors only; it never leaves the device.
     */
    fun openingKey(): String? = ask(JSONObject().put("q", "privateKey")) as? String
}
