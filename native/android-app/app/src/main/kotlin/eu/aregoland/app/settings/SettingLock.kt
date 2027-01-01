package eu.aregoland.app.settings

import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.NameFacts
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * A guardian's lock on one setting of a child account (989) — the web's
 * `useGuardianLock`, the one question every settings surface asks: may I
 * use this here, and who set it? Each answer is card 2's `guardianLock`:
 * `factsOf` over what this device reads, `locked`, `setter`, and the act
 * `unreadable` for a package this version cannot read (1979f) or the
 * strictest value the app chose itself (1979ar).
 *
 * The guardian's name is resolved here through the shared label (`peerLabel`,
 * rule 230) and stored nowhere: the setter, else the only guardian; two
 * guardians without a marker stay „your guardian".
 */
class SettingLock(private val core: AppCore) {
    private val own = OwnFacts(core)
    private val names = NameFacts(core)

    /**
     * What the notice under a locked field says: [locked] keeps the field
     * visible but closed; [guardianName] null = „von deinem Verwalter";
     * [atSafeState] replaces the guardian's sentence and the name;
     * [waiting] adds the update sentence (also without a lock).
     */
    data class State(val locked: Boolean, val guardianName: String?, val atSafeState: Boolean, val waiting: Boolean) {
        val shows: Boolean get() = locked || waiting

        companion object {
            val OPEN = State(locked = false, guardianName = null, atSafeState = false, waiting = false)
        }
    }

    /** [hidden] = how many houses a guardian keeps out of the calendar; asked for `visible_spaces` only. */
    fun of(kategorie: String, hidden: Int = 0): State = runCatching {
        val facts = facts(hidden)
        val locked = lock(JSONObject().put("q", "locked").put("kategorie", kategorie).put("facts", facts)) == true
        val waiting = kategorie in unreadable("categories")
        val atSafeState = kategorie in unreadable("safe")
        if (!locked) return@runCatching State(false, null, atSafeState, waiting)
        val guardians = guardians()
        val setter = lock(JSONObject().put("q", "setter").put("kategorie", kategorie).put("guardians", JSONArray(guardians)).put("facts", facts)).orNull() as? String
        val name = (setter ?: guardians.singleOrNull())?.let { id -> names.peerLabel(id, "").takeIf { it.isNotBlank() } }
        State(true, if (atSafeState) null else name, atSafeState, waiting)
    }.getOrDefault(State.OPEN)

    private fun lock(question: JSONObject): Any? = core.ask(CARD_ACCOUNT, "guardianLock", question)

    /** `lockFacts()`: the raw facts this device reads, derived by the core (`factsOf`). */
    private fun facts(hidden: Int): JSONObject {
        val child = own.childAccount()
        val raw = JSONObject().put("child", child)
        if (child) {
            raw.put("self", own.selfDetermined())
                .put("locked", own.childLocked())
                .put("quiet", quiet())
                .put("hidden", hidden)
                .put("fskMethod", (own.fsk("load").orNull() as? JSONObject)?.opt("method")?.orNull() ?: JSONObject.NULL)
        }
        return lock(JSONObject().put("q", "factsOf").put("raw", raw)) as JSONObject
    }

    /** `loadGuardianQuietHours()`: `{enabled, windows}`. */
    private fun quiet(): JSONObject {
        val v = core.ask(CARD_APP, "notif", JSONObject().put("q", "guardianQuiet")).orNull()
        return when (v) {
            is JSONObject -> v
            is String -> runCatching { JSONObject(v) }.getOrNull()
            else -> null
        } ?: JSONObject().put("enabled", false).put("windows", JSONArray())
    }

    /** `getVerwalter()`: the guardians' device ids. */
    private fun guardians(): List<String> {
        val list = (own.identity("guardians").orNull() as? String)?.let(::JSONArray) ?: return emptyList()
        return (0 until list.length()).mapNotNull { i -> list.opt(i)?.takeIf { it != JSONObject.NULL }?.toString()?.takeIf(String::isNotEmpty) }
    }

    /** `unreadableCategoryKey` / `safeStateCategoryKey`: the categories, NUL-separated. */
    private fun unreadable(ask: String): List<String> {
        val done = JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("guardianLock", JSONObject().put("op", "unreadable").put("ask", ask)).toString())).nextValue() as? JSONObject
        val key = done?.opt("answer")?.orNull() as? String ?: return emptyList()
        return if (key.isEmpty()) emptyList() else key.split('\u0000')
    }
}
