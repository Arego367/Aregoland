package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.util.Log
import org.json.JSONArray

/**
 * Erinnerungs-Titel auf dem Gerät — damit eine Erinnerung den Termin NENNT,
 * statt nur „Erinnerung" zu sagen.
 *
 * Warum es diesen Speicher gibt: Der Reminder-Push ist (eiserne Regel) ein
 * INHALTSFREIES Wecksignal — `{_t:'wakeup', kind:'reminder'}`, kein Titel, kein
 * Termin. Im Browser/PWA rendert der Service Worker den Text daraufhin aus
 * seinem lokalen IndexedDB; er läuft auch bei geschlossener App. Die native
 * Hülle hat keinen Service Worker — dort ist der FCM-Dienst das Gegenstück, und
 * der hatte bisher keine lokale Quelle für den Titel. Also postete er die
 * generische „Erinnerung". Die WebView-Anreicherung ([WakeupNotifier.enrich])
 * hilft hier nicht: bei ganz geschlossener App startet FCM nur den Dienst, nicht
 * die WebView — sie kommt nie und könnte nichts nachreichen.
 *
 * Darum spiegelt die WebView ihren Erinnerungs-Plan hierher (per
 * [AregolandNativePlugin.setReminders], Quelle ist dasselbe IndexedDB
 * `aregoland_reminders`, das auch der Service Worker liest). Der FCM-Dienst
 * schlägt beim Wecksignal nach, was gerade fällig ist, und postet den Termin
 * beim Namen — ohne WebView. Das ist exakt die Parität zum Service Worker.
 *
 * EISERNE REGEL gewahrt: Die Titel liegen app-privat auf DEM GERÄT (wie in
 * IndexedDB) und verlassen es nie. An den Server geht weiterhin NUR
 * { hash(id), fireAt } (siehe reminder-sync.ts) — er kennt keinen Titel, und
 * der Push trägt keinen.
 *
 * Doppel-Schutz über [KEY_FIRED_UNTIL]: Der Spiegel ist ein Voll-Ersatz und
 * kennt keine „schon gezeigt"-Markierung — eine gerade gefeuerte Erinnerung
 * kann also noch einmal mitgespiegelt werden (die WebView nimmt Vergangenes mit
 * 60 s Nachlauf mit). Der Zeitstempel merkt sich, bis wohin gefeuert wurde;
 * alles davor gilt als erledigt und feuert nie erneut. Er überlebt den
 * Voll-Ersatz bewusst.
 */
object RemindersStore {
    private const val PREFS = "aregoland_reminder_titles"
    private const val KEY_ENTRIES = "entries"
    private const val KEY_FIRED_UNTIL = "firedUntil"
    private const val TAG = "AregoReminders"

    /**
     * Vorlauf-Toleranz gegen Uhr-Versatz — NUR als Rückfall beim Nachschlagen,
     * nie zum Vorziehen: Der Server-Ticker entscheidet „fällig" nach SEINER Uhr,
     * wir schlagen mit UNSERER nach. Geht die Geräte-Uhr etwas nach, fände ein
     * strenges `fireAt <= now` nichts und die Meldung bliebe generisch — der
     * Fehler, den wir gerade beheben. Der Push IST der Beweis, dass etwas fällig
     * ist; passt nichts exakt, nehmen wir darum den nächstliegenden Eintrag
     * innerhalb dieser Spanne.
     *
     * Umgekehrt darf die Toleranz nichts VORziehen: Wer sie einfach auf alles
     * anwendet, postet die 10:01-Erinnerung schon beim 10:00-Wecksignal mit —
     * und hat beim echten 10:01-Signal nichts mehr zu zeigen, also wieder die
     * nackte „Erinnerung".
     */
    private const val SLACK_AHEAD_MS = 2 * 60_000L

    /**
     * Ein fälliger Eintrag. `target` ist das fertige Sprung-Ziel als JSON — die
     * WebView löst es beim Spiegeln aus der Reminder-Kennung auf, damit die
     * Kotlin-Seite die Kennungs-Schemata nicht ein zweites Mal auseinandernehmen
     * muss.
     */
    data class Due(val id: String, val title: String, val body: String?, val target: String?, val fireAt: Long)

    /**
     * Erinnerungs-Plan der WebView übernehmen (Voll-Ersatz).
     * JSON: `[{ id, title, body, target, fireAt }]`.
     */
    fun save(ctx: Context, remindersJson: String?) {
        if (remindersJson == null) return
        try {
            // Wohlgeformtheit einmal prüfen, damit der FCM-Dienst später nicht
            // über kaputtes JSON stolpert.
            JSONArray(remindersJson)
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString(KEY_ENTRIES, remindersJson)
                .apply()
        } catch (t: Throwable) {
            Log.w(TAG, "save failed", t)
        }
    }

    /**
     * Was ist jetzt fällig? Aufsteigend nach Zeitpunkt; leere Liste → der
     * Aufrufer bleibt bei der generischen Meldung.
     *
     * Zwei Stufen, damit weder etwas zu früh noch etwas gar nicht erscheint:
     *  1. Alles, dessen Zeitpunkt WIRKLICH erreicht ist (`fireAt <= now`) und
     *     das noch nicht gefeuert wurde — der Normalfall.
     *  2. Passt nichts exakt, hat der Push aber trotzdem gemeldet, dass etwas
     *     fällig ist: den EINEN nächstliegenden Eintrag innerhalb der
     *     [SLACK_AHEAD_MS]-Spanne nehmen (Uhr-Versatz Server/Gerät). Nur den
     *     nächsten — nicht die ganze Spanne, sonst zöge es spätere
     *     Erinnerungen vor.
     */
    fun due(ctx: Context, now: Long): List<Due> {
        val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_ENTRIES, null) ?: return emptyList()
        val firedUntil = prefs.getLong(KEY_FIRED_UNTIL, 0L)
        val pending = ArrayList<Due>()
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val fireAt = o.optLong("fireAt", 0L)
                if (fireAt <= 0L) continue
                if (fireAt <= firedUntil) continue
                if (fireAt > now + SLACK_AHEAD_MS) continue
                val id = o.optString("id", "")
                val title = o.optString("title", "")
                if (id.isEmpty() || title.isEmpty()) continue
                val body = o.optString("body", "").takeIf { it.isNotEmpty() }
                val target = o.optString("target", "").takeIf { it.isNotEmpty() }
                pending.add(Due(id, title, body, target, fireAt))
            }
        } catch (t: Throwable) {
            Log.w(TAG, "due failed", t)
            return emptyList()
        }
        pending.sortBy { it.fireAt }
        val ready = pending.filter { it.fireAt <= now }
        if (ready.isNotEmpty()) return ready
        // Nichts exakt fällig → der nächste Kandidat in der Toleranz (oder nichts).
        return pending.take(1)
    }

    /**
     * Merkt, bis zu welchem Zeitpunkt gefeuert wurde — alles bis dahin ist
     * erledigt und kommt bei einem späteren Wecksignal nicht wieder hoch.
     * Läuft nie rückwärts.
     */
    fun markFired(ctx: Context, upTo: Long) {
        val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (upTo <= prefs.getLong(KEY_FIRED_UNTIL, 0L)) return
        prefs.edit().putLong(KEY_FIRED_UNTIL, upTo).apply()
    }
}
