package eu.aregoland.plugin.nativebridge

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Seals the native IndexedDB mirror files (2949be, CEO 2949bf option A).
 *
 * The mirror (`src/app/lib/native/idb-mirror.ts`) keeps the Signal identity and
 * sessions and the MLS group state in the app's private storage, so they survive
 * when the WebView storage is cleared. Until now as plaintext files: whoever got
 * the app's data folder (a rooted phone, an opened device) read the message keys
 * directly. Now every file is AES-256-GCM sealed with a key that lives in the
 * AndroidKeyStore and never leaves it — a copy of the folder opens nothing.
 *
 * One key, alias [ALIAS], created on first use. No user authentication and no
 * unlocked-device binding on purpose: the mirror is opened at app start, which
 * can happen in the background (a push wakes the app) — a refusal there would
 * look like a lost key and drop a good mirror.
 *
 * Layout of a sealed blob: iv(12) || ciphertext+tag(16), standard Base64.
 * [open] tells the two outcomes the app must keep apart: [KEY_GONE] (the key
 * store was reset, or the file was sealed with another key — the mirror is
 * dropped) and any other error (the app keeps the file and tries again).
 */
object MirrorSealKey {
    private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
    private const val ALIAS = "aregoland_mirror_seal_v1"
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128

    /** Error text for „this blob will never open here" — read by the app. */
    const val KEY_GONE = "mirror_key_gone"

    private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }

    private fun existingKey(): SecretKey? =
        (keyStore().getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey

    private fun createKey(): SecretKey {
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .setUserAuthenticationRequired(false)
                .build(),
        )
        return gen.generateKey()
    }

    /** Seals `dataB64`; creates the key on first use. Throws on failure. */
    fun seal(dataB64: String): String {
        val plain = Base64.decode(dataB64, Base64.DEFAULT)
        val key = existingKey() ?: createKey()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val iv = cipher.iv
        require(iv.size == IV_BYTES) { "mirror_seal_iv" }
        val ct = cipher.doFinal(plain)
        return Base64.encodeToString(iv + ct, Base64.NO_WRAP)
    }

    /**
     * Opens a sealed blob. Throws `IllegalStateException(KEY_GONE)` when the key
     * is missing or the tag does not match (another key sealed it); any other
     * exception means „not now", not „never".
     */
    fun open(sealedB64: String): String {
        val blob = Base64.decode(sealedB64, Base64.DEFAULT)
        if (blob.size < IV_BYTES + TAG_BITS / 8) throw IllegalStateException(KEY_GONE)
        val key = existingKey() ?: throw IllegalStateException(KEY_GONE)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, blob, 0, IV_BYTES))
        val plain = try {
            cipher.doFinal(blob, IV_BYTES, blob.size - IV_BYTES)
        } catch (e: AEADBadTagException) {
            throw IllegalStateException(KEY_GONE)
        }
        return Base64.encodeToString(plain, Base64.NO_WRAP)
    }
}
