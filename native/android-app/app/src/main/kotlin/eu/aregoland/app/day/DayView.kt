package eu.aregoland.app.day

import eu.aregoland.app.account.GuardianFacts
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.CARD_COOKING
import eu.aregoland.app.core.CARD_DAY
import eu.aregoland.app.core.CARD_HOUSE
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.app.people.personInputs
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
/** Where an entry of the day map came from — the sources of [DayView.days] in their order. */
enum class DaySource { OWN, HOUSE, INVITATION, ROOM_TASK, CHILD_TASK, DONE_TASK, WITHDRAWN }

/** Where a moved appointment goes (5.35): the occurrence it was, its new start, and whether the scope is asked first (a series). */
data class Dragged(val id: String, val instanceDate: String, val date: String, val startTime: String, val asks: Boolean)

/** One entry of a day: the appointment (or its piece of the day) and its source. */
data class DayEntry(val event: JSONObject, val source: DaySource)

/**
 * What the appointment card shows (5.25): the stored appointment, the tapped
 * day, the occurrence's span and the appointment's own span (for the hint),
 * the repeat as text keys with their one argument, the reminder, the
 * invitees and whether the invitation was withheld (1389).
 */
data class EventCard(
    val event: JSONObject,
    val date: String,
    val span: JSONObject?,
    val ownSpan: JSONObject?,
    val recur: List<Pair<String, String?>>,
    val reminder: Reminder?,
    val invitees: List<Invitee>,
    val withheld: Boolean,
    /** „Diesen Tag ausfallen lassen" offered at the tapped day (own span only, core `events` `skipState`, 4477mm). */
    val canSkip: Boolean = false,
    /** The skipped days of this span, in order — the restore chips (5.4.4). */
    val skippedDays: List<String> = emptyList(),
    /** The state of my invitation at an own appointment (1834, 4477jj); null = nothing was sent from here. */
    val sending: Sending? = null,
    /** What a received invitation carries beside the appointment (4477jj); null at any other entry. */
    val invitation: Invitation? = null,
) {
    /** When the card changes by the clock alone: a sending's trying ends without a write. */
    val nextChangeAt: Long? get() = (sending ?: invitation?.sending)?.nextChangeAt

    /**
     * A received invitation: my stored [answer] (`accepted`, `maybe`,
     * `declined`; null = not answered yet), whether it [asks] for one (not a
     * viewer's entry, not a withdrawn one), who withdrew it ([withdrawn]:
     * `deleted` or `removed`), whether „Behalten" has something to take over
     * and the state of my answer.
     */
    data class Invitation(val eventId: String, val answer: String?, val asks: Boolean, val withdrawn: String?, val canKeep: Boolean, val sending: Sending?)

    data class Invitee(val name: String, val status: String)

    sealed interface Reminder {
        /** A preset's text key. */
        data class Preset(val key: String) : Reminder
        /** „{value} {unit} vorher" with the unit's text key. */
        data class Custom(val value: String, val unitKey: String) : Reminder
        /** „N Erinnerungen". */
        data class Many(val count: Int) : Reminder
    }
}

/** „Für wen": the picker rows (one per person) and the person each device id belongs to. */
data class InvitePeople(val rows: List<Row>, val personOf: Map<String, String>) {
    data class Row(val id: String, val label: String, val snapshot: String?)

    /** `samePerson`: the same id, or two ids of one proven person. */
    fun same(a: String, b: String): Boolean = a.isNotEmpty() && b.isNotEmpty() && (a == b || (personOf[a] ?: a) == (personOf[b] ?: b))
}

/** The Kreis group a task or list was made in: its [name] (empty = nothing names it) and its members as rows, one per person, without me. */
data class GroupPlace(val name: String, val people: InvitePeople)

/** The Woche view's settings (`DaysConfig`): days side by side, weekdays (0 = Monday), hour window. */
data class DaysConfig(val count: Int, val selectedDays: List<Int>, val startHour: Int, val endHour: Int)

/** Calendar arithmetic on `YYYY-MM-DD` texts on this device's clock. */
object DayDates {
    /** Monday-based weekday (0 = Monday … 6 = Sunday). */
    fun weekdayMon(date: String): Int {
        val c = at(date)
        return (c.get(android.icu.util.Calendar.DAY_OF_WEEK) + 5) % 7
    }

    /** [date] moved by [days] days. */
    fun plus(date: String, days: Int): String {
        val c = at(date)
        c.add(android.icu.util.Calendar.DAY_OF_MONTH, days)
        return "%04d-%02d-%02d".format(java.util.Locale.ROOT, c.get(android.icu.util.Calendar.YEAR), c.get(android.icu.util.Calendar.MONTH) + 1, c.get(android.icu.util.Calendar.DAY_OF_MONTH))
    }

    private fun at(date: String): android.icu.util.Calendar {
        val p = date.split("-").mapNotNull { it.toIntOrNull() }
        return android.icu.util.Calendar.getInstance().apply {
            clear()
            set(p.getOrElse(0) { 2000 }, p.getOrElse(1) { 1 } - 1, p.getOrElse(2) { 1 })
        }
    }
}

/** What a child fills in to propose an appointment (`ProposalFormModal`); [duration] is `30min`, `1h`, `2h` or `allday`. */
data class ProposalWish(val title: String, val date: String, val startTime: String, val duration: String, val note: String)

/** A child's proposal as its guardian reads it (`ProposalsInboxModal`). */
data class OpenProposal(val id: String, val title: String, val date: String, val startTime: String, val note: String?, val child: String)

