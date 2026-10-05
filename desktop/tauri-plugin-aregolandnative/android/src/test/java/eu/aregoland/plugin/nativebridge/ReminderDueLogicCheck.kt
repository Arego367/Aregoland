package eu.aregoland.plugin.nativebridge

/**
 * Der Prüfer der Fällig-Rechnung — gegen den ECHTEN [ReminderDueLogic], nicht
 * gegen einen Nachbau (Deckblatt 1257, S7).
 *
 * OHNE Test-Rahmenwerk, und das ist Absicht: JUnit gibt es im Baum nirgends,
 * auch nicht im Gradle-Speicher des Bau-Servers. Es aufzunehmen wäre eine neue
 * Fremd-Abhängigkeit (P2) und ein Nachladen aus dem Netz mitten im Release-Bau.
 * Ein `main` mit Kotlin-Bordmitteln tut hier dasselbe: es zählt, was schiefging,
 * und geht mit einem Rückgabewert ungleich 0 heraus — genau das, worauf der
 * Bau schaut.
 *
 * Liegt im `test`-Quellsatz und wandert darum NICHT in die ausgelieferte AAR.
 *
 * Lauf: `./gradlew :tauri-plugin-aregolandnative:pruefeFaelligRechnung`
 * (im Release-Bau von `desktop/android-release.sh` aufgerufen).
 */
object ReminderDueLogicCheck {

    private var fehler = 0

    private fun pruefe(was: String, ist: Any?, soll: Any?) {
        if (ist == soll) {
            println("OK $was")
        } else {
            System.err.println("X $was\n  erwartet: $soll\n  bekommen: $ist")
            fehler++
        }
    }

    private fun eintrag(id: String, fireAt: Long, title: String = "Termin") =
        ReminderDueLogic.Entry(id = id, title = title, body = null, target = null, fireAt = fireAt)

    /** Nur die Kennungen — darum geht es in fast jedem Fall. */
    private fun ids(liste: List<ReminderDueLogic.Entry>) = liste.map { it.id }

