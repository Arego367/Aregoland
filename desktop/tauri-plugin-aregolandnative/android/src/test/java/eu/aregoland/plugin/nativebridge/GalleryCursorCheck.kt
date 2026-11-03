package eu.aregoland.plugin.nativebridge

/**
 * The checker of the phone gallery's order and paging (4317) — against the REAL
 * [GalleryCursor], without a test framework, for the reasons in
 * [ReminderDueLogicCheck]. Exits non-zero on any miss; the release build runs it.
 *
 * The core claim: paging through a merged picture/video list with the cursor
 * and the per-collection selection yields every item exactly once, in order.
 * The selection's SQL is mirrored here as a filter over the same rows.
 *
 * Run: `./gradlew :tauri-plugin-aregolandnative:pruefeHandyGalerie`
 */
object GalleryCursorCheck {

    private var fehler = 0

    private fun pruefe(was: String, ist: Any?, soll: Any?) {
        if (ist == soll) {
            println("OK $was")
        } else {
            System.err.println("X $was\n  erwartet: $soll\n  bekommen: $ist")
            fehler++
        }
    }

    /** The SQL of selectionFor, applied to one row of the collection `video`. */
    private fun sqlKeeps(sel: Pair<String, Array<String>>, row: GalleryRow): Boolean {
        val (sql, args) = sel
        val d = args[0].toLong()
        return when (sql) {
            "date_added < ? OR (date_added = ? AND _id < ?)" -> row.addedSec < d || (row.addedSec == d && row.id < args[2].toLong())
            "date_added <= ?" -> row.addedSec <= d
            "date_added < ?" -> row.addedSec < d
            else -> error("unknown selection $sql")
        }
    }

    /** Page through like DeviceGallery.list: each collection limit+1 past the cursor, merge, take limit. */
    private fun pageAll(all: List<GalleryRow>, limit: Int): List<GalleryRow> {
        val seen = ArrayList<GalleryRow>()
        var cursor: GalleryCursor? = null
        var guard = 0
        while (guard++ < 1000) {
            val rows = ArrayList<GalleryRow>()
            for (video in listOf(false, true)) {
                val coll = all.filter { it.video == video }.sortedWith(
                    compareByDescending<GalleryRow> { it.addedSec }.thenByDescending { it.id },
                )
                val kept = if (cursor == null) coll else coll.filter { sqlKeeps(cursor!!.selectionFor(video), it) }
                rows += kept.take(limit + 1)
            }
            rows.sortWith(GalleryRow.NEWEST_FIRST)
            val page = rows.take(limit)
            seen += page
            if (rows.size <= limit || page.isEmpty()) break
            cursor = GalleryCursor.parse(page.last().cursor().encode())
        }
        return seen
    }

    @JvmStatic
    fun main(args: Array<String>) {
        // Rows with many ties in the same second, both kinds, ids interleaved.
        val all = ArrayList<GalleryRow>()
        var id = 1L
        for (sec in listOf(100L, 100L, 100L, 99L, 99L, 98L, 98L, 98L, 98L, 50L, 10L, 10L)) {
            all += GalleryRow(video = id % 3 == 0L, id = id, addedSec = sec)
            id++
        }
        for (i in 0 until 40) {
            all += GalleryRow(video = i % 4 == 0, id = 1000L + i, addedSec = 200L - (i / 5))
        }
        val expected = all.sortedWith(GalleryRow.NEWEST_FIRST)
        for (limit in listOf(1, 2, 3, 5, 7, 200)) {
            pruefe("Seiten zu $limit: jedes Element genau einmal, in Reihenfolge", pageAll(all, limit), expected)
        }
        pruefe("neueste zuerst", expected.first().addedSec, 200L)
        pruefe("im selben Augenblick Video vor Bild",
            listOf(GalleryRow(false, 5, 7), GalleryRow(true, 1, 7)).sortedWith(GalleryRow.NEWEST_FIRST).first().video, true)
        pruefe("Cursor hin und zurück", GalleryCursor.parse(GalleryCursor(123, true, 9).encode()), GalleryCursor(123, true, 9))
        pruefe("leerer Cursor = von oben", GalleryCursor.parse(""), null)
        pruefe("kaputter Cursor = von oben", GalleryCursor.parse("x:v:1"), null)
        pruefe("falsche Art = von oben", GalleryCursor.parse("1:z:1"), null)
        pruefe("isBefore", GalleryCursor(10, false, 5).isBefore(GalleryRow(false, 4, 10)), true)
        if (fehler > 0) {
            System.err.println("$fehler Prüfung(en) fehlgeschlagen")
            kotlin.system.exitProcess(1)
        }
        println("Alle Prüfungen bestanden")
    }
}
