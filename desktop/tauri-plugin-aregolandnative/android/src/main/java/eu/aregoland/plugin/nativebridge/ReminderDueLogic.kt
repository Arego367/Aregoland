package eu.aregoland.plugin.nativebridge

/**
 * Die reine Fällig-Rechnung der Erinnerungen — OHNE Android.
 *
 * Warum getrennt (1257au): Die Rechnung selbst ist reine Rechnerei, saß aber
 * mitten in [RemindersStore.due] zwischen `SharedPreferences` und `org.json`.
 * Beides sind in einem JVM-Unit-Test Stubs, die werfen; die Rechnung war damit
 * für keinen Prüfer erreichbar, und ein Fehler darin fiel erst am fertigen
 * Handy auf. Geprüft wurde sie bis dahin nur von einem nachgebauten Modell in
 * `tests/reminder-due-logic.smoke.mjs` — das prüfte seine eigene Kopie und
 * belegte nichts (S7).
 *
 * Hier steht deshalb NUR, was ohne Gerät rechenbar ist. Das Lesen des Speichers
 * und das Auseinandernehmen des JSON bleiben in [RemindersStore]; keine Zeile
 * verlässt die Hülle, und der Aufruf-Weg der App ändert sich nicht.
 *
 * Der Prüfer dazu ist `ReminderDueLogicTest` (Gradle-Unit-Test im selben Modul,
 * läuft im Release-Bau über `desktop/android-release.sh`).
 */
object ReminderDueLogic {

    /**
     * Vorlauf-Toleranz gegen Uhr-Versatz — NUR als Rückfall beim Nachschlagen,
     * nie zum Vorziehen. Ausführlich begründet in [RemindersStore].
     */
    const val SLACK_AHEAD_MS = 2 * 60_000L

    /**
     * How far back a missed reminder is still shown (2944d #9) — the same day
     * as the local runner and the service worker (`CATCH_UP_MS` there). After
     * a long power-off the older ones are skipped instead of arriving as a
     * flood, and they no longer keep the alarm chain on "now".
     */
    const val CATCH_UP_MS = 24 * 60 * 60_000L

    /**
     * Ein Eintrag des gespiegelten Plans, so wie er aus dem JSON kommt — noch
     * ungefiltert. `fireAt <= 0` und leere `id` sind hier erlaubt; das Aussieben
     * ist Teil der Rechnung und steht darum unten, nicht im Parser.
     */
    data class Entry(
        val id: String,
        val title: String,
        val body: String?,
        val target: String?,
        val fireAt: Long,
    )

    /** Ein Eintrag ist überhaupt ein Kandidat, wenn er einen Zeitpunkt und eine
     *  Kennung hat und noch nicht als gefeuert abgehakt ist. */
    private fun brauchbar(e: Entry, firedUntil: Long): Boolean =
        e.fireAt > 0L && e.fireAt > firedUntil && e.id.isNotEmpty()

    /**
     * Still within the catch-up day? Measured from the reminder's time — or,
     * if it fell into quiet hours, from the END of that quiet chain (2944s
     * (4)): a reminder held back by quiet windows that end more than a day
     * after its time is due at the quiet end, not dropped there. `quietEndOf`
     * is asked only for entries that are otherwise too old.
     */
    private fun recent(e: Entry, now: Long, quietEndOf: (Long) -> Long?): Boolean {
        val floor = now - CATCH_UP_MS
        if (e.fireAt >= floor) return true
        val end = quietEndOf(e.fireAt) ?: return false
        return end >= floor
    }

    /**
     * Was ist jetzt fällig? Aufsteigend nach Zeitpunkt; leere Liste → nichts zu
     * zeigen.
     *
     * Ein Eintrag OHNE Titel zählt mit: Der Nutzer kann „Termin-Namen zeigen"
     * ausgeschaltet haben — dann kommt der Plan absichtlich ohne Namen, die
     * Erinnerung soll aber trotzdem klingeln.
     *
     * @param allowSlack Rückfall für den WECKSIGNAL-Weg: Passt nichts exakt,
     *   hat der Push aber gemeldet, dass etwas fällig ist, wird der EINE
     *   nächstliegende Eintrag innerhalb der [SLACK_AHEAD_MS]-Spanne genommen
     *   (Uhr-Versatz Server/Gerät). Nur der nächste — nicht die ganze Spanne,
     *   sonst zöge es spätere Erinnerungen vor. Beim EIGENEN Wecker ist das
     *   falsch: Der läuft nach derselben Uhr, mit der hier verglichen wird, also
     *   gibt es keinen Versatz — und ein vorgezogener Eintrag ginge danach als
     *   erledigt durch und fehlte zu seiner echten Zeit.
     */
    @JvmOverloads
    fun due(
        entries: List<Entry>,
        firedUntil: Long,
        now: Long,
        allowSlack: Boolean,
        quietEndOf: (Long) -> Long? = { null },
    ): List<Entry> {
        val pending = entries
            .filter {
                brauchbar(it, firedUntil) && it.fireAt <= now + SLACK_AHEAD_MS &&
                    recent(it, now, quietEndOf)
            }
            .sortedBy { it.fireAt }
        val ready = pending.filter { it.fireAt <= now }
        if (ready.isNotEmpty()) return ready
        if (!allowSlack) return emptyList()
        // Nichts exakt fällig → der nächste Kandidat in der Toleranz (oder nichts).
        return pending.take(1)
    }

    /**
     * Der nächste noch offene Zeitpunkt im Plan (auch ein bereits vergangener,
     * der noch nicht gefeuert wurde — z.B. weil das Gerät aus war). `null`, wenn
     * nichts mehr aussteht.
     *
     * Vergangenes bleibt absichtlich Kandidat: Eine verpasste Erinnerung wird
     * beim nächsten Stellen sofort nachgeholt. KEINE Toleranz-Spanne — der
     * eigene Wecker läuft nach derselben Uhr.
     */
    @JvmOverloads
    fun nextPending(
        entries: List<Entry>,
        firedUntil: Long,
        now: Long,
        quietEndOf: (Long) -> Long? = { null },
    ): Long? =
        entries.filter { brauchbar(it, firedUntil) && recent(it, now, quietEndOf) }
            .minOfOrNull { it.fireAt }

    /**
     * The watermark as it may be used at `now` (2944d #9). If it lies further
     * ahead of the clock than the slack allows, the clock was wrong (ahead)
     * when something was marked and has since been corrected: everything up
     * to the wrong time would count as "already fired" and stay silent. Then
     * it falls back to `now` — a reminder shown during the wrong time may come
     * a second time, which beats never coming.
     */
    fun sanitizeFiredUntil(firedUntil: Long, now: Long): Long =
        if (firedUntil > now + SLACK_AHEAD_MS) now else firedUntil

    /**
     * What to store as watermark after showing entries up to `lastFireAt`
     * (2944d #9): never more than the slack ahead of the clock.
     */
    fun cappedWatermark(lastFireAt: Long, now: Long): Long =
        minOf(lastFireAt, now + SLACK_AHEAD_MS)
}
