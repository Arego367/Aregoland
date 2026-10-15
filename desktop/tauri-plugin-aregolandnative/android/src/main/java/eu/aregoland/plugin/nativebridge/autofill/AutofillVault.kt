package eu.aregoland.plugin.nativebridge.autofill

import android.app.KeyguardManager
import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.spec.MGF1ParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec

/**
 * What the autofill service may fill (597j), kept outside the WebView.
 *
 * The vault itself lives in the app's encrypted storage, which the service
 * cannot read — Android calls the service while the app is closed. So the app
 * hands the service a copy each time the vault changes ([save], plugin command
 * `set_autofill_items`), in two parts:
 *
 * * **The index** — id, name, user name, web address/app, tile colour, whether
 *   there is a password and a code. Enough to offer a row („GitHub · aras"),
 *   nothing to log in with. Sealed with an AndroidKeyStore AES key WITHOUT user
 *   authentication ([INDEX_ALIAS]), because offering must work without a prompt.
 * * **The secrets** — passwords and 2FA keys. Sealed for an AndroidKeyStore RSA
 *   key that needs the person's fingerprint, face or device PIN within the last
 *   [AUTH_SECONDS] ([SECRETS_ALIAS]). Writing needs no prompt — the app seals
 *   with the PUBLIC key, which never asks — but every opening does: the
 *   service's [AutofillAuthActivity] asks first, every single fill.
 *
 * Without a secure screen lock Android refuses such a key; then nothing is
 * stored at all ([NO_SCREEN_LOCK]) and the vault's settings card says why.
 */
object AutofillVault {
    private const val KEYSTORE = "AndroidKeyStore"
    private const val PREFS = "aregoland_autofill"
    private const val KEY_INDEX = "index"
    private const val KEY_SECRETS = "secrets"
    private const val INDEX_ALIAS = "aregoland_autofill_index_v1"
    private const val SECRETS_ALIAS = "aregoland_autofill_secrets_v1"
    const val AUTH_SECONDS = 30
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128

    /** Error text: the phone has no secure screen lock — read by the app. */
    const val NO_SCREEN_LOCK = "autofill_no_screen_lock"

    data class Item(
        val id: String,
        val name: String,
        val user: String,
        val url: String,
        val color: Int,
        val hasPassword: Boolean,
        val hasOtp: Boolean,
    )

