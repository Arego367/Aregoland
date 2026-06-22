package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.util.Log
import org.json.JSONObject

/**
 * Kontakte-only-Anruf-Gate auf dem Gerät (Aufgabe 550q, Aras' Variante B).
 *
 * Ein Anruf darf am gesperrten/zugeklappten Gerät NUR von einem KONTAKT klingeln
 * (Aras 550n/550q — „ohne Kontakte gibts kein Anruf"). Die App entscheidet das
 * aber nur, solange die WebView lebt; am gesperrten Gerät trifft der Anruf zuerst
 * als FCM-Wecksignal ein, bevor die WebView wach ist. Darum spiegelt die WebView
 * die ERLAUBTEN Anruf-Pair-Rooms hierher (per [AregolandNativePlugin.setCallContacts])
 * und der FCM-Dienst prüft sie, bevor er die Anruf-Benachrichtigung zeigt — ein
 * Nicht-Kontakt wird STILL abgewiesen (keine Benachrichtigung, kein Wecken).
 *
 * EISERNE REGEL gewahrt: hier liegen nur OPAKE Raum-IDs (`deriveRoomId(a,b)`, die
 * ohnehin durchs Signaling laufen), KEINE Kontaktliste, keine Namen, keine IDs —
 * und nichts davon verlässt das Gerät. Der Server kennt die Liste nicht.
 *
 * Fail-open VOR der ersten Spiegelung: solange die WebView noch nichts gespiegelt
 * hat (`configured=false`), lässt der Store jeden Anruf durch — sonst würde ein
 * frisch installiertes/aktualisiertes Gerät keine Anrufe mehr bekommen, bis die
 * erste Synchronisation lief. Die WebView spiegelt bei jedem Start, der Zustand
 * wird also schnell scharf. NACH der ersten Spiegelung gilt strikt die Liste
 * (leere Liste = niemand klingelt, außer der Nutzer hat Fremd-Erreichbarkeit
 * selbst freigeschaltet → `allowStrangers`).
 */
object CallContactsStore {
    private const val PREFS = "aregoland_call_contacts"
    private const val KEY_CONFIGURED = "configured"
    private const val KEY_ALLOW_STRANGERS = "allowStrangers"
    private const val KEY_ROOMS = "rooms"
    private const val TAG = "AregoCallContacts"

    /** JSON { allowStrangers: Bool, rooms: [String] } aus der WebView speichern. */
    fun save(ctx: Context, contactsJson: String?) {
        if (contactsJson.isNullOrBlank()) return
        try {
            val o = JSONObject(contactsJson)
            val allowStrangers = o.optBoolean(KEY_ALLOW_STRANGERS, false)
            val arr = o.optJSONArray(KEY_ROOMS)
            val rooms = HashSet<String>()
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    val r = arr.optString(i, "")
                    if (r.isNotEmpty()) rooms.add(r)
                }
            }
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putBoolean(KEY_CONFIGURED, true)
                .putBoolean(KEY_ALLOW_STRANGERS, allowStrangers)
                .putStringSet(KEY_ROOMS, rooms)
                .apply()
        } catch (t: Throwable) {
            Log.w(TAG, "save failed", t)
        }
    }

    /**
     * Darf für diesen Anruf-Raum am gesperrten Gerät geklingelt werden?
     * - Noch nicht konfiguriert (WebView hat nie gespiegelt) → ja (fail-open).
     * - Fremd-Erreichbarkeit selbst freigeschaltet → ja.
     * - Sonst: nur wenn der Raum in der erlaubten (Kontakt-)Liste steht.
     * Leerer Raum → nein (kein Routing-Ziel, nichts zu klingeln).
     */
    fun isAllowed(ctx: Context, room: String): Boolean {
        val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!prefs.getBoolean(KEY_CONFIGURED, false)) return true
        if (prefs.getBoolean(KEY_ALLOW_STRANGERS, false)) return true
        if (room.isEmpty()) return false
        return prefs.getStringSet(KEY_ROOMS, emptySet())?.contains(room) == true
    }
}
