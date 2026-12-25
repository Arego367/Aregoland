package eu.aregoland.app.day

import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/*
 * What the card „Listen" of the view „Tag" shows (card 5 5.37, 5.50, cover
 * 4477rl) — the web's `ListsSection` with a nested `ContainerBubble` per list.
 * Which entries a list has, in which order, their sub-entries, whose state a
 * row shows and what is held back is card 5 `tasks` in the core (`lists`,
 * `listRows`, `waitingOn`); here stand only the names. An entry is ticked,
 * counted and put off as any task ([DayTasks.tick], 4477qy). What the page
 * „Neue Liste" / „Liste bearbeiten" and „+ Eintrag" write (4477ra): [save],
 * [remove], [addEntry].
 */

/** How far a member is with a shared entry. */
enum class MemberState { OPEN, DONE, SNOOZED }

/** A member of a list or of a shared entry; [mine] = this person. */
data class ListMember(val name: String, val mine: Boolean, val state: MemberState)

/** Why the person cannot tick an entry: only to look at, or set for others. */
enum class NoTick { VIEW_ONLY, ONLY_SET }

/** One entry of a list; [until] = the day it is put off to, [count] = the taps of a counted habit, 0 = none. */
data class ListEntry(
    val id: String,
    val title: String,
    val done: Boolean,
    val until: String?,
    val noTick: NoTick?,
    val series: Boolean,
    val reminder: Boolean,
    val color: String?,
    val block: TaskBlock?,
    val count: Int,
    val pending: Boolean,
    val isNew: Boolean,
    val members: List<ListMember>,
    /** Who invited, when it was somebody else on the entry. */
    val invitedBy: String?,
    /** The box ticks and the entry can be put off. */
    val acts: Boolean,
    /** A tap opens its page. */
    val opens: Boolean,
    val withdrawn: Withdrawn?,
    /** Of my own shared entry: how far what was sent for it is; null = nothing was. */
    val sending: TaskSending?,
    /** The reports the person has to check as its creator. */
    val reports: List<ReportedDone>,
    val subs: List<ListEntry>,
)

/** A list: [open] of [total] count what no trigger holds back. */
data class DayList(
    val id: String,
    val title: String,
    val open: Int,
    val total: Int,
    val members: List<ListMember>,
    val invitedBy: String?,
    val entries: List<ListEntry>,
    val blocked: List<BlockedTask>,
    /** The pencil stands: its page opens, somebody else's to look at. */
    val opens: Boolean,
    /** „+ Eintrag" stands: not on a list only looked at. */
    val adds: Boolean,
    val withdrawn: Withdrawn?,
    /** The same of my own shared list. */
    val sending: TaskSending?,
    /** The small chat at its foot; null with nobody else on it (4477vq). */
    val chat: ListChat?,
)

/**
 * What the list page opens with: [people] = who else is in it, by id, with the
 * name shown; [withMe] = I take part (5.66); [locked] = somebody else's
 * content (163b), [viewOnly] = only to look at. [group] = the Kreis group it
 * was made in, [viewers] = who else of it sees the list.
 */
data class ListEditing(val title: String, val people: Map<String, String>, val withMe: Boolean, val locked: Boolean, val viewOnly: Boolean, val group: String?, val viewers: List<String>)

class DayLists internal constructor(private val core: AppCore, private val day: DayView, private val tasks: DayTasks) {
    /** Every list with its entries on [date], in the order of the store. */
    fun lists(date: String, today: String = DayView.today(), now: String = DayTasks.localNow(), from: String? = null): List<DayList> {
        val me = core.myDeviceId()
        val own = tasks.ownIds(me)
        val blocks = lazy { day.timeBlocks() }
        val events = lazy { core.askDay("events", "load") as? JSONArray ?: JSONArray() }
        val stored = tasks.records(tasks.ask("lists", JSONObject()) as? JSONArray)
        val rows = stored.map { list ->
            val q = JSONObject().put("listId", list.optString("id")).put("day", date).put("today", today).put("localToday", today).put("now", now)
                .put("myDeviceId", me ?: undefMark()).put("own", JSONArray(own))
            tasks.records(tasks.ask("listRows", q) as? JSONArray)
        }
        val entries = rows.flatten().filter { it.optBoolean("visible") }.flatMap { r -> listOfNotNull(r.optJSONObject("entry")) + tasks.records(r.optJSONArray("subs")) }
        val mine = stored.map(tasks.signs::ofList)
        val chats = day.listChats.of(stored, own, from)
        val sent = tasks.signs.states((mine.filterNotNull() + entries.mapNotNull(tasks.signs::ofFacts)).distinct())
        return stored.mapIndexed { i, list ->
            val (visible, held) = rows[i].partition { it.optBoolean("visible") }
            val members = tasks.records(list.member("invitedMembers") as? JSONArray)
                .map { Triple(it.optString("deviceId"), it.member("name") as? String, null as String?) }
            DayList(
                id = list.optString("id"),
                title = tasks.title(list),
                open = visible.count { it.optString("status") != "done" && !tasks.truthy(it.optJSONObject("item")?.member("cancelledAt")) },
                total = visible.size,
                members = people(members, own),
                invitedBy = inviter(list, members, own),
                entries = visible.mapNotNull { r ->
                    r.optJSONObject("entry")?.let { e -> entry(e, tasks.records(r.optJSONArray("subs")).map { entry(it, emptyList(), sent, own, blocks) }, sent, own, blocks) }
                },
                blocked = held.mapNotNull { r -> r.optJSONObject("item")?.let { tasks.blocked(it, events.value, date, today) } },
                // Withdrawn: its members are still on it until „Behalten", a new entry would reach them (P8-6).
                opens = list.member("revoked") !is JSONObject,
                adds = list.member("revoked") !is JSONObject && list.member("viewer") != true,
                withdrawn = (list.member("revoked") as? JSONObject)?.let { Withdrawn(list.optString("id"), it.member("origin") == "removed") },
                sending = mine[i]?.let { sent[it] },
                chat = chats[list.optString("id")],
            )
        }
    }

