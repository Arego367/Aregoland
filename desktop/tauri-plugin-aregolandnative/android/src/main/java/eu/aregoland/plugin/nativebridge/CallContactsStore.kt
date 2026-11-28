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
 * 905a: Seit der Push die Raum-ID nur noch als Zufalls-Kennung trägt, ist diese
 * Liste zugleich der Schlüssel-Bund, mit dem [resolveIncoming] sie aufschließt —
 * Auflösen und Gate sind ein und derselbe Schritt.
 *
 * EISERNE REGEL gewahrt: hier liegen nur OPAKE Raum-IDs (`deriveRoomId(a,b)`, die
 * ohnehin durchs Signaling laufen), KEINE Kontaktliste, keine Namen, keine IDs —
 * und nichts davon verlässt das Gerät. Der Server kennt die Liste nicht.
 *
 * Fail-open VOR der ersten Spiegelung: solange die WebView noch nichts gespiegelt
 * hat (`configured=false`), lässt der Store jeden Anruf durch — sonst würde ein
 * Gerät keine Anrufe mehr bekommen, bis die erste Synchronisation lief.
 *
 * WIE LANG DAS FENSTER IST (1654 — hier stand „der Zustand wird schnell scharf",
 * und das beschreibt, WAS das Fenster schließt, nicht wann): es endet beim
 * nächsten START DER APP, und der kommt nicht von selbst — der FCM-Dienst läuft
 * ohne die WebView, ein Push erreicht das Gerät also auch dann, wenn der Nutzer
 * die App nicht öffnet.
 *
 * Es trifft trotzdem fast niemanden, und zwar aus einem Grund, der NICHT für die
 * Web-Seite gilt: `configured` liegt in SharedPreferences und überlebt das
 * App-Update. Ein Gerät, das seit 550q einmal gespiegelt hat, fällt nie wieder
 * zurück. Offen ist das Fenster nur vor der ALLERERSTEN Spiegelung, und die hängt
 * an der Identität (`use-push-routing.ts`) — genau wie die Push-Anmeldung selbst.
 * Ohne Anmeldung kommt gar kein Push. Der Service Worker im Browser ist die andere
 * Lage: sein Speicher ist mit 1654 NEU, dort geht jedes Bestands-Gerät einmal
 * hindurch (siehe `isCallRoomAllowed` in `src/sw.ts`).
 *
 * NACH der ersten Spiegelung gilt strikt die Liste (leere Liste = niemand
 * klingelt, außer der Nutzer hat Fremd-Erreichbarkeit selbst freigeschaltet →
 * `allowStrangers`).
 */
object CallContactsStore {
    private const val PREFS = "aregoland_call_contacts"
    private const val KEY_CONFIGURED = "configured"
    private const val KEY_ALLOW_STRANGERS = "allowStrangers"
    private const val KEY_ROOMS = "rooms"
    /** 3509p: rooms that admit only a GROUP ring (see [CallGateLogic]). */
    private const val KEY_GROUP_ROOMS = "groupRooms"
    private const val TAG = "AregoCallContacts"

    /** JSON { allowStrangers: Bool, rooms: [String], groupRooms: [String] } aus der WebView speichern. */
    fun save(ctx: Context, contactsJson: String?) {
        if (contactsJson.isNullOrBlank()) return
        try {
            val o = JSONObject(contactsJson)
            // 5444: read as the core reads the payload (CallGateLogic.mirror).
            val m = CallGateLogic.mirror(plain(o.opt(KEY_ALLOW_STRANGERS)), list(o, KEY_ROOMS), list(o, KEY_GROUP_ROOMS))
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putBoolean(KEY_CONFIGURED, true)
                .putBoolean(KEY_ALLOW_STRANGERS, m.allowStrangers)
                .putStringSet(KEY_ROOMS, HashSet(m.rooms))
                .putStringSet(KEY_GROUP_ROOMS, HashSet(m.groupRooms))
                .apply()
        } catch (t: Throwable) {
            Log.w(TAG, "save failed", t)
        }
    }

    /** org.json's JSON null as `null`; everything else as it stands. */
    private fun plain(v: Any?): Any? = if (v == null || v == JSONObject.NULL) null else v

    private fun list(o: JSONObject, key: String): List<Any?>? {
        val arr = o.optJSONArray(key) ?: return null
        return (0 until arr.length()).map { plain(arr.opt(it)) }
    }

    /**
     * Ergebnis von [resolveIncoming]: der aufgelöste Anruf-Raum (leer, wenn er sich
     * nicht auflösen ließ) und ob für ihn geklingelt werden darf.
     */
    data class Incoming(val room: String, val allowed: Boolean)

    /**
     * Löst die verschleierte Raum-Kennung eines Anruf-Pushes auf und beantwortet in
     * einem Zug das Kontakte-only-Gate (905a).
     *
     * Seit 905a trägt der Push keine Klartext-Raum-ID mehr, sondern nur noch das
     * Zufalls-Paar `rn`/`rt` (siehe [CallGateLogic]). Auflösen und Gate fallen damit
     * zusammen: die Kennung lässt sich GENAU dann gegen die gespiegelte Liste
     * auflösen, wenn der Raum in ihr steht — also genau dann, wenn geklingelt werden
     * darf. Das Ergebnis ist deshalb Zeichen für Zeichen dasselbe wie zuvor:
     * - Noch nicht konfiguriert (WebView hat nie gespiegelt) → ja (fail-open).
     * - Fremd-Erreichbarkeit selbst freigeschaltet → ja.
     * - Sonst: nur wenn der Raum in der erlaubten (Kontakt-)Liste steht.
     *
     * In den beiden fail-open-Fällen kann der Raum unbekannt bleiben (`room` leer) —
     * die Liste, gegen die wir rechnen, ist dann ja leer bzw. unvollständig. Es wird
     * trotzdem geklingelt; die kurz geweckte WebView löst den Raum aus ihrem
     * größeren Wissen selbst nach (call-room-token.ts).
     *
     * @param plainRoom Klartext-Raum aus einem Push eines ÄLTEREN Vermittlers.
     *   Übergangsweise akzeptiert, damit ein Gerät nicht taub wird, wenn App und
     *   Server ungleich alt sind.
     */
    fun resolveIncoming(ctx: Context, nonce: String?, tag: String?, plainRoom: String?, ringPush: Boolean = true): Incoming {
        val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        // 3509p: the decision lives in [CallGateLogic] (pure, checked on the
        // build server): contact rooms for every call push, the group rooms
        // only for a push blinded as a group ring.
        val d = CallGateLogic.decide(
            configured = prefs.getBoolean(KEY_CONFIGURED, false),
            allowStrangers = prefs.getBoolean(KEY_ALLOW_STRANGERS, false),
            rooms = prefs.getStringSet(KEY_ROOMS, emptySet()) ?: emptySet(),
            groupRooms = prefs.getStringSet(KEY_GROUP_ROOMS, emptySet()) ?: emptySet(),
            nonce = nonce,
            expected = tag,
            plainRoom = plainRoom,
            ringPush = ringPush,
        )
        return Incoming(d.room, d.allowed)
    }
}
