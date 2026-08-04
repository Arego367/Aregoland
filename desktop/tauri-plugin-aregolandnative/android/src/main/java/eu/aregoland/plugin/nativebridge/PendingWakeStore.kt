package eu.aregoland.plugin.nativebridge

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Aufgehobene Weckrufe, die die Web-Schicht nie erreicht haben (Deckblatt 956).
 *
 * WARUM: Ein Weckruf ({_t:'wakeup'}) geht bisher als prozess-interner Broadcast an
 * die WebView — und genau am gesperrten Handy gibt es die oft gar nicht mehr. Zwei
 * Fälle, beide der Normalfall nach längerer Sperre:
 *   • Android hat den App-Prozess beendet. Der FCM-Dienst startet zwar neu und
 *     postet die Meldung, aber die Activity (und damit die WebView) läuft nicht —
 *     der Broadcast findet keinen Empfänger und ist lautlos weg.
 *   • Der Prozess lebt, Android hat die Hintergrund-WebView aber verworfen. Der
 *     Broadcast feuert in eine tote Seite ohne Hörer.
 * In beiden Fällen sah der Nutzer die Meldung, die App erfuhr nie davon — und die
 * Nachricht, für die geweckt wurde, blieb beim Absender liegen.
 *
 * Der Anruf-Pfad löst dasselbe Problem längst mit einem Puffer
 * ([AregolandNativePlugin.pendingCallEvents]); nur der lag im Arbeitsspeicher und
 * hilft dem beendeten Prozess nicht. Dieser hier liegt in den SharedPreferences
 * und überlebt darum auch das Prozess-Ende — der FCM-Dienst schreibt hinein, die
 * startende WebView holt ihn beim ersten „bin bereit" ab (drainPendingCallEvents).
 *
 * INHALT: nur die Routing-Metadaten des Weckrufs — Typ (`kind`) und die
 * VERSCHLEIERTE Paar-Raum-Kennung (`rn`/`rt`), die ohnehin im Push stand. Kein
 * Absender, kein Name, kein Text; auflösen kann die Kennung allein dieses Gerät
 * (eiserne Regel, gleiches Verfahren wie beim Anruf-Weckruf).
 */
object PendingWakeStore {
    private const val PREFS = "aregoland_pending_wakes"
    private const val KEY = "entries"

    /**
     * Höchstens so viele aufheben. Bewusst knapp: Jeder aufgehobene Ruf kann beim
     * Nachholen einen Rück-Weckruf auslösen, und 20 davon auf einen Schlag wären
     * ein Weck-Schwall (der Vermittler lässt ohnehin nur 5 je Minute durch). So
     * viele verschiedene Gegenüber, die einen binnen einer Viertelstunde bei
     * beendeter App erreichen wollen, gibt es real nicht.
     */
    private const val MAX = 8

    /**
     * Wie oft ein Ruf herausgegeben wird, bevor er verfällt.
     *
     * Er MUSS mehr als einmal rausgehen: Die Hülle wird beim Start zweimal
     * abgefragt — einmal sehr früh (bevor die App überhaupt gemalt ist und die
     * Hörer stehen) und einmal danach. Wer nach dem ersten Mal löscht, verliert
     * ihn genau dort, wo er gebraucht wird.
     *
     * Er darf aber auch nicht beliebig oft rausgehen: Sonst spielte ihn JEDES
     * Vordergrund-Kommen und JEDER Kaltstart innerhalb der Frist erneut ein — und
     * weil die Entdopplung der Web-Seite im Arbeitsspeicher liegt, weckte jeder
     * Neustart den Absender ein weiteres Mal, obwohl die Nachricht längst da ist.
     * Vier Ausgaben decken zwei volle App-Starts ab; danach ist Schluss.
     */
    private const val MAX_READS = 4

