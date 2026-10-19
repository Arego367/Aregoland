package eu.aregoland.plugin.nativebridge.passkey

import eu.aregoland.plugin.nativebridge.autofill.AutofillMatch
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec

/**
 * Our own WebAuthn authenticator on Android (597cw) — the twin of the app's
 * `src/app/lib/passwords/webauthn.ts`, byte for byte: what the app's passkeys
 * are on the PC (the extension, 597cv) they are here.
 *
 * * authenticator data = SHA-256(rpId) | flags | signCount 0 (4 bytes)
 *   [| AAGUID 0 (16) | credId length (2) | credId | COSE key]
 * * flags: UP 0x01, UV 0x04 when the person confirmed, BE 0x08 + BS 0x10
 *   always (a vault passkey is synced), AT 0x40 at creation
 * * attestation object = CBOR {"fmt": "none", "attStmt": {}, "authData": …}
 *   in exactly this key order
 * * signature: ECDSA P-256 / SHA-256 over authData | clientDataHash, DER (what
 *   `SHA256withECDSA` gives anyway)
 *
 * Pure Kotlin and `java.security` — no Android class — so that
 * `PasskeyLogicCheck` can hold it against the vectors the app's smoke test
 * holds `webauthn.ts` to (`src/test/resources/passkey-vectors.txt`).
 */
object PasskeyAuthenticator {
    const val FLAG_UP = 0x01
    const val FLAG_UV = 0x04
    const val FLAG_BE = 0x08
    const val FLAG_BS = 0x10
    const val FLAG_AT = 0x40
    const val COSE_ES256 = -7

    // ── base64url ─────────────────────────────────────────────────────────

    private const val B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

    fun toB64url(bytes: ByteArray): String {
        val out = StringBuilder()
        var i = 0
        while (i < bytes.size) {
            val b0 = bytes[i].toInt() and 0xff
            val b1 = if (i + 1 < bytes.size) bytes[i + 1].toInt() and 0xff else 0
            val b2 = if (i + 2 < bytes.size) bytes[i + 2].toInt() and 0xff else 0
            out.append(B64[b0 shr 2])
            out.append(B64[((b0 and 3) shl 4) or (b1 shr 4)])
            if (i + 1 < bytes.size) out.append(B64[((b1 and 15) shl 2) or (b2 shr 6)])
            if (i + 2 < bytes.size) out.append(B64[b2 and 63])
            i += 3
        }
        return out.toString()
    }

    /** Also takes standard Base64 and padding; throws on anything else. */
    fun fromB64url(text: String): ByteArray {
        val out = ByteArrayOutputStream()
        var acc = 0
        var bits = 0
        for (c in text.trim()) {
            if (c == '=') break
            val v = when (c) {
                '+' -> 62
                '/' -> 63
                else -> B64.indexOf(c)
            }
            require(v >= 0) { "b64url" }
            acc = (acc shl 6) or v
            bits += 6
            if (bits >= 8) {
                bits -= 8
                out.write((acc shr bits) and 0xff)
            }
        }
        return out.toByteArray()
    }

    // ── CBOR (ints, byte/text strings, maps) ──────────────────────────────

    private fun head(out: ByteArrayOutputStream, major: Int, n: Long) {
        val m = major shl 5
        when {
            n < 24 -> out.write(m or n.toInt())
            n < 0x100 -> { out.write(m or 24); out.write(n.toInt()) }
            n < 0x10000 -> { out.write(m or 25); out.write((n shr 8).toInt() and 0xff); out.write(n.toInt() and 0xff) }
            else -> {
                out.write(m or 26)
                for (s in intArrayOf(24, 16, 8, 0)) out.write((n shr s).toInt() and 0xff)
            }
        }
    }

    /** Encodes Int/Long, String, ByteArray and maps (as ordered pairs). */
    fun cbor(value: Any): ByteArray {
        val out = ByteArrayOutputStream()
        fun put(v: Any) {
            when (v) {
                is Int -> put(v.toLong())
                is Long -> if (v >= 0) head(out, 0, v) else head(out, 1, -1 - v)
                is String -> { val b = v.toByteArray(Charsets.UTF_8); head(out, 3, b.size.toLong()); out.write(b) }
                is ByteArray -> { head(out, 2, v.size.toLong()); out.write(v) }
                is List<*> -> {
                    @Suppress("UNCHECKED_CAST")
                    val pairs = v as List<Pair<Any, Any>>
                    head(out, 5, pairs.size.toLong())
                    for ((k, x) in pairs) { put(k); put(x) }
                }
                else -> throw IllegalArgumentException("cbor type")
            }
        }
        put(value)
        return out.toByteArray()
    }

    // ── keys ──────────────────────────────────────────────────────────────

    private val p256: ECParameterSpec by lazy {
        val params = AlgorithmParameters.getInstance("EC")
        params.init(ECGenParameterSpec("secp256r1"))
        params.getParameterSpec(ECParameterSpec::class.java)
    }

    /** A big-endian unsigned number as exactly 32 bytes (JWK coordinates). */
    private fun fixed32(n: BigInteger): ByteArray {
        val raw = n.toByteArray()
        return when {
            raw.size == 32 -> raw
            raw.size > 32 -> raw.copyOfRange(raw.size - 32, raw.size)
            else -> ByteArray(32 - raw.size) + raw
        }
    }

