package eu.aregoland.app.house

import android.util.Log
import eu.aregoland.app.account.OwnSession
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.live.LineSelf
import eu.aregoland.app.people.PeopleList
import eu.aregoland.app.settings.AppLanguage
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * „Häuser entdecken" (card 6 6.15 „Native", cover 4478at): the public houses
 * of the server's list. Which of them this account may see and what stands at
 * each one are the core's ([AppCore.houseSearch], [AppCore.houseSearchRows]);
 * here the filters are carried in and the rows out.
 */
class HouseSearch(private val core: AppCore, private val self: LineSelf, private val session: OwnSession, private val line: HouseLine) {
    /** [wire] = the server's word. */
    enum class Sort(val wire: String) { NAME("name"), MEMBERS("mitglieder"), NEWEST("neueste"), ACTIVITY("aktivitaet") }

    /** What this device has to do with a found house. */
    enum class State(val wire: String) { BANNED("banned"), IN("in"), ASKED("asked"), GUARDIAN("guardian"), FREE("free") }

    /** One found house. */
    data class Row(
        val id: String,
        val name: String,
        val founder: String,
        /** What it asks of who joins: `none`, `displayName`, `fullName`. */
        val asks: String,
        val levels: List<Int>,
        val alId: String?,
        /** Its own page: the address and the name of its server. */
        val page: Pair<String, String>?,
        val state: State,
        /** My request is no longer open and no answer ever came (1220). */
        val closed: Boolean,
        /** My guardians never answered (1515). */
        val unanswered: Boolean,
        /** The notice of a ban (3299). */
        val ban: JSONObject?,
    )

    /** The language a search starts with: the one the app is shown in, "" when it is none of ours. */
    fun ownLanguage(showing: Locale?): String = AppLanguage.current(core, showing).orEmpty()

    /** All languages, each by its own name: a house speaks its founder's. */
    fun languages(): List<AppLanguage.Choice> = AppLanguage.languages(core)

    /** The age filter's choices; the last one is the filter nobody touched. */
    fun levels(): List<Int> = runCatching { core.houseSearchLevels(line.side).map { it.toInt() } }.getOrDefault(emptyList())

    /** `isCrisisQuery`: a call for help, answered with help instead of houses (555e). */
    fun crisis(query: String): Boolean =
        query.isNotBlank() && core.ask(CARD_PEOPLE, "crisis", JSONObject().put("q", "hit").put("text", JSONObject.quote(PeopleList.crisisForm(query)))) == true

    /** The houses found, for [rows]. [upTo] null = every age I may see. Blocking. */
    fun find(language: String, sort: Sort, tag: String?, query: String, upTo: Int?): String {
        val filter = JSONObject().put("sprache", language).put("sort", sort.wire).put("tag", tag.orEmpty()).put("q", query)
        if (upTo != null) filter.put("upTo", upTo)
        return told("search", "[]") { core.houseSearch(filter.toString(), it, line.side) }
    }

    /** The tags public houses carry. Blocking. */
    fun tags(): List<String> = told("tags", emptyList()) { core.houseSearchTags(it, line.side) }

    /** My open requests compared with the server's: an answer that never arrived leaves no „asked" standing (1220). Blocking. */
    fun compare() {
        val me = self.me() ?: return
        told("requests", Unit) { core.houseSearchMarks(me, it, line.side) }
    }

    fun rows(found: String): List<Row> = told("rows", emptyList()) {
        val list = JSONArray(core.houseSearchRows(found, it, line.side))
        (0 until list.length()).map { i -> row(list.getJSONObject(i)) }
    }

    /** Takes back what I asked my guardians about this house (1515); false = the phone could not store it. */
    fun withdraw(house: String): Boolean = runCatching { core.houseWishWithdraw(house, line.side) }.getOrDefault(false)

    private fun row(o: JSONObject): Row {
        val levels = o.getJSONArray("levels")
        val page = o.optJSONObject("page")
        return Row(
            id = o.getString("id"),
            name = o.getString("name"),
            founder = o.getString("founder"),
            asks = o.getString("asks"),
            levels = (0 until levels.length()).map(levels::getInt),
            alId = if (o.isNull("alId")) null else o.getString("alId"),
            page = page?.let { it.getString("url") to it.getString("host") },
            state = State.entries.first { it.wire == o.getString("state") },
            closed = o.getBoolean("closed"),
            unanswered = o.getBoolean("unanswered"),
            ban = o.optJSONObject("ban"),
        )
    }

    private fun <T> told(what: String, none: T, ask: (eu.aregoland.core.ServerSession) -> T): T {
        val session = session.ensure() ?: return none
        return try {
            ask(session)
        } catch (e: Exception) {
            Log.w(TAG, "$what not read: ${e.javaClass.simpleName}")
            none
        }
    }

    private companion object {
        const val TAG = "HouseSearch"
    }
}
