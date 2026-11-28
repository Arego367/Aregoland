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

    /** Replays the core's `gate` steps; the path comes from Gradle (`pruefeAnrufTor`). */
    private fun coreGateSteps(path: String?): Int {
        if (path == null) {
            System.err.println("X ring-gate.json: no path given")
            return 1
        }
        val doc = MiniJson(java.io.File(path).readText(Charsets.UTF_8)).read() as Map<*, *>
        var count = 0
        var bad = 0
        for (st in doc["steps"] as List<*>) {
            st as Map<*, *>
            if (st["fn"] != "gate") continue
            count++
            val a = MiniJson(st["args"] as String).read() as List<*>
            val p = MiniJson(a[0] as String).read() as Map<*, *>
            val m = CallGateLogic.mirror(p["allowStrangers"], p["rooms"] as? List<Any?>, p["groupRooms"] as? List<Any?>)
            val got = CallGateLogic.allows(m, a[1] as String, a[2] == true).toString()
            if (got != st["ret"]) {
                System.err.println("X core gate ${st["name"]}\n  core: ${st["ret"]}\n  shell: $got")
                bad++
            }
        }
        if (count < 30) {
            System.err.println("X ring-gate.json: only $count gate steps")
            bad++
        } else {
            println("OK $count gate steps of the core (ring-gate.json)")
        }
        return bad
    }

    /** A small JSON reader for the vector file (no org.json off the device, no new dependency). */
    private class MiniJson(private val t: String) {
        private var i = 0
        fun read(): Any? = value().also { ws(); require(i == t.length) { "trailing text at $i" } }
        private fun ws() { while (i < t.length && t[i].isWhitespace()) i++ }
        private fun value(): Any? {
            ws()
            return when (val c = t[i]) {
                '{' -> obj()
                '[' -> arr()
                '"' -> string()
                't' -> { i += 4; true }
                'f' -> { i += 5; false }
                'n' -> { i += 4; null }
                else -> {
                    val start = i
                    while (i < t.length && (t[i] == '-' || t[i] == '+' || t[i] == '.' || t[i] == 'e' || t[i] == 'E' || t[i].isDigit())) i++
                    require(i > start) { "bad char $c at $start" }
                    t.substring(start, i).toDouble()
                }
            }
        }
        private fun obj(): Map<String, Any?> {
            i++
            val o = LinkedHashMap<String, Any?>()
            ws()
            if (t[i] == '}') { i++; return o }
            var more = true
            while (more) {
                ws(); val k = string(); ws()
                require(t[i++] == ':') { "no colon at $i" }
                o[k] = value(); ws()
                val c = t[i++]
                require(c == ',' || c == '}') { "bad object at $i" }
                more = c == ','
            }
            return o
        }
        private fun arr(): List<Any?> {
            i++
            val l = ArrayList<Any?>()
            ws()
            if (t[i] == ']') { i++; return l }
            var more = true
            while (more) {
                l.add(value()); ws()
                val c = t[i++]
                require(c == ',' || c == ']') { "bad array at $i" }
                more = c == ','
            }
            return l
        }
        private fun string(): String {
            require(t[i++] == '"') { "no string at $i" }
            val b = StringBuilder()
            var c = t[i++]
            while (c != '"') {
                if (c == '\\') {
                    val e = t[i++]
                    when (e) {
                        'n' -> b.append('\n')
                        't' -> b.append('\t')
                        'r' -> b.append('\r')
                        'b' -> b.append('\b')
                        'f' -> b.append('\u000c')
                        'u' -> {
                            b.append(t.substring(i, i + 4).toInt(16).toChar())
                            i += 4
                        }
                        else -> b.append(e)
                    }
                } else {
                    b.append(c)
                }
                c = t[i++]
            }
            return b.toString()
        }
    }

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

        // 5444 (ceo 5444c): the core's own answers over the mirrored payload —
        // every `gate` step of ring-gate.json, read as `CallContactsStore.save`
        // reads the payload and answered by [CallGateLogic.allows].
        fehler += coreGateSteps(args.firstOrNull())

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
