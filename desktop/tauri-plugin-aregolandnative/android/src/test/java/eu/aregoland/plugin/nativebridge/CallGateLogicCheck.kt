package eu.aregoland.plugin.nativebridge

/**
 * The checker of the sleeping device's call gate (3509p) — against the REAL
 * [CallGateLogic], without a test framework, for the reasons in
 * [ReminderDueLogicCheck]. Exits non-zero on any miss; the release build runs it.
 *
 * Run: `./gradlew :tauri-plugin-aregolandnative:pruefeAnrufTor`
 */
object CallGateLogicCheck {

    private var fehler = 0

    private fun pruefe(was: String, ist: Any?, soll: Any?) {
        if (ist == soll) {
            println("OK $was")
        } else {
            System.err.println("X $was\n  erwartet: $soll\n  bekommen: $ist")
            fehler++
        }
    }

    private const val N = "Tk9OQ0UtMTIzNA"
    private const val KONTAKT = "aaaa1111:bbbb2222"
    private const val MITGLIED = "aaaa1111:dddd4444"
    private const val FREMD = "aaaa1111:cccc3333"

    private fun entscheide(
        tag: String?,
        ring: Boolean = true,
        configured: Boolean = true,
        strangers: Boolean = false,
        rooms: Set<String> = setOf(KONTAKT),
        groupRooms: Set<String> = setOf(MITGLIED),
    ) = CallGateLogic.decide(configured, strangers, rooms, groupRooms, N, tag, null, ring)

    @JvmStatic
    fun main(args: Array<String>) {
        // The shared reference vectors (call-room-token.ts, server, Swift).
        pruefe("Vektor gewöhnlich", CallGateLogic.tag(N, KONTAKT), "Y5wB74qehsHvnU5mbJ9UqQ")
        pruefe("Vektor Gruppe", CallGateLogic.groupTag(N, KONTAKT), "urI8iustFliQ1iczdcRXDw")
        pruefe("base64url ohne Füllzeichen, 1 Rest", CallGateLogic.base64Url(byteArrayOf(0xfb.toByte())), "-w")
        pruefe("base64url ohne Füllzeichen, 2 Rest", CallGateLogic.base64Url(byteArrayOf(0xfb.toByte(), 0xff.toByte())), "-_8")

        // Contact: a direct call and a group ring both ring.
        pruefe("Kontakt, direkter Anruf", entscheide(CallGateLogic.tag(N, KONTAKT)), CallGateLogic.Decision(KONTAKT, true, false))
        pruefe("Kontakt, Gruppen-Klingeln", entscheide(CallGateLogic.groupTag(N, KONTAKT)), CallGateLogic.Decision(KONTAKT, true, true))
        // Co-member of a real group: the group ring rings, the direct call does not (3509l scope 1).
        pruefe("Mit-Mitglied, Gruppen-Klingeln", entscheide(CallGateLogic.groupTag(N, MITGLIED)), CallGateLogic.Decision(MITGLIED, true, true))
        pruefe("Mit-Mitglied, direkter Anruf bleibt draußen", entscheide(CallGateLogic.tag(N, MITGLIED)).allowed, false)
        // Stranger: neither.
        pruefe("Fremder, Gruppen-Klingeln", entscheide(CallGateLogic.groupTag(N, FREMD)).allowed, false)
        pruefe("Fremder, direkter Anruf", entscheide(CallGateLogic.tag(N, FREMD)).allowed, false)
        // Cancel of a group ring (blinded plain) finds its room, rings nothing anyway.
        pruefe("Rücknahme findet den Gruppen-Raum", entscheide(CallGateLogic.tag(N, MITGLIED), ring = false).room, MITGLIED)
        // Before the first mirror, and with strangers open: as before.
        pruefe("vor der ersten Spiegelung offen", entscheide(CallGateLogic.tag(N, FREMD), configured = false, rooms = emptySet(), groupRooms = emptySet()).allowed, true)
        pruefe("Fremde freigeschaltet", entscheide(CallGateLogic.tag(N, FREMD), strangers = true).allowed, true)
        pruefe("Klartext-Raum nur für Kontakte", CallGateLogic.decide(true, false, setOf(KONTAKT), setOf(MITGLIED), null, null, MITGLIED, true).allowed, false)

        // 3495cd: the muted-chat silence of the same sleeping device rides on this task.
        fehler += MutedWakeLogicCheck.run()
        // 4177: the crash cause of the native diagnosis rides on this task too.
        fehler += CrashCauseLogicCheck.run()

        if (fehler > 0) {
            System.err.println("$fehler Prüfung(en) fehlgeschlagen")
            kotlin.system.exitProcess(1)
        }
        println("Alle Prüfungen bestanden")
    }
}
