package eu.aregoland.app.day

import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.CARD_DAY
import eu.aregoland.app.core.CARD_HOUSE
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.people.NameFacts
import eu.aregoland.core.AppCore
import eu.aregoland.core.ChangeListener
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * What stands on each day of Alltag (card 5 5.1/5.2, native 4477ib), read
 * as the web's `CalendarScreen` reads it: the sources are gathered here, the
 * core decides every rule — which own appointment shows in Alltag (card 11
 * `round` `alltagShown`), which house posts are appointments and as what
 * (card 5 `frame` `housePosts`, `houseRecords`), a child's house filter
 * (card 2 `childCalendar`, `guardianMirror`) and what stands on which day
 * (card 5 `frame` `dayMap`). Nothing is written: a read model.
 *
 * [guardians] answers the guardian device ids for a purpose (the web's
 * `guardianDevicesFor`, native `GuardianRelay.deviceIds`). [unknownName] is
 * the label of a person nothing names (`menschen.unknownLabel`).
 */
class DayView(
    private val core: AppCore,
    private val unknownName: String,
    private val guardians: (String) -> List<String> = { emptyList() },
) {
    private val own = OwnFacts(core)
    private val names = NameFacts(core)

    /** The days of [rangeStart]..[rangeEnd] (YYYY-MM-DD) with their entries, in the order the core names them. */
    fun days(rangeStart: String, rangeEnd: String): Map<String, List<JSONObject>> {
        val sources = listOf(ownShown(), houseRecords(), invitations())
        val sent = JSONArray()
        for (list in sources) sent.put(JSONObject().put("expand", true).put("list", JSONArray(list)))
        val answer = core.askDay("frame", "dayMap", JSONObject().put("sources", sent).put("rangeStart", rangeStart).put("rangeEnd", rangeEnd)) as? JSONArray
            ?: return emptyMap()
        val out = LinkedHashMap<String, List<JSONObject>>()
        for (i in 0 until answer.length()) {
            val day = answer.optJSONArray(i) ?: continue
            val places = day.optJSONArray(1) ?: continue
            out[day.optString(0)] = (0 until places.length()).mapNotNull { n -> places.optJSONArray(n)?.let { at(sources, it) } }
        }
        return out
    }

    /** The own appointments (card 5 `events` `load`) that stand in Alltag. */
    internal fun ownShown(): List<JSONObject> {
        val events = core.askDay("events", "load") as? JSONArray ?: return emptyList()
        val groups = eventGroups()
        return (0 until events.length()).mapNotNull { events.optJSONObject(it) }.filter { shownInAlltag(it, groups) }
    }

    /**
     * `eventShownInAlltag`: the rule is card 11's; only the person's stage for
     * the group is looked up here (a group without a chosen stage reads
     * „mine", 5004). Not yet native: a moved group's new id (`currentGroupId`)
     * — the stage of the stored id is read.
     */
    private fun shownInAlltag(ev: JSONObject, groups: JSONObject?): Boolean {
        val gid = ev.member("groupId")
        val grouped = gid != null && gid != "" && gid != false && gid != 0
        val q = JSONObject().put("q", "alltagShown").put("grouped", grouped)
            .put("attending", ev.member("organizerAttending") != false)
            .put("viewOnly", ev.member("viewOnly") == true)
        if (grouped) {
            val stage = groups?.optJSONObject(gid.toString())?.opt("stage")
            q.put("stage", if (stage is String && stage in STAGES) stage else "mine")
        }
        return core.ask(CARD_CIRCLE, "round", q) == true
    }

    /** The stored task places' `eventGroups` (`aregoland_task_places`); unreadable reads as none. */
    private fun eventGroups(): JSONObject? =
        runCatching { JSONObject(core.local(TASK_PLACES) ?: return null).optJSONObject("eventGroups") }.getOrNull()

    /**
     * The received invitations as appointments (card 5 `invitations` `load`,
     * `toEvents`): the core builds them — the shield's „Geblockt" window,
     * series and spans — and asks back what it needs. „keep" is whether a
     * declined invitation's answer is still on its way from this device
     * (`readDeclinedAnswersOnTheirWay`): the native app sends no answer yet,
     * so no answer of this device is on its way and a declined one stays out,
     * as on a web device that sent none. „label" is the organizer's name
     * through the shared label (`resolvePeerLabel`).
     */
    internal fun invitations(): List<JSONObject> {
        val list = core.askDay("invitations", "load") as? JSONArray ?: return emptyList()
        val args = JSONObject().put("list", list)
        var answer = core.askDay("invitations", "toEvents", args)
        val need = (answer as? JSONObject)?.takeIf { it.length() == 1 }?.optJSONArray("need")
        if (need != null) {
            val ans = JSONArray()
            for (i in 0 until need.length()) {
                val n = need.optJSONObject(i)
                ans.put(
                    when (n?.optString("k")) {
                        "label" -> names.peerLabel(n.member("t") as? String ?: "", unknownName)
                        else -> false
                    },
                )
            }
            answer = core.askDay("invitations", "toEvents", args.put("ans", ans))
        }
        val events = answer as? JSONArray ?: return emptyList()
        return (0 until events.length()).mapNotNull { events.optJSONObject(it) }
    }

    /** The visible house layers' records: `loadSpaceEvents` → the child filter → `buildSpaceEvents`. */
    internal fun houseRecords(): List<JSONObject> {
        val raw = core.local(SPACES)
        val spaces = runCatching { JSONTokener(raw ?: "[]").nextValue() }.getOrNull() ?: return emptyList()
        val posts = core.askDay("frame", "housePosts", JSONObject().put("spaces", spaces)) as? JSONArray ?: JSONArray()
        val filter = spaceFilter(raw)
        val layers = runCatching { JSONArray(core.local(LAYERS) ?: "[]") }.getOrNull() ?: JSONArray()
        val records = core.askDay(
            "frame", "houseRecords",
            JSONObject().put("posts", filtered(posts, filter)).put("layers", filtered(layers, filter)),
        ) as? JSONArray ?: return emptyList()
        return (0 until records.length()).mapNotNull { records.optJSONObject(it) }
    }

    /**
     * `loadCalendarSpaceFilter`: none for an adult; for a child the guardian's
     * whitelist (card 2 `childCalendar` `visibleSpaces`) scoped to the houses a
     * guardian shares (card 2 `guardianMirror` `scopeFilter`).
     */
    private fun spaceFilter(rawSpaces: String?): JSONArray? {
        if (!own.childAccount()) return null
        val list = core.ask(CARD_ACCOUNT, "childCalendar", JSONObject().put("q", "visibleSpaces").put("selfDetermined", own.selfDetermined()))
        if (list !is JSONArray) return null
        val scope = JSONObject().put("q", "scopeSpaces")
        if (rawSpaces != null) scope.put("raw", rawSpaces)
        val spaces = (core.ask(CARD_ACCOUNT, "guardianMirror", scope) as? String)?.let(::JSONArray) ?: JSONArray()
        val q = JSONObject().put("q", "scopeFilter").put("list", list).put("spaces", spaces).put("guardians", JSONArray(guardians("scope")))
        return (core.ask(CARD_ACCOUNT, "guardianMirror", q) as? String)?.let { runCatching { JSONArray(it) }.getOrNull() }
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

    /** Calls [onChange] whenever a card the views read changed; returns the unsubscribe. */
    fun subscribe(onChange: () -> Unit): () -> Unit {
        val id = core.subscribe(object : ChangeListener {
            override fun changed(card: UByte) {
                // Nothing may leave a callback the core calls (4477ay).
                if (card in WATCHED) runCatching { onChange() }
            }
        })
        return { core.unsubscribe(id) }
    }

    companion object {
        private const val TASK_PLACES = "aregoland_task_places"
        private const val SPACES = "aregoland_spaces"
        private const val LAYERS = "aregoland_calendar_layers"
        private val STAGES = setOf("none", "mine", "all")
        private val WATCHED = setOf(CARD_APP, CARD_ACCOUNT, CARD_PEOPLE, CARD_DAY, CARD_HOUSE, CARD_CIRCLE)

        /**
         * A place the core named, `[source, index, piece, change]`: the record
         * itself, or its display copy for the piece (`displayCopy`,
         * `event-span.ts`) — an all-day piece moves the record to the piece's
         * day, any other takes the piece's start and duration.
         */
        internal fun at(sources: List<List<JSONObject>>, place: JSONArray): JSONObject? {
            val ev = sources.getOrNull(place.optInt(0))?.getOrNull(place.optInt(1)) ?: return null
            val seg = place.optJSONObject(2) ?: return ev
            val change = place.optJSONObject(3) ?: return ev
            val copy = JSONObject(ev.toString())
            copy.put("date", seg.opt("date"))
            if (!change.has("allDay")) {
                copy.put("startTime", change.opt("startTime"))
                change.optJSONObject("dur")?.let { dur -> dur.keys().forEach { k -> copy.put(k, dur.opt(k)) } }
            }
            copy.put("segment", seg)
            return copy
        }
    }
}
