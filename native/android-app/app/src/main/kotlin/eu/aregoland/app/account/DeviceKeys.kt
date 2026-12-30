package eu.aregoland.app.account

import eu.aregoland.app.core.CoreHost
import eu.aregoland.core.AppCore
import eu.aregoland.core.RequestSigner
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.security.SecureRandom

/**
 * This device's identity key (card 0 App Module.md 0.135, „The device key";
 * card 2 „Identität"; cover 4476e). The key lives in the platform key store
 * ([KeyMaker], on the phone [eu.aregoland.app.system.HardwareKeyStore]); the
 * identity record lives in the core (card 2 part `identity`, the record
 * `aregoland_identity`). What this class adds is only the platform's half the
 * core leaves out (identity.rs: „making keys and signing stays on the
 * platform"): make the key, derive the device id, hand both to the core.
 *
 * **Never a new key over a stored identity** (2942): [ensure] reads the record
 * first (`load`) and only makes a key when there is none — the core's
 * `create` would write over it, and the old account would be gone without
 * anybody having pressed anything. A record the core cannot read is not
 * „none" either: it is answered [Made.Unreadable] and left as it is.
 */
class DeviceKeys(
    private val core: AppCore,
    private val world: CoreHost.World,
    private val keys: KeyMaker,
    private val random: SecureRandom = SecureRandom(),
) {
    /** The platform key store: on the phone the AndroidKeyStore, in the JVM tests a software one. */
    interface KeyMaker {
        fun has(alias: String): Boolean
        fun delete(alias: String): Boolean
        fun generate(alias: String, challenge: ByteArray): Generated
        /** SHA256withECDSA over [data], DER as the platform gives it. */
        fun signDer(alias: String, data: ByteArray): ByteArray
    }

    /** A new key's public half and what the key store reports about it. */
    class Generated(
        val x: ByteArray,
        val y: ByteArray,
        /** As the store reports it (`STRONGBOX`, `TEE`, …); the core stores it lower case. */
        val securityLevel: String,
        /** Leaf → … → root, each base64url DER; null when the store gave none. */
        val attestationChain: List<String>?,
        val unlockedDeviceRequired: Boolean,
    )

    /** The stored identity as far as this device signs with it. */
    data class Identity(
        val deviceId: String,
        val keystoreAlias: String?,
        val keyType: String?,
        val publicKeyJwk: String,
        /** `hardware-android` or `software`; null on records from before it (the web sends `software` then). */
        val keyMaterial: String? = null,
        /** As the core stores it, lower case (`strongbox`, `tee`, …); null for software keys. */
        val hardwareSecurityLevel: String? = null,
    )

    sealed interface Made {
        class Existing(val identity: Identity) : Made
        /** A new key and record; [attestationChain] is kept in the core until `/eudi/register` answered 2xx. */
        class Created(val identity: Identity, val attestationChain: List<String>?) : Made
        /** A record is stored but does not read: nothing was changed. */
        object Unreadable : Made
    }

    /** The core could not store the new record (P16: what was not stored did not happen); the new key is gone again. */
    class NotStored : Exception("identity_storage_full")

    /** The stored identity, null when there is none; [Made.Unreadable] is answered by [ensure]. */
    fun current(): Identity? {
        val answer = JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue()
        val text = answer as? String ?: return null
        return identityOf(JSONObject(text))
    }

    /**
     * The identity this device signs with: the stored one, or — only when
     * none is stored — a new key and record. [name] is the typed name ("" =
     * none, 961); [challenge] the server's attestation nonce (or 32 random
     * bytes when it could not be fetched, as the web does).
     */
    fun ensure(name: String, challenge: ByteArray): Made {
        current()?.let { return Made.Existing(it) }
        if (storedButUnreadable()) return Made.Unreadable
        val alias = aliasFor(world, ByteArray(16).also { random.nextBytes(it) })
        val g = keys.generate(alias, challenge)
        val jwk = KeyMath.jwkText(g.x, g.y)
        val id = KeyMath.deviceId(g.x, g.y)
        val create = JSONObject()
            .put("op", "create")
            .put("kind", "android")
            .put("deviceId", id)
            .put("name", name)
            .put("publicKeyJwk", jwk)
            .put("keystoreAlias", alias)
            .put("securityLevel", g.securityLevel)
            .put("unlockRequired", g.unlockedDeviceRequired)
        val done = try {
            JSONObject(core.act(CARD_ACCOUNT, JSONObject().put("identity", create).toString()))
        } catch (t: Throwable) {
            keys.delete(alias)
            throw t
        }
        if (!done.optBoolean("stored", false)) {
            keys.delete(alias)
            throw NotStored()
        }
        // 589e: the chain waits in the core for the first /eudi/register that
        // answers 2xx (2942d, [OwnAccount]); then the age level starts at 0,
        // as the web's `createIdentityAndroidKeystore` does (`initFsk`).
        g.attestationChain?.takeIf { it.isNotEmpty() }?.let { chain ->
            core.act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "keepChain").put("chain", JSONArray(chain))).toString())
        }
        core.act(CARD_APP, JSONObject().put("fsk", JSONObject().put("op", "init")).toString())
        return Made.Created(identityOf(JSONObject(done.getString("text"))), g.attestationChain)
    }

    /** A new key and its record, not stored: [text] is the record as the core reads it. */
    class Fresh(val identity: Identity, val text: String, val attestationChain: List<String>?)

    /**
     * A new key and record beside the stored one, for joining an account
     * ([JoinAccount], TS `addThisDeviceToEudi`): the core builds the record
     * (`make`), nothing is stored. [profileName] is the account's name from
     * the server; the core drops one that is a device id (961).
     */
    fun fresh(profileName: String?, challenge: ByteArray): Fresh {
        val alias = aliasFor(world, ByteArray(16).also { random.nextBytes(it) })
        val g = keys.generate(alias, challenge)
        try {
            val make = JSONObject()
                .put("q", "make")
                .put("kind", "android")
                .put("deviceId", KeyMath.deviceId(g.x, g.y))
                .put("name", profileName ?: JSONObject.NULL)
                .put("fromProfile", true)
                .put("publicKeyJwk", KeyMath.jwkText(g.x, g.y))
                .put("keystoreAlias", alias)
                .put("securityLevel", g.securityLevel)
                .put("unlockRequired", g.unlockedDeviceRequired)
            val text = JSONTokener(core.query(CARD_ACCOUNT, JSONObject().put("identity", make).toString())).nextValue() as String
            return Fresh(read(text), text, g.attestationChain?.takeIf { it.isNotEmpty() })
        } catch (t: Throwable) {
            keys.delete(alias)
            throw t
        }
    }

    /** An identity record's text as far as this device signs with it. */
    fun read(text: String): Identity = identityOf(JSONObject(text))

    /** The key of a record that never came into use goes. */
    fun drop(alias: String?) {
        if (!alias.isNullOrEmpty()) keys.delete(alias)
    }

    /** The signer the core's [eu.aregoland.core.ServerLine] asks: raw `r‖s`, base64 (TS `signData`). */
    fun signer(identity: Identity): RequestSigner {
        val alias = identity.keystoreAlias
        return object : RequestSigner {
            override fun sign(canonical: String): String? {
                if (alias.isNullOrEmpty()) return null
                // Nothing may leave a callback the core calls: a Throwable crossing
                // back into Rust aborts the whole process (uniffi, 4477ay) — no
                // signature is a refused request, never a crash.
                return try {
                    KeyMath.derToRaw(keys.signDer(alias, canonical.toByteArray(Charsets.UTF_8)))?.let(KeyMath::b64)
                } catch (_: Throwable) {
                    null
                }
            }
        }
    }

    private fun storedButUnreadable(): Boolean {
        // The boot's own question (card 3 part boot, 2942): is a blob there that `load` cannot read?
        val q = JSONObject().put("boot", JSONObject().put("op", "quarantine").put("readable", false))
        return JSONTokener(core.act(CARD_DASHBOARD, q.toString())).nextValue() == true
    }

    private fun identityOf(o: JSONObject) = Identity(
        deviceId = o.getString("deviceId"),
        keystoreAlias = o.optString("keystoreAlias").ifEmpty { null },
        keyType = o.optString("keyType").ifEmpty { null },
        publicKeyJwk = o.opt("publicKeyJwk").let { if (it is JSONObject || it is JSONArray) it.toString() else (it as? String).orEmpty() },
        keyMaterial = o.optString("keyMaterial").ifEmpty { null },
        hardwareSecurityLevel = o.optString("hardwareSecurityLevel").ifEmpty { null },
    )

    companion object {
        const val CARD_APP: UByte = 0u
        const val CARD_ACCOUNT: UByte = 2u
        const val CARD_DASHBOARD: UByte = 3u

        /** The web's alias (TS `createAndroidKeystoreCredential`); the test world's keys carry the core's prefix (`World::key_alias`). */
        fun aliasFor(world: CoreHost.World, random16: ByteArray): String {
            val alias = "aregoland-identity-" + random16.joinToString("") { "%02x".format(it.toInt() and 0xff) }
            return if (world == CoreHost.World.TEST) TEST_KEY_PREFIX + alias else alias
        }

        /** core/src/world.rs `TEST_KEY_PREFIX`. */
        const val TEST_KEY_PREFIX = "testwelt-"
    }
}
