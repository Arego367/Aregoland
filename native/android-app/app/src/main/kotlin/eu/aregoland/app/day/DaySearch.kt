package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.people.PeopleList
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/** What the search of Alltag asks for (5.22): the text and the filters, [labels] and [people] by their ids. */
data class DaySearchAsk(
    val open: Boolean = false,
    val query: String = "",
    val filtersOpen: Boolean = false,
    val from: String = "",
    val to: String = "",
    val labels: List<String> = emptyList(),
    val people: List<String> = emptyList(),
) {
    /** `hasActiveSearchFilters`. */
    val filtered: Boolean get() = from.isNotEmpty() || to.isNotEmpty() || labels.isNotEmpty() || people.isNotEmpty()

    /** Something is asked for, so hits (or „nothing found") show. */
    val active: Boolean get() = query.isNotBlank() || filtered

    /** `resetSearchFilters`: the text stays. */
    fun unfiltered(): DaySearchAsk = copy(from = "", to = "", labels = emptyList(), people = emptyList())
}

/** What the filters offer: the saved labels and the contacts, one row per person. */
data class DaySearchChoices(val labels: List<Label>, val people: InvitePeople) {
    data class Label(val id: String, val name: String, val color: String)
}

/** What was found: the hits by day, or [crisis] — then the emergency card stands in their place (555e). */
data class DaySearchFound(val crisis: Boolean, val hits: List<Hit>) {
    /** [date] is the day the hit stands on: in a range the first one it takes place there. */
    data class Hit(val event: JSONObject, val date: String)
}

/**
 * The search of Alltag (card 5 5.22, native 4477hg) over the own appointments
 * Alltag shows, as the web's `searchResults`. The core decides what matches
 * and on which day a hit stands (card 5 `frame` `search`), who is the same
 * person (card 4 `persons`) and which words are a crisis (card 4 `crisis`).
 * Nothing is stored.
 */
class DaySearch internal constructor(private val core: AppCore, private val day: DayView) {
    fun choices(): DaySearchChoices = DaySearchChoices(
        day.labels().map { DaySearchChoices.Label(it.optString("id"), it.optString("name"), it.member("color") as? String ?: "") },
        day.invitePeople(),
    )

    fun find(ask: DaySearchAsk, choices: DaySearchChoices): DaySearchFound {
        if (crisis(ask.query)) return DaySearchFound(crisis = true, hits = emptyList())
        if (!ask.active) return DaySearchFound(crisis = false, hits = emptyList())
        val events = day.ownShown()
        val sent = JSONArray()
        for (ev in events) {
            val o = JSONObject()
            for (k in DayView.SPAN_FIELDS + TEXT_FIELDS) ev.opt(k)?.takeUnless { isUndef(it) }?.let { o.put(k, it) }
            sent.put(o.put("asked", ask.people.isNotEmpty() && invited(ev).any { id -> ask.people.any { choices.people.same(it, id) } }))
        }
        val args = JSONObject().put("events", sent).put("query", ask.query).put("from", ask.from).put("to", ask.to)
            .put("labels", JSONArray(choices.labels.filter { it.id in ask.labels }.map { it.name }))
            .put("people", ask.people.isNotEmpty())
        val hits = core.askDay("frame", "search", args) as? JSONArray ?: JSONArray()
        return DaySearchFound(
            crisis = false,
            hits = (0 until hits.length()).mapNotNull { i ->
                val hit = hits.optJSONArray(i) ?: return@mapNotNull null
                DaySearchFound.Hit(events.getOrNull(hit.optInt(0, -1)) ?: return@mapNotNull null, hit.optString(1))
            },
        )
    }

    private fun invited(ev: JSONObject): List<String> {
        val list = ev.optJSONArray("invitees") ?: return emptyList()
        return (0 until list.length()).mapNotNull { list.optJSONObject(it)?.member("deviceId") as? String }
    }

    /** `isCrisisQuery`, as the search of Menschen asks it. */
    private fun crisis(query: String): Boolean = query.isNotBlank() &&
        core.ask(CARD_PEOPLE, "crisis", JSONObject().put("q", "hit").put("text", JSONObject.quote(PeopleList.crisisForm(query)))) == true

    private companion object {
        val TEXT_FIELDS = listOf("title", "note", "address", "label")
    }
}
