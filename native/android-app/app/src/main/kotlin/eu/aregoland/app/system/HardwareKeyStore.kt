package eu.aregoland.app.system

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Log
import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.KeyMath
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.cert.X509Certificate
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec

/**
 * The device key in the AndroidKeyStore (card 0 App Module.md 0.135, „The
 * device key"; cover 4476e) — the Tauri plugin's `HardwareKeyStore` (497o,
 * 589e) moved into the native app with the same crypto and the same results,
 * so the server's verifier and every key the Tauri app made keep working:
 * the app id is the same (`eu.aregoland.app`), so is the key store, and an
 * identity record names its key by its alias (`aregoland-identity-<32 hex>`,
 * TS `createAndroidKeystoreCredential`). The plugin keeps its copy until the
 * Tauri app is gone (cover 4079).
 *
 * ECDSA P-256; the private key never leaves the secure hardware (StrongBox
 * first, else the TEE). No user authentication: signing runs in the
 * background too. Unlocked device required from Android 9: nothing is signed
 * on a locked phone. The attestation chain (leaf → … → Google root, each
 * certificate base64url DER) goes to the server once at registration (589e).
 */
object HardwareKeyStore : DeviceKeys.KeyMaker {
    private const val TAG = "aregoland-key"
    private const val PROVIDER = "AndroidKeyStore"

    private fun store(): KeyStore = KeyStore.getInstance(PROVIDER).apply { load(null) }

    override fun has(alias: String): Boolean =
        alias.isNotEmpty() && try {
            store().containsAlias(alias)
        } catch (t: Throwable) {
            Log.w(TAG, "has failed", t); false
        }

    override fun delete(alias: String): Boolean {
        if (alias.isEmpty()) return false
        return try {
            val ks = store()
            if (ks.containsAlias(alias)) {
                ks.deleteEntry(alias); true
            } else false
        } catch (t: Throwable) {
            Log.w(TAG, "delete failed", t); false
        }
    }

    override fun generate(alias: String, challenge: ByteArray): DeviceKeys.Generated {
        require(alias.isNotEmpty()) { "invalid_alias" }
        val (kp, level) = generateKeyPair(alias, challenge)
        val pub = kp.public as ECPublicKey
        val chain = try {
            val certs = store().getCertificateChain(alias)?.toList().orEmpty()
            if (certs.isNotEmpty() && certs.all { it is X509Certificate }) certs.map { KeyMath.b64url(it.encoded) } else null
        } catch (t: Throwable) {
            Log.w(TAG, "attestation chain not read", t); null
        }
        return DeviceKeys.Generated(
            x = pub.w.affineX.toByteArray(),
            y = pub.w.affineY.toByteArray(),
            securityLevel = level,
            attestationChain = chain,
            unlockedDeviceRequired = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P,
        )
    }

    override fun signDer(alias: String, data: ByteArray): ByteArray {
        val key = store().getKey(alias, null) as? PrivateKey ?: throw IllegalStateException("alias_not_found")
        return Signature.getInstance("SHA256withECDSA").run {
            initSign(key); update(data); sign()
        }
    }

    private fun generateKeyPair(alias: String, challenge: ByteArray): Pair<KeyPair, String> {
        fun spec(): KeyGenParameterSpec.Builder {
            val b = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setUserAuthenticationRequired(false)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) b.setUnlockedDeviceRequired(true)
            if (challenge.isNotEmpty()) b.setAttestationChallenge(challenge)
            return b
        }

        fun build(s: KeyGenParameterSpec): KeyPair =
            KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER).run {
                initialize(s); generateKeyPair()
            }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                return build(spec().setIsStrongBoxBacked(true).build()) to "STRONGBOX"
            } catch (_: StrongBoxUnavailableException) {
                Log.i(TAG, "no StrongBox, the TEE takes the key")
            } catch (t: Throwable) {
                // Some makers report StrongBox wrongly: a clean fall back to the TEE.
                Log.w(TAG, "StrongBox failed, the TEE takes the key", t)
                try {
                    store().let { if (it.containsAlias(alias)) it.deleteEntry(alias) }
                } catch (_: Throwable) {
                }
            }
        }
        val kp = build(spec().build())
        return kp to level(kp.private)
    }

    private fun level(key: PrivateKey): String =
        try {
            val info = KeyFactory.getInstance(key.algorithm, PROVIDER).getKeySpec(key, KeyInfo::class.java) as KeyInfo
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                when (info.securityLevel) {
                    KeyProperties.SECURITY_LEVEL_STRONGBOX -> "STRONGBOX"
                    KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT -> "TEE"
                    KeyProperties.SECURITY_LEVEL_SOFTWARE -> "SOFTWARE"
                    else -> "UNKNOWN"
                }
            } else {
                @Suppress("DEPRECATION")
                if (info.isInsideSecureHardware) "TEE" else "SOFTWARE"
            }
        } catch (t: Throwable) {
            Log.w(TAG, "security level not read", t)
            "UNKNOWN"
        }
}
