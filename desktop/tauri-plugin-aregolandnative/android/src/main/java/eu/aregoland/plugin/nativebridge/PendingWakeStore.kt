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
     * Höchstens so viele aufheben. Ein Weck-Schwall beim Nachholen droht nicht
     * mehr: Der Rück-Weckruf geht je Gegenüber einmal, mit Sperrzeit (Kern,
     * `transport::delivery::wake_back`) — viele Einträge desselben Absenders
     * wecken ihn nicht öfter. 6259: mit 8 Plätzen und den stillen Rufen darin
     * schoben die halbstündlichen Klopfer der eigenen Geräte den einen
     * Nachrichten-Ruf binnen Stunden hinaus; darum stille Arten gar nicht
     * aufheben ([SILENT]) und Platz für einen Tag voller Gegenüber.
     */
    private const val MAX = 24

    /**
     * 6259: Arten, die beim Nachholen nichts anstoßen — kein Rück-Weckruf
     * (`deliver`, `revoke`, `sync`, `seen`; Kern `wakeRouting`), und die eigene
     * Warteschlange leert der App-Start ohnehin (die Welle). Sie belegten nur
     * Plätze.
     */
    private val SILENT = setOf("deliver", "revoke", "sync", "seen")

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
     * Wie lange ein aufgehobener Weckruf gilt. 6259 (Regel 146: Inhalt wartet
     * auf den Empfänger und kommt, sobald er sich von selbst meldet): Mit 15
     * Minuten fand das Öffnen der App am nächsten Tag nichts mehr vor, weckte
     * den Absender nicht zurück, und die Nachricht kam erst, als der Absender
     * selbst seine App öffnete (Aras, 10.12.2026). Sieben Tage = so lange, wie
     * der Absender eine Sendung versucht und das Nest sie hält (0.80, 10.62).
     */
    private const val TTL_MS = 7 * 24 * 60 * 60_000L

    /**
     * 6259: a wake-up the living page took ([markReached]) keeps the old
     * quarter hour — only the window „activity visible, WebView still booting"
     * needs it. Seven days for it would wake the sender back on every later
     * opening although the message came long ago (Regel 140).
     */
    private const val REACHED_TTL_MS = 15 * 60_000L

    /** 6259: the page's receiver took the wake-up with this `rn` — shorten its life. */
    @Synchronized
    fun markReached(ctx: Context, rn: String) {
        if (rn.isEmpty()) return
        try {
            val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val arr = JSONArray(prefs.getString(KEY, "[]") ?: "[]")
            var hit = false
            for (i in 0 until arr.length()) {
                val e = arr.optJSONObject(i) ?: continue
                if (e.optString("rn") == rn) { e.put("reached", true); hit = true }
            }
            if (hit) prefs.edit().putString(KEY, arr.toString()).commit()
        } catch (_: Throwable) {
            // Beiwerk — nie den Weck-Pfad daran scheitern lassen.
        }
    }

    /**
     * Einen Weckruf aufheben. Nur sinnvoll mit Kennung — ohne sie ließe sich beim
     * Nachholen nicht sagen, wer erreicht werden wollte, und es gäbe nichts
     * anzustoßen.
     */
    @Synchronized
    fun add(ctx: Context, rn: String, rt: String, kind: String?) {
        if (rn.isEmpty() || rt.isEmpty()) return
        if (kind != null && kind in SILENT) return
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
            val ttl = if (entry.optBoolean("reached", false)) REACHED_TTL_MS else TTL_MS
            if (now - entry.optLong("at", 0L) > ttl) continue
            out.put(entry)
        }
        return out
    }
}
