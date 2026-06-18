package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.content.SharedPreferences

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
 */
object PushTokenStore {
    private const val PREFS = "aregoland_push"
    private const val KEY_TOKEN = "fcm_token"

    private fun prefs(ctx: Context): SharedPreferences =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun getToken(ctx: Context): String? = prefs(ctx).getString(KEY_TOKEN, null)

    fun setToken(ctx: Context, token: String?) {
        prefs(ctx).edit().apply {
            if (token.isNullOrEmpty()) remove(KEY_TOKEN) else putString(KEY_TOKEN, token)
        }.apply()
    }
}
