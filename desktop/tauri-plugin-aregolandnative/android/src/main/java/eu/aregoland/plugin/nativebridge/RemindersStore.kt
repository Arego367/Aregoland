package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.util.Log
import org.json.JSONArray

/**
 * Der Erinnerungs-Plan auf dem Gerät — Grundlage für die eigenen Wecker
 * ([ReminderAlarms]) und dafür, dass eine Erinnerung den Termin NENNT statt nur
 * „Erinnerung" zu sagen.
 *
 * Warum es diesen Speicher gibt: Im Browser/PWA hält der Service Worker den
 * Plan und feuert daraus; er läuft auch bei geschlossener App. Die native Hülle
 * hat keinen Service Worker — die Android-WebView kennt die Schnittstelle gar
 * nicht. Also spiegelt die WebView ihren Plan hierher (per
 * [AregolandNativePlugin.setReminders], Quelle ist dasselbe lokale IndexedDB
 * `aregoland_reminders`), und die Hülle arbeitet ihn selbst ab.
 *
 * Zwei Abnehmer:
 *  - [ReminderAlarms] stellt aus dem Plan Android-Wecker. Die feuern OHNE NETZ
 *    — im Flugmodus, ohne Server, ohne Google-Push. Das ist der Normalweg.
 *  - Der FCM-Dienst schlägt beim (alten) Wecksignal nach, was fällig ist —
 *    Rückfall für Geräte, deren Wecker die Plattform gestrichen hat.
 *
 * EISERNE REGEL gewahrt: Der Plan liegt app-privat auf DEM GERÄT (wie in
 * IndexedDB) und verlässt es nie. An den Server geht kein Titel und — sobald
 * die Wecker stehen — auch kein Zeitpunkt mehr (siehe reminder-sync.ts).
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
    // 1257au: Der Wert steht jetzt in [ReminderDueLogic] — dort wird mit ihm
    // gerechnet, und zwei Kopien einer Zahl laufen irgendwann auseinander.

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
     * Was ist jetzt fällig? Aufsteigend nach Zeitpunkt; leere Liste → nichts zu
     * zeigen.
     *
     * Ein Eintrag OHNE Titel zählt mit: Der Nutzer kann „Termin-Namen zeigen"
     * ausgeschaltet haben — dann kommt der Plan absichtlich ohne Namen, die
     * Erinnerung soll aber trotzdem klingeln (der Aufrufer meldet sie generisch).
     *
     * @param allowSlack Rückfall für den WECKSIGNAL-Weg: Passt nichts exakt,
     *   hat der Push aber gemeldet, dass etwas fällig ist, wird der EINE
     *   nächstliegende Eintrag innerhalb der Toleranz-Spanne genommen
     *   ([ReminderDueLogic.SLACK_AHEAD_MS])
     *   (Uhr-Versatz Server/Gerät). Nur der nächste — nicht die ganze Spanne,
     *   sonst zöge es spätere Erinnerungen vor. Beim EIGENEN Wecker ist das
     *   falsch: Der läuft nach derselben Uhr, mit der hier verglichen wird, also
     *   gibt es keinen Versatz — und ein vorgezogener Eintrag ginge danach als
     *   erledigt durch und fehlte zu seiner echten Zeit.
     */
    @JvmOverloads
    fun due(ctx: Context, now: Long, allowSlack: Boolean = true): List<Due> {
        val entries = readEntries(ctx, "due") ?: return emptyList()
        return ReminderDueLogic.due(entries, firedUntil(ctx, now), now, allowSlack) {
            QuietHoursStore.quietEndAt(ctx, it)
        }
            .map { Due(it.id, it.title, it.body, it.target, it.fireAt) }
    }

    /**
     * Den gespiegelten Plan aus dem Speicher holen und auseinandernehmen —
     * mehr nicht. `null` heisst „nichts da oder kaputt"; beide Aufrufer machen
     * daraus ihr eigenes Nichts (leere Liste bzw. `null`), wie zuvor.
     *
     * 1257au: Gesiebt wird hier NICHT. Welcher Eintrag zählt, entscheidet
     * [ReminderDueLogic] — dort ist es prüfbar, hier waere es das nicht.
     */
    private fun readEntries(ctx: Context, wofuer: String): List<ReminderDueLogic.Entry>? {
        val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_ENTRIES, null) ?: return null
        return try {
            val arr = JSONArray(raw)
            val out = ArrayList<ReminderDueLogic.Entry>(arr.length())
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                out.add(
                    ReminderDueLogic.Entry(
                        id = o.optString("id", ""),
                        title = o.optString("title", ""),
                        body = o.optString("body", "").takeIf { it.isNotEmpty() },
                        target = o.optString("target", "").takeIf { it.isNotEmpty() },
                        fireAt = o.optLong("fireAt", 0L),
                    )
                )
            }
            out
        } catch (t: Throwable) {
            Log.w(TAG, "$wofuer failed", t)
            null
        }
    }

    /**
     * Der nächste noch offene Zeitpunkt im Plan (auch ein bereits vergangener,
     * der noch nicht gefeuert wurde — z.B. weil das Gerät aus war). `null`, wenn
     * nichts mehr aussteht.
     *
     * Daraus stellt [ReminderAlarms] genau EINEN Wecker: Wecker sind auf Android
     * eine knappe, gedrosselte Ressource — hunderte gleichzeitig zu stellen wäre
     * unzuverlässiger als eine Kette, bei der jeder Wecker den nächsten setzt.
     */
    fun nextPending(ctx: Context, now: Long = System.currentTimeMillis()): Long? {
        val entries = readEntries(ctx, "nextPending") ?: return null
        return ReminderDueLogic.nextPending(entries, firedUntil(ctx, now), now) {
            QuietHoursStore.quietEndAt(ctx, it)
        }
    }

    /**
     * The watermark, corrected if the clock was ahead when it was written
     * (2944d #9, [ReminderDueLogic.sanitizeFiredUntil]). The correction is
     * stored, so the ordinary "never runs backwards" in [markFired] holds again
     * from here on.
     */
    private fun firedUntil(ctx: Context, now: Long): Long {
        val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val stored = prefs.getLong(KEY_FIRED_UNTIL, 0L)
        val sane = ReminderDueLogic.sanitizeFiredUntil(stored, now)
        if (sane != stored) prefs.edit().putLong(KEY_FIRED_UNTIL, sane).apply()
        return sane
    }

    /**
     * Merkt, bis zu welchem Zeitpunkt gefeuert wurde — alles bis dahin ist
     * erledigt und kommt bei einem späteren Wecksignal nicht wieder hoch.
     * Läuft nie rückwärts.
     */
    fun markFired(ctx: Context, upTo: Long) {
        val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        // 2944d #9: never more than the slack ahead of the clock.
        val capped = ReminderDueLogic.cappedWatermark(upTo, System.currentTimeMillis())
        if (capped <= prefs.getLong(KEY_FIRED_UNTIL, 0L)) return
        prefs.edit().putLong(KEY_FIRED_UNTIL, capped).apply()
    }
}
