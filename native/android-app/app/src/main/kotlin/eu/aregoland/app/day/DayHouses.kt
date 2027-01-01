package eu.aregoland.app.day

import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.settings.SettingLock
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** A house in „Haus-Termine im Alltag"; [color] = what its appointments show in, [own] = picked by the person, not the house's. */
data class HouseLayer(val id: String, val name: String, val color: String, val own: Boolean, val visible: Boolean)

/** The [names] of the houses a guardian keeps out of a child's calendar („" = unnamed); [lock] = who does. */
data class HiddenHouses(val names: List<String>, val lock: SettingLock.State)

data class HouseLayers(val layers: List<HouseLayer>, val hidden: HiddenHouses)

/**
 * The houses' appointments in Alltag (card 5 5.8, 4477ahi): which house is
 * shown, in which colour. Every house gets its layer, hidden at first; the
 * rule is the core's (part `sync` `layersKeep`), as are the switch
 * (`layerVisible`) and the colour (`layerColor`), which reach the own
 * devices. What a guardian hides (5.30) is only left out here, the child's
 * choice stays stored.
 *
 * Blocking (core store): off the main thread.
 */
class DayHouses internal constructor(private val core: AppCore, private val guardians: (String) -> List<String>) {
    private val own = OwnFacts(core)
    private val locks = SettingLock(core)

    /** The houses' text the layers were last kept against. */
    @Volatile
    private var kept: String? = null

    /** The visible layers' records: `loadSpaceEvents` → the child filter → `buildSpaceEvents`. */
    internal fun records(): List<JSONObject> {
        val raw = core.local(SPACES)
        val spaces = runCatching { JSONTokener(raw ?: "[]").nextValue() }.getOrNull() ?: return emptyList()
        // Once per state of the houses: a new name or colour of a house comes along.
        if (raw.orEmpty() != kept) keep(raw)
        val posts = core.askDay("frame", "housePosts", JSONObject().put("spaces", spaces)) as? JSONArray ?: JSONArray()
        val filter = filter(raw)
        val records = core.askDay(
            "frame", "houseRecords",
            JSONObject().put("posts", filtered(posts, filter)).put("layers", filtered(stored(), filter)),
        ) as? JSONArray ?: return emptyList()
        return (0 until records.length()).mapNotNull { records.optJSONObject(it) }
    }

    fun read(): HouseLayers {
        val raw = core.local(SPACES)
        keep(raw)
        val list = filtered(stored(), filter(raw))
        return HouseLayers(
            layers = (0 until list.length()).mapNotNull { list.optJSONObject(it) }.map { l ->
                val picked = l.member("colorOverride") as? String
                HouseLayer(
                    id = l.optString("spaceId"),
                    name = l.optString("spaceName"),
                    color = picked ?: l.optString("color"),
                    own = picked != null,
                    visible = l.member("visible") == true,
                )
            },
            hidden = hidden(raw),
        )
    }

    /** What a guardian keeps out of the calendar, nobody's for an adult. */
    fun hidden(): HiddenHouses = hidden(core.local(SPACES))

    /** Its appointments in or out of the calendar. */
    fun toggle(house: String) = act("layerVisible", JSONObject().put("spaceId", house))

    /** The colour its appointments show in; null = the house's own again. */
    fun color(house: String, color: String?) =
        act("layerColor", JSONObject().put("spaceId", house).apply { if (color != null) put("override", color) })

    /** One action of the core's part `sync`; the layer it changed is noted for the own devices. */
    private fun act(q: String, args: JSONObject) {
        val fx = (core.actDay("sync", q, args) as? JSONObject)?.optJSONArray("fx") ?: return
        for (i in 0 until fx.length()) {
            val e = fx.optJSONObject(i)?.takeIf { it.optString("e") == "upsert" } ?: continue
            val rec = e.optJSONObject("rec") ?: continue
            core.noteChanged(e.optString("pot"), rec.optString("spaceId"), rec.optString("updatedAt"))
        }
    }

    /** Nothing a press asked for: refused, it is tried at the next reading. */
    private fun keep(raw: String?) {
        if (runCatching { core.actDay("sync", "layersKeep") }.isSuccess) kept = raw.orEmpty()
    }

    private fun stored(): JSONArray = runCatching { JSONArray(core.local(LAYERS) ?: "[]") }.getOrNull() ?: JSONArray()

    /**
     * `loadCalendarSpaceFilter`: none for an adult; for a child the guardian's
     * whitelist ([allowed]) scoped to the houses a guardian shares (card 2
     * `guardianMirror` `scopeFilter`).
     */
    private fun filter(raw: String?): JSONArray? {
        val q = scoped("scopeFilter", allowed() ?: return null, raw)
        return (core.ask(CARD_ACCOUNT, "guardianMirror", q) as? String)?.let { runCatching { JSONArray(it) }.getOrNull() }
    }

    private fun hidden(raw: String?): HiddenHouses {
        if (!own.childAccount()) return HiddenHouses(emptyList(), SettingLock.State.OPEN)
        val names = hiddenNames(raw)
        return HiddenHouses(names, locks.of("visible_spaces", names.size))
    }

    /** `loadHiddenGuardianSpaces`: the houses really kept out. */
    private fun hiddenNames(raw: String?): List<String> {
        val list = core.ask(CARD_ACCOUNT, "guardianMirror", scoped("hidden", allowed() ?: return emptyList(), raw)) as? JSONArray ?: return emptyList()
        return (0 until list.length()).mapNotNull { list.optJSONObject(it) }.map { it.member("name") as? String ?: "" }
    }

    /** The guardian's whitelist (card 2 `childCalendar` `visibleSpaces`); null = none holds. */
    private fun allowed(): JSONArray? {
        if (!own.childAccount()) return null
        return core.ask(CARD_ACCOUNT, "childCalendar", JSONObject().put("q", "visibleSpaces").put("selfDetermined", own.selfDetermined())) as? JSONArray
    }

    private fun scoped(q: String, list: JSONArray, raw: String?): JSONObject {
        val scope = JSONObject().put("q", "scopeSpaces")
        if (raw != null) scope.put("raw", raw)
        val spaces = (core.ask(CARD_ACCOUNT, "guardianMirror", scope) as? String)?.let(::JSONArray) ?: JSONArray()
        return JSONObject().put("q", q).put("list", list).put("spaces", spaces).put("guardians", JSONArray(guardians("scope")))
    }

    /** `filterBySpaceFilter`: the items card 2 keeps (`childCalendar` `spaceFilter`); no filter keeps all. */
    private fun filtered(items: JSONArray, filter: JSONArray?): JSONArray {
        if (filter == null) return items
        val ids = JSONArray()
        for (i in 0 until items.length()) ids.put(items.optJSONObject(i)?.opt("spaceId") ?: JSONObject.NULL)
        val keep = core.ask(CARD_ACCOUNT, "childCalendar", JSONObject().put("q", "spaceFilter").put("spaceIds", ids).put("filter", filter)) as? JSONArray
            ?: return JSONArray()
        val out = JSONArray()
        for (i in 0 until keep.length()) items.opt(keep.optInt(i))?.let { out.put(it) }
        return out
    }

    internal companion object {
        const val SPACES = "aregoland_spaces"
        const val LAYERS = "aregoland_calendar_layers"
    }
}