    /** A P-256 key as JWK parts (base64url): d, x, y. */
    data class Jwk(val d: String, val x: String, val y: String)

    fun newKey(): Jwk {
        val gen = KeyPairGenerator.getInstance("EC")
        gen.initialize(ECGenParameterSpec("secp256r1"), SecureRandom())
        val pair = gen.generateKeyPair()
        val pub = pair.public as ECPublicKey
        val priv = pair.private as java.security.interfaces.ECPrivateKey
        return Jwk(toB64url(fixed32(priv.s)), toB64url(fixed32(pub.w.affineX)), toB64url(fixed32(pub.w.affineY)))
    }

    fun privateKey(jwk: Jwk): PrivateKey =
        KeyFactory.getInstance("EC").generatePrivate(ECPrivateKeySpec(BigInteger(1, fromB64url(jwk.d)), p256))

    fun publicKey(x: String, y: String): PublicKey =
        KeyFactory.getInstance("EC").generatePublic(
            ECPublicKeySpec(ECPoint(BigInteger(1, fromB64url(x)), BigInteger(1, fromB64url(y))), p256),
        )

    fun newCredentialId(): ByteArray = ByteArray(16).also { SecureRandom().nextBytes(it) }

    // ── pieces ────────────────────────────────────────────────────────────

    fun sha256(bytes: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(bytes)

    /** The COSE_Key of the public key: kty 2, alg -7, crv 1, x, y. */
    fun coseKey(x: String, y: String): ByteArray =
        cbor(listOf<Pair<Any, Any>>(1 to 2, 3 to COSE_ES256, -1 to 1, -2 to fromB64url(x), -3 to fromB64url(y)))

    fun authenticatorData(rpId: String, flags: Int, credentialId: ByteArray? = null, x: String? = null, y: String? = null): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(sha256(rpId.toByteArray(Charsets.UTF_8)))
        val attested = credentialId != null && x != null && y != null
        out.write(flags or (if (attested) FLAG_AT else 0))
        out.write(ByteArray(4)) // signCount 0
        if (attested) {
            out.write(ByteArray(16)) // AAGUID: not stated
            out.write(credentialId!!.size shr 8)
            out.write(credentialId.size and 0xff)
            out.write(credentialId)
            out.write(coseKey(x!!, y!!))
        }
        return out.toByteArray()
    }

    fun flags(userVerified: Boolean): Int = FLAG_UP or (if (userVerified) FLAG_UV else 0) or FLAG_BE or FLAG_BS

    /** At creation: the authData with the new key and the attestation object („none"). */
    fun attestation(rpId: String, credentialId: ByteArray, key: Jwk, userVerified: Boolean): Pair<ByteArray, ByteArray> {
        val authData = authenticatorData(rpId, flags(userVerified), credentialId, key.x, key.y)
        val obj = cbor(listOf<Pair<Any, Any>>("fmt" to "none", "attStmt" to emptyList<Pair<Any, Any>>(), "authData" to authData))
        return authData to obj
    }

    /** At sign-in: authData (no attested part) and the DER signature over authData | clientDataHash. */
    fun assertion(rpId: String, key: Jwk, clientDataHash: ByteArray, userVerified: Boolean): Pair<ByteArray, ByteArray> {
        val authData = authenticatorData(rpId, flags(userVerified))
        val sig = Signature.getInstance("SHA256withECDSA")
        sig.initSign(privateKey(key))
        sig.update(authData)
        sig.update(clientDataHash)
        return authData to sig.sign()
    }

    /** The clientDataJSON a browser makes — only where Android hands no hash (`webauthn.ts` clientDataJSON). */
    fun clientDataJSON(type: String, challengeB64url: String, origin: String): ByteArray {
        fun q(s: String) = "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
        return "{\"type\":${q(type)},\"challenge\":${q(challengeB64url)},\"origin\":${q(origin)},\"crossOrigin\":false}"
            .toByteArray(Charsets.UTF_8)
    }

    // ── the rpId rule ─────────────────────────────────────────────────────

    /**
     * May a page on `host` use passkeys of `rpId`? The host itself or a parent
     * domain — never a public suffix, never a look-alike (`webauthn.ts` rpIdAllowed).
     */
    fun rpIdAllowed(rpId: String, host: String): Boolean {
        val rp = rpId.trim().lowercase().trimEnd('.')
        val h = host.trim().lowercase().trimEnd('.')
        if (rp.isEmpty() || h.isEmpty() || !rp.contains('.')) return false
        if (h != rp && !h.endsWith(".$rp")) return false
        val reg = AutofillMatch.registrable(h)
        return AutofillMatch.registrable(rp) == reg && rp.length >= reg.length
    }

    /** `https://login.github.com` → `login.github.com`; null for anything but an https origin. */
    fun originHost(origin: String): String? {
        val o = origin.trim().lowercase()
        if (!o.startsWith("https://")) return null
        val h = o.removePrefix("https://").substringBefore('/').substringBefore(':')
        return h.ifEmpty { null }
    }
}
