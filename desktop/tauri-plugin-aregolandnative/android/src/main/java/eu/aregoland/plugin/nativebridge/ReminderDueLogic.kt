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
    fun due(entries: List<Entry>, firedUntil: Long, now: Long, allowSlack: Boolean): List<Entry> {
        val pending = entries
            .filter { brauchbar(it, firedUntil) && it.fireAt <= now + SLACK_AHEAD_MS }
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
    fun nextPending(entries: List<Entry>, firedUntil: Long): Long? =
        entries.filter { brauchbar(it, firedUntil) }.minOfOrNull { it.fireAt }
}
