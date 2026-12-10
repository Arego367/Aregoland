package eu.aregoland.app.help

import android.content.Context
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * The manual („Bedienung", card 2 2.3.2; cover 6097g) as the native app reads
 * it: the asset `manual.json`, generated at build time from the chapters in `public/bedienung`
 * (scripts/native-shared/manual.ts) — the chapters in the web's order, each in
 * segments (its own text and the parts above a level, `BEDIENUNG_SECTIONS`),
 * every segment with its raw text and its blocks parsed by the web's parser.
 *
 * Level first (1057k, the web's `useBedienungIndex` / `loadBedienungBody`):
 * which chapter this device may read is the core's `fsk` `mayReadBedienung`,
 * which part it may read the core's `fsk` `has`; a chapter or part above the
 * level is never shown and never searched. Nothing of the manual travels.
 */
class Manual(private val core: AppCore, private val text: () -> String) {
    data class Segment(val feature: String?, val text: String, val blocks: JSONArray)

    data class Chapter(val file: String, val title: String, val segments: List<Segment>)

    private val all: List<Chapter> by lazy { parse(text()) }

    /** The chapters this device's level may read, in the manual's order. */
    fun chapters(): List<Chapter> = all.filter { may(it.file) }

    /** [chapter] with only the parts this device's level may read. */
    fun readable(chapter: Chapter): Chapter =
        chapter.copy(segments = chapter.segments.filter { s -> s.feature == null || has(s.feature) })

    private fun may(file: String): Boolean =
        runCatching { core.ask(CARD_APP, "fsk", JSONObject().put("q", "mayReadBedienung").put("file", file)) == true }.getOrDefault(false)

    private fun has(feature: String): Boolean =
        runCatching { core.ask(CARD_APP, "fsk", JSONObject().put("q", "has").put("feature", feature)) == true }.getOrDefault(false)

    companion object {
        const val ASSET = "manual.json"

        fun of(context: Context, core: AppCore): Manual =
            Manual(core) { context.assets.open(ASSET).bufferedReader().use { it.readText() } }

        internal fun parse(text: String): List<Chapter> {
            val chapters = JSONObject(text).getJSONArray("chapters")
            return (0 until chapters.length()).map { i ->
                val c = chapters.getJSONObject(i)
                val segs = c.getJSONArray("segments")
                Chapter(
                    file = c.getString("file"),
                    title = c.getString("title"),
                    segments = (0 until segs.length()).map { j ->
                        val s = segs.getJSONObject(j)
                        Segment(if (s.isNull("feature")) null else s.getString("feature"), s.getString("text"), s.getJSONArray("blocks"))
                    },
                )
            }
        }

        /**
         * The reader's search (the web's `bedienungTreffer`, not ranked): the
         * query in a chapter's title or readable text, case-blind, in the
         * manual's order; an empty query keeps every chapter.
         */
        fun search(chapters: List<Chapter>, query: String): List<Chapter> {
            val q = query.trim().lowercase()
            if (q.isEmpty()) return chapters
            return chapters.filter { c -> c.title.lowercase().contains(q) || c.segments.any { it.text.lowercase().contains(q) } }
        }

        /**
         * The Help card's search (the web's `bedienungTreffer(…, ranked)`):
         * the hits of [search], a title hit first, then by how often the query
         * stands in the readable text.
         */
        fun ranked(chapters: List<Chapter>, query: String): List<Chapter> {
            val q = query.trim().lowercase()
            if (q.isEmpty()) return chapters
            fun rank(c: Chapter): Int = (if (c.title.lowercase().contains(q)) 1_000_000 else 0) + occurrences(body(c), q)
            return search(chapters, query).map { c: Chapter -> Pair(c, rank(c)) }.sortedByDescending { it.second }.map { it.first }
        }

        /** The manual's table of contents — it names every subject, so it is no hint for one. */
        private val OVERVIEW = Regex("^0 ")

        /** Words of four letters or more. */
        private val WORD = Regex("[\\p{L}\\p{N}]{4,}")

        /** Words that say nothing about a subject — left out of the hints (the web's FUELLWOERTER). */
        private val FILLER = setOf(
            "aber", "alle", "auch", "dann", "dass", "denn", "dein", "deine", "dich", "diese", "dieser", "doch", "eine", "einem",
            "einen", "einer", "etwas", "geht", "habe", "haben", "hier", "immer", "kann", "keine", "mein", "meine", "meinem",
            "meinen", "meiner", "mich", "mehr", "nicht", "noch", "nur", "oder", "schon", "sein", "seit", "sich", "sind", "soll",
            "und", "unter", "warum", "weil", "wenn", "werden", "wieder", "wird", "wurde", "über", "zwei",
        )

        /**
         * „Vielleicht hilft das schon" (the web's `bedienungVorschlaege`): the
         * chapters a request in the making speaks of — each word of four
         * letters or more that is not filler, found in a chapter's title
         * (three points) or text (one). At least two points, the best [max]
         * first; the table of contents never; nothing before seven characters.
         */
        fun suggestions(chapters: List<Chapter>, text: String, max: Int = 2): List<Chapter> {
            if (text.trim().length < 7) return emptyList()
            val words = WORD.findAll(text.lowercase()).map { it.value }.distinct().filter { it !in FILLER }.toList()
            if (words.isEmpty()) return emptyList()
            return chapters.filter { !OVERVIEW.containsMatchIn(it.file) }
                .map { c: Chapter ->
                    val title = c.title.lowercase()
                    val body = body(c).lowercase()
                    var points = 0
                    for (w in words) {
                        if (title.contains(w)) {
                            points += 3
                        } else if (body.contains(w)) {
                            points += 1
                        }
                    }
                    Pair(c, points)
                }
                .filter { it.second >= 2 }
                .sortedByDescending { it.second }
                .take(max)
                .map { it.first }
        }

        private fun body(c: Chapter): String = c.segments.joinToString("\n") { it.text }

        private fun occurrences(text: String, q: String): Int {
            val t = text.lowercase()
            var n = 0
            var at = t.indexOf(q)
            while (at >= 0) {
                n++
                at = t.indexOf(q, at + q.length)
            }
            return n
        }
    }
}