    @JvmStatic
    fun main(args: Array<String>) {
        val jetzt = 1_000_000L
        val minute = 60_000L

        // ── 1) Fällig ist, was NICHT in der Zukunft liegt ───────────────────
        run {
            val plan = listOf(eintrag("a", jetzt - minute), eintrag("b", jetzt + 10 * minute))
            pruefe(
                "nur der vergangene Eintrag ist faellig",
                ids(ReminderDueLogic.due(plan, firedUntil = 0L, now = jetzt, allowSlack = true)),
                listOf("a"),
            )
        }

        // ── 2) DER TRAGENDE FALL: nichts vorziehen ──────────────────────────
        // Zwei dicht aufeinanderfolgende Erinnerungen. Ist die erste faellig,
        // darf die zweite NICHT mitkommen, auch wenn sie in der Toleranz liegt —
        // sonst wird sie zu frueh gezeigt und fehlt zu ihrer echten Zeit.
        run {
            val plan = listOf(eintrag("jetzt", jetzt), eintrag("gleich", jetzt + minute))
            pruefe(
                "die Erinnerung eine Minute spaeter wird NICHT vorgezogen",
                ids(ReminderDueLogic.due(plan, firedUntil = 0L, now = jetzt, allowSlack = true)),
                listOf("jetzt"),
            )
        }

        // ── 3) Uhr-Versatz: der Rueckfall gibt GENAU EINEN ──────────────────
        // Nichts exakt faellig, aber der Push hat gemeldet. Dann der naechste
        // Eintrag in der Spanne — und nur der eine.
        run {
            val plan = listOf(eintrag("knapp", jetzt + 30_000L), eintrag("danach", jetzt + 90_000L))
            pruefe(
                "ohne exakten Treffer kommt der naechste in der Toleranz",
                ids(ReminderDueLogic.due(plan, firedUntil = 0L, now = jetzt, allowSlack = true)),
                listOf("knapp"),
            )
            pruefe(
                "und NUR der eine, nicht die ganze Spanne",
                ReminderDueLogic.due(plan, firedUntil = 0L, now = jetzt, allowSlack = true).size,
                1,
            )
        }

        // ── 4) Der EIGENE Wecker kennt keine Toleranz ───────────────────────
        // Er laeuft nach derselben Uhr; ein vorgezogener Eintrag ginge danach
        // als erledigt durch und fehlte zu seiner echten Zeit.
        run {
            val plan = listOf(eintrag("knapp", jetzt + 30_000L))
            pruefe(
                "ohne Toleranz gibt es fuer den eigenen Wecker nichts",
                ReminderDueLogic.due(plan, firedUntil = 0L, now = jetzt, allowSlack = false),
                emptyList<ReminderDueLogic.Entry>(),
            )
        }

        // ── 5) Ausserhalb der Spanne bleibt draussen ────────────────────────
        run {
            val plan = listOf(eintrag("weit", jetzt + 3 * minute))
            pruefe(
                "jenseits der Toleranz kommt auch mit Rueckfall nichts",
                ReminderDueLogic.due(plan, firedUntil = 0L, now = jetzt, allowSlack = true),
                emptyList<ReminderDueLogic.Entry>(),
            )
        }

        // ── 6) Schon gefeuert kommt nicht wieder ────────────────────────────
        // Der Spiegel ist ein Voll-Ersatz und kennt kein „schon gezeigt" — der
        // Merker haelt Vergangenes unten.
        run {
            val plan = listOf(eintrag("alt", jetzt - 10 * minute), eintrag("neu", jetzt - minute))
            pruefe(
                "was bis firedUntil erledigt ist, kommt nicht erneut",
                ids(ReminderDueLogic.due(plan, firedUntil = jetzt - 5 * minute, now = jetzt, allowSlack = true)),
                listOf("neu"),
            )
            pruefe(
                "genau auf firedUntil zaehlt als erledigt",
                ReminderDueLogic.due(listOf(eintrag("grenze", jetzt - minute)), firedUntil = jetzt - minute, now = jetzt, allowSlack = true),
                emptyList<ReminderDueLogic.Entry>(),
            )
        }

        // ── 7) Kaputte Eintraege fallen raus, der Rest bleibt ───────────────
        run {
            val plan = listOf(
                eintrag("ohne-zeit", 0L),
                eintrag("negativ", -5L),
                ReminderDueLogic.Entry(id = "", title = "T", body = null, target = null, fireAt = jetzt - minute),
                eintrag("gut", jetzt - minute),
            )
            pruefe(
                "ohne Zeitpunkt und ohne Kennung zaehlt nicht mit",
                ids(ReminderDueLogic.due(plan, firedUntil = 0L, now = jetzt, allowSlack = true)),
                listOf("gut"),
            )
        }

        // ── 8) Ohne Titel klingelt es trotzdem ──────────────────────────────
        // „Termin-Namen zeigen" kann aus sein; der Plan kommt dann absichtlich
        // ohne Namen. Die Erinnerung muss trotzdem kommen.
        run {
            val plan = listOf(eintrag("namenlos", jetzt - minute, title = ""))
            pruefe(
                "eine Erinnerung ohne Namen faellt nicht unter den Tisch",
                ids(ReminderDueLogic.due(plan, firedUntil = 0L, now = jetzt, allowSlack = true)),
                listOf("namenlos"),
            )
        }

        // ── 9) Reihenfolge: aufsteigend nach Zeitpunkt ──────────────────────
        run {
            val plan = listOf(
                eintrag("spaet", jetzt - minute),
                eintrag("frueh", jetzt - 10 * minute),
                eintrag("mitte", jetzt - 5 * minute),
            )
            pruefe(
                "faellige Eintraege kommen aufsteigend nach Zeitpunkt",
                ids(ReminderDueLogic.due(plan, firedUntil = 0L, now = jetzt, allowSlack = true)),
                listOf("frueh", "mitte", "spaet"),
            )
        }

        // ── 10) Die Wecker-Kette: der naechste offene Zeitpunkt ─────────────
        run {
            val plan = listOf(eintrag("b", jetzt + 10 * minute), eintrag("a", jetzt + 2 * minute))
            pruefe(
                "nextPending nimmt den fruehesten offenen Zeitpunkt",
                ReminderDueLogic.nextPending(plan, firedUntil = 0L, now = jetzt),
                jetzt + 2 * minute,
            )
            // Vergangenes bleibt Kandidat — eine verpasste Erinnerung (Geraet war
            // aus) wird beim naechsten Stellen sofort nachgeholt.
            val mitVergangenem = listOf(eintrag("verpasst", jetzt - 10 * minute), eintrag("kuenftig", jetzt + minute))
            pruefe(
                "ein verpasster Zeitpunkt bleibt Kandidat",
                ReminderDueLogic.nextPending(mitVergangenem, firedUntil = 0L, now = jetzt),
                jetzt - 10 * minute,
            )
            pruefe(
                "was erledigt ist, ist kein Kandidat mehr",
                ReminderDueLogic.nextPending(listOf(eintrag("alt", jetzt - minute)), firedUntil = jetzt, now = jetzt),
                null,
            )
            pruefe(
                "leerer Plan hat keinen naechsten Zeitpunkt",
                ReminderDueLogic.nextPending(emptyList(), firedUntil = 0L, now = jetzt),
                null,
            )
            pruefe(
                "nextPending kennt KEINE Toleranz-Spanne",
                ReminderDueLogic.nextPending(listOf(eintrag("knapp", jetzt + 30_000L)), firedUntil = 0L, now = jetzt),
                jetzt + 30_000L,
            )
        }

        // ── 11) 2944d #9: no flood after a long power-off ───────────────────
        run {
            val tag = ReminderDueLogic.CATCH_UP_MS
            val spaet = 100L * tag
            val plan = listOf(eintrag("uralt", spaet - tag - minute), eintrag("gestern", spaet - tag + minute))
            pruefe(
                "older than the catch-up day is no longer due",
                ids(ReminderDueLogic.due(plan, firedUntil = 0L, now = spaet, allowSlack = false)),
                listOf("gestern"),
            )
            pruefe(
                "and does not hold the alarm chain on now",
                ReminderDueLogic.nextPending(listOf(eintrag("uralt", spaet - tag - minute)), firedUntil = 0L, now = spaet),
                null,
            )
        }

        // ── 11b) 2944s (4): a chain of quiet windows longer than a day ──────
        run {
            val tag = ReminderDueLogic.CATCH_UP_MS
            val spaet = 100L * tag
            val zeit = spaet - tag - 60 * minute
            val plan = listOf(eintrag("ruhe", zeit))
            // Quiet from the reminder's time until just now (> 24 h).
            val ruheEnde: (Long) -> Long? = { if (it == zeit) spaet - minute else null }
            pruefe(
                "held back by quiet beyond a day: due at the quiet end",
                ids(ReminderDueLogic.due(plan, firedUntil = 0L, now = spaet, allowSlack = false, quietEndOf = ruheEnde)),
                listOf("ruhe"),
            )
            pruefe(
                "and keeps the alarm chain",
                ReminderDueLogic.nextPending(plan, firedUntil = 0L, now = spaet, quietEndOf = ruheEnde),
                zeit,
            )
            pruefe(
                "a quiet end itself older than a day still drops it",
                ids(ReminderDueLogic.due(plan, firedUntil = 0L, now = spaet + 2 * tag, allowSlack = false, quietEndOf = ruheEnde)),
                emptyList<String>(),
            )
        }

        // ── 12) 2944d #9: a watermark from a clock that ran ahead ───────────
        run {
            pruefe(
                "a watermark far ahead of the clock falls back to now",
                ReminderDueLogic.sanitizeFiredUntil(jetzt + 60 * minute, jetzt),
                jetzt,
            )
            pruefe(
                "a watermark within the slack stays",
                ReminderDueLogic.sanitizeFiredUntil(jetzt + minute, jetzt),
                jetzt + minute,
            )
            pruefe(
                "the stored watermark never runs more than the slack ahead",
                ReminderDueLogic.cappedWatermark(jetzt + 60 * minute, jetzt),
                jetzt + ReminderDueLogic.SLACK_AHEAD_MS,
            )
            pruefe(
                "a past watermark is stored as is",
                ReminderDueLogic.cappedWatermark(jetzt - minute, jetzt),
                jetzt - minute,
            )
        }

        if (fehler > 0) {
            System.err.println("\nFEHLGESCHLAGEN — $fehler Pruefung(en) rot.")
            System.exit(1)
        }
        println("\nAlle Pruefungen bestanden.")
    }
}
