package eu.aregoland.plugin.nativebridge

/**
 * The checker of the share inbox's pure rules (4317) — against the REAL
 * [SharedNames], without a test framework, for the reasons in
 * [ReminderDueLogicCheck]. Exits non-zero on any miss.
 *
 * Run: `./gradlew :tauri-plugin-aregolandnative:pruefeTeilenEingang`
 */
object SharedNamesCheck {

    private var fehler = 0

    private fun pruefe(was: String, ist: Any?, soll: Any?) {
        if (ist == soll) {
            println("OK $was")
        } else {
            System.err.println("X $was\n  erwartet: $soll\n  bekommen: $ist")
            fehler++
        }
    }

    @JvmStatic
    fun main(args: Array<String>) {
        pruefe("gewöhnlicher Name", SharedNames.clean("Zeugnis 2026.pdf"), "Zeugnis 2026.pdf")
        pruefe("kein Pfad", SharedNames.clean("../../shared_prefs/x.xml"), "x.xml")
        pruefe("kein Windows-Pfad", SharedNames.clean("C:\\Users\\a\\b.txt"), "b.txt")
        pruefe("keine Steuerzeichen", SharedNames.clean("a\u0000b\nc.jpg"), "abc.jpg")
        pruefe("kein Punkt vorne", SharedNames.clean("..hidden"), "hidden")
        pruefe("nur Punkte = leer", SharedNames.clean(".."), "")
        pruefe("leer bleibt leer", SharedNames.clean("   "), "")
        val long = "a".repeat(300) + ".pdf"
        pruefe("lang: gekürzt", SharedNames.clean(long).length, SharedNames.MAX_NAME)
        pruefe("lang: Endung bleibt", SharedNames.clean(long).endsWith(".pdf"), true)
        pruefe("Umlaute bleiben", SharedNames.clean("Übung für Mathe.docx"), "Übung für Mathe.docx")
        pruefe("Eintrag-Id", SharedNames.isEntryId("1793718850461-3f2b8c1e-9a4d-4e2f-8b1a-0c9d8e7f6a5b"), true)
        pruefe("Id mit Pfad abgelehnt", SharedNames.isEntryId("../1793718850461-3f2b8c1e-9a4d-4e2f-8b1a-0c9d8e7f6a5b"), false)
        pruefe("Id leer abgelehnt", SharedNames.isEntryId(""), false)
        pruefe("Id Großbuchstaben abgelehnt", SharedNames.isEntryId("1-3F2B8C1E-9A4D-4E2F-8B1A-0C9D8E7F6A5B"), false)
        if (fehler > 0) {
            System.err.println("$fehler Prüfung(en) fehlgeschlagen")
            kotlin.system.exitProcess(1)
        }
        println("Alle Prüfungen bestanden")
    }
}
