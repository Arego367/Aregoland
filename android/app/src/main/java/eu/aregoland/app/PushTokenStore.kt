package eu.aregoland.app

import android.content.Context
import android.content.SharedPreferences

/**
 * Persistiert den zuletzt von FCM gemeldeten Push-Token.
 *
 * Die eigentliche Server-Registrierung passiert im WebView (signiert mit
 * dem ECDSA-Private-Key der Identitaet). Der native Teil reicht den Token
 * nur ueber die Bruecke durch und merkt sich den letzten Wert, damit er
 * nach App-Neustart sofort verfuegbar ist.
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