class DayView(
    private val core: AppCore,
    private val unknownName: String,
    private val guardians: (String) -> List<String> = { emptyList() },
    /** Where an appointment change is sent to its invitees (4477nv); null = nothing goes. */
    private val calendar: CalendarSend? = null,
    /** Where a tap on a shared task is sent to its people (4477uq); null = nothing goes. */
    taskSend: TaskSend? = null,
    /** Where a change of the shopping list goes to the household (4477zj). */
    household: HouseholdSend,
) {
    private val own = OwnFacts(core)
    private val names = NameFacts(core)
    private val proposals = ChildProposals(core)

    /** The id of a „Behalten" not through yet, by invitation. */
    private val keeping = java.util.concurrent.ConcurrentHashMap<String, String>()

    /** What „Tag" shows, card by card (4477qw). */
    val cards = DayCards(core, this, names)

    /** What its card „Aufgaben" shows (4477qx). */
    val tasks = DayTasks(core, this, names, unknownName, taskSend)
    val lists = DayLists(core, this, tasks)

    /** The small chat at the foot of a shared list (4477vq). */
    val listChats = ListChats(core, this, tasks, taskSend)

    /** The houses' tasks on it, mine and my children's (4477rd). */
    val houses = HouseTasks(core, this, tasks)

    /** The card „Essen" (4477zi). */
    val meals = DayMeals(core, this, tasks.answers.store)

    /** „Neue Woche – kurz planen?" and its page (4477zl). */
    val weekPlan = DayWeekPlan(core, this)

    /** The person's time blocks and their page (4477abb). */
    val blocks = DayBlocks(core, this, names, unknownName)

    /** What stays of a deleted appointment until its cancellation is over there (4477jk). */
    val echoes = DayEchoes(core, taskSend, calendar)

    /** What Alltag's settings of the week view show and write (4477ahd). */
    val weekSettings = DayWeekSettings(core, this)

    /** The same of the month view (4477ahe). */
    val monthSettings = DayMonthSettings(core, this)

    /** Those of a new appointment (4477ahk). */
    val eventSettings = DayEventSettings(core, this)

    /** Those of the day view that concern the own tasks (4477ahg). */
    val taskSettings = DayTaskSettings(core, tasks.answers.store)

    /** Appointments from and to a calendar file (4477ahj). */
    val calendarFiles = DayCalendarFiles(core)

    /** Those of its cards and of Kochen (4477ahh). */
    val cardSettings = DayCardSettings(core, tasks.answers.store)

    /** Clashing appointments and the counter-proposals that came in (4477acl). */
    val conflicts = DayConflicts(core, this, names, unknownName, calendar)

    /** The search of the own appointments (4477hg). */
    val search = DaySearch(core, this)

    /** The shopping list under „Listen" (4477zj). */
    val shopping = DayShopping(core, names, unknownName, household)

    /** The points the person collects for themselves (6791h). */
    val points = OwnPoints(core, tasks.answers.store)

    /** The reward at the top of „Tag" (4477wy). */
    val reward = DayReward(core, tasks.answers.store, points)

    /**
     * The days of [rangeStart]..[rangeEnd] (YYYY-MM-DD) with their entries, in
     * the order the core names them. The sources in the web's order: the own
     * appointments, the house layers and the invitations (expanded), then at
     * their day the room tasks, a child's room tasks, the done tasks — last
     * but one, behind the real appointments (Forgejo #63) — and the cancelled
     * appointments' Nachklang ([DayEchoes]).
     */
    fun days(rangeStart: String, rangeEnd: String): Map<String, List<DayEntry>> {
        val sources = listOf(ownShown(), houseRecords(), invitations(), roomTasks(), childRoomTasks(), doneTasks(rangeStart, rangeEnd), echoes.entries())
        val sent = JSONArray()
        sources.forEachIndexed { i, list -> sent.put(JSONObject().put("expand", i < EXPANDED).put("list", JSONArray(list))) }
        val answer = core.askDay("frame", "dayMap", JSONObject().put("sources", sent).put("rangeStart", rangeStart).put("rangeEnd", rangeEnd)) as? JSONArray
            ?: return emptyMap()
        val out = LinkedHashMap<String, List<DayEntry>>()
        for (i in 0 until answer.length()) {
            val day = answer.optJSONArray(i) ?: continue
            val places = day.optJSONArray(1) ?: continue
            out[day.optString(0)] = (0 until places.length()).mapNotNull { n ->
                val place = places.optJSONArray(n) ?: return@mapNotNull null
                val ev = at(sources, place) ?: return@mapNotNull null
                DayEntry(ev, DaySource.entries.getOrElse(place.optInt(0)) { DaySource.OWN })
            }
        }
        return out
    }

    /**
     * The name a child's room task carries (`getChildDisplayName`): the child
     * of the entry's id (card 5 `rooms` `parseChild`) as card 4 `family`
     * names it, else the unknown label — never the raw id (1101a).
     */
    fun childName(entry: DayEntry): String {
        val parsed = core.askDay("rooms", "parseChild", JSONObject().put("id", foreign(entry.event.optString("id"), 1))) as? JSONObject
        return childNameOf(parsed?.optString("childId")?.takeIf { it.isNotEmpty() } ?: return unknownName)
    }

    /** The name of my linked child [child], else the unknown label. */
    internal fun childNameOf(child: String): String {
        val name = core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "displayName").put("id", child))
        return (name as? String)?.takeIf { it.isNotEmpty() } ?: unknownName
    }

    /**
     * The birthdays per day of [rangeStart]..[rangeEnd] (`birthdaysMap`): the
     * shown ones (card 5 `birthdays` `shown` — nothing while birthdays are
     * switched off) and on which day each stands (`birthdays` `byDay`).
     */
    fun birthdays(rangeStart: String, rangeEnd: String): Map<String, List<JSONObject>> {
        val shown = shownBirthdays()
        if (shown.isEmpty()) return emptyMap()
        val sent = JSONArray()
        for (bd in shown) sent.put(JSONObject().put("date", bd.opt("date") ?: UNDEF).put("year", bd.opt("year") ?: UNDEF))
        val days = core.askDay("birthdays", "byDay", JSONObject().put("birthdays", sent).put("rangeStart", rangeStart).put("rangeEnd", rangeEnd)) as? JSONArray
            ?: return emptyMap()
        val out = LinkedHashMap<String, List<JSONObject>>()
        for (i in 0 until days.length()) {
            val day = days.optJSONArray(i) ?: continue
            val idx = day.optJSONArray(1) ?: continue
            out[day.optString(0)] = (0 until idx.length()).mapNotNull { shown.getOrNull(idx.optInt(it, -1)) }
        }
        return out
    }

    /**
     * `shownBirthdays`: card 5 `birthdays` `shown` over the contacts as
     * `contactSources` hands them — the name through the shared label, the
     * own note's birthday (card 4 `notes` `map`) and the shared profile's.
     */
    internal fun shownBirthdays(): List<JSONObject> = birthdaysOf("shown")

    /** The ones entered by hand (card 5 `birthdays` `mine`), also while birthdays are switched off (4477ahf). */
    internal fun ownBirthdays(): List<JSONObject> = birthdaysOf("mine")

    private fun birthdaysOf(q: String): List<JSONObject> {
        val notes = runCatching { JSONObject(core.ask(CARD_PEOPLE, "notes", JSONObject().put("q", "map")) as String) }.getOrNull()
        val shared = runCatching { JSONObject(core.local(NameFacts.SHARED_PROFILES) ?: "{}") }.getOrNull()
        val contacts = JSONArray()
        for (c in names.contacts()) {
            val id = c.optString("deviceId")
            contacts.put(
                JSONObject().put("deviceId", id)
                    .put("name", names.peerLabel(id, unknownName, c.member("displayName") as? String))
                    .put("note", notes?.optJSONObject(id)?.opt("birthday") ?: UNDEF)
                    .put("shared", shared?.optJSONObject(id)?.opt("birthday") ?: UNDEF),
            )
        }
        val list = core.askDay("birthdays", q, JSONObject().put("contacts", contacts)) as? JSONArray ?: return emptyList()
        return (0 until list.length()).mapNotNull { list.optJSONObject(it) }
    }

    /**
     * `buildRoomTaskCalendarEvents`: the open room tasks assigned to me with a
     * due date (card 6 `roles` `loadMyAssignedRoomTasks`), each as card 5
     * `rooms` `event` with the task's own title and due date.
     */
    internal fun roomTasks(): List<JSONObject> {
        val me = core.myDeviceId() ?: return emptyList()
        val list = houseRoles("loadMyAssignedRoomTasks", JSONObject().put("myId", JSONObject.quote(me))) as? JSONArray ?: return emptyList()
        return (0 until list.length()).mapNotNull { list.optJSONObject(it)?.let { e -> roomEvent(e, null) } }
    }

    /**
     * `buildChildRoomTaskCalendarEvents`: my linked children's open room tasks
     * in houses we share (card 6 `roles` `loadChildrenAssignedRoomTasks` over
     * card 4 `family` `children`), each as card 5 `rooms` `childEvent`.
     */
    internal fun childRoomTasks(): List<JSONObject> {
        val me = core.myDeviceId() ?: return emptyList()
        return childTaskBundles(me).flatMap { (child, items) -> items.mapNotNull { roomEvent(it, child) } }
    }

    /** Each linked child with a task in a house we share, with its `{task, space}` by due day; [me] = this device. */
    internal fun childTaskBundles(me: String): List<Pair<JSONObject, List<JSONObject>>> {
        val text = core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "children")) as? String ?: return emptyList()
        val children = runCatching { JSONArray(text) }.getOrNull() ?: return emptyList()
        val bundles = houseRoles("loadChildrenAssignedRoomTasks", JSONObject().put("myId", JSONObject.quote(me)).put("children", text)) as? JSONArray
            ?: return emptyList()
        return (0 until bundles.length()).mapNotNull { i ->
            val b = bundles.optJSONObject(i) ?: return@mapNotNull null
            val child = children.optJSONObject(b.optInt("child", -1)) ?: return@mapNotNull null
            val items = b.optJSONArray("items") ?: return@mapNotNull null
            child to (0 until items.length()).mapNotNull { items.optJSONObject(it) }
        }
    }

    /** `entryOf`: the core's entry for a room task, with the record's own title and due date. */
    private fun roomEvent(entry: JSONObject, child: Any?): JSONObject? {
        val task = entry.optJSONObject("task")
        val crossed = JSONObject()
            .put("task", slim(entry.opt("task"), mapOf("id" to ID_LEVELS, "title" to 1, "dueDate" to 1)))
            .put("space", slim(entry.opt("space"), mapOf("id" to ID_LEVELS, "color" to 1)))
        if (child != null) crossed.put("child", slim(child, mapOf("childId" to ID_LEVELS)))
        val ev = core.askDay("rooms", if (child != null) "childEvent" else "event", JSONObject().put("entry", crossed)) as? JSONObject ?: return null
        ev.put("title", task?.opt("title") ?: undefMark())
        ev.put("date", task?.opt("dueDate") ?: undefMark())
        return ev
    }

    /** `slim`: only the named members of a record, each crossed at its depth. */
    private fun slim(o: Any?, members: Map<String, Int>): Any? {
        if (o !is JSONObject && o !is JSONArray) return o ?: JSONObject.NULL
        val out = JSONObject()
        for ((k, levels) in members) out.put(k, (o as? JSONObject)?.opt(k)?.let { foreign(it, levels) } ?: undefMark())
        return out
    }

    /**
     * `houseRoles`: card 6 part `roles`, asked again with the answers to what
     * it needs — `myIdIn` (my id in a house: native binds no profile to a
     * house and has no active profile, so it is card 6 `houseOwnId` over the
     * page id), `collate` (the platform's collation, as `localeCompare`),
     * `dayMs` (a day's local start) and `movedTo` (a moved group's new id, card 6 `groupMovedTo`).
     * [args] hold JSON texts, as the web's `houseText`.
     */
    internal fun houseRoles(op: String, args: JSONObject): Any? {
        val answers = JSONObject()
        repeat(MAX_ROUNDS) {
            val q = JSONObject(args.toString()).put("q", op).put("clock", System.currentTimeMillis().toString()).put("answers", answers)
            val done = core.ask(CARD_HOUSE, "roles", q)
            val need = (done as? JSONObject)?.optJSONArray("need")
            if (need == null) return (done as? String)?.let { runCatching { JSONTokener(it).nextValue() }.getOrNull() }
            for (i in 0 until need.length()) {
                val n = need.getJSONObject(i)
                val a = n.optJSONArray("args") ?: JSONArray()
                val arg = { k: Int -> a.opt(k)?.takeUnless { it == JSONObject.NULL }?.let { JSONTokener(it as String).nextValue() } }
                answers.put(
                    n.getString("key"),
                    when (n.getString("fn")) {
                        "myIdIn" -> houseRoles(
                            "houseOwnId",
                            JSONObject().put("bound", "null").put("active", "null").put("boundDevice", "null")
                                .put("pageId", a.opt(1)?.takeUnless { it == JSONObject.NULL } ?: "null"),
                        ) ?: JSONObject.NULL
                        "collate" -> collate(arg(0) as? JSONArray ?: JSONArray())
                        "dayMs" -> runCatching { java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.ROOT).parse(arg(0) as String)?.time }.getOrNull() ?: JSONObject.NULL
                        // `groupMovedTo(from)` as JSON text, as `rulesOf` hands it (group-move.ts).
                        "movedTo" -> (houseRoles("groupMovedTo", JSONObject().put("from", a.opt(0)?.takeUnless { it == JSONObject.NULL } ?: "null")) as? String)
                            ?.let { JSONObject.quote(it) } ?: JSONObject.NULL
                        else -> throw IllegalStateException("house roles: no answer for ${n.getString("fn")}")
                    },
                )
            }
        }
        return null
    }

    /**
     * `buildDoneTaskCalendarEvents`: the done tasks on their day (card 5
     * `tasks` `doneEvents`). The core asks back the local day of a stored
     * stamp (the web's `toDateStr(new Date(t))`), answered by [localDay].
     */
    internal fun doneTasks(rangeStart: String, rangeEnd: String): List<JSONObject> {
        val days = JSONObject()
        repeat(MAX_ROUNDS) {
            val clock = JSONObject().put("walls", JSONObject()).put("days", days).put("parses", JSONObject())
            val done = core.askDay("tasks", "doneEvents", JSONObject().put("rangeStart", rangeStart).put("rangeEnd", rangeEnd).put("clock", clock)) as? JSONObject
                ?: return emptyList()
            val need = done.optJSONArray("need")
            if (need == null) {
                val ret = done.optJSONArray("ret") ?: return emptyList()
                return (0 until ret.length()).mapNotNull { ret.optJSONObject(it) }
            }
            for (i in 0 until need.length()) {
                val t = need.optJSONObject(i)?.member("t") as? String ?: continue
                days.put(t, localDay(t) ?: JSONObject.NULL)
            }
        }
        return emptyList()
    }

    /** Two appointments whose windows overlap on a day (`DayConflict`): records or their display copies. */
    data class Conflict(val date: String, val a: JSONObject, val b: JSONObject, val kind: String, val key: String)

    /**
     * The conflicts over [days] days from [from] (the web's `conflicts` memo,
     * audit P6-4: one fixed window from today, in every view): card 5 `frame`
     * `conflicts` over all own appointments and the invitations not declined —
     * the core fans them out, keeps what holds the person's time and names
     * every overlapping pair not dismissed. The dismissals are card 5's
     * (`alt` `dismissals`, a decision of the person on this device).
     */
    fun conflicts(from: String = today(), days: Int = CONFLICT_WINDOW_DAYS): List<Conflict> {
        val own = core.askDay("events", "load") as? JSONArray
        val sources = listOf((0 until (own?.length() ?: 0)).mapNotNull { own?.optJSONObject(it) }, invitations())
        val sent = JSONArray()
        for (list in sources) {
            val l = JSONArray()
            for (ev in list) {
                val o = JSONObject()
                for (k in SPAN_FIELDS) ev.opt(k)?.takeUnless { isUndef(it) }?.let { o.put(k, it) }
                for (k in CONFLICT_FIELDS) o.put(k, ev.opt(k) ?: undefMark())
                l.put(o)
            }
            sent.put(JSONObject().put("list", l))
        }
        val dismissed = core.askDay("alt", "dismissals") as? JSONArray ?: JSONArray()
        val found = core.askDay(
            "frame", "conflicts",
            JSONObject().put("sources", sent).put("from", from).put("days", days).put("dismissed", dismissed),
        ) as? JSONArray ?: return emptyList()
        return (0 until found.length()).mapNotNull { i ->
            val c = found.optJSONObject(i) ?: return@mapNotNull null
            val a = c.optJSONArray("a")?.let { at(sources, it) } ?: return@mapNotNull null
            val b = c.optJSONArray("b")?.let { at(sources, it) } ?: return@mapNotNull null
            Conflict(c.optString("date"), a, b, c.optString("kind"), c.optString("key"))
        }
    }

    /**
     * How the Woche view looks (5.2, `loadDaysConfig`): days side by side
     * (1–7), the weekdays (0 = Monday), the hour window — read and made whole
     * by the core (card 5 `days` `config`), set in Settings → Alltag.
     */
    fun daysConfig(): DaysConfig {
        val c = core.askDay("days", "config") as? JSONObject ?: JSONObject()
        val days = c.optJSONArray("selectedDays")
        return DaysConfig(
            count = c.optInt("count", 3),
            selectedDays = (0 until (days?.length() ?: 0)).map { days!!.optInt(it) },
            startHour = c.optInt("startHour", 0),
            endHour = c.optInt("endHour", 24),
        )
    }

    /**
     * The days a Woche page shows from [anchor] on (`computeRollingDates`), or
     * the page before it (`computeRollingDatesBefore`, [before]) — the core
     * counts them (card 5 `grid` `rolling`/`rollingBefore`).
     */
    fun rolling(anchor: String, config: DaysConfig, before: Boolean = false): List<String> {
        val args = JSONObject().put("anchor", anchor).put("count", config.count).put("days", JSONArray(config.selectedDays))
        val list = core.askDay("grid", if (before) "rollingBefore" else "rolling", args) as? JSONArray ?: return emptyList()
        return (0 until list.length()).map { list.optString(it) }
    }

    /**
     * The time blocks that hold on [date] (`blocksOnDate`): the stored list
     * (card 5 `blocks` `storedList`, in rank order), the weekday filter, the
     * exceptions and their substitutes (`blocks` `onDate`). The first that
     * covers a minute wins.
     */
    fun blocksOn(date: String, all: List<JSONObject> = timeBlocks()): List<JSONObject> {
        if (all.isEmpty()) return emptyList()
        val weekday = (DayDates.weekdayMon(date))
        val sent = JSONArray()
        all.forEach { sent.put(it) }
        val r = core.askDay("blocks", "onDate", JSONObject().put("all", sent).put("date", date).put("weekday", weekday)) as? JSONArray
            ?: return emptyList()
        return (0 until r.length()).mapNotNull { i ->
            when (val x = r.opt(i)) {
                is Number -> all.getOrNull(x.toInt())
                is JSONObject -> x
                else -> null
            }
        }
    }

    /** The stored time blocks in rank order (`loadTimeBlocks`). */
    fun timeBlocks(): List<JSONObject> {
        val args = JSONObject()
        core.local(TIME_BLOCKS)?.let { args.put("raw", it) }
        val list = core.askDay("blocks", "storedList", args) as? JSONArray ?: return emptyList()
        return (0 until list.length()).mapNotNull { list.optJSONObject(it) }
    }

    /**
     * What the appointment card (5.25, `EventDetailModal`) shows for [entry]
     * tapped on [date]: the stored appointment (an own one's master, else the
     * entry itself), the span of the tapped occurrence (card 5 `span`
     * `expand`/`resolve`), the repeat in words (`rrule` `label`), the
     * reminder, the invitees through the shared label and whether the stock
     * case of 1389 withheld the invitation (`invitations` `withheld`).
     * Null for an entry that opens no card (room, child's and done tasks,
     * a cancelled one's Nachklang) and for an invitation that is gone.
     *
     * A received invitation (4477jj) adds my answer, the withdrawn state and
     * the state of my answer's sending, read from the store as it stands now;
     * an own appointment the state of its invitation.
     */
    fun card(entry: DayEntry, date: String): EventCard? {
        if (entry.source in NO_CARD) return null
        val shown = entry.event
        val id = shown.optString("id")
        val invitation = if (entry.source == DaySource.INVITATION) invitationOf(id) ?: return null else null
        val master = if (entry.source == DaySource.OWN) {
            val all = core.askDay("events", "load") as? JSONArray
            (0 until (all?.length() ?: 0)).mapNotNull { all?.optJSONObject(it) }.firstOrNull { it.optString("id") == id } ?: shown
        } else {
            shown
        }
        val ev = JSONObject()
        for (k in SPAN_FIELDS) master.opt(k)?.takeUnless { isUndef(it) || it == JSONObject.NULL }?.let { ev.put(k, it) }
        val pieces = core.askDay("span", "expand", JSONObject().put("ev", ev).put("rangeStart", date).put("rangeEnd", date)) as? JSONArray
        val start = pieces?.optJSONObject(0)?.optString("instanceDate")?.takeIf { it.isNotEmpty() } ?: master.optString("date")
        val span = core.askDay("span", "resolve", JSONObject().put("ev", ev).put("instanceDate", start)) as? JSONObject
        val hint = core.askDay("span", "resolve", JSONObject().put("ev", ev)) as? JSONObject
        val recur = (master.member("rrule") as? String)?.takeIf { it.isNotEmpty() }?.let(::ruleLabel).orEmpty()
        val invitees = master.optJSONArray("invitees")?.let { list ->
            (0 until list.length()).mapNotNull { list.optJSONObject(it) }.map { inv ->
                val wire = inv.member("displayName") as? String
                EventCard.Invitee(names.peerLabel(inv.optString("deviceId"), unknownName, wire), inv.optString("status", "pending"))
            }
        }.orEmpty()
        val withheld = !id.startsWith("invite-") && invitees.isNotEmpty() && core.askDay(
            "invitations", "withheld",
            JSONObject().put("ev", JSONObject().apply {
                master.member("shielded")?.let { put("shielded", it) }
                master.member("shieldedRecipients")?.let { put("shieldedRecipients", it) }
            }),
        ) == true
        // 1834: nothing to fold where the stock case never sent it (1389) — the line says that instead.
        val sending = if (entry.source == DaySource.OWN && invitees.isNotEmpty() && !withheld) calendar?.invitationState(master) else null
        // 4477mm: a span's skip and its skipped days, only at the own appointment (others are not changed here).
        val skip = if (entry.source == DaySource.OWN) {
            core.askDay("events", "skipState", JSONObject().put("ev", ev).put("date", date)) as? JSONObject
        } else {
            null
        }
        val skipped = skip?.optJSONArray("skippedDays")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
        return EventCard(master, date, span, hint, recur, reminderOf(master), invitees, withheld, skip?.optBoolean("canSkip") == true, skipped, sending, invitation)
    }

    /** The invitation behind a day entry `invite-<eventId>`; null when it is not stored any more. */
    private fun invitationOf(entryId: String): EventCard.Invitation? {
        val eventId = entryId.removePrefix("invite-")
        val inv = core.askDay("invitations", "get", JSONObject().put("eventId", eventId)) as? JSONObject ?: return null
        val withdrawn = inv.member("revoked") as? JSONObject
        val answer = (inv.member("myStatus") as? String)?.takeUnless { it == "pending" }
        return EventCard.Invitation(
            eventId = eventId,
            answer = answer,
            asks = withdrawn == null && inv.member("viewer") != true,
            withdrawn = withdrawn?.let { it.member("origin") as? String ?: "deleted" },
            canKeep = inv.member("blocked") != true,
            sending = if (answer == null || withdrawn != null) null else calendar?.answerState(eventId),
        )
    }

    /** `answerInvitation` from the card's answer row: stored and sent to the organizer; the answer that stands already sends nothing. */
    fun answer(eventId: String, status: String): Boolean {
        val send = calendar ?: return false
        if (invitationOf(eventId)?.answer == status) return false
        return core.answerInvitation(send, eventId, status)
    }

    /**
     * „Behalten" at a withdrawn invitation (`keepRevokedInvitation`, 817h):
     * the core makes an own, decoupled appointment of it (`invitations`
     * `keep`; none of a blocked one), then the invitation goes. False when it
     * is not withdrawn. What the store refuses is thrown; the next try keeps
     * the id, so half a refusal makes no second appointment (4477agc).
     */
    fun keepWithdrawn(eventId: String): Boolean {
        val kept = core.askDay("invitations", "keep", JSONObject().put("eventId", eventId).put("id", keeping.getOrPut(eventId) { java.util.UUID.randomUUID().toString() })) as? JSONObject ?: return false
        (kept.member("own") as? JSONObject)?.let { own ->
            val stored = core.askDay("events", "load") as? JSONArray ?: JSONArray()
            val events = JSONArray()
            for (i in 0 until stored.length()) stored.opt(i).let { if ((it as? JSONObject)?.optString("id") != own.optString("id")) events.put(it) }
            core.actDay("events", "save", JSONObject().put("events", events.put(own)))
            core.noteEvent(own)
        }
        core.removeInvitation(eventId)
        keeping.remove(eventId)
        return true
    }

    /** „Löschen" at a withdrawn invitation (`deleteRevokedInvitation`): it goes, a late one is held off. */
    fun deleteWithdrawn(eventId: String): Boolean {
        if (core.askDay("invitations", "revoked", JSONObject().put("eventId", eventId)) != true) return false
        core.removeInvitation(eventId)
        return true
    }

    /**
     * „Erneut senden" at my invitation (1834, 2076): only to those whose
     * sending ended — the invitation to the invitees, the cancellation to who
     * was taken out. The others keep their receipt.
     */
    fun resendInvitation(eventId: String) {
        val send = calendar ?: return
        val me = core.myDeviceId() ?: return
        val ev = ownEvent(eventId) ?: return
        val state = send.invitationState(ev) ?: return
        if (state.endedInvitees.isNotEmpty()) send.invite(ev, state.endedInvitees)
        if (state.endedRemoved.isNotEmpty()) send.cancel(eventId, state.endedRemoved, "removed", ev.member("organizerDeviceId") as? String ?: me, isoNow())
    }

    /** „Erneut senden" at my answer: exactly the one that stands in the invitation now. */
    fun resendAnswer(eventId: String) {
        val inv = core.askDay("invitations", "get", JSONObject().put("eventId", eventId)) as? JSONObject ?: return
        val organizer = inv.member("organizerDeviceId") as? String ?: return
        val answer = (inv.member("myStatus") as? String)?.takeUnless { it == "pending" } ?: return
        calendar?.rsvp(eventId, organizer, answer)
    }

    /** `multiReminderSummary` / `reminderSummary`: what „Erinnerung: …" names; null when the card shows no reminder line. */
    internal fun reminderOf(ev: JSONObject): EventCard.Reminder? {
        val list = ev.optJSONArray("reminders")
        if (list != null && list.length() > 0) {
            if (list.length() > 1) return EventCard.Reminder.Many(list.length())
            val r = list.optJSONObject(0) ?: return EventCard.Reminder.Preset(REM_NONE)
            return single(r.optString("preset"), (r.member("customMinutes") as? Number)?.toInt())
        }
        val reminder = ev.member("reminder") as? String
        if (reminder == "none") return null
        return single(reminder.orEmpty(), (ev.member("customReminderMinutes") as? Number)?.toInt())
    }

    private fun single(preset: String, custom: Int?): EventCard.Reminder {
        if (preset == "custom") {
            val u = core.askDay("reminders", "unitsFromMinutes", JSONObject().put("minutes", custom?.takeIf { it != 0 } ?: 15)) as? JSONObject
            val unitKey = core.askDay("reminders", "unitKey", JSONObject().put("unit", u?.optString("unit").orEmpty())) as? String
            val value = u?.opt("value")
            val shownValue = (value as? Number)?.let { n -> if (n.toDouble() % 1.0 == 0.0) n.toLong().toString() else n.toString() } ?: value?.toString().orEmpty()
            return EventCard.Reminder.Custom(shownValue, unitKey.orEmpty())
        }
        return EventCard.Reminder.Preset(PRESETS[preset] ?: REM_NONE)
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
     * „mine", 5004). A moved group's stage stands under its new id
     * (`currentGroupId`, card 6 `roles`).
     */
    internal fun shownInAlltag(ev: JSONObject, groups: JSONObject?): Boolean {
        val gid = ev.member("groupId")
        val grouped = gid != null && gid != "" && gid != false && gid != 0
        val q = JSONObject().put("q", "alltagShown").put("grouped", grouped)
            .put("attending", ev.member("organizerAttending") != false)
            .put("viewOnly", ev.member("viewOnly") == true)
        if (grouped) {
            val stage = groups?.optJSONObject(currentGroupId(gid.toString()))?.opt("stage")
            q.put("stage", if (stage is String && stage in STAGES) stage else "mine")
        }
        return core.ask(CARD_CIRCLE, "round", q) == true
    }

    /** `currentGroupId(id)`: the group's id after a move (card 6 `roles`), else [id]. */
    internal fun currentGroupId(id: String): String =
        houseRoles("currentGroupId", JSONObject().put("id", JSONObject.quote(id))) as? String ?: id

    /** The stored task places' `eventGroups` (`aregoland_task_places`); unreadable reads as none. */
    internal fun eventGroups(): JSONObject? =
        runCatching { JSONObject(core.local(TASK_PLACES) ?: return null).optJSONObject("eventGroups") }.getOrNull()

    /**
     * The received invitations as appointments (card 5 `invitations` `load`,
     * `toEvents`): the core builds them — the shield's „Geblockt" window,
     * series and spans — and asks back what it needs. „keep" is whether a
     * declined invitation's answer is still on its way from this device
     * (`readDeclinedAnswersOnTheirWay`, [CalendarSend.declinedOnTheirWay]);
     * once it arrived the declined one goes. „label" is the organizer's name
     * through the shared label (`resolvePeerLabel`).
     */
    internal fun invitations(): List<JSONObject> {
        val list = core.askDay("invitations", "load") as? JSONArray ?: return emptyList()
        val args = JSONObject().put("list", list)
        var answer = core.askDay("invitations", "toEvents", args)
        val need = (answer as? JSONObject)?.takeIf { it.length() == 1 }?.optJSONArray("need")
        if (need != null) {
            val ans = JSONArray()
            val asked = (0 until need.length()).map { need.optJSONObject(it) }
            val declined = asked.mapNotNull { n -> (n?.member("t") as? String)?.takeIf { n.optString("k") == "keep" } }
            val onTheWay = if (declined.isEmpty()) emptySet<String>() else calendar?.declinedOnTheirWay(declined).orEmpty()
            for (n in asked) {
                ans.put(
                    when (n?.optString("k")) {
                        "keep" -> (n.member("t") as? String).orEmpty() in onTheWay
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

    /**
     * Why what Alltag keeps is not stored right now ([STORAGE_FULL] or
     * another reason, core `frame` `storage`), null when everything goes
     * through. A write the store refused throws at its action ([actDay]).
     */
    fun storageRefusal(): String? = core.askDay("frame", "storage") as? String

    /** The same after something that is none of Alltag's own stores was refused (a photo, a chat message): the store tries first ([AppCore.needRoom]). */
    fun storageRefusalNow(): String? {
        runCatching { core.needRoom() }
        return storageRefusal()
    }

    /** Calls [onChange] whenever a card the views read or the state of a calendar sending changed; returns the unsubscribe. */
    fun subscribe(onChange: () -> Unit): () -> Unit {
        val id = core.subscribe(object : ChangeListener {
            override fun changed(card: UByte) {
                // Nothing may leave a callback the core calls (4477ay).
                if (card in WATCHED) runCatching { onChange() }
            }
        })
        val stop = calendar?.listen { runCatching { onChange() } }
        return {
            stop?.invoke()
            core.unsubscribe(id)
        }
    }

    /* ------------------------------------------------ the form (4477jt) */

    /**
     * `proposesToGuardian`: a child not yet deciding for themselves proposes an
     * appointment to the guardian instead of making it (5.30): the free slot
     * and the menu's „Vorschlagen" open the proposal form ([propose]).
     */
    fun proposesToGuardian(): Boolean = own.childAccount() && !own.selfDetermined()

    /**
     * `submitProposal` (1190, 4477nx): one proposal per guardian device, each
     * with its own id and all with the shared id of this submit (154i, so two
     * yeses make one appointment); each stands in the child's outbox (card 2
     * `childCalendar` `addOutbox`, pending) before [calendar] sends it. False
     * when no guardian is linked: nothing is stored or sent.
     */
    fun propose(wish: ProposalWish): Boolean {
        val me = core.myDeviceId() ?: return false
        val to = GuardianFacts(core).guardians()
        if (to.isEmpty()) return false
        val group = java.util.UUID.randomUUID().toString()
        val name = names.names("ownShareable", JSONObject(), "") as? String ?: ""
        for (guardian in to) {
            val p = JSONObject()
                .put("proposalId", java.util.UUID.randomUUID().toString())
                .put("proposalGroupId", group)
                .put("childDeviceId", me)
                .put("childName", name)
                .put("parentDeviceId", guardian)
                .put("title", wish.title.trim())
                .put("date", wish.date)
                .put("startTime", wish.startTime)
                .put("duration", wish.duration)
                .put("createdAt", isoNow())
            wish.note.trim().takeIf { it.isNotEmpty() }?.let { p.put("note", it) }
            proposals.addSent(p)
            runCatching { calendar?.proposal(p) }
        }
        return true
    }

    /** Whether a guardian is linked who can get a wish ([propose]). */
    fun hasGuardian(): Boolean = GuardianFacts(core).guardians().isNotEmpty()

    /** The child's last [count] proposals, the newest first (card 2 `childCalendar` `outbox`), with their `status`. */
    fun lastProposals(count: Int): List<JSONObject> {
        val all = proposals.sent()
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }.takeLast(count).reversed()
    }

    /** The proposals of my children not answered yet (4477ny), the child named through the shared label; none on a child's account. */
    fun openProposals(): List<OpenProposal> =
        if (own.childAccount()) emptyList() else proposals.open().map { p ->
            OpenProposal(
                id = p.optString("proposalId"),
                title = p.optString("title"),
                date = p.optString("date"),
                startTime = p.optString("startTime"),
                note = p.member("note") as? String,
                child = names.peerLabel(p.optString("childDeviceId"), unknownName, p.member("childName") as? String),
            )
        }

    /** „Annehmen" / „Ablehnen" with an optional [note] ([ChildProposals.answer]); false when it was answered already. */
    fun answerProposal(id: String, approved: Boolean, note: String?): Boolean =
        proposals.answer(id, approved, note?.trim()?.ifEmpty { null }, calendar)

    /** A repeat rule in words (core `rrule` `label`): text keys, each with its one argument. */
    fun ruleLabel(rule: String): List<Pair<String, String?>> {
        val parts = core.askDay("rrule", "label", JSONObject().put("rrule", rule)) as? JSONArray ?: JSONArray()
        return (0 until parts.length()).mapNotNull { i ->
            val p = parts.optJSONArray(i) ?: return@mapNotNull null
            val params = p.optJSONObject(1)
            p.optString(0) to params?.keys()?.asSequence()?.firstOrNull()?.let { params.opt(it)?.toString() }
        }
    }

    /** `parseRRule` (core `rrule` `parse`): freq, interval, count, until, byday … — null for no rule. */
    fun parseRule(rule: String): JSONObject? = core.askDay("rrule", "parse", JSONObject().put("rrule", rule)) as? JSONObject

    /** `isRRuleEditableInForm` (core `rrule` `editable`): false = the form shows the rule locked. */
    fun ruleEditable(rule: String): Boolean = core.askDay("rrule", "editable", JSONObject().put("rrule", rule)) != false

    /** `buildRRule` (core `rrule` `build`). */
    fun buildRule(freq: String, interval: Int, count: Int?, until: String?, byday: List<String>): String {
        val opts = JSONObject().put("freq", freq)
        if (interval > 1) opts.put("interval", interval)
        if (count != null) opts.put("count", count)
        if (until != null) opts.put("until", until)
        if (byday.isNotEmpty()) opts.put("byday", JSONArray(byday))
        return core.askDay("rrule", "build", JSONObject().put("opts", opts)) as? String ?: "FREQ=$freq"
    }

    /** `fromCustomReminderMinutes` (core `reminders` `unitsFromMinutes`): the number and its unit (minutes/hours/days/weeks). */
    fun reminderUnits(minutes: Int): Pair<Int, String> {
        val u = core.askDay("reminders", "unitsFromMinutes", JSONObject().put("minutes", minutes)) as? JSONObject
        return ((u?.opt("value") as? Number)?.toInt() ?: minutes) to (u?.optString("unit")?.takeIf { it.isNotEmpty() } ?: "minutes")
    }

    /** `toCustomReminderMinutes` (core `reminders` `unitsToMinutes`). */
    fun reminderMinutes(value: Int, unit: String): Int =
        (core.askDay("reminders", "unitsToMinutes", JSONObject().put("value", value).put("unit", unit)) as? Number)?.toInt() ?: value

    /**
     * The reminders a stored appointment carries: its list, else the single
     * legacy one; „none" = no row. Each a pair of preset and its own minutes
     * (custom only).
     */
    fun storedReminders(initial: JSONObject): List<Pair<String, Int?>> {
        val list = initial.optJSONArray("reminders")
        if (list != null && list.length() > 0) return reminderPairs(list)
        val preset = initial.member("reminder") as? String ?: "none"
        if (preset == "none" || (preset !in PRESETS && preset != "custom")) return emptyList()
        return listOf(preset to (initial.member("customReminderMinutes") as? Number)?.toInt())
    }

    private fun reminderPairs(list: JSONArray): List<Pair<String, Int?>> =
        (0 until list.length()).mapNotNull { list.optJSONObject(it) }.map { r ->
            r.optString("preset", "10min") to (r.member("customMinutes") as? Number)?.toInt()
        }

    /**
     * What a NEW appointment starts with (5.4.3, core `events`
     * `formDefaults`): the person's stored defaults over the built-in values.
     * A stored appointment shows what it holds itself.
     */
    data class FormDefaults(
        val duration: String, val customMinutes: Int, val reminders: List<Pair<String, Int?>>,
        val repeats: Boolean, val every: Int, val unit: String, val color: String, val label: String,
    )

    fun formDefaults(): FormDefaults {
        val d = core.askDay("events", "formDefaults") as? JSONObject ?: JSONObject()
        val repeat = d.optJSONObject("repeat") ?: JSONObject()
        return FormDefaults(
            d.optString("duration", "1h"), d.optInt("customDurationMinutes", 60), reminderPairs(d.optJSONArray("reminders") ?: JSONArray()),
            repeat.optBoolean("on"), repeat.optInt("n", 1), repeat.optString("unit", "weeks"), d.optString("color", "blue"), d.optString("label"),
        )
    }

    /** „Als Standard speichern" (core `events` `saveFormDefaults`); false when the store did not take it. */
    fun saveFormDefaults(form: FormDefaults): Boolean {
        val rows = JSONArray(form.reminders.map { (preset, minutes) -> JSONObject().put("preset", preset).apply { if (minutes != null) put("customMinutes", minutes) } })
        val args = JSONObject().put("duration", form.duration).put("customDurationMinutes", form.customMinutes).put("reminders", rows)
            .put("repeat", JSONObject().put("on", form.repeats).put("n", form.every).put("unit", form.unit))
            .put("color", form.color).put("label", form.label)
        return core.actDay("events", "saveFormDefaults", args) == true
    }

    /** The saved appointment labels (core `labels` `load`): name and colour each. */
    fun labels(): List<JSONObject> {
        val all = core.askDay("labels", "load") as? JSONArray ?: return emptyList()
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }
    }

    /**
     * `handleSaveLabel`: a label not saved yet (by name, any case) is saved
     * with the appointment's colour; an existing one keeps its colour (one red
     * „Sport" must not re-colour the label). The own devices hear of a new one.
     */
    fun addLabel(name: String, color: String) {
        val n = name.trim()
        if (n.isEmpty()) return
        val all = labels()
        if (all.any { it.optString("name").equals(n, ignoreCase = true) }) return
        val label = JSONObject().put("id", java.util.UUID.randomUUID().toString()).put("name", n).put("color", color)
            .put("updatedAt", isoNow())
        core.actDay("labels", "save", JSONObject().put("labels", JSONArray(all + label)))
        tasks.answers.store.noteChanged(DayEventSettings.POT_LABEL, label)
    }

    /** One time block a form draft runs into (`blocks` `formHits`, 5.10.2, 5.52). */
    data class BlockHit(val sourceId: String, val name: String, val interruptible: Boolean, val locks: Boolean)

    /**
     * The time blocks the draft (its span fields) crosses on one of its days:
     * per block the id the window belongs to (a pause hangs on it), the name
     * of the block standing there that day, whether it may be interrupted and
     * whether its type makes the appointment „fest". The rule is the core's.
     */
    fun formHits(draft: JSONObject, othersOnly: Boolean = false): List<BlockHit> {
        val raw = core.local(TIME_BLOCKS)
        val blocks = core.askDay("blocks", "storedList", JSONObject().apply { if (raw != null) put("raw", raw) }) as? JSONArray ?: return emptyList()
        if (blocks.length() == 0) return emptyList()
        val hits = core.askDay("blocks", "formHits", JSONObject().put("ev", draft).put("blocks", blocks).put("othersOnly", othersOnly)) as? JSONArray ?: return emptyList()
        return (0 until hits.length()).mapNotNull { hits.optJSONObject(it) }.mapNotNull { h ->
            val source = blocks.optJSONObject(h.optInt("source", -1)) ?: return@mapNotNull null
            val block = h.optJSONObject("block")
            BlockHit(source.optString("id"), block?.optString("name").orEmpty(), h.optBoolean("interruptible"), h.optBoolean("locks"))
        }
    }

    /**
     * „Ja, pausieren" on save (`writePauses`, core `blocks` `pauseFor`): each
     * named block pauses over the appointment's days, bound to it, and is
     * noted for the own devices. Planning the block reminders is not done
     * natively yet.
     */
    fun pauseBlocks(ids: Collection<String>, eventId: String, date: String, endDate: String?) {
        if (ids.isEmpty()) return
        val stamp = isoNow()
        val args = JSONObject().put("ids", JSONArray(ids.toList())).put("eventId", eventId).put("date", date)
            .put("now", System.currentTimeMillis().toString()).put("stamp", stamp)
        if (endDate != null) args.put("endDate", endDate)
        val stored = core.actDay("blocks", "pauseFor", args) as? JSONArray ?: return
        val paused = ids.toSet()
        for (i in 0 until stored.length()) stored.optJSONObject(i)?.optString("id")?.takeIf { it in paused }?.let { core.noteChanged(DayBlocks.POT, it, stamp) }
    }

    /** An own appointment as stored (core `events` `load`), or null. */
    fun ownEvent(id: String): JSONObject? {
        val all = core.askDay("events", "load") as? JSONArray ?: return null
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }.firstOrNull { it.optString("id") == id }
    }

    /** The duration field's choices in minutes, built-in and own (core `choices` `all`). */
    fun durationChoices(): List<Int> {
        val all = core.askDay("choices", "all") as? JSONArray ?: return listOf(15, 30, 60, 120)
        return (0 until all.length()).map { all.optInt(it) }
    }

    /** A duration as the field shows it, like a clock (core `choices` `clock`, „01:30"). */
    fun durationClock(minutes: Int): String = core.askDay("choices", "clock", JSONObject().put("mins", minutes)) as? String ?: ""

    /** A duration written out, as hour and minute parts (core `choices` `words`: `["h", 1], ["m", 30]`). */
    fun durationWords(minutes: Int): List<Pair<Boolean, Int>> {
        val parts = core.askDay("choices", "words", JSONObject().put("mins", minutes)) as? JSONArray ?: return emptyList()
        return (0 until parts.length()).mapNotNull { parts.optJSONArray(it) }.map { (it.optString(0) == "h") to it.optInt(1) }
    }

    /** `durationMinutes(duration, customMinutes)` (core `span` `durationMinutes`; all day = 0). */
    fun durationMinutes(duration: String, custom: Int?): Int {
        val args = JSONObject().put("duration", duration).put("customMinutes", custom ?: undefMark())
        return (core.askDay("span", "durationMinutes", args) as? Number)?.toInt() ?: 0
    }

    /** `minutesToDuration(mins)` (core `span` `durationFrom`): the stored duration and its custom minutes. */
    fun durationFrom(minutes: Int): Pair<String, Int?> {
        val d = core.askDay("span", "durationFrom", JSONObject().put("mins", minutes)) as? JSONObject ?: return "custom" to minutes
        return d.optString("duration", "custom") to (d.member("customDurationMinutes") as? Number)?.toInt()
    }

    /** The span of a draft as the form reads it (core `span` `resolve`), for its sentence. */
    fun draftSpan(draft: JSONObject): JSONObject? {
        val ev = JSONObject()
        for (k in SPAN_FIELDS) draft.opt(k)?.takeUnless { isUndef(it) || it == JSONObject.NULL }?.let { ev.put(k, it) }
        return core.askDay("span", "resolve", JSONObject().put("ev", ev)) as? JSONObject
    }

    /** The start of the occurrence a tapped day belongs to (core `series` `occurrenceStart`). */
    fun occurrenceStart(master: JSONObject, day: String): String =
        core.askDay("series", "occurrenceStart", JSONObject().put("ev", master).put("pieceDate", day)) as? String ?: day

    /**
     * Saves an appointment from the form (`addOrUpdateEvent`'s store half,
     * 4477js): the core plans the list (`events` `upsertPlan` — scope, the
     * original master, organizer, stamp, moved skipped days) and it is
     * written as planned (`events` `save`). True when the series had gone
     * meanwhile and the values became a single appointment (the notice).
     *
     * Every changed appointment is noted for the own devices ([storePlan]) and
     * told to its invitees (4477he). Not done here yet: the reminders'
     * planning (cover 4480).
     */
    fun saveEvent(ev: JSONObject, scope: String?, instanceDate: String?, masterId: String?): Boolean {
        val args = JSONObject()
            .put("ev", ev)
            .put("scope", scope ?: undefMark())
            .put("instanceDate", instanceDate ?: undefMark())
            .put("originalMasterId", masterId ?: undefMark())
            .put("me", core.myDeviceId() ?: undefMark())
            .put("newId", java.util.UUID.randomUUID().toString())
        val plan = core.askDay("events", "upsertPlan", args) as? JSONObject ?: return false
        core.storePlan(plan)
        // Per changed record (2944b #6/#7): all current invitees get the state; on an edit the removed ones the cancellation.
        val changed = plan.optJSONArray("changed") ?: JSONArray()
        for (i in 0 until changed.length()) {
            val c = changed.optJSONObject(i) ?: continue
            val event = c.optJSONObject("event") ?: continue
            runCatching { notifyInvitees(event) }
            val before = c.member("before") as? JSONObject
            if (before != null && before.optString("id") == event.optString("id")) runCatching { cancelForRemoved(event, before) }
        }
        return plan.optBoolean("seriesGone")
    }

    /** `dispatchInviteUpdate`: the current state to whom card 5 says (`invitations` `targets`, 1389). */
    private fun notifyInvitees(ev: JSONObject) {
        val send = calendar ?: return
        val me = core.myDeviceId() ?: return
        val ids = core.invAsk("targets", JSONObject().put("ev", ev).put("me", me)) as? JSONArray ?: return
        if (ids.length() > 0) send.invite(ev, (0 until ids.length()).map { ids.optString(it) })
    }

    /**
     * Where an own appointment goes whose piece of [pieceDate], starting at
     * [pieceStart], is moved to [toDate] at the minute [startMin] (core
     * `series` `dragged`, 5.35); null when nothing changes or it is gone.
     */
    fun dragged(id: String, pieceDate: String, pieceStart: String, toDate: String, startMin: Int): Dragged? {
        val ev = ownEvent(id) ?: return null
        val args = JSONObject().put("ev", ev).put("pieceDate", pieceDate).put("pieceStartTime", pieceStart).put("toDate", toDate).put("startMin", startMin)
        val to = core.askDay("series", "dragged", args) as? JSONObject ?: return null
        return Dragged(id, to.optString("instanceDate"), to.optString("date"), to.optString("startTime"), to.optBoolean("asks"))
    }

    /** Saves the move ([scope] `one`, `future` or `all`, only at a series; core `series` `moved`); everybody invited gets the new state. */
    fun move(to: Dragged, scope: String?) {
        val ev = ownEvent(to.id) ?: return
        val args = JSONObject().put("ev", ev).put("instanceDate", to.instanceDate).put("date", to.date).put("startTime", to.startTime).put("scope", scope ?: undefMark())
        val saved = core.askDay("series", "moved", args) as? JSONObject ?: return
        val moved = saved.optJSONObject("event") ?: return
        saveEvent(moved, saved.member("scope") as? String, saved.member("instanceDate") as? String, saved.member("originalMasterId") as? String)
    }

    /** `cancelForRemoved` (142b/817h): who no longer gets the entry as a person gets the cancellation, origin `removed`. */
    private fun cancelForRemoved(ev: JSONObject, before: JSONObject) {
        val send = calendar ?: return
        val me = core.myDeviceId() ?: return
        val args = JSONObject().put("before", JSONArray(reached(before))).put("after", JSONArray(reached(ev))).put("me", me)
        val removed = core.invAsk("uninvited", args) as? JSONArray ?: return
        if (removed.length() == 0) return
        send.cancel(ev.optString("id"), (0 until removed.length()).map { removed.optString(it) }, "removed", ev.member("organizerDeviceId") as? String ?: me, isoNow())
    }

    /** 4115r: whom an entry reaches — its invitees and its viewers. */
    private fun reached(ev: JSONObject): List<String> {
        val out = ArrayList<String>()
        ev.optJSONArray("invitees")?.let { l -> for (i in 0 until l.length()) l.optJSONObject(i)?.optString("deviceId")?.takeIf { it.isNotEmpty() }?.let(out::add) }
        ev.optJSONArray("viewers")?.let { l -> for (i in 0 until l.length()) l.optString(i).takeIf { it.isNotEmpty() }?.let(out::add) }
        return out
    }

    /**
     * Deletes an own appointment from its card (`deleteEvent`'s store half,
     * 4477mk): the core plans the list (`events` `deletePlan` — at a series
     * instance `one` an exdate, `future` the cut, the whole series where
     * nothing visible is left) and it is written as planned (`events` `save`).
     * False when the appointment was not in the list any more.
     *
     * The invitees get the cancellation (or a cut series' state) through
     * [calendar] (4477nv), the own devices the note ([storePlan]). Not done
     * here yet: the reminders (cover 4480).
     */
    fun deleteEvent(id: String, scope: String?, instanceDate: String?): Boolean {
        val args = JSONObject()
            .put("id", id)
            .put("scope", scope ?: undefMark())
            .put("instanceDate", instanceDate ?: undefMark())
        val plan = core.askDay("events", "deletePlan", args) as? JSONObject ?: return false
        core.storePlan(plan)
        // 2944b #6: a series cut keeps the rest — the invitees get its state; a whole deletion the cancellation (817h, origin `deleted`).
        (plan.member("updated") as? JSONObject)?.let { runCatching { notifyInvitees(it) } }
        (plan.member("removed") as? JSONObject)?.let { gone ->
            val me = core.myDeviceId() ?: return@let
            val ids = reached(gone).distinct().filter { it != me }
            if (ids.isEmpty()) return@let
            val sender = gone.member("organizerDeviceId") as? String ?: me
            val at = isoNow()
            // 2076: the snapshot before the cancellation, so it finds it there.
            runCatching {
                echoes.note(gone, instanceDate, JSONObject().put("eventId", id).put("origin", "deleted").put("senderDeviceId", sender).put("deletedAt", at))
            }
            runCatching { calendar?.cancel(id, ids, "deleted", sender, at) }
        }
        return true
    }

    /**
     * The copy „Duplizieren" opens the form with (4477ml, core `events`
     * `duplicate`): at a series from the tapped occurrence on (`series`
     * `occurrenceStart`, 5809), a fresh id, the title with [suffix], the own
     * device as organizer, every invitee pending again. Nothing is written.
     */
    fun duplicate(ev: JSONObject, tappedDay: String, suffix: String): JSONObject? {
        val series = (ev.member("rrule") as? String).orEmpty().isNotEmpty()
        val args = JSONObject()
            .put("ev", ev)
            .put("occurrenceStart", if (series) occurrenceStart(ev, tappedDay) else undefMark())
            .put("newId", java.util.UUID.randomUUID().toString())
            .put("me", core.myDeviceId() ?: undefMark())
            .put("suffix", suffix)
        return core.askDay("events", "duplicate", args) as? JSONObject
    }

    /**
     * Skips one day of an own span or takes it back (`setDayExcluded`, 5.4.4,
     * 4477mm): the core plans the record (`events` `skipDayPlan` — the day in
     * `skipDays`, taken back from both pots) and the list is written as
     * planned (`events` `save`). False when the appointment was not there.
     *
     * The invitees get the new state through [calendar] (4477nv), the own
     * devices the note ([storePlan]). Not done here yet: the reminders (cover
     * 4480).
     */
    fun setDayExcluded(id: String, date: String, excluded: Boolean): Boolean {
        val args = JSONObject().put("id", id).put("date", date).put("excluded", excluded)
        val plan = core.askDay("events", "skipDayPlan", args) as? JSONObject ?: return false
        core.storePlan(plan)
        (plan.member("updated") as? JSONObject)?.let { runCatching { notifyInvitees(it) } }
        return true
    }

    /**
     * „Für wen" of the appointment form (4477nu, card 0.1.121; the web's
     * `contactPersonRows` + `pickerLabel`): one row per proven person from
     * the contacts (card 4 `persons` `picker` over the proven index), each
     * named through the shared label (`peerLabel`, never the raw profile
     * name), and which device ids belong to the same person.
     */
    fun invitePeople(): InvitePeople {
        val contacts = names.contacts()
        val input = core.personInputs()
        val q = JSONObject().put("q", "picker")
            .put("ids", JSONArray(contacts.map { it.optString("deviceId") }).toString())
            .put("rosters", input.getJSONArray("rosters").toString())
            .put("verbund", input.getJSONArray("verbund").toString())
            .put("pairs", input.getJSONArray("pairs").toString())
        val r = core.ask(CARD_PEOPLE, "persons", q) as? JSONObject ?: return InvitePeople(emptyList(), emptyMap())
        val idx = r.optJSONArray("rows") ?: JSONArray()
        val rows = (0 until idx.length()).mapNotNull { contacts.getOrNull(idx.optInt(it)) }.map { c ->
            val id = c.optString("deviceId")
            InvitePeople.Row(id, names.peerLabel(id, unknownName, c.member("displayName") as? String), c.member("displayName") as? String)
        }
        val personOf = HashMap<String, String>()
        val persons = r.optJSONArray("persons") ?: JSONArray()
        for (i in 0 until persons.length()) {
            val pair = persons.optJSONArray(i) ?: continue
            val members = pair.optJSONArray(1) ?: continue
            for (j in 0 until members.length()) personOf[members.optString(j)] = pair.optString(0)
        }
        return InvitePeople(rows, personOf)
    }

    /**
     * The members of the group [id] for a page that asks for people (web
     * `groupPicker`, 4477vv): without my own devices, one row per person,
     * named through the shared label. A moved group's stand under its new id.
     * [known] = the persons of [invitePeople].
     */
    fun groupPlace(id: String, known: InvitePeople): GroupPlace {
        val place = currentGroupId(id)
        val own = tasks.ownIds(core.myDeviceId())
        val list = core.ask(CARD_CIRCLE, "groups", JSONObject().put("q", "members").put("id", place)) as? String
        val members = runCatching { JSONArray(list.orEmpty()) }.getOrDefault(JSONArray())
        val rows = (0 until members.length()).mapNotNull { members.optJSONObject(it) }
            .mapNotNull { m -> (m.member("deviceId") as? String)?.takeIf { it.isNotEmpty() && it !in own }?.let { it to m.member("displayName") as? String } }
        val same = JSONArray(rows.map { (a, _) -> JSONArray(rows.map { (b, _) -> known.same(b, a) }) })
        val kept = core.ask(CARD_PEOPLE, "persons", JSONObject().put("q", "onePer").put("same", same)) as? JSONArray ?: JSONArray()
        return GroupPlace(
            cards.groupName(place),
            known.copy(rows = (0 until kept.length()).mapNotNull { rows.getOrNull(kept.optInt(it, -1)) }
                .map { (device, name) -> InvitePeople.Row(device, names.peerLabel(device, unknownName, name), name) }),
        )
    }

    /** `togglePerson`: picking adds the row's id, unpicking removes every id of that person (card 4 `persons` `toggle`). */
    fun togglePerson(ids: List<String>, row: String, people: InvitePeople): List<String> {
        val q = JSONObject().put("q", "toggle").put("ids", JSONArray(ids)).put("row", row)
            .put("hits", JSONArray(ids.map { people.same(it, row) }))
        val a = core.ask(CARD_PEOPLE, "persons", q) as? JSONArray ?: return ids
        return (0 until a.length()).map { a.optString(it) }
    }

    /** The own name for „<Name> (du)" (`ownDisplayName`: `ownKnown`, else the unknown label). */
    fun ownName(): String = ownKnown() ?: unknownName

    /** The same, null without one. */
    internal fun ownKnown(): String? = names.names("ownKnown", JSONObject(), "") as? String

    /** The name an invitee is stored and sent with (`pickerName` = `peerName`: no local nickname, never the id). */
    fun inviteeName(id: String, snapshot: String?): String {
        val a = JSONObject().put("id", id).put("unknown", unknownName)
        if (snapshot != null) a.put("wire", snapshot)
        return names.names("peerName", a, id) as? String ?: unknownName
    }

    companion object {
        /** The form's repeat units and their rule frequency (`recurrenceUnitToFreq`). */
        val UNIT_FREQ = linkedMapOf("days" to "DAILY", "weeks" to "WEEKLY", "months" to "MONTHLY", "years" to "YEARLY")
        private const val TASK_PLACES = "aregoland_task_places"
        private const val SPACES = "aregoland_spaces"
        private const val LAYERS = "aregoland_calendar_layers"
        private const val TIME_BLOCKS = "aregoland_calendar_time_blocks"
        /** Entries whose tap opens no appointment card (the web's `openDetail` sends them elsewhere). */
        private val NO_CARD = setOf(DaySource.ROOM_TASK, DaySource.CHILD_TASK, DaySource.DONE_TASK, DaySource.WITHDRAWN)
        private const val REM_NONE = "calendar.remNone"
        /** `REMINDERS`: the presets and their texts. */
        private val PRESETS = mapOf(
            "none" to REM_NONE, "10min" to "calendar.rem10min", "30min" to "calendar.rem30min",
            "1h" to "calendar.rem1h", "1day" to "calendar.rem1day",
        )
        private val STAGES = setOf("none", "mine", "all")
        /** The sources the day map expands (own, house, invitations); the rest stand at their day. */
        private const val EXPANDED = 3
        private const val MAX_ROUNDS = 10
        /** Days from today the conflict check looks over (`CONFLICT_WINDOW_DAYS`, audit P6-4). */
        const val CONFLICT_WINDOW_DAYS = 90
        /** `SPAN_FIELDS` (day-core.ts): what the span and recurrence rules read of an appointment. */
        internal val SPAN_FIELDS = listOf("date", "startTime", "duration", "endDate", "customDurationMinutes", "spanMode", "rrule", "exdates", "skipDays")
        /** The other members `findConflicts` hands over, an absent one as the `undefined` mark. */
        private val CONFLICT_FIELDS = listOf("id", "withdrawal", "revoked", "organizerAttending", "priority")

        /** Today on this device's clock (YYYY-MM-DD), as the web's `toDateStr(new Date())`. */
        /** [storageRefusal]: no room left on the device. */
        const val STORAGE_FULL = "full"

        fun today(): String = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.ROOT).format(java.util.Date())
        /** How deep an id is read (`ID_LEVELS`, calendar-room-tasks-bridge.ts). */
        private const val ID_LEVELS = 16

        /** `collate`: the rank of each text in the platform's order, one rank for texts it calls equal. */
        internal fun collate(texts: JSONArray): JSONArray {
            val c = java.text.Collator.getInstance(java.util.Locale.getDefault())
            val list = (0 until texts.length()).map { texts.optString(it) }
            val sorted = list.sortedWith { a, b -> c.compare(a, b) }
            val rank = HashMap<String, Int>()
            var r = -1
            var prev: String? = null
            for (t in sorted) {
                if (prev == null || c.compare(prev, t) != 0) r++
                rank.putIfAbsent(t, r)
                prev = t
            }
            return JSONArray(list.map { rank[it] })
        }
        private val UNDEF: JSONObject get() = JSONObject().put("\u0000u", 1)

        /**
         * The local day (YYYY-MM-DD) of a date text as `new Date(t)` reads the
         * shapes the app stores: an ISO stamp with `Z` or an offset (with or
         * without milliseconds), a date-time without zone (local time) and a
         * date alone (UTC midnight); null where it does not read. A platform
         * clock answer, no rule.
         */
        internal fun localDay(t: String): String? =
            parseStamp(t)?.let { java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.ROOT).format(it) }

        /** `new Date(t)` for the shapes named at [localDay]. */
        internal fun parseStamp(t: String): java.util.Date? {
            val utc = java.util.TimeZone.getTimeZone("UTC")
            val shapes = listOf(
                "yyyy-MM-dd'T'HH:mm:ss.SSSXXX" to null, "yyyy-MM-dd'T'HH:mm:ssXXX" to null, "yyyy-MM-dd'T'HH:mmXXX" to null,
                "yyyy-MM-dd'T'HH:mm:ss.SSS" to java.util.TimeZone.getDefault(), "yyyy-MM-dd'T'HH:mm:ss" to java.util.TimeZone.getDefault(),
                "yyyy-MM-dd'T'HH:mm" to java.util.TimeZone.getDefault(), "yyyy-MM-dd" to utc,
            )
            for ((shape, zone) in shapes) {
                val f = java.text.SimpleDateFormat(shape, java.util.Locale.ROOT).apply { isLenient = false; if (zone != null) timeZone = zone }
                val pos = java.text.ParsePosition(0)
                val at = f.parse(t, pos) ?: continue
                if (pos.index == t.length) return at
            }
            return null
        }
        private val WATCHED = setOf(CARD_APP, CARD_ACCOUNT, CARD_PEOPLE, CARD_DAY, CARD_HOUSE, CARD_CIRCLE, CARD_COOKING)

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
            // „Tag" names the whole appointment's end, not the piece's (4927).
            copy.put(
                DayCards.WINDOW,
                JSONObject().put("startTime", ev.opt("startTime")).put("duration", ev.opt("duration")).put("customDurationMinutes", ev.opt("customDurationMinutes")),
            )
            if (!change.has("allDay")) {
                copy.put("startTime", change.opt("startTime"))
                change.optJSONObject("dur")?.let { dur -> dur.keys().forEach { k -> copy.put(k, dur.opt(k)) } }
            }
            copy.put("segment", seg)
            return copy
        }
    }
}
