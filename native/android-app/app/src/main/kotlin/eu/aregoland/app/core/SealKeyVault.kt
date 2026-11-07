package eu.aregoland.app.core

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The profile's at-rest key for the core store (Native-Umbau.md §4.1 row
 * „At-rest key", card 0 App Module.md 0.135; cover 4076).
 *
 * The core seals every value of a profile's SQLite file with 32 bytes it gets
 * from the app (`AppCore.open(path, sealKey, world)`, card 0.133). Those 32
 * bytes never lie in the clear on the disk: they are wrapped with AES-256-GCM
 * under a key that lives in the AndroidKeyStore and never leaves it — the
 * pattern of the plugin Kotlin `MirrorSealKey` (2949be). A copy of the app's
 * data folder therefore opens nothing.
 *
 * Its own alias [ANDROID_ALIAS], not the mirror's `aregoland_mirror_seal_v1`:
 * the Tauri app keeps sealing its mirror and its handover file with that one
 * until the handover import (cover 4077) has read them, and nothing here may
 * touch it. No user authentication on purpose, as the mirror key: the core is
 * opened at start, which can happen in the background (a push wakes the app).
 * The app lock (3516b) adds a second, authentication-bound key on top.
 *
 * Wrapped blob: iv(12) || ciphertext+tag(16+32).
 */
class SealKeyVault(private val wrappingKey: () -> SecretKey?, private val createWrappingKey: () -> SecretKey) {

    /** „This blob will never open here": the wrapping key is gone or another one sealed it. */
    class KeyGone(detail: String) : Exception(detail)

    /** 32 fresh random bytes and their wrapped form. */
    fun create(): Pair<ByteArray, ByteArray> {
        val raw = ByteArray(KEY_BYTES).also { SecureRandom().nextBytes(it) }
        val key = wrappingKey() ?: createWrappingKey()
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val iv = cipher.iv
        check(iv.size == IV_BYTES) { "seal key iv has ${iv.size} bytes" }
        return raw to (iv + cipher.doFinal(raw))
    }

    /** The 32 bytes of a wrapped blob. Throws [KeyGone] when they will never open here. */
    fun unwrap(blob: ByteArray): ByteArray {
        if (blob.size != IV_BYTES + KEY_BYTES + TAG_BITS / 8) throw KeyGone("wrapped seal key has ${blob.size} bytes")
        val key = wrappingKey() ?: throw KeyGone("no wrapping key in the key store")
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, blob, 0, IV_BYTES))
        return try {
            cipher.doFinal(blob, IV_BYTES, blob.size - IV_BYTES)
        } catch (e: AEADBadTagException) {
            throw KeyGone("wrapped seal key does not open with this key store's key")
        }
    }

    companion object {
        const val ANDROID_ALIAS = "aregoland_core_seal_v1"
        const val KEY_BYTES = 32
        private const val IV_BYTES = 12
        private const val TAG_BITS = 128
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val PROVIDER = "AndroidKeyStore"

        /** The vault on a phone: the wrapping key in the AndroidKeyStore. */
        fun androidKeyStore(): SealKeyVault = SealKeyVault(
            wrappingKey = {
                val ks = KeyStore.getInstance(PROVIDER).apply { load(null) }
                (ks.getEntry(ANDROID_ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey
            },
            createWrappingKey = {
                val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
                gen.init(
                    KeyGenParameterSpec.Builder(ANDROID_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setKeySize(256)
                        .setRandomizedEncryptionRequired(true)
                        .setUserAuthenticationRequired(false)
                        .build(),
                )
                gen.generateKey()
            },
        )
    }
}
