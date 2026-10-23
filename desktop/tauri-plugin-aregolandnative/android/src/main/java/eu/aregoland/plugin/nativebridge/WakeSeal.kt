package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.util.Base64
import android.util.Log
import org.json.JSONObject
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Opens the sealed part of a wake-up (cover sheet 3407; server side
 * signaling-server/wake-seal.js).
 *
 * Google reads every FCM data field. Until 3407 the wake-up carried `kind`
 * (and `quiet`, `test`) in clear — `family`/`guardian` per token marked a
 * child's or a guardian's phone. Now the server seals them with AES-256-GCM
 * under this install's wake key ([PushTokenStore.wakeKey], registered with the
 * token): field `s` = base64url(nonce ‖ ciphertext ‖ tag), the plaintext a
 * space-padded `{"k":kind,"q":1,"t":1}` of fixed length.
 *
 * [open] turns the received fields back into the form everything downstream
 * already reads — `kind`, `quiet` = "1", `test` = "1" — and drops `s`. A push
 * without `s` (a server from before 3407, or this install's key not yet
 * registered) passes unchanged. A seal that does not open (key replaced)
 * leaves no kind: the wake-up still wakes, it just shows no typed line.
 */
object WakeSeal {
    /** 3495bz: the field [open] names the opening key's world in; never handed on. */
    const val WORLD_FIELD = "_world"

    private const val TAG = "AregoWakeSeal"
    private const val AAD = "aregoland-wake-v1"

    fun open(ctx: Context, data: Map<String, String>): Map<String, String> {
        val sealed = data["s"] ?: return data
        val out = data.toMutableMap()
        out.remove("s")
        // A sealed wake-up never also carries the clear fields; ignore any that came along.
        out.remove("kind"); out.remove("quiet"); out.remove("test")
        // 3489ga: the real key first, then the test world's (dev's wake-ups);
        // GCM's tag makes the wrong key fail, never open to something else.
        val real = PushTokenStore.wakeKey(ctx)
        val keys = listOfNotNull(real, PushTokenStore.testWakeKey(ctx))
        var openedBy: String? = null
        val inner = keys.firstNotNullOfOrNull { key ->
            try { openWith(key, sealed)?.also { openedBy = key } } catch (t: Throwable) { null }
        } ?: run {
            Log.w(TAG, "sealed wake-up did not open")
            return out
        }
        inner.optString("k").takeIf { it.isNotEmpty() }?.let { out["kind"] = it }
        if (inner.optInt("q", 0) == 1) out["quiet"] = "1"
        if (inner.optInt("t", 0) == 1) out["test"] = "1"
        // 3495bz: which world sent it — a wake-up of the test world's account
        // reaches this same FCM service while the shell shows the real world.
        // Read (and removed) by AregolandFcmService for its log line only.
        out[WORLD_FIELD] = if (openedBy == real) "real" else "test"
        return out
    }

    /** Pure part, for the check: opens `sealed` under the base64url key. */
    fun openWith(keyB64: String, sealed: String): JSONObject? {
        val flags = Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
        val key = Base64.decode(keyB64, flags)
        val raw = Base64.decode(sealed, flags)
        if (key.size != 32 || raw.size <= 12 + 16) return null
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, raw, 0, 12))
        cipher.updateAAD(AAD.toByteArray(Charsets.UTF_8))
        val plain = cipher.doFinal(raw, 12, raw.size - 12)
        return JSONObject(String(plain, Charsets.UTF_8).trim())
    }
}
