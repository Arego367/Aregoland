package eu.aregoland.app.people

import android.content.Context
import eu.aregoland.app.R
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.CARD_HOUSE
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.CalendarSend
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.HouseholdSend
import eu.aregoland.app.help.ReportKeep
import eu.aregoland.app.house.HouseShut
import eu.aregoland.app.house.askHouse
import eu.aregoland.app.house.houseSurface
import eu.aregoland.app.house.houseText
import eu.aregoland.app.house.housesShut
import eu.aregoland.app.house.unseenChannels
import eu.aregoland.app.live.FileOutbox
import eu.aregoland.core.AppCore
import eu.aregoland.core.ChangeListener
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.text.Collator
import java.text.Normalizer
import java.util.Locale

/**
 * The Menschen list (card 4 4.1/4.2) as the native app reads it (cover
 * 4477r) — the web's `loadMenschenEntries` (menschen.ts): gather what the list
 * is built from, let card 4 part `list` (`build`) build it while answering
 * what it asks back, then the preview guard, the child lock and the order —
 * each of them the core's question. Nothing is decided in Kotlin.
 *
 * Gathered as the web gathers ([gather]): the call log (card 0 `calllog`
 * `valid` over the stored list) and each caller's seen mark (`seenAt`), the
 * shared profiles and deleted accounts (the stores as the web reads them),
 * the linked children (card 4 `family`), the open shares (card 4 `consent`),
 * my account's devices and this device (card 2 `roster`), the texts, the
 * person index's inputs (card 2 `rosters` `all`; card 6 `roles`
 * `provenKinshipPairs`).
 *
 * The houses floating in the list (`rooms`, cover 6254) are the web's
 * `loadFloatingRoomEntries` ([rooms]): card 4 `houseRows` `rows` over the
 * stored houses and their chats.
 *
 * Not gathered, and why:
 *  * the server's family groups (`verbund`) and the attested lists
 *    (`attestedIds`): the web holds both only in memory from server answers
 *    this session; none came here, so nothing folds on them — the safe side
 *    (1650: a claimed device never folds).
 */