    /**
     * Wie lange ein aufgehobener Weckruf gilt. Er stößt eine Zustellung an, die
     * ohnehin nur läuft, solange beide Seiten wach sind; ein Stunden alter Ruf
     * würde nur unnötig ein fremdes Gerät wecken. 15 Minuten decken „Meldung
     * gesehen, später angetippt" bequem ab.
     */
    private const val TTL_MS = 15 * 60_000L

    /**
     * Einen Weckruf aufheben. Nur sinnvoll mit Kennung — ohne sie ließe sich beim
     * Nachholen nicht sagen, wer erreicht werden wollte, und es gäbe nichts
     * anzustoßen.
     */
    @Synchronized
    fun add(ctx: Context, rn: String, rt: String, kind: String?) {
        if (rn.isEmpty() || rt.isEmpty()) return
        try {
            val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val now = System.currentTimeMillis()
            val kept = prune(JSONArray(prefs.getString(KEY, "[]") ?: "[]"), now)
            kept.put(
                JSONObject()
                    .put("_t", "wakeup")
                    .put("rn", rn)
                    .put("rt", rt)
                    .put("at", now)
                    .put("reads", 0)
                    .also { if (!kind.isNullOrEmpty()) it.put("kind", kind) }
            )
            val out = if (kept.length() > MAX) {
                val trimmed = JSONArray()
                for (i in (kept.length() - MAX) until kept.length()) trimmed.put(kept.get(i))
                trimmed
            } else {
                kept
            }
            // commit() statt apply(): Hier schreibt der FCM-Dienst, und der darf
            // direkt nach `onMessageReceived` abgeräumt werden. apply() stellt den
            // Platten-Schreib nur in die Warteschlange — stirbt der Prozess vorher,
            // ist der Eintrag weg, und zwar genau im Fall „App beendet, nur der
            // Dienst lief", für den dieser Speicher gebaut ist. Blockierend ist auf
            // dem Dienst-Thread in Ordnung (ein kleines JSON).
            prefs.edit().putString(KEY, out.toString()).commit()
        } catch (_: Throwable) {
            // Aufheben ist Beiwerk — nie den Weck-Pfad daran scheitern lassen.
        }
    }

    /**
     * Alle noch gültigen Weckrufe herausgeben und dabei mitzählen, wie oft das
     * schon geschah. Der Speicher wird NICHT auf einen Schlag geleert — die Hülle
     * wird beim Start zweimal abgefragt, und nur beim zweiten Mal stehen die
     * Hörer (Begründung bei [MAX_READS]). Nach [MAX_READS] Ausgaben bzw. nach
     * Ablauf der Frist ([TTL_MS]) fällt ein Eintrag raus. Die Web-Seite verwirft
     * eine doppelte Zustellung ohnehin über die einmalige Kennung `rn`.
     *
     * @return JSON-Array-String (leer: "[]") zur Übergabe an die WebView.
     */
    @Synchronized
    fun readJson(ctx: Context): String =
        try {
            val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val raw = prefs.getString(KEY, "[]") ?: "[]"
            val kept = prune(JSONArray(raw), System.currentTimeMillis())
            // Was jetzt rausgeht, und was davon fürs nächste Mal liegen bleibt.
            val out = JSONArray()
            val rest = JSONArray()
            for (i in 0 until kept.length()) {
                val entry = kept.optJSONObject(i) ?: continue
                out.put(entry)
                val reads = entry.optInt("reads", 0) + 1
                if (reads < MAX_READS) rest.put(JSONObject(entry.toString()).put("reads", reads))
            }
            val restStr = rest.toString()
            if (restStr != raw) prefs.edit().putString(KEY, restStr).commit()
            out.toString()
        } catch (_: Throwable) {
            "[]"
        }

    /** Überholte Einträge verwerfen. */
    private fun prune(arr: JSONArray, now: Long): JSONArray {
        val out = JSONArray()
        for (i in 0 until arr.length()) {
            val entry = arr.optJSONObject(i) ?: continue
            if (now - entry.optLong("at", 0L) > TTL_MS) continue
            out.put(entry)
        }
        return out
    }
}
