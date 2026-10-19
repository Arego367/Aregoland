package eu.aregoland.plugin.nativebridge.passkey

import android.app.KeyguardManager
import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import eu.aregoland.plugin.nativebridge.autofill.AutofillVault
import org.json.JSONArray
import org.json.JSONObject
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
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
 * The passkeys Android's passkey provider may use (597cw), kept outside the
 * WebView — the same way and for the same reason as the autofill copy
 * ([AutofillVault]): Android asks the provider while the app is closed, and the
 * provider cannot read the app's encrypted storage.
 *
 * * **The index** — credential id, entry, site, account, entry name. Enough to
 *   offer a row („aras · GitHub"), nothing to sign with. Sealed with an
 *   AndroidKeyStore AES key WITHOUT user authentication, because offering
 *   happens before the person picks.
 * * **The private keys** — each sealed on its own for an AndroidKeyStore RSA
 *   key that needs fingerprint, face or device PIN within the last
 *   [AutofillVault.AUTH_SECONDS]. Writing needs no prompt (the public key never
 *   asks), so a passkey made here can join the copy at once; every signing
 *   opens it after the person confirmed (`PasskeyConfirmActivity`).
 * * **New ones for the vault** — a passkey made here, until the app has taken
 *   it into the vault ([takeNew]; the app's next [save] that names it ends it).
 *   Sealed with a second AES key without authentication: the app takes them on
 *   its next start without a prompt, as it reads its own storage. They lie
 *   there only that long.
 *
 * Without a secure screen lock Android refuses an auth-bound key; then nothing
 * is stored ([AutofillVault.NO_SCREEN_LOCK], the same text the app reads).
 */
object PasskeyVault {
    private const val KEYSTORE = "AndroidKeyStore"
    private const val PREFS = "aregoland_passkeys"
    private const val KEY_INDEX = "index"
    private const val KEY_SECRETS = "secrets"
    private const val KEY_NEW = "new"
    private const val INDEX_ALIAS = "aregoland_passkey_index_v1"
    private const val NEW_ALIAS = "aregoland_passkey_new_v1"
    private const val SECRETS_ALIAS = "aregoland_passkey_secrets_v1"
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128

    data class Item(
        val id: String,
        val entryId: String,
        val rpId: String,
        val userName: String,
        val userHandle: String,
        val name: String,
    )

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    fun isDeviceSecure(ctx: Context): Boolean =
        (ctx.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isDeviceSecure

    // ── keys ──────────────────────────────────────────────────────────────

    private fun aesKey(alias: String): SecretKey {
        (keyStore().getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        gen.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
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
                AutofillVault.AUTH_SECONDS,
                KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL,
            )
        } else {
            @Suppress("DEPRECATION")
            builder.setUserAuthenticationValidityDurationSeconds(AutofillVault.AUTH_SECONDS)
        }
        val gen = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, KEYSTORE)
        gen.initialize(builder.build())
        gen.generateKeyPair()
    }

    /** OAEP with SHA-256 and MGF1-SHA1 — as in [AutofillVault]. */
    private val OAEP = OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT)

    /** One private key, sealed for the auth-bound key: {key, blob}. Needs no prompt. */
    private fun sealSecret(plain: ByteArray): JSONObject {
        val ks = keyStore()
        if (!ks.containsAlias(SECRETS_ALIAS)) createSecretsKey()
        val pub = ks.getCertificate(SECRETS_ALIAS).publicKey
        val plainPub = KeyFactory.getInstance(pub.algorithm).generatePublic(X509EncodedKeySpec(pub.encoded))
        val aes = ByteArray(32).also { SecureRandom().nextBytes(it) }
        try {
            val iv = ByteArray(IV_BYTES).also { SecureRandom().nextBytes(it) }
            val blob = gcmSeal(SecretKeySpec(aes, "AES"), plain, iv)
            val c = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding")
            c.init(Cipher.ENCRYPT_MODE, plainPub, OAEP)
            return JSONObject().put("key", b64(c.doFinal(aes))).put("blob", b64(blob))
        } finally {
            aes.fill(0)
        }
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

    private fun readSealedArray(ctx: Context, prefKey: String, alias: String): JSONArray {
        val sealed = prefs(ctx).getString(prefKey, null) ?: return JSONArray()
        return try {
            JSONArray(String(gcmOpen(aesKey(alias), unb64(sealed)), Charsets.UTF_8))
        } catch (_: Throwable) {
            JSONArray()
        }
    }

    private fun sealArray(arr: JSONArray, alias: String): String =
        b64(gcmSeal(aesKey(alias), arr.toString().toByteArray(Charsets.UTF_8)))

    private fun indexRow(o: JSONObject): JSONObject = JSONObject()
        .put("id", o.optString("id"))
        .put("entryId", o.optString("entryId"))
        .put("rpId", o.optString("rpId").lowercase())
        .put("userName", o.optString("userName"))
        .put("userHandle", o.optString("userHandle"))
        .put("name", o.optString("name"))

    private fun keyJson(k: JSONObject?): JSONObject? {
        if (k == null) return null
        val d = k.optString("d")
        val x = k.optString("x")
        val y = k.optString("y")
        if (d.isEmpty() || x.isEmpty() || y.isEmpty()) return null
        return JSONObject().put("d", d).put("x", x).put("y", y)
    }

    // ── save / wipe ───────────────────────────────────────────────────────

    /** Account gone on this device: index, keys and the new ones not yet taken. */
    fun wipe(ctx: Context) {
        prefs(ctx).edit().clear().apply()
    }

    /**
     * Replaces the copy with the app's list (`[{id, entryId, rpId, userName,
     * userHandle, name, privateKey: {d, x, y}}]`). A passkey made here that the
     * app has not taken yet stays; one the list names is taken and leaves the
     * waiting list. Throws `IllegalStateException(NO_SCREEN_LOCK)` without a
     * secure lock — after clearing the copy, so no old one stays behind.
     */
    @Synchronized
    fun save(ctx: Context, itemsJson: String) {
        val items = JSONArray(itemsJson.ifBlank { "[]" })
        val listed = HashSet<String>()
        for (i in 0 until items.length()) items.optJSONObject(i)?.optString("id")?.let { if (it.isNotEmpty()) listed.add(it) }
        val waiting = readSealedArray(ctx, KEY_NEW, NEW_ALIAS)
        val stillWaiting = JSONArray()
        for (i in 0 until waiting.length()) {
            val w = waiting.getJSONObject(i)
            if (w.optString("id") !in listed) stillWaiting.put(w)
        }
        val all = JSONArray()
        for (i in 0 until items.length()) items.optJSONObject(i)?.let { all.put(it) }
        for (i in 0 until stillWaiting.length()) all.put(stillWaiting.getJSONObject(i))
        if (all.length() == 0) {
            wipe(ctx)
            return
        }
        if (!isDeviceSecure(ctx)) {
            prefs(ctx).edit().remove(KEY_INDEX).remove(KEY_SECRETS).apply()
            throw IllegalStateException(AutofillVault.NO_SCREEN_LOCK)
        }
        val index = JSONArray()
        val secrets = JSONObject()
        for (i in 0 until all.length()) {
            val o = all.getJSONObject(i)
            val id = o.optString("id")
            val key = keyJson(o.optJSONObject("privateKey")) ?: continue
            if (id.isEmpty() || !o.optString("rpId").contains('.')) continue
            index.put(indexRow(o))
            secrets.put(id, sealSecret(key.toString().toByteArray(Charsets.UTF_8)))
        }
        val edit = prefs(ctx).edit()
            .putString(KEY_INDEX, sealArray(index, INDEX_ALIAS))
            .putString(KEY_SECRETS, secrets.toString())
        if (stillWaiting.length() == 0) edit.remove(KEY_NEW) else edit.putString(KEY_NEW, sealArray(stillWaiting, NEW_ALIAS))
        edit.apply()
    }

    /**
     * A passkey made here (`PasskeyConfirmActivity`): joins the copy at once
     * and waits for the app. `record` = {id, rpId, userName, userHandle, name,
     * privateKey: {d, x, y}, createdAt}.
     */
    @Synchronized
    fun addNew(ctx: Context, record: JSONObject) {
        if (!isDeviceSecure(ctx)) throw IllegalStateException(AutofillVault.NO_SCREEN_LOCK)
        val key = keyJson(record.optJSONObject("privateKey")) ?: throw IllegalArgumentException("no key")
        val id = record.getString("id")
        val index = readSealedArray(ctx, KEY_INDEX, INDEX_ALIAS)
        index.put(indexRow(record.put("entryId", "")))
        val secrets = prefs(ctx).getString(KEY_SECRETS, null)?.let { JSONObject(it) } ?: JSONObject()
        secrets.put(id, sealSecret(key.toString().toByteArray(Charsets.UTF_8)))
        val waiting = readSealedArray(ctx, KEY_NEW, NEW_ALIAS).put(record)
        prefs(ctx).edit()
            .putString(KEY_INDEX, sealArray(index, INDEX_ALIAS))
            .putString(KEY_SECRETS, secrets.toString())
            .putString(KEY_NEW, sealArray(waiting, NEW_ALIAS))
            .commit()
    }

    /** The passkeys made here the app has not taken yet (JSON list as [addNew] got them). */
    fun takeNew(ctx: Context): String = readSealedArray(ctx, KEY_NEW, NEW_ALIAS).toString()

    // ── read ──────────────────────────────────────────────────────────────

    fun loadIndex(ctx: Context): List<Item> {
        val arr = readSealedArray(ctx, KEY_INDEX, INDEX_ALIAS)
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            Item(
                id = o.optString("id"),
                entryId = o.optString("entryId"),
                rpId = o.optString("rpId"),
                userName = o.optString("userName"),
                userHandle = o.optString("userHandle"),
                name = o.optString("name"),
            ).takeIf { it.id.isNotEmpty() }
        }
    }

    fun hasCopy(ctx: Context): Boolean = prefs(ctx).contains(KEY_INDEX)

    /**
     * One passkey's private key. Needs the person's confirmation within the
     * last [AutofillVault.AUTH_SECONDS] — otherwise the keystore throws and
     * nothing is signed.
     */
    fun openKey(ctx: Context, id: String): PasskeyAuthenticator.Jwk? {
        val raw = prefs(ctx).getString(KEY_SECRETS, null) ?: return null
        val holder = JSONObject(raw).optJSONObject(id) ?: return null
        val privateKey = (keyStore().getEntry(SECRETS_ALIAS, null) as? KeyStore.PrivateKeyEntry)?.privateKey ?: return null
        val c = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding")
        c.init(Cipher.DECRYPT_MODE, privateKey, OAEP)
        val aes = c.doFinal(unb64(holder.getString("key")))
        val plain = try {
            gcmOpen(SecretKeySpec(aes, "AES"), unb64(holder.getString("blob")))
        } finally {
            aes.fill(0)
        }
        val k = JSONObject(String(plain, Charsets.UTF_8))
        return PasskeyAuthenticator.Jwk(k.getString("d"), k.getString("x"), k.getString("y"))
    }
}
