package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.content.SharedPreferences
import android.util.Base64
import java.security.SecureRandom

/**
 * Persistiert den zuletzt von FCM gemeldeten Push-Token (Aufgabe 497p, portiert
 * aus der alten Kotlin-Hülle android/.../PushTokenStore.kt).
 *
 * Die eigentliche Server-Registrierung passiert im WebView (signiert mit dem
 * ECDSA-Private-Key der Identität, siehe src/app/lib/native/bridge.ts ->
 * setupNativePushRegistration). Der native Teil reicht den Token nur über das
 * Plugin-Event `fcmTokenChanged` durch und merkt sich den letzten Wert, damit er
 * nach App-Neustart sofort über getFcmToken verfügbar ist.
 *
 * Inhaltsfrei: nur der opake FCM-Token-String, keine Kontakte/Inhalte.
 *
 * 3407: daneben der WAKE KEY dieser Installation — 32 Zufallsbytes, einmal
 * erzeugt, nie geändert. Die WebView meldet ihn mit dem Token an
 * (/push/register `wake_key`); der Server versiegelt darunter die Art jedes
 * Weckrufs, [WakeSeal] öffnet sie wieder. Google liest damit nur noch
 * `_t:'wakeup'` und einen gleich großen Klumpen, nie `family`/`guardian`.
 *
 * 3489ga: the test world (dev.aregoland.eu, card 0.130) has a wake key of its
 * own — dev is a second live (Aras 2952ml), so its wake-ups are sealed too, but
 * the real key never goes to dev's server. Same token, two keys: [WakeSeal]
 * tries the real one first, then the test world's.
 */
object PushTokenStore {
    private const val PREFS = "aregoland_push"
    private const val KEY_TOKEN = "fcm_token"
    private const val KEY_WAKE = "wake_key"
    private const val KEY_WAKE_TEST = "wake_key_test"

    private fun prefs(ctx: Context): SharedPreferences =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun getToken(ctx: Context): String? = prefs(ctx).getString(KEY_TOKEN, null)

    /**
     * This install's wake key (base64url, 32 bytes) — made on first use. With
     * [test] the test world's own one (3489ga), never the real world's.
     */
    @Synchronized
    fun wakeKey(ctx: Context, test: Boolean = false): String {
        val name = if (test) KEY_WAKE_TEST else KEY_WAKE
        prefs(ctx).getString(name, null)?.let { return it }
        val bytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val key = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        prefs(ctx).edit().putString(name, key).commit()
        return key
    }

    /** The test world's wake key if it ever asked for one — never made here. */
    fun testWakeKey(ctx: Context): String? = prefs(ctx).getString(KEY_WAKE_TEST, null)

    fun setToken(ctx: Context, token: String?) {
        prefs(ctx).edit().apply {
            if (token.isNullOrEmpty()) remove(KEY_TOKEN) else putString(KEY_TOKEN, token)
        }.apply()
    }
}