class PeopleList(
    private val core: AppCore,
    private val texts: Texts,
    private val bans: ContactBans? = null,
    private val pairing: PairingSend? = null,
    private val reports: ReportSend? = null,
    private val keep: ReportKeep? = null,
    /** The line's text send (`LineOutbox.sendText`, 4477cf); null where no line stands. */
    private val sendText: ((String, String, String, Long) -> JSONObject?)? = null,
    /** The line's send states (`LineOutbox.chatSigns`, 4477fy); null where no line stands. */
    private val chatSigns: ((String, Map<String, Long>) -> JSONObject?)? = null,
    /** The line's door of files (`FileOutbox.send`, 7428), and who tells the person of a file that could not be read. */
    private val sendFile: ((String, FileOutbox.Outgoing) -> JSONObject?)? = null,
    private val fileUnread: () -> Unit = {},
    /** The calendar's sends, for the answer to a waiting invitation (4477pi); null where no line stands. */
    private val calendarSend: CalendarSend? = null,
    /** The shopping list's send, for the answer to a waiting household list (7077); null where no line stands. */
    private val householdSend: HouseholdSend? = null,
) {

    /** The words the list is built with (the language files). */
    data class Texts(
        val unknown: String,
        val deletedAccount: String,
        val contactRequestPreview: String,
        val pendingSharePreview: String,
        val sharePreview: (String) -> String,
        val image: String,
        val voice: String,
        val file: String,
    ) {
        companion object {
            fun of(context: Context) = Texts(
                unknown = context.getString(R.string.menschen__unknownLabel),
                deletedAccount = context.getString(R.string.menschen__deletedAccount),
                contactRequestPreview = context.getString(R.string.menschen__contactRequestPreview),
                pendingSharePreview = context.getString(R.string.menschen__pendingSharePreview),
                sharePreview = { name -> context.getString(R.string.menschen__contactSharePreview, name) },
                image = context.getString(R.string.chat__messageText__image),
                voice = context.getString(R.string.chat__messageText__voice),
                file = context.getString(R.string.chat__file__fallbackName),
            )
        }
    }

    private val names = NameFacts(core)
    private val own = OwnFacts(core)
    private val paint = DayPaint(core)

    /**
     * `searchMenschen(query, visibleEntries)` (card 4 4.5, cover 4477al): card 4
     * `search` `run` over the rows the open tab shows. Handed in as the web
     * hands it: the rows (`{id, kind, name}`), the person index's inputs,
     * which chats and calls belong to a hidden identity (card 2), the call log
     * as card 0 validates it and each call's date and time as printed
     * ([callWhen]). The core reads the chats, histories and houses itself.
     */
    fun search(query: String, visible: List<JSONObject>, callWhen: (Long) -> String): SearchHits {
        val chats = JSONArray(people("chats", JSONObject().put("q", "list")) as String)
        val hiddenChats = JSONArray()
        val throwChats = JSONArray()
        for (i in 0 until chats.length()) {
            // `isHiddenConversation(null)` threw on the web; such a row is named apart.
            val c = chats.opt(i) as? JSONObject
            if (c == null) throwChats.put(i) else if (hiddenRow(c)) hiddenChats.put(i)
        }
        val calls = callLog()
        val hiddenCalls = JSONArray()
        val whens = JSONArray()
        for (i in 0 until calls.length()) {
            val c = calls.optJSONObject(i)
            hiddenCalls.put(hiddenRow(JSONObject().put("id", c?.opt("contactId") ?: JSONObject.NULL)))
            whens.put(callWhen(c?.optLong("timestamp") ?: 0L))
        }
        val entries = JSONArray()
        visible.forEach { e -> entries.put(JSONObject().put("id", e.opt("id")).put("kind", e.opt("kind")).put("name", e.opt("name"))) }
        val p = persons()
        val q = JSONObject().put("q", "run")
            .put("query", JSONObject.quote(query))
            .put("entries", entries.toString())
            .put("rosters", p.getJSONArray("rosters").toString())
            .put("verbund", p.getJSONArray("verbund").toString())
            .put("pairs", p.getJSONArray("pairs").toString())
            .put("hiddenChats", hiddenChats)
            .put("throwChats", throwChats)
            .put("calls", calls.toString())
            .put("hiddenCalls", hiddenCalls)
            .put("when", whens)
        val r = people("search", q) as JSONObject
        fun picked(key: String, from: (Int) -> JSONObject): List<JSONObject> {
            val at = r.getJSONArray(key)
            return (0 until at.length()).map { from(at.getInt(it)) }
        }
        val messages = JSONArray(r.getString("messages"))
        val rooms = picked("rooms") { visible[it] }
        return SearchHits(
            people = picked("people") { visible[it] },
            rooms = rooms,
            messages = (0 until messages.length()).map { messages.getJSONObject(it) },
            calls = picked("calls") { calls.getJSONObject(it) },
            houses = rooms.mapNotNull { e -> houseLook(e)?.let { e.optString("id") to it } }.toMap(),
        )
    }

    /**
     * `isCrisisQuery` (card 4 4.5, crisis words): the text made into the
     * comparison form here — the platform's text service, as on the web
     * ([crisisForm]) — and card 4 `crisis` `hit` decides.
     */
    fun crisis(query: String): Boolean =
        people("crisis", JSONObject().put("q", "hit").put("text", if (query.isEmpty()) "null" else JSONObject.quote(crisisForm(query)))) == true

    /** `loadMenschenEntries`: the rows a person sees, in the order shown. */
    fun entries(): List<JSONObject> {
        // 7091: a request of a person who is a contact by now goes before the list is drawn.
        runCatching { RequestKin.settle(core, names) }
        return sorted(childLock(built()))
    }

    /**
     * The open tab (card 4 4.3, cover 4477aj): card 4 `menschen` `tabs` and
     * `active`, the stored id's tab, else the first, else „Aktivität" — the
     * screen's `activeTab`. The list only reads it; choosing a tab is the
     * settings page's (no tab bar on the list).
     */
    fun activeTab(): JSONObject {
        val tabs = JSONArray(people("menschen", JSONObject().put("q", "tabs")) as String)
        val active = people("menschen", JSONObject().put("q", "active")) as? String
        val all = (0 until tabs.length()).mapNotNull { tabs.optJSONObject(it) }
        return all.firstOrNull { it.optString("id") == active } ?: all.firstOrNull() ?: JSONObject()
            .put("id", DEFAULT_TAB).put("label", "").put("isDefault", true)
            .put("filter", JSONObject().put("kinds", JSONArray()).put("categories", JSONArray()).put("roomIds", JSONArray()))
            .put("sortMode", "activity")
    }

    /** What the open tab shows, in its order: `visibleEntries` sorted by the tab's mode (4.4, cover 4477ak). */
    fun shown(entries: List<JSONObject>, tab: JSONObject): List<JSONObject> =
        sorted(visible(entries, tab), tab.optString("sortMode").ifEmpty { "activity" })

    /**
     * The rows the open tab shows (`entryMatchesFilter`, card 4 `menschen`
     * `match`): a row waiting for my answer shows in every tab — the core's
     * rule. A tab's house ids count only while the house is stored (card 6
     * `store` `spaces`). An own tab with a person sorted into it shows just
     * those persons ([rowFilter], 6084).
     */
    fun visible(entries: List<JSONObject>, tab: JSONObject): List<JSONObject> {
        val filter = rowFilter(tab, entries) ?: return entries
        val live = JSONArray()
        val spaces = (core.ask(CARD_HOUSE, "store", JSONObject().put("q", "spaces")).orNull() as? String)
            ?.let { JSONTokener(it).nextValue() as? JSONArray } ?: JSONArray()
        for (i in 0 until spaces.length()) spaces.optJSONObject(i)?.optString("id")?.ifEmpty { null }?.let(live::put)
        return entries.filter { e ->
            people(
                "menschen",
                JSONObject().put("q", "match").put("entry", e.toString()).put("filter", filter.toString()).put("live", live.toString()),
            ) == true
        }
    }

    /**
     * `tabRowFilter` (6084, 4477bg): an own tab (not a standard one, not
     * „Aktivität") with at least one person sorted into it filters by that
     * sorting — persons in the tab only; else the tab's own filter.
     */
    internal fun rowFilter(tab: JSONObject, entries: List<JSONObject>): JSONObject? {
        val own = tab.optJSONObject("filter")
        if (tab.optBoolean("isDefault") || tab.optString("id") == DEFAULT_TAB) return own
        val id = tab.optString("id")
        val sortedIn = entries.any { e ->
            e.optString("kind") == "person" && e.optJSONArray("categories")?.let { c -> (0 until c.length()).any { c.optString(it) == id } } == true
        }
        if (!sortedIn) return own
        return JSONObject().put("kinds", JSONArray().put("person")).put("categories", JSONArray().put(id)).put("roomIds", JSONArray())
    }

    /** My contacts' device ids — the screen's unknown marker (1146b). */
    fun contactIds(): Set<String> = names.contacts().mapNotNull { it.optString("deviceId").ifEmpty { null } }.toSet()

    /** The name the row of [id] carries, also where it has none here (4477vq). */
    fun nameOf(id: String): String = rowName(id)

    /** The contact detail over the same core (4.23, 4477t). */
    fun detail(): ContactDetail = ContactDetail(core, bans, pairing, reports, keep)

    /** A 1:1 chat over the same core (4.41, 4477ce), sending over the line (4.42, 4477cf). */
    fun chat(): ChatView = ChatView(core, { me() }, sendText, chatSigns, sendFile, texts.image, fileUnread)

    /** The answer to a contact request over the same core (4.28, 4477ar). */
    fun requestAnswer(): RequestAnswer = RequestAnswer(core, bans, pairing)

    /** The answer to a recommendation (4.29, 7109); null where no line stands. */
    fun shareAnswer(): ShareAnswer? = pairing?.let { ShareAnswer(core, it.requests) }

    /** The answer to what a person shared with me (4.81, 4477pi); null where no line stands. */
    fun shareConsent(): ShareConsent? {
        return ShareConsent(core, calendarSend ?: return null, householdSend ?: return null)
    }

    /** Calls [onChange] whenever a card the list reads changed; returns the unsubscribe. */
    fun subscribe(onChange: () -> Unit): () -> Unit {
        val id = core.subscribe(listenerFor(onChange))
        return { core.unsubscribe(id) }
    }

    /** The listener [subscribe] hands to the core (its own function for the JVM tests, see DashboardTiles). */
    internal fun listenerFor(onChange: () -> Unit): ChangeListener = object : ChangeListener {
        override fun changed(card: UByte) {
            // Nothing may leave a callback the core calls: a Throwable crossing back into Rust aborts the process (4477ay).
            if (card in WATCHED) runCatching { onChange() }
        }
    }

    /** `buildMenschenEntries`: the list, a control text never a preview (539a). */
    internal fun built(): List<JSONObject> {
        val entries = build(gather())
        val types = JSONArray()
        val control = JSONArray()
        for (e in entries) {
            val activity = e.optJSONObject("lastActivity")
            types.put(activity?.opt("type") ?: JSONObject.NULL)
            control.put(looksInternal(activity?.opt("preview")))
        }
        val clear = people("listOrder", JSONObject().put("q", "guard").put("types", types).put("control", control)) as JSONArray
        for (i in 0 until clear.length()) entries[clear.getInt(i)].optJSONObject("lastActivity")?.remove("preview")
        return entries
    }

    /** `gatherMenschen`. */
    internal fun gather(): JSONObject {
        val calls = callLog()
        val seen = JSONObject()
        for (i in 0 until calls.length()) {
            val id = calls.optJSONObject(i)?.opt("contactId")?.toString() ?: continue
            seen.put(id, calllog("seenAt", JSONObject().put("raw", core.local(CALLS_SEEN) ?: JSONObject.NULL).put("contactId", id)))
        }
        val ownDevices = JSONArray()
        val roster = JSONArray(core.ask(CARD_ACCOUNT, "roster", JSONObject().put("q", "list")) as String)
        for (i in 0 until roster.length()) ownDevices.put(roster.optJSONObject(i)?.opt("deviceId") ?: JSONObject.NULL)
        me()?.let(ownDevices::put)
        return JSONObject()
            .put("calls", calls)
            .put("seen", seen)
            .put("shared", stored(NameFacts.SHARED_PROFILES) ?: JSONObject())
            .put("deleted", stored(DELETED_ACCOUNTS) ?: JSONArray())
            .put("children", JSONArray(people("family", JSONObject().put("q", "children")) as String))
            .put("pending", JSONArray(people("consent", JSONObject().put("q", "list")) as String))
            .put("own", ownDevices)
            .put("rooms", rooms())
            .put(
                "texts",
                JSONObject()
                    .put("deletedAccount", texts.deletedAccount)
                    .put("contactRequestPreview", texts.contactRequestPreview)
                    .put("pendingSharePreview", texts.pendingSharePreview),
            )
            .put("persons", persons())
    }

    /**
     * `loadFloatingRoomEntries`: which houses get a row, their unread count and
     * the newest message are the core's; per stored house it is handed what
     * other cards answer — the age-level verdict (2943ae), the unseen channels
     * (873u), the text colour — and the words of a picture, voice or file.
     */
    private fun rooms(): JSONArray {
        val spaces = core.local(SPACES) ?: return JSONArray()
        val houses = runCatching { JSONTokener(spaces).nextValue() }.getOrNull() as? JSONArray ?: return JSONArray()
        if (houses.length() == 0) return JSONArray()
        val myId = houseText(me())
        // `ownFskLevel`: null while this device knows no level.
        val level = houseText(if ((own.fsk("load").orNull() as? JSONObject)?.opt("level") is Number) own.level() else null)
        val fails = JSONArray()
        val unseen = JSONArray()
        val textColor = JSONArray()
        // 5530ip: nothing new comes from a house whose server refuses me.
        val refused = core.housesShut().filterValues { it is HouseShut.Refused }.keys
        for (i in 0 until houses.length()) {
            val h = houses.optJSONObject(i)?.takeIf { it.opt("id") is String }
            fails.put(h?.let { core.askHouse("roles", "storedSpaceFailsOwnFsk", JSONObject().put("space", it.toString()).put("myDeviceId", myId).put("ownLevel", level)) } ?: JSONObject.NULL)
            unseen.put(h?.takeUnless { it.getString("id") in refused }?.let(core::unseenChannels) ?: JSONObject.NULL)
            // The core answers the lettering as JSON text.
            textColor.put(h?.let { (core.ask(CARD_HOUSE, "look", JSONObject().put("q", "textColor").put("id", it.getString("id"))).orNull() as? String)?.let { text -> JSONTokener(text).nextValue() } } ?: JSONObject.NULL)
        }
        val q = JSONObject().put("q", "rows").put("spaces", spaces).put("chats", core.local(SPACE_CHATS) ?: JSONObject.NULL)
            .put("fails", fails).put("unseen", unseen).put("textColor", textColor)
            .put("words", JSONObject().put("image", texts.image).put("voice", texts.voice).put("file", texts.file))
        return JSONArray(people("houseRows", q) as String)
    }

    /** What a house row shows beyond its entry (the web's `avatarSurfaceFor` and `roomMuted`); null for a person. */
    fun houseLook(e: JSONObject): HouseLook? {
        val id = e.optString("roomId").ifEmpty { null } ?: return null
        val color = e.opt("roomColor").orNull()?.takeUnless { it == "" }
        val settings = JSONObject(people("menschen", JSONObject().put("q", "room").put("id", id)) as String)
        return HouseLook(
            surface = color?.let { paint.houseSurface(it, e.opt("roomTextColor").orNull()) },
            muted = settings.optString("notifications") == "muted",
        )
    }

    /** `buildMenschenFrom`: card 4 `list` `build`, asked again with what it needs. */
    internal fun build(g: JSONObject): List<JSONObject> {
        val named = JSONArray()
        val requests = JSONArray()
        val previews = JSONArray()
        var hidden: JSONArray? = null
        repeat(MAX_ROUNDS) {
            val q = JSONObject().put("q", "build").put("g", g.toString()).put("me", me() ?: JSONObject.NULL)
                .put("names", named.toString()).put("requests", requests.toString()).put("previews", previews.toString())
            hidden?.let { q.put("hidden", it.toString()) }
            val r = people("list", q)
            if (r is String) return rows(r)
            val need = (r as JSONObject).getJSONObject("need")
            need.getJSONArray("names").forEachText { id -> named.put(JSONArray().put(id).put(rowName(id))) }
            need.getJSONArray("requests").forEachText { req ->
                val o = JSONObject(req)
                val shown = names.requestName(o.getString("deviceId"), o.opt("displayName") as? String, texts.unknown, o.opt("alId") as? String)
                requests.put(JSONArray().put(req).put(shown))
            }
            // 6328: the recommender named with the label the recommendation's dialog uses.
            need.getJSONArray("previews").forEachText { from ->
                val o = JSONObject(from)
                val shown = names.peerLabel(o.getString("deviceId"), texts.unknown, o.opt("displayName") as? String)
                previews.put(JSONArray().put(from).put(texts.sharePreview(shown)))
            }
            val asked = need.getJSONArray("hidden")
            if (asked.length() > 0) hidden = JSONArray().also { out -> asked.forEachText { id -> if (hiddenRow(id)) out.put(id) } }
        }
        throw IllegalStateException("menschen list: the core kept asking")
    }

    /** `menschenRowName` (445, 4938n): card 4 `listOrder` `rowName`. */
    private fun rowName(id: String): String = people(
        "listOrder",
        JSONObject().put("q", "rowName").put("named", names.sender(id, texts.unknown)).put("unknown", texts.unknown)
            .put("peer", names.peerLabel(id, texts.unknown)),
    ) as String

    /** `filterEntriesForChildLock`: card 2 `guardianLock` `limit` `locked`, then `lockKeep`. */
    internal fun childLock(entries: List<JSONObject>): List<JSONObject> {
        val locked = own.childLocked()
        val rows = JSONArray()
        for (e in entries) rows.put(JSONObject().put("id", e.opt("id")).put("kind", e.opt("kind")))
        val keep = core.ask(CARD_ACCOUNT, "guardianLock", JSONObject().put("q", "lockKeep").put("locked", locked).put("entries", rows)).orNull()
            as? JSONArray ?: return entries
        return (0 until keep.length()).map { entries[keep.getInt(it)] }
    }

    /**
     * `sortByMode(entries, mode)`: card 4 `listOrder` `sort` — `activity`
     * (the list's own order, 4.1), `calls`, `az`, `za` (4.4). The rank of
     * each name is the platform's collation, as the web's `localeCompare` is
     * (equal names one rank).
     */
    fun sorted(entries: List<JSONObject>, mode: String = "activity"): List<JSONObject> {
        val collator = Collator.getInstance(Locale.getDefault())
        val name = { i: Int -> entries[i].optString("name") }
        val byName = entries.indices.sortedWith { a, b -> collator.compare(name(a), name(b)) }
        val rank = IntArray(entries.size)
        byName.forEachIndexed { n, at ->
            rank[at] = if (n > 0 && collator.compare(name(byName[n - 1]), name(at)) == 0) rank[byName[n - 1]] else n
        }
        val rows = JSONArray()
        entries.forEachIndexed { i, e ->
            val activity = e.optJSONObject("lastActivity")
            rows.put(
                JSONArray().put(e.opt("missedCallCount") ?: JSONObject.NULL).put(e.opt("unreadCount") ?: JSONObject.NULL)
                    .put(activity?.opt("timestamp") ?: JSONObject.NULL).put(e.opt("lastCallAt") ?: JSONObject.NULL).put(rank[i]),
            )
        }
        val order = people("listOrder", JSONObject().put("q", "sort").put("mode", mode).put("rows", rows)) as? JSONArray
            ?: throw IllegalStateException("menschen list: no order for $mode")
        return (0 until order.length()).map { entries[order.getInt(it)] }
    }

    // ---- the other cards' answers ----

    /** `loadCallLog`: the stored list as `readLocalList` reads it, the entries the core counts. */
    private fun callLog(): JSONArray {
        val raw = core.local(CALL_LOG)
        val list = (raw?.let { runCatching { JSONTokener(it).nextValue() }.getOrNull() } as? JSONArray) ?: JSONArray()
        val valid = calllog("valid", JSONObject().put("raw", raw ?: JSONObject.NULL)) as JSONArray
        return JSONArray().also { out -> for (i in 0 until valid.length()) out.put(list.opt(valid.getInt(i)) ?: JSONObject.NULL) }
    }

    /** `gatherPersonInputs`: [personInputs]. */
    private fun persons(): JSONObject = core.personInputs()

    /**
     * `isHiddenConversation({id})`: card 2 `identityPlaces` `hiddenRow`. The
     * identities and their bindings are the stored lists through card 2
     * `identityRegistry`; the native app runs its main identity (4476) and holds
     * no further identity's keys, so `active` is null and `keys` is empty — as
     * [NameFacts] answers `further`.
     */
    private fun hiddenRow(id: String): Boolean = hiddenRow(JSONObject().put("id", id))

    private fun hiddenRow(row: JSONObject): Boolean {
        val here = JSONObject()
            .put("active", JSONObject.NULL)
            .put("identities", JSONArray(registry("list", IDENTITIES)))
            .put("bindings", JSONArray(registry("bindings", IDENTITY_BINDINGS)))
            .put("keys", JSONArray())
        val q = JSONObject().put("q", "hiddenRow").put("here", here.toString()).put("groups", groupMembers())
            .put("row", row.toString())
        return core.ask(CARD_ACCOUNT, "identityPlaces", q) == true
    }

    private fun registry(q: String, key: String): String =
        core.ask(CARD_ACCOUNT, "identityRegistry", JSONObject().put("q", q).put("list", storedList(key).toString())) as String

    /** `groupMemberLists`: per stored group the members' device ids (a broken store: none). */
    private fun groupMembers(): JSONArray {
        val out = JSONArray()
        val all = stored(GROUP_MEMBERS) as? JSONObject ?: return out
        for (groupId in all.keys()) {
            val list = all.opt(groupId) as? JSONArray ?: continue
            val ids = JSONArray()
            for (i in 0 until list.length()) {
                val d = (list.opt(i) as? JSONObject)?.opt("deviceId") as? String
                if (!d.isNullOrEmpty()) ids.put(d)
            }
            out.put(JSONArray().put(groupId).put(ids))
        }
        return out
    }

    /** `looksLikeInternalControlText`: card 0 `wire` `looksInternal`. */
    private fun looksInternal(preview: Any?): Boolean {
        val a = JSONObject()
        if (preview != null) a.put("raw", preview)
        return core.ask(CARD_APP, "wire", JSONObject().put("q", "looksInternal").put("a", a.toString())) == true
    }

    /** `houseRoles(op, {})`: card 6 `roles`; this read asks for no rule, so a need is an error. */
    private fun houseRoles(op: String): Any? = core.houseRoles(op)

    private fun calllog(q: String, a: JSONObject): Any? = core.ask(CARD_APP, "calllog", JSONObject().put("q", q).put("a", a.toString())).orNull()

    private fun people(part: String, q: JSONObject): Any? = core.ask(CARD_PEOPLE, part, q).orNull()

    /** `loadIdentity()?.deviceId`. */
    private fun me(): String? = core.myDeviceId()

    /** A store read as the web's `JSON.parse(… ?? fallback)` in a try: missing or broken is null. */
    private fun stored(key: String): Any? = core.local(key)?.let { runCatching { JSONTokener(it).nextValue().orNull() }.getOrNull() }

    /** `readLocalList`: a stored list, anything else an empty one. */
    private fun storedList(key: String): JSONArray = stored(key) as? JSONArray ?: JSONArray()

    companion object {
        private const val MAX_ROUNDS = 6
        const val DEFAULT_TAB = "default-activity"

        /** The cards the list reads: app (call log, stores), account, people, house, circle. */
        private val WATCHED = setOf(CARD_APP, CARD_ACCOUNT, CARD_PEOPLE, CARD_HOUSE, CARD_CIRCLE)
        private const val SPACES = "aregoland_spaces"
        private const val SPACE_CHATS = "aregoland_space_chats"
        const val CALL_LOG = "aregoland_call_log"
        const val CALLS_SEEN = "aregoland_calls_seen"
        const val DELETED_ACCOUNTS = "aregoland_deleted_account_contacts"
        const val IDENTITIES = "aregoland_identities"
        const val IDENTITY_BINDINGS = "aregoland_identity_bindings"
        const val GROUP_MEMBERS = "aregoland_group_members"

        /**
         * `foldForMatch(normalizeCrisisQuery(raw))` (crisis-help.ts): NFC, lower
         * case, umlauts written out, everything but letters, marks and digits
         * one space, then the accents and a few letters folded.
         */
        fun crisisForm(raw: String): String {
            val normalized = Normalizer.normalize(raw, Normalizer.Form.NFC)
                .lowercase(Locale.ROOT)
                .replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
                .replace(NOT_WORD, " ")
                .trim()
            return Normalizer.normalize(Normalizer.normalize(normalized, Normalizer.Form.NFD).replace(ACCENTS, ""), Normalizer.Form.NFC)
                .replace("ł", "l").replace("ø", "o").replace("æ", "ae").replace("ħ", "h").replace("đ", "d")
                .replace("ґ", "г").replace("і", "и").replace("є", "е").replace("ς", "σ")
        }

        private val NOT_WORD = Regex("[^\\p{L}\\p{M}\\p{N}]+")
        private val ACCENTS = Regex("[\\u0300-\\u036f]")

        private fun rows(text: String): List<JSONObject> {
            val list = JSONArray(text)
            return (0 until list.length()).map { list.getJSONObject(it) }
        }

        private inline fun JSONArray.forEachText(f: (String) -> Unit) {
            for (i in 0 until length()) f(getString(i))
        }
    }
}

