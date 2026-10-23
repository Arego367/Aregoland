package eu.aregoland.plugin.nativebridge

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import android.util.Log
import org.json.JSONObject
import java.math.BigInteger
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
 * AndroidKeyStore-Hardware-Schlüssel für die Tauri-Hülle (Aufgabe 497o, Deckblatt
 * 497). Portiert aus der alten window.AregoNative-Brücke
 * (android/.../NativeBridge.kt) — gleiche Krypto, gleiche Ergebnis-Formate, damit
 * der Server-Verifier (ECDSA SHA-256 über JWK) ohne Sonderfall greift.
 *
 * PFLICHT für die Android-Anmeldung: ohne Hardware-Schlüssel kann sich ein
 * bestehendes Android-Konto nicht mehr anmelden (CEO 497g/497j).
 *
 * ECDSA-P-256 im AndroidKeyStore — der private Teil verlässt die sichere Hardware
 * (StrongBox/TEE) niemals. setUserAuthenticationRequired(false): jede signierte
 * Operation läuft ohne Biometric-Prompt (die App ist ein Service-Layer).
 * setUnlockedDeviceRequired(true): keine Sign-Operation am gesperrten Gerät
 * (Diebstahl-Schutz). Signatur ist raw IEEE-P1363 (64 B r||s) als Base64.
 *
 * Inhaltsfrei (eiserne Regel): nur Schlüssel-Material in der sicheren Hardware,
 * keine Kontakte, kein Server-Kontakt.
 */
object HardwareKeyStore {
    private const val TAG = "AregoHardwareKey"
    private const val KEYSTORE_PROVIDER = "AndroidKeyStore"

    /**
     * Public-Key (JWK) + Security-Level + optionale Attestation eines neuen Schlüssels.
     * `attestationChain` ist die VOLLE X.509-Kette (Leaf → … → Google-Root), jedes
     * Zertifikat base64url-DER — der Server prüft sie gegen den Google-Root (589e).
     */
    data class GeneratedKey(
        val publicKeyJwk: JSONObject,
        val securityLevel: String,
        val attestationChain: List<String>?,
        /** Generated with setUnlockedDeviceRequired(true) — only possible from API 28. */
        val unlockedDeviceRequired: Boolean,
    )

    /** Prüft, ob unter dem Alias bereits ein Hardware-Schlüssel angelegt ist. */
    fun has(alias: String): Boolean {
        if (alias.isEmpty()) return false
        return try {
            val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
            ks.containsAlias(alias)
        } catch (t: Throwable) {
            Log.w(TAG, "has failed", t); false
        }
    }

    /** Entfernt den Hardware-Schlüssel-Eintrag. true, wenn er existierte und gelöscht wurde. */
    fun delete(alias: String): Boolean {
        if (alias.isEmpty()) return false
        return try {
            val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
            if (ks.containsAlias(alias)) {
                ks.deleteEntry(alias); true
            } else false
        } catch (t: Throwable) {
            Log.w(TAG, "delete failed", t); false
        }
    }

    /** 3653d: removes every key whose alias starts with [prefix] (never empty). The number removed. */
    fun deleteWithPrefix(prefix: String): Int {
        if (prefix.isEmpty()) return 0
        return try {
            val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
            val gone = ks.aliases().toList().filter { it.startsWith(prefix) }
            gone.forEach { ks.deleteEntry(it) }
            gone.size
        } catch (t: Throwable) {
            Log.w(TAG, "deleteWithPrefix failed", t); 0
        }
    }

    /**
     * Legt einen neuen ECDSA-P-256-Schlüssel an (StrongBox bevorzugt, TEE-Fallback).
     * Wirft bei Fehler — der Aufrufer (Plugin) übersetzt das in invoke.reject.
     */
    fun generate(alias: String, attestationChallengeB64: String): GeneratedKey {
        require(alias.isNotEmpty()) { "invalid_alias" }
        val challenge = decodeBase64Loose(attestationChallengeB64)
        val (kp, securityLevel) = generateKeyPair(alias, challenge)
        val pub = kp.public as ECPublicKey
        val publicKeyJwk = ecPublicKeyToJwk(pub)

        // 589e: die GANZE Kette senden (Leaf → … → Root), nicht nur das Blatt — sonst
        // ist die Voll-Chain-Verifikation gegen den Google-Root serverseitig unmöglich.
        val attestationChain = try {
            val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
            val chain = ks.getCertificateChain(alias)?.toList().orEmpty()
            if (chain.isNotEmpty() && chain.all { it is X509Certificate }) {
                chain.map { base64UrlEncode((it as X509Certificate).encoded) }
            } else null
        } catch (t: Throwable) {
            Log.w(TAG, "attestation chain extract failed", t); null
        }

        // Same condition as in newSpecBuilder(): below API 28 the binding does not exist.
        val unlockedDeviceRequired = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
        return GeneratedKey(publicKeyJwk, securityLevel, attestationChain, unlockedDeviceRequired)
    }