    /** What the page of [id] opens with; null when the list is gone or withdrawn and not decided yet. */
    fun editing(id: String): ListEditing? {
        val list = tasks.records(tasks.ask("lists", JSONObject()) as? JSONArray).firstOrNull { it.optString("id") == id } ?: return null
        if (list.member("revoked") is JSONObject) return null
        val own = tasks.ownIds(core.myDeviceId())
        val (mine, others) = tasks.records(list.member("invitedMembers") as? JSONArray).partition { it.optString("deviceId") in own }
        val by = (list.member("invitedBy") as? String).orEmpty()
        return ListEditing(
            title = tasks.title(list),
            people = others.associate { m -> m.optString("deviceId").let { it to tasks.memberName(it, m.member("name") as? String, own) } },
            withMe = others.isEmpty() || mine.isNotEmpty(),
            locked = by.isNotEmpty() && by !in own,
            viewOnly = list.member("viewer") == true,
            group = (list.member("groupId") as? String)?.takeIf { it.isNotEmpty() },
            viewers = (list.member("viewers") as? JSONArray).let { v -> (0 until (v?.length() ?: 0)).mapNotNull { v?.opt(it) as? String } },
        )
    }

    /** A new list (null) or what the page of [id] changed, with its [people] (picker or member ids) and the [viewers] of its group (null = as stored); the list's id, null when nothing was written. */
    fun save(id: String?, title: String, people: List<String>, withMe: Boolean, snapshots: Map<String, String?>, viewers: List<String>?): String? =
        tasks.answers.saveList(id, title, people.map { it to day.inviteeName(it, snapshots[it]) }, withMe, viewers)

    /** „Löschen": the list goes, its entries stay as tasks of their own. */
    fun remove(id: String) { tasks.act("removeList", JSONObject().put("id", id)) }

    /** „Behalten" at a withdrawn list: it and its entries become the person's own (817b). */
    fun keepWithdrawn(id: String) { tasks.act("keepRevokedList", JSONObject().put("listId", id)) }

    /** „Löschen" there: it goes with its entries and their pictures; nobody hears of it. */
    fun deleteWithdrawn(id: String) {
        val had = tasks.records(tasks.ask("load", JSONObject()) as? JSONArray).filter { it.member("listId") == id }.flatMap { tasks.photos.of(it.optString("id")) }
        tasks.act("deleteRevokedList", JSONObject().put("listId", id))
        tasks.photos.sweep(had)
    }

    /** „+ Eintrag": a new entry of the list [id]; one of a shared list goes to its people, one made in a group belongs to that group. */
    fun addEntry(id: String, title: String) = tasks.answers.addEntry(id, title)

    private fun entry(e: JSONObject, subs: List<ListEntry>, sent: Map<Shared, TaskSending>, own: Collection<String>, blocks: Lazy<List<JSONObject>>): ListEntry {
        val item = e.optJSONObject("item") ?: JSONObject()
        val members = tasks.records(e.optJSONArray("members")).map { Triple(it.optString("id"), it.member("name") as? String, it.member("status") as? String) }
        return ListEntry(
            id = item.optString("id"),
            title = tasks.title(item),
            done = e.member("state") == "done",
            until = (e.member("until") as? String)?.takeIf { it.isNotEmpty() },
            noTick = if (e.optBoolean("viewOnly")) NoTick.VIEW_ONLY else if (e.optBoolean("onlySet")) NoTick.ONLY_SET else null,
            series = e.optBoolean("series"),
            reminder = tasks.truthy(item.member("reminder")),
            color = item.member("color") as? String,
            block = tasks.blockOf(item, blocks),
            count = e.optInt("count"),
            pending = e.optBoolean("pending"),
            isNew = e.optBoolean("isNew"),
            members = people(members, own),
            invitedBy = inviter(item, members, own),
            acts = tasks.acts(e),
            opens = tasks.opens(item),
            withdrawn = tasks.withdrawn(e),
            sending = tasks.signs.ofFacts(e)?.let { sent[it] },
            reports = tasks.reports(e, own),
            subs = subs,
        )
    }

    private fun people(members: List<Triple<String, String?, String?>>, own: Collection<String>): List<ListMember> = members.map { (id, wire, status) ->
        ListMember(tasks.memberName(id, wire, own), id in own, if (status == "done") MemberState.DONE else if (status == "snoozed") MemberState.SNOOZED else MemberState.OPEN)
    }

    /** „Eingeladen von": the creator, when that is somebody else among the members. */
    private fun inviter(of: JSONObject, members: List<Triple<String, String?, String?>>, own: Collection<String>): String? {
        val by = (of.member("invitedBy") as? String)?.takeIf { it.isNotEmpty() && it !in own } ?: return null
        return members.firstOrNull { it.first == by }?.let { tasks.memberName(by, it.second, own) }
    }
}
