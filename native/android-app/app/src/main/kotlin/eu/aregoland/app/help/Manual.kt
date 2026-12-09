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
    }
}
