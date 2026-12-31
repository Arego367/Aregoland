package eu.aregoland.app.account

import org.json.JSONObject
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec

/**
 * A software key pair on P-256 as JWK (the web's `generateIdentityKeyPair`
 * with `exportKeyPairAsJWK`, `signData`/`verifyData` over a stored JWK), made
 * by the platform: the device's seal key ([DeviceSealKey]) and the account
 * key ([AccountKey]). The device's own key is none of these — it lives in the
 * key store ([DeviceKeys]).
 */
internal object SoftKey {
    /** A new pair: the public JWK and the private one, which is the public with `d`. */
    fun generate(): Pair<JSONObject, JSONObject> {
        val pair = KeyPairGenerator.getInstance("EC").run {
            initialize(ECGenParameterSpec(CURVE))
            generateKeyPair()
        }
        val w = (pair.public as ECPublicKey).w
        val public = KeyMath.jwkText(w.affineX.toByteArray(), w.affineY.toByteArray())
        val d = KeyMath.b64url(KeyMath.fixed32((pair.private as ECPrivateKey).s.toByteArray()))
        return JSONObject(public) to JSONObject(public).put("d", d)
    }

    /** ECDSA/SHA-256 over [text] as raw `r‖s`, base64; null when the JWK holds no usable key. */
    fun sign(privateJwk: JSONObject, text: String): String? = runCatching {
        val key = KeyFactory.getInstance("EC").generatePrivate(ECPrivateKeySpec(number(privateJwk, "d"), curve))
        val der = Signature.getInstance(ALGORITHM).run {
            initSign(key)
            update(text.toByteArray(Charsets.UTF_8))
            sign()
        }
        KeyMath.derToRaw(der)?.let(KeyMath::b64)
    }.getOrNull()

    /** Whether the private JWK belongs to the public one: what it signs, the other verifies. */
    fun belong(privateJwk: JSONObject, publicJwk: JSONObject): Boolean = runCatching {
        val factory = KeyFactory.getInstance("EC")
        val probe = "aregoland-account-key-probe:${java.util.UUID.randomUUID()}".toByteArray(Charsets.UTF_8)
        val der = Signature.getInstance(ALGORITHM).run {
            initSign(factory.generatePrivate(ECPrivateKeySpec(number(privateJwk, "d"), curve)))
            update(probe)
            sign()
        }
        Signature.getInstance(ALGORITHM).run {
            initVerify(factory.generatePublic(ECPublicKeySpec(ECPoint(number(publicJwk, "x"), number(publicJwk, "y")), curve)))
            update(probe)
            verify(der)
        }
    }.getOrDefault(false)

    private fun number(jwk: JSONObject, member: String) = BigInteger(1, KeyMath.unb64(jwk.getString(member)))

    /** The curve's numbers from a pair of the platform's own: asking for them by name needs Android 8. */
    private val curve: ECParameterSpec by lazy {
        KeyPairGenerator.getInstance("EC").run {
            initialize(ECGenParameterSpec(CURVE))
            (generateKeyPair().public as ECPublicKey).params
        }
    }

    private const val CURVE = "secp256r1"
    private const val ALGORITHM = "SHA256withECDSA"
}