    /**
     * Signiert die übergebenen Bytes (Base64) mit dem Hardware-Schlüssel.
     * Ergebnis: raw IEEE-P1363 r||s, 64 B, Standard-Base64 ohne URL-Safe.
     * Wirft bei Fehler.
     */
    fun sign(alias: String, dataB64: String): String {
        require(alias.isNotEmpty()) { "invalid_alias" }
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        val key = ks.getKey(alias, null) as? PrivateKey ?: throw IllegalStateException("alias_not_found")
        val data = decodeBase64Loose(dataB64)
        val der = Signature.getInstance("SHA256withECDSA").run {
            initSign(key); update(data); sign()
        }
        val raw = derToRawP256(der) ?: throw IllegalStateException("der_decode_failed")
        return Base64.encodeToString(raw, Base64.NO_WRAP)
    }

    private fun generateKeyPair(alias: String, challenge: ByteArray): Pair<KeyPair, String> {
        fun newSpecBuilder(): KeyGenParameterSpec.Builder {
            val b = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setUserAuthenticationRequired(false)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                b.setUnlockedDeviceRequired(true)
            }
            if (challenge.isNotEmpty()) {
                b.setAttestationChallenge(challenge)
            }
            return b
        }

        fun build(spec: KeyGenParameterSpec): KeyPair {
            val gen = KeyPairGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_EC, KEYSTORE_PROVIDER
            )
            gen.initialize(spec)
            return gen.generateKeyPair()
        }

        // 1) Versuch: StrongBox (hardware-isoliertes Sicherheitselement, API >= 28).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                val kp = build(newSpecBuilder().setIsStrongBoxBacked(true).build())
                Log.i(TAG, "Hardware-Key in StrongBox angelegt: $alias")
                return kp to "STRONGBOX"
            } catch (e: StrongBoxUnavailableException) {
                Log.i(TAG, "StrongBox nicht verfuegbar, fallback auf TEE")
            } catch (t: Throwable) {
                // Manche Hersteller melden StrongBox falsch — sauberen Fallback erzwingen.
                Log.w(TAG, "StrongBox-Pfad fehlgeschlagen, fallback auf TEE", t)
                try {
                    val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
                    if (ks.containsAlias(alias)) ks.deleteEntry(alias)
                } catch (_: Throwable) {}
            }
        }

        val kp = build(newSpecBuilder().build())
        val level = detectSecurityLevel(kp.private)
        Log.i(TAG, "Hardware-Key in $level angelegt: $alias")
        return kp to level
    }

    private fun detectSecurityLevel(privateKey: PrivateKey): String {
        return try {
            val factory = KeyFactory.getInstance(privateKey.algorithm, KEYSTORE_PROVIDER)
            val info = factory.getKeySpec(privateKey, KeyInfo::class.java) as KeyInfo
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
            Log.w(TAG, "detectSecurityLevel failed", t)
            "UNKNOWN"
        }
    }

    private fun ecPublicKeyToJwk(pub: ECPublicKey): JSONObject {
        val x = bigIntegerToFixed32(pub.w.affineX)
        val y = bigIntegerToFixed32(pub.w.affineY)
        return JSONObject().apply {
            put("kty", "EC")
            put("crv", "P-256")
            put("x", base64UrlEncode(x))
            put("y", base64UrlEncode(y))
        }
    }

    private fun bigIntegerToFixed32(n: BigInteger): ByteArray {
        var bytes = n.toByteArray()
        // Zwei-Komplement-Vorzeichenbyte abschneiden (BigInteger.toByteArray fuegt es ein
        // wenn das hoechstwertige Bit gesetzt ist).
        if (bytes.size == 33 && bytes[0] == 0.toByte()) {
            bytes = bytes.copyOfRange(1, 33)
        }
        if (bytes.size > 32) {
            throw IllegalStateException("EC-Koordinate > 32 Bytes (${bytes.size})")
        }
        if (bytes.size == 32) return bytes
        val padded = ByteArray(32)
        System.arraycopy(bytes, 0, padded, 32 - bytes.size, bytes.size)
        return padded
    }

    /**
     * DER-encoded ECDSA-Signatur → IEEE-P1363 raw r||s, 64 Byte (P-256).
     * Format: 0x30 totalLen (0x02 rLen R) (0x02 sLen S).
     */
    private fun derToRawP256(der: ByteArray): ByteArray? {
        return try {
            if (der.size < 8 || der[0] != 0x30.toByte()) return null
            var p = 1
            val first = der[p].toInt() and 0xff
            p++
            if (first and 0x80 != 0) p += first and 0x7f
            if (p >= der.size || der[p] != 0x02.toByte()) return null
            p++
            val rLen = der[p].toInt() and 0xff
            p++
            if (p + rLen > der.size) return null
            val r = der.copyOfRange(p, p + rLen)
            p += rLen
            if (p >= der.size || der[p] != 0x02.toByte()) return null
            p++
            val sLen = der[p].toInt() and 0xff
            p++
            if (p + sLen > der.size) return null
            val s = der.copyOfRange(p, p + sLen)
            val rFixed = bigIntegerToFixed32(BigInteger(1, r))
            val sFixed = bigIntegerToFixed32(BigInteger(1, s))
            rFixed + sFixed
        } catch (t: Throwable) {
            Log.w(TAG, "derToRawP256 failed", t)
            null
        }
    }

    private fun decodeBase64Loose(s: String): ByteArray {
        if (s.isEmpty()) return ByteArray(0)
        return try {
            Base64.decode(s, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        } catch (_: Throwable) {
            Base64.decode(s, Base64.DEFAULT)
        }
    }

    private fun base64UrlEncode(bytes: ByteArray): String =
        Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
}
