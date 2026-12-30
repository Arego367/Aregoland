package eu.aregoland.app.people

import org.json.JSONObject
import java.util.Locale

/*
 * The hits of the central search (card 4 4.5, cover 4477al) as card 4
 * `search` `run` gives them, and the one rule the screen keeps: where the
 * match stands in a shown text (the web's `highlight`). Plain rules, so the
 * JVM tests check them without a screen.
 */

/**
 * The four sections: [people] and [rooms] are rows of the open tab (the
 * list's entries), [messages] the core's message hits (`MessageHit`:
 * entryId, chatName, chatAvatar, messageId, text, sender, timestamp, kind),
 * [calls] entries of the validated call log. [houses] = the look of each house
 * in [rooms] by its id.
 */
data class SearchHits(
    val people: List<JSONObject>,
    val rooms: List<JSONObject>,
    val messages: List<JSONObject>,
    val calls: List<JSONObject>,
    val houses: Map<String, HouseLook> = emptyMap(),
) {
    val total: Int get() = people.size + rooms.size + messages.size + calls.size
}

/**
 * `highlight(text, query)`: the range of the first match of the trimmed
 * query, lower-cased in the app language. When lower-casing changes a
 * length (e.g. „İ"), the index would not point into the original — no mark
 * rather than a wrong one.
 */
fun matchRange(text: String, query: String, locale: Locale): IntRange? {
    val q = query.trim()
    if (q.isEmpty()) return null
    val lower = text.lowercase(locale)
    val needle = q.lowercase(locale)
    if (lower.length != text.length || needle.length != q.length) return null
    val at = lower.indexOf(needle)
    return if (at < 0) null else at until at + needle.length
}
