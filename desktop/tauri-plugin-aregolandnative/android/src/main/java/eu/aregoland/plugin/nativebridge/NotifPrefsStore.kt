package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.util.Log
import org.json.JSONObject

/**
 * Master-Schalter der Benachrichtigungen am gesperrten Gerät (Aufgabe 448aj,
 * portiert für die Tauri-Hülle in Aufgabe 497y).
 *
 * Die WebView spiegelt die Schalter (Push, Nachrichten, Anrufe, Töne) über
 * [AregolandNativePlugin.setNotifPrefs] hierher in app-private SharedPreferences.
 * Der FCM-Dienst (kommt mit 497p) liest sie, bevor er am gesperrten/geschlossenen
 * Gerät eine Anruf-/Nachrichten-Benachrichtigung zeigt — so wirken die Ein/Aus-
 * Schalter auch ohne lebende WebView.
 *
 * Inhaltsfrei: nur vier Wahr/Falsch-Werte, keine Kontakte. Default je Schalter
 * ist AN, solange die WebView noch nichts gespiegelt hat. Gleicher Prefs-Name/
 * Key wie die alte Kotlin-Hülle, damit der FCM-Dienst dieselben Werte liest.
 */
object NotifPrefsStore {
    private const val PREFS = "aregoland_notif_prefs"
    private const val KEY_PUSH = "push"
    private const val KEY_MESSAGES = "messages"
    private const val KEY_CALLS = "calls"
    private const val KEY_SOUNDS = "sounds"
    private const val TAG = "AregoNotifPrefs"

    /** JSON-Objekt { push, messages, calls, sounds } aus der WebView speichern. */
    fun save(ctx: Context, prefsJson: String?) {
        if (prefsJson.isNullOrBlank()) return
        try {
            val o = JSONObject(prefsJson)
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putBoolean(KEY_PUSH, o.optBoolean(KEY_PUSH, true))
                .putBoolean(KEY_MESSAGES, o.optBoolean(KEY_MESSAGES, true))
                .putBoolean(KEY_CALLS, o.optBoolean(KEY_CALLS, true))
                .putBoolean(KEY_SOUNDS, o.optBoolean(KEY_SOUNDS, true))
                .apply()
        } catch (t: Throwable) {
            Log.w(TAG, "save failed", t)
        }
    }

    private fun flag(ctx: Context, key: String): Boolean =
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(key, true)

    /** Master: ist Push überhaupt erlaubt? */
    fun pushEnabled(ctx: Context): Boolean = flag(ctx, KEY_PUSH)

    /** Sollen Nachrichten-Benachrichtigungen erscheinen? (zusätzlich zu Push.) */
    fun messagesEnabled(ctx: Context): Boolean = flag(ctx, KEY_MESSAGES)

    /** Sollen Anruf-Benachrichtigungen erscheinen? (zusätzlich zu Push.) */
    fun callsEnabled(ctx: Context): Boolean = flag(ctx, KEY_CALLS)

    /** Sollen Benachrichtigungstöne abgespielt werden? */
    fun soundsEnabled(ctx: Context): Boolean = flag(ctx, KEY_SOUNDS)
}