    data class Secret(val user: String, val password: String, val otpSecret: String?, val algorithm: String, val digits: Int, val period: Int)

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    fun isDeviceSecure(ctx: Context): Boolean =
        (ctx.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isDeviceSecure

    // ── keys ──────────────────────────────────────────────────────────────

    private fun indexKey(): SecretKey {
        (keyStore().getEntry(INDEX_ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        gen.init(
            KeyGenParameterSpec.Builder(INDEX_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setUserAuthenticationRequired(false)
                .build(),
        )
        return gen.generateKey()
    }

    private fun createSecretsKey() {
        val builder = KeyGenParameterSpec.Builder(SECRETS_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(2048)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
            .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA1)
            .setUserAuthenticationRequired(true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setUserAuthenticationParameters(
                AUTH_SECONDS,
                KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL,
            )
        } else {
            @Suppress("DEPRECATION")
            builder.setUserAuthenticationValidityDurationSeconds(AUTH_SECONDS)
        }
        val gen = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, KEYSTORE)
        gen.initialize(builder.build())
        gen.generateKeyPair()
    }

    /** OAEP with SHA-256 and MGF1-SHA1 — the combination the AndroidKeyStore decrypts everywhere. */
    private val OAEP = OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT)

    private fun wrapForSecrets(aesKey: ByteArray): ByteArray {
        val ks = keyStore()
        if (!ks.containsAlias(SECRETS_ALIAS)) createSecretsKey()
        val pub = ks.getCertificate(SECRETS_ALIAS).publicKey
        // A plain copy of the public key: the keystore's own object carries the
        // key's restrictions, which a public-key operation does not need.
        val plainPub = KeyFactory.getInstance(pub.algorithm).generatePublic(X509EncodedKeySpec(pub.encoded))
        val c = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding")
        c.init(Cipher.ENCRYPT_MODE, plainPub, OAEP)
        return c.doFinal(aesKey)
    }

    // ── AES-GCM helpers ───────────────────────────────────────────────────

    private fun gcmSeal(key: SecretKey, plain: ByteArray, iv: ByteArray? = null): ByteArray {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        if (iv == null) c.init(Cipher.ENCRYPT_MODE, key) else c.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(TAG_BITS, iv))
        return c.iv + c.doFinal(plain)
    }

    private fun gcmOpen(key: SecretKey, blob: ByteArray): ByteArray {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, blob, 0, IV_BYTES))
        return c.doFinal(blob, IV_BYTES, blob.size - IV_BYTES)
    }

    private fun b64(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP)
    private fun unb64(text: String) = Base64.decode(text, Base64.DEFAULT)

    // ── save / clear ──────────────────────────────────────────────────────

    fun clear(ctx: Context) {
        prefs(ctx).edit().clear().apply()
    }

    /**
     * Replaces the copy with `itemsJson` (the app's list, see the class head).
     * An empty list clears everything. Throws `IllegalStateException(NO_SCREEN_LOCK)`
     * without a secure lock — after clearing, so no old copy stays behind.
     */
    fun save(ctx: Context, itemsJson: String) {
        val items = JSONArray(itemsJson.ifBlank { "[]" })
        if (items.length() == 0) {
            clear(ctx)
            return
        }
        if (!isDeviceSecure(ctx)) {
            clear(ctx)
            throw IllegalStateException(NO_SCREEN_LOCK)
        }
        val index = JSONArray()
        val secrets = JSONObject()
        for (i in 0 until items.length()) {
            val it = items.getJSONObject(i)
            val id = it.optString("id")
            if (id.isEmpty()) continue
            val password = it.optString("password", "")
            val otp = it.optJSONObject("otp")
            index.put(
                JSONObject()
                    .put("id", id)
                    .put("name", it.optString("name"))
                    .put("user", it.optString("user"))
                    .put("url", it.optString("url"))
                    .put("color", it.optString("color"))
                    .put("hasPassword", password.isNotEmpty())
                    .put("hasOtp", otp != null),
            )
            val secret = JSONObject().put("user", it.optString("user")).put("password", password)
            if (otp != null) secret.put("otp", otp)
            secrets.put(id, secret)
        }
        val sealedIndex = gcmSeal(indexKey(), index.toString().toByteArray(Charsets.UTF_8))
        val aes = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val iv = ByteArray(IV_BYTES).also { SecureRandom().nextBytes(it) }
        val sealedSecrets = gcmSeal(SecretKeySpec(aes, "AES"), secrets.toString().toByteArray(Charsets.UTF_8), iv)
        val wrapped = wrapForSecrets(aes)
        aes.fill(0)
        prefs(ctx).edit()
            .putString(KEY_INDEX, b64(sealedIndex))
            .putString(KEY_SECRETS, JSONObject().put("key", b64(wrapped)).put("blob", b64(sealedSecrets)).toString())
            .apply()
    }

    // ── read ──────────────────────────────────────────────────────────────

    private fun parseColor(text: String): Int =
        try { android.graphics.Color.parseColor(text) } catch (_: Throwable) { 0xFF4F46E5.toInt() }

    /** The offerable rows; empty when nothing is stored or the key is gone. */
    fun loadIndex(ctx: Context): List<Item> {
        val sealed = prefs(ctx).getString(KEY_INDEX, null) ?: return emptyList()
        return try {
            val arr = JSONArray(String(gcmOpen(indexKey(), unb64(sealed)), Charsets.UTF_8))
            (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                Item(
                    id = o.getString("id"),
                    name = o.optString("name"),
                    user = o.optString("user"),
                    url = o.optString("url"),
                    color = parseColor(o.optString("color")),
                    hasPassword = o.optBoolean("hasPassword"),
                    hasOtp = o.optBoolean("hasOtp"),
                )
            }
        } catch (_: Throwable) {
            emptyList()
        }
    }

    fun hasCopy(ctx: Context): Boolean = prefs(ctx).contains(KEY_INDEX)

    /**
     * Opens one entry's secret. Needs the person's confirmation within the last
     * [AUTH_SECONDS] — otherwise the keystore throws (`UserNotAuthenticatedException`),
     * and the caller asks first.
     */
    fun openSecret(ctx: Context, id: String): Secret? {
        val raw = prefs(ctx).getString(KEY_SECRETS, null) ?: return null
        val holder = JSONObject(raw)
        val privateKey = (keyStore().getEntry(SECRETS_ALIAS, null) as? KeyStore.PrivateKeyEntry)?.privateKey ?: return null
        val aes = unwrap(privateKey, unb64(holder.getString("key")))
        val plain = try {
            gcmOpen(SecretKeySpec(aes, "AES"), unb64(holder.getString("blob")))
        } finally {
            aes.fill(0)
        }
        val o = JSONObject(String(plain, Charsets.UTF_8)).optJSONObject(id) ?: return null
        val otp = o.optJSONObject("otp")
        return Secret(
            user = o.optString("user"),
            password = o.optString("password"),
            otpSecret = otp?.optString("secret"),
            algorithm = otp?.optString("algorithm", "SHA1") ?: "SHA1",
            digits = otp?.optInt("digits", 6) ?: 6,
            period = otp?.optInt("period", 30) ?: 30,
        )
    }

    private fun unwrap(key: PrivateKey, wrapped: ByteArray): ByteArray {
        val c = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding")
        c.init(Cipher.DECRYPT_MODE, key, OAEP)
        return c.doFinal(wrapped)
    }
}
