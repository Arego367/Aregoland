package eu.aregoland.plugin.nativebridge

/**
 * The checker of [MutedWakeLogic] (3495cd) — run from [CallGateLogicCheck]'s
 * `main` (task `pruefeAnrufTor`), so the release build and the seat build run
 * it without a task of their own. Returns the number of misses.
 */
object MutedWakeLogicCheck {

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
    private const val PAAR = "aaaa1111:bbbb2222"
    private const val GRUPPE = "group-abc"
    private const val ANDERE = "group-xyz"

    fun run(): Int {
        fehler = 0
        // The shared reference vectors (wake-chat-tag.ts, MutedWake.swift, sw.ts).
        pruefe("Vektor Paar-Raum", MutedWakeLogic.tag(N, PAAR), "qe_BWPB6cTFZ9HriNnxw2w")
        pruefe("Vektor Gruppe", MutedWakeLogic.tag(N, GRUPPE), "bn8BCLY1k83gBFz0RTRSxQ")
        pruefe("Chat-Kennung ist keine Anruf-Kennung", MutedWakeLogic.tag(N, PAAR) == CallGateLogic.tag(N, PAAR), false)

        val t = { k: String -> MutedWakeLogic.tag(N, k) }
        pruefe("stummer Einzel-Chat: still", MutedWakeLogic.onlyMuted(N, t(PAAR), setOf(PAAR)), true)
        pruefe("stumme Gruppe: still", MutedWakeLogic.onlyMuted(N, t(GRUPPE), setOf(GRUPPE, PAAR)), true)
        pruefe("nicht stumm: Meldung", MutedWakeLogic.onlyMuted(N, t(ANDERE), setOf(GRUPPE, PAAR)), false)
        pruefe("stumm + nicht stumm in einem Weckruf: Meldung", MutedWakeLogic.onlyMuted(N, t(GRUPPE) + "." + t(ANDERE), setOf(GRUPPE)), false)
        pruefe("beide stumm in einem Weckruf: still", MutedWakeLogic.onlyMuted(N, t(GRUPPE) + "." + t(PAAR), setOf(GRUPPE, PAAR)), true)
        pruefe("ohne Kennung (älterer Absender): Meldung", MutedWakeLogic.onlyMuted(N, null, setOf(PAAR)), false)
        pruefe("ohne Nonce: Meldung", MutedWakeLogic.onlyMuted(null, t(PAAR), setOf(PAAR)), false)
        pruefe("nichts stumm: Meldung", MutedWakeLogic.onlyMuted(N, t(PAAR), emptySet()), false)
        val fuenf = listOf("a", "b", "c", "d", "e").joinToString(".") { t(it) }
        pruefe("mehr als vier Kennungen gelten nicht", MutedWakeLogic.onlyMuted(N, fuenf, setOf("a", "b", "c", "d", "e")), false)
        pruefe("falscher Nonce: Meldung", MutedWakeLogic.onlyMuted("AAAAAAAAAAAAAAAA", t(PAAR), setOf(PAAR)), false)
        return fehler
    }
}