/** `gatherPersonInputs`: the contact device lists, no server family groups, the proven kinship pairs. */
internal fun AppCore.personInputs(): JSONObject {
    val all = JSONArray(ask(CARD_ACCOUNT, "rosters", JSONObject().put("q", "all")) as String)
    val rosters = JSONArray()
    for (i in 0 until all.length()) {
        val r = all.optJSONObject(i) ?: continue
        rosters.put(JSONObject().put("knownDeviceId", r.opt("knownDeviceId")).put("devices", r.opt("devices")).put("attestedIds", JSONArray()))
    }
    return JSONObject().put("rosters", rosters).put("verbund", JSONArray()).put("pairs", houseRoles("provenKinshipPairs") ?: JSONArray())
}

/** The house card's roles question (`houseRoles`); a question that needs more answers throws. */
internal fun AppCore.houseRoles(op: String): Any? {
    val answer = ask(
        CARD_HOUSE, "roles",
        JSONObject().put("q", op).put("clock", System.currentTimeMillis().toString()).put("answers", JSONObject()),
    ).orNull()
    if (answer is JSONObject && answer.has("need")) throw IllegalStateException("house roles: $op needs ${answer.get("need")}")
    return (answer as? String)?.let { JSONTokener(it).nextValue().orNull() }
}

/** My own device id (card 2 `identity` `load`), null before the first run made one. */
internal fun AppCore.myDeviceId(): String? {
    val text = JSONTokener(act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue() as? String
    return text?.let(::JSONObject)?.optString("deviceId")?.ifEmpty { null }
}
