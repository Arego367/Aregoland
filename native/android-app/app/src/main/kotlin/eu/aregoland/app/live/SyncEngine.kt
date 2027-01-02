package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.isoMs
import eu.aregoland.app.day.isoNow
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * One kind of data on its way between the person's own devices (the web's
 * `SyncPotSpec`): where it lies here, and nothing else. Which entry wins,
 * deletion notes, history and answers are the engine's and the core's.
 * A pot is announced by its row in the table [SyncPots]; what has no row does
 * not leave this device and is not taken.
 */
internal abstract class SyncPot(val name: String) {
    abstract fun idOf(item: JSONObject): String?

    /** The ISO time of the last real change; empty counts as the epoch. */
    abstract fun stampOf(item: JSONObject): String

    /** Everything that lies here. */
    abstract fun read(): List<JSONObject>

    /** Takes a sibling's entry, newer wins; no word of it goes out again. True when it lies here now. */
    abstract fun take(item: JSONObject): Boolean

    /** The same; [live] = a change as it happens, not what was fetched later (the web's `ctx.live`). */
    open fun take(item: JSONObject, live: Boolean): Boolean = take(item)

    /** What leaves for the siblings where it is more than what lies here; runs on the engine's thread. */
    open fun outgoing(item: JSONObject): JSONObject = item

    /** A deletion wins over every edit here, whenever it was made (`removalFinal`). */
    open val removalFinal: Boolean get() = false

    /** Of a state it is taken after the others. */
    open val last: Boolean get() = false

    /** What goes by notes this pot reads itself (`pruneNoted`): how many went; null = by id and stamp, as for the others. */
    open fun pruneNoted(): Int? = null

    /**
     * This row came to the app after its store: what already lay here is
     * entered in the history once, so a sibling's next „what is new since …"
     * brings it (`syncBackfillOnce`).
     */
    open val late: Boolean get() = false

    /** What lies here counts as sent, once before the first change (`wireValueSpec`). */
    open fun wire() = Unit

    /** Takes an entry out, no word of it goes out again. True when something went. */
    abstract fun drop(id: String): Boolean
}

/** A pot cannot take an entry now but wants it again (`deferIncomingEntry`, 1730t). */
internal class NotYet : Exception()

/**
 * What travels over the line between the person's own devices (card 2
 * Account Module.md, „Native (Android), what travels between the own devices";
 * cover 4476, part 4476by) — the web's `sync-engine.ts` over
 * [OwnDeviceLine]: a change (`sync_change`), „what is new since …"
 * (`sync_state_request`), the full or partial answer (`sync_state`), and the
 * amounts for the question what a newly joined device brings back
 * (`restore_offer`, 869).
 *
 * Every rule is the core's (card 2 parts `sync` and `restore`): which entry is
 * taken, what a deletion note covers, what an answer carries, how far a
 * sibling's changes are in. Here the pots are read and written, one event
 * after another on one thread of its own.
 */
internal class SyncEngine(private val core: AppCore, private val line: OwnDeviceLine, table: List<SyncPot>) {

    private val pots: Map<String, SyncPot> = table.associateBy { it.name }
    private val thread = Executors.newSingleThreadScheduledExecutor { Thread(it, "own-device-sync").apply { isDaemon = true } }
    private var historyTimer: ScheduledFuture<*>? = null

    @Volatile private var front = false

    /** An own device's state was taken since the start. */
    @Volatile private var heard = false

    init {
        line.stateRequest = ::request
        line.listen { event, from -> run { taken(event, from) } }
        engine = this
        run { again() }
        for (p in table) run { p.wire() }
        for (p in table) if (p.late) run { backfill(p) }
    }

    // ── from outside, any thread ───────────────────────────────────────────

    fun start() {
        front = true
    }

    /** The app left the front: a waiting history is written before it can be frozen. */
    fun stop() {
        front = false
        run { flushHistory() }
    }

    fun close() {
        if (engine === this) engine = null
        run { flushHistory() }
        runCatching { thread.shutdown() }
    }

    /** The core noted the change of [id] and says how it goes ([plan]); [item] where the pot itself does not hold all of it. */
    private fun changed(pot: String, id: String, plan: JSONObject, item: JSONObject?) = run {
        if (plan.optBoolean("arm")) armHistory()
        if (!plan.optBoolean("send")) return@run
        val spec = pots[pot] ?: return@run
        val now = spec.outgoing(item ?: spec.read().firstOrNull { spec.idOf(it) == id } ?: return@run)
        val event = JSONObject().put("type", "sync_change").put("pot", pot).put("op", "upsert").put("id", id).put("item", now)
            .put("updatedAt", plan.optString("updatedAt")).put("at", plan.opt("at")).put("origin", core.ownDeviceName()).put("ts", plan.optString("ts"))
        // Only for who is there now: it does not wait in the outbox.
        if (plan.optBoolean("vol")) event.put("vol", true)
        line.broadcast(event)
    }

    private fun removed(pot: String, plan: JSONObject) = run {
        if (plan.optBoolean("arm")) armHistory()
        if (pot !in pots) return@run
        for (s in rows(plan.optJSONArray("sends"))) {
            line.broadcast(
                JSONObject().put("type", "sync_change").put("pot", pot).put("op", "remove").put("id", s.optString("id"))
                    .put("updatedAt", s.optString("updatedAt")).put("origin", core.ownDeviceName()).put("ts", s.optString("ts")),
            )
        }
    }

    /** A pot has its row now and was passed over before: every sibling is asked for its full state again (card 2 `sync` `passedHere`). */
    private fun again() {
        if (act(JSONObject().put("op", "passedHere").put("pots", JSONArray(pots.keys))) == true) Log.i(TAG, "a passed pot has its row now: full states again")
    }

    /**
     * `syncBackfillOnce`: noted only, not sent one by one — no line stands yet
     * at the start, and hundreds of entries would fill the outbox. The
     * siblings fetch them when the line opens. Marker and amount are the
     * core's (card 2 `sync`).
     */
    private fun backfill(spec: SyncPot) {
        if (act(JSONObject().put("op", "backfillStart").put("pot", spec.name)) != true) return
        val all = spec.read()
        val n = (ask(JSONObject().put("q", "backfillTake").put("len", all.size).put("cap", "Infinity")) as? Number)?.toInt() ?: return
        val origin = core.ownDeviceName()
        var noted = 0
        for (item in all.take(n)) {
            val id = spec.idOf(item)?.ifEmpty { null } ?: continue
            act(
                JSONObject().put("op", "upsert").put("pot", spec.name).put("id", id).put("stamp", spec.stampOf(item))
                    .put("hidden", false).put("vol", false).put("origin", origin).put("resend", false),
            )
            noted++
        }
        if (noted > 0) flushHistory()
        act(JSONObject().put("op", "backfillDone").put("pot", spec.name))
        if (noted > 0) Log.i(TAG, "backfill ${spec.name}: $noted")
    }

    // ── asking ─────────────────────────────────────────────────────────────

    /** Null while the question what to bring back is open: nothing is fetched before the person chose. */
    private fun request(peer: String, forceFull: Boolean): JSONObject? {
        val ask = restore(JSONObject().put("q", "stateRequest").put("peer", peer).put("forceFull", forceFull)) as? JSONObject ?: return null
        val out = JSONObject().put("type", "sync_state_request").put("since", ask.opt("since") ?: JSONObject.NULL)
        (ask.opt("restore").orNull() as? String)?.let { out.put("restore", JSONObject(it)) }
        return out.put("ts", isoNow())
    }

    // ── what comes in ──────────────────────────────────────────────────────

    private fun taken(event: JSONObject, from: String) {
        when (event.optString("type")) {
            "sync_change" -> change(event, from)
            "sync_state" -> {
                if (questionOpen()) return Unit.also { Log.i(TAG, "${from.takeLast(8)} state dropped: the question is open") }
                state(event, from)
                if (event.optBoolean("full")) line.initialReceived()
            }
            "sync_state_request" -> {
                val since = event.opt("since") as? Number
                val reply = stateSince(since, event.optJSONObject("restore")).put("origin", core.ownDeviceName())
                    // 2780: which fetch this answers; null says „asked without a stamp".
                    .put("answers", event.optJSONObject("restore")?.opt("ask") as? String ?: JSONObject.NULL)
                line.sendTo(from, reply)
                Log.i(TAG, "${from.takeLast(8)} answered: ${if (reply.optBoolean("full")) "full" else "since $since"} pots=${reply.optJSONObject("pots")?.length()}")
            }
            "restore_offer_request" -> if (act(JSONObject().put("op", "offerServe").put("from", from)) == true) {
                line.sendTo(from, JSONObject().put("type", "restore_offer").put("device", core.ownDeviceName()).put("pots", offer()).put("ts", isoNow()))
            }
            "restore_offer" -> if (questionOpen()) {
                val offer = JSONObject().put("deviceId", from).put("deviceName", event.opt("device") as? String ?: "")
                    .put("pots", event.optJSONObject("pots") ?: JSONObject()).put("at", System.currentTimeMillis())
                core.act(CARD_ACCOUNT, JSONObject().put("restore", JSONObject().put("op", "noteOffer").put("offer", offer.toString())).toString())
                Log.i(TAG, "${from.takeLast(8)} offers ${event.optJSONObject("pots")?.length()} pots")
            }
        }
    }

    private fun change(event: JSONObject, from: String) {
        val pot = event.optString("pot")
        val origin = event.opt("origin") as? String ?: ""
        if (event.optString("op") == "remove") {
            val at = listOf("updatedAt", "ts").map { isoMs(event.optString(it)) }.firstOrNull { it != 0L } ?: System.currentTimeMillis()
            val done = removal(pot, event.opt("id") as? String, JSONObject().put("at", at), origin)
            if (done.applied) Log.i(TAG, "${from.takeLast(8)} change taken: $pot remove")
            return
        }
        val at = event.opt("at") as? Number
        // 869/1708: held while the question is open (the sibling answers it with its state), dropped where it was chosen away.
        val gate = restore(JSONObject().put("q", "changeGate").put("pot", pot).put("at", at ?: JSONObject.NULL))
        if (gate != "take") return Unit.also { Log.i(TAG, "${from.takeLast(8)} change of $pot: $gate") }
        val item = event.optJSONObject("item") ?: return
        val done = entry(pot, item, origin, at, live = true)
        Log.i(TAG, "${from.takeLast(8)} change of $pot: ${done.outcome}")
    }

    /** What became of an entry; `missed` = wanted but not in, it has to come again (1708). */
    private class Outcome(val outcome: String, val why: String?) {
        val applied get() = outcome == "applied"
    }

    private fun outcome(v: JSONObject?): Outcome {
        if (v?.optBoolean("arm") == true) armHistory()
        return Outcome(v?.optString("outcome") ?: "missed", v?.opt("why").orNull() as? String)
    }

    private fun entry(pot: String, item: JSONObject, origin: String, at: Number?, live: Boolean = false): Outcome {
        val spec = pots[pot]
        val id = spec?.idOf(item)?.ifEmpty { null }
        val plan = ask(
            JSONObject().put("q", "entryPlan").put("pot", pot).put("known", spec != null).put("id", id ?: JSONObject.NULL)
                .put("ts", if (spec != null && id != null) isoMs(spec.stampOf(item)) else 0L),
        ) as? JSONObject
        if (plan?.optBoolean("go") != true || spec == null || id == null) return outcome(plan)
        var later = false
        val (applied, refused) = write {
            try {
                spec.take(item, live)
            } catch (e: NotYet) {
                later = true
                false
            }
        }
        return outcome(
            act(
                JSONObject().put("op", "entryDone").put("pot", pot).put("id", id).put("origin", origin).put("accepted", true)
                    .put("rejected", refused).put("applied", applied).put("deferred", later).apply { if (at != null) put("changed", at) },
            ) as? JSONObject,
        )
    }

    private fun removal(pot: String, id: String?, at: JSONObject, origin: String): Outcome {
        val spec = pots[pot]
        val start = JSONObject().put("op", "removalStart").put("pot", pot).put("known", spec != null).put("id", id ?: JSONObject.NULL)
        for (k in at.keys()) start.put(k, at.get(k))
        // 2912x: a removal older than the last edit here loses.
        if (spec != null && id != null && !spec.removalFinal) runCatching { spec.read() }.getOrNull()?.firstOrNull { spec.idOf(it) == id }?.let { start.put("localTs", isoMs(spec.stampOf(it))) }
        val go = act(start) as? JSONObject
        if (go?.optBoolean("go") != true || spec == null || id == null) return outcome(go)
        val (gone, refused) = write { spec.drop(id) }
        return outcome(
            act(JSONObject().put("op", "removalDone").put("pot", pot).put("id", id).put("origin", origin).put("at", go.opt("at")).put("rejected", refused).put("removed", gone)) as? JSONObject,
        )
    }

    /** Runs a pot's write: did it take, and did the store refuse it (then the entry has to come again). */
    private fun write(work: () -> Boolean): Pair<Boolean, Boolean> = try {
        work() to false
    } catch (e: CoreFault.Store) {
        Log.w(TAG, "the store refused an entry")
        false to true
    } catch (e: Exception) {
        // An entry the core cannot read never fits: declined, the others go on.
        Log.w(TAG, "an entry was not readable: ${e::class.simpleName}")
        false to false
    }

    private fun state(event: JSONObject, from: String) {
        val full = event.optBoolean("full")
        val origin = event.opt("origin") as? String ?: ""
        val notesRefused = event.optJSONObject("tombstones")?.let { notes ->
            runCatching { act(JSONObject().put("op", "merge").put("incoming", notes.toString()).put("allowed", JSONObject.NULL)) }.isFailure
        } ?: false
        val incoming = event.optJSONObject("pots") ?: JSONObject()
        val lists = incoming.keys().asSequence().mapNotNull { k -> incoming.optJSONArray(k)?.let { k to it } }.toList().sortedBy { pots[it.first]?.last == true }
        val misses = JSONArray()
        fun miss(pot: String, why: String?) {
            misses.put(JSONArray().put(pot).put(why ?: UNKNOWN_POT))
        }
        // A pot without a row here is passed over and noted, so it holds no watermark; not noted = missed.
        val passed = mutableMapOf<String, Boolean>()
        fun pass(pot: String) {
            if (!passed.getOrPut(pot) { act(JSONObject().put("op", "pass").put("pot", pot)) == true }) miss(pot, UNKNOWN_POT)
        }
        val asked = JSONArray()
        for ((pot, items) in lists) {
            val spec = pots[pot]
            val q = JSONObject().put("pot", pot).put("known", spec != null).put("changedAt", event.optJSONObject("changedAt")?.optJSONObject(pot) ?: JSONObject())
            if (spec == null) q.put("n", items.length())
            else q.put("ids", JSONArray((0 until items.length()).map { items.optJSONObject(it)?.let(spec::idOf)?.ifEmpty { null } ?: JSONObject.NULL }))
            asked.put(q)
        }
        val plan = (ask(JSONObject().put("q", "statePlan").put("from", from).put("full", full).put("pots", asked)) as? JSONObject)?.optJSONArray("pots")
            ?: return Unit.also { Log.w(TAG, "${from.takeLast(8)} state: no plan") }
        var applied = 0
        var removed = 0
        lists.forEachIndexed { k, (pot, items) ->
            val p = plan.optJSONObject(k) ?: return@forEachIndexed
            val each = p.optJSONArray("items")
            if (each == null) {
                if (p.optBoolean("missed")) pass(pot)
                return@forEachIndexed
            }
            for (i in 0 until items.length()) {
                val v = each.optJSONObject(i) ?: continue
                if (v.optBoolean("drop")) continue
                val item = items.optJSONObject(i) ?: continue
                val done = entry(pot, item, origin, v.opt("at") as? Number)
                if (done.applied) applied++ else if (done.outcome == "missed") miss(pot, done.why)
            }
        }
        val removes = event.optJSONObject("removes") ?: JSONObject()
        for (pot in removes.keys()) for (e in rows(removes.optJSONArray(pot))) {
            val id = e.opt("id") as? String ?: continue
            val done = removal(pot, id, JSONObject().apply { e.opt("at").orNull()?.let { put("rawAt", it) } }, origin)
            if (done.applied) removed++ else if (done.outcome == "missed") { if (pot in pots) miss(pot, done.why) else pass(pot) }
        }
        // A full state's deletion notes may cover entries that lie here.
        if (full) for (spec in pots.values) removed += prune(spec)
        val end = JSONObject().put("op", "stateEnd").put("from", from).put("full", full).put("notesRefused", notesRefused).put("misses", misses)
        for (k in listOf("answers", "maxSeq")) if (event.has(k)) end.put(k, event.get(k))
        val done = act(end) as? JSONObject
        Log.i(TAG, "${from.takeLast(8)} state ${if (full) "full" else "since"}: taken=$applied removed=$removed missed=${misses.length()} passed=${passed.count { it.value }} ${done?.opt("ev").orNull() ?: ""}")
        if (done?.optBoolean("complete") == true) core.act(CARD_ACCOUNT, JSONObject().put("restore", JSONObject().put("op", "complete")).toString())
        heard = true
    }

    private fun prune(spec: SyncPot): Int {
        runCatching { spec.pruneNoted() }.onFailure { Log.w(TAG, "notes of ${spec.name} not swept: ${it::class.simpleName}") }.getOrDefault(0)?.let { return it }
        val all = spec.read()
        val items = JSONArray(all.map { item -> spec.idOf(item).orEmpty().let { id -> JSONArray().put(id).put(if (id.isEmpty()) 0L else isoMs(spec.stampOf(item))) } })
        val covered = ask(JSONObject().put("q", "pruneIds").put("pot", spec.name).put("items", items)) as? JSONArray ?: return 0
        return (0 until covered.length()).count { n -> spec.idOf(all[covered.getInt(n)])?.let { id -> write { spec.drop(id) }.first } == true }
    }

    // ── answers ────────────────────────────────────────────────────────────

    private class Read(val pot: SyncPot) {
        val items = pot.read()
        val ids = items.map { pot.idOf(it)?.ifEmpty { null } }

        /** No separated profile on this device yet (4476cf): nothing has to stay here. */
        fun asked(): JSONObject = JSONObject().put("ids", JSONArray(ids.map { it ?: JSONObject.NULL })).put("home", JSONArray(ids.map { false }))
    }

    /** `buildStateSince`: what is new since the asker's mark, or everything where the history does not reach back. */
    private fun stateSince(since: Number?, restore: JSONObject?): JSONObject {
        val mark = since ?: JSONObject.NULL
        val history = ask(JSONObject().put("q", "historySince").put("since", mark)) as? JSONObject
        if (history == null || history.optBoolean("full")) return fullState(restore)
        val rows = rows(history.optJSONArray("rows"))
        val read = rows.mapNotNull { pots[it.optString("pot")] }.distinct().associate { it.name to Read(it) }
        val potsIn = JSONObject().apply { for ((name, r) in read) put(name, r.asked()) }
        val delta = ask(
            JSONObject().put("q", "deltaPlan").put("pots", potsIn).put("rowHome", JSONArray(rows.map { false })).put("since", mark),
        ) as? JSONObject
        if (delta == null || delta.optBoolean("full")) return fullState(restore)
        val state = JSONObject()
        val changedAt = JSONObject()
        val removes = JSONObject()
        for (p in rows(delta.optJSONArray("picks"))) {
            val pot = p.optString("pot")
            val id = p.optString("id")
            if (p.has("item")) {
                list(state, pot).put(read.getValue(pot).items[p.getInt("item")])
                map(changedAt, pot).put(id, p.opt("c"))
            } else {
                list(removes, pot).put(JSONObject().put("id", id).put("at", p.opt("at")))
            }
        }
        return JSONObject().put("type", "sync_state").put("full", false).put("maxSeq", delta.opt("seq")).put("pots", state).put("changedAt", changedAt)
            .put("removes", removes).put("tombstones", notes(delta.optJSONArray("touched") ?: JSONArray())).put("ts", isoNow())
    }

    /** `buildFullState`; [restore] is the asker's choice what comes back. */
    private fun fullState(restore: JSONObject?): JSONObject {
        val read = pots.values.map(::Read)
        val q = JSONObject().put("q", "fullPlan").put("needId", false).put("origins", false).put("pots", JSONArray(read.map { it.asked().put("pot", it.pot.name) }))
        restore?.let { q.put("restore", it.toString()) }
        val plan = ask(q) as JSONObject
        val picks = plan.getJSONArray("pots")
        val state = JSONObject()
        val changedAt = JSONObject()
        read.forEachIndexed { k, r ->
            val pick = picks.getJSONObject(k)
            val keep = pick.getJSONArray("keep")
            for (i in 0 until keep.length()) list(state, r.pot.name).put(r.items[keep.getInt(i)])
            val at = pick.getJSONArray("changedAt")
            for (i in 0 until at.length()) at.getJSONArray(i).let { map(changedAt, r.pot.name).put(it.getString(0), it.get(1)) }
        }
        return JSONObject().put("type", "sync_state").put("full", true).put("maxSeq", plan.opt("maxSeq")).put("pots", state).put("changedAt", changedAt)
            .put("tombstones", notes(JSONArray(pots.keys))).put("ts", isoNow())
    }

    private fun notes(names: JSONArray): JSONObject {
        val text = ask(JSONObject().put("q", "export").put("pots", names))
        return text as? JSONObject ?: (text as? String)?.let(::JSONObject) ?: JSONObject()
    }

    /** `buildRestoreOffer`: per pot how many, how big and from when — no content, no ids. */
    private fun offer(): JSONObject {
        val read = JSONArray()
        for (spec in pots.values) {
            val items = runCatching { spec.read() }.getOrNull() ?: continue
            read.put(JSONObject().put("pot", spec.name).put("sizes", JSONArray(items.map { it.toString().length })).put("ats", JSONArray(items.map(spec::stampOf))))
        }
        val out = JSONObject()
        val rows = ask(JSONObject().put("q", "restoreOffer").put("pots", read)) as? JSONArray ?: return out
        for (i in 0 until rows.length()) rows.getJSONArray(i).let { out.put(it.getString(0), it.get(1)) }
        return out
    }

    // ── the history ────────────────────────────────────────────────────────

    /** 3660: written a moment later, once for everything that came meanwhile. */
    private fun armHistory() {
        if (!front) return flushHistory()
        if (historyTimer == null) historyTimer = thread.schedule({ guarded { flushHistory() } }, HISTORY_SAVE_MS, TimeUnit.MILLISECONDS)
    }

    private fun flushHistory() {
        historyTimer?.cancel(false)
        historyTimer = null
        act(JSONObject().put("op", "historyFlush"))
    }

    // ── the core and small things ──────────────────────────────────────────

    private fun ask(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "sync", q).orNull()

    private fun act(a: JSONObject): Any? = JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("sync", a).toString())).nextValue().orNull()

    private fun restore(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "restore", q).orNull()

    private fun questionOpen(): Boolean = restore(JSONObject().put("q", "open")) == true

    private fun list(o: JSONObject, key: String): JSONArray = o.optJSONArray(key) ?: JSONArray().also { o.put(key, it) }

    private fun map(o: JSONObject, key: String): JSONObject = o.optJSONObject(key) ?: JSONObject().also { o.put(key, it) }

    private fun rows(a: JSONArray?): List<JSONObject> = (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) }

    /** On the engine's thread; after [close] nothing runs any more. */
    private fun run(work: () -> Unit) {
        runCatching { thread.execute { guarded(work) } }
    }

    private fun guarded(work: () -> Unit) {
        runCatching(work).onFailure { Log.w(TAG, "own device sync", it) }
    }

    internal companion object {
        private const val TAG = "SyncEngine"

        /** `MissWhy` of a pot this version has no row for. */
        private const val UNKNOWN_POT = "unbekannter Topf"

        /** `HISTORY_SAVE_DELAY_MS`. */
        private const val HISTORY_SAVE_MS = 2_000L

        /** The engine of the open core (one per process); null before the line exists. */
        @Volatile private var engine: SyncEngine? = null

        fun toldChanged(pot: String, id: String, plan: JSONObject, item: JSONObject?) {
            engine?.changed(pot, id, plan, item)
        }

        fun siblingHeard(): Boolean = engine?.heard == true

        fun toldAllRead() {
            engine?.line?.wakeSeen()
        }

        fun toldRemoved(pot: String, plan: JSONObject) {
            engine?.removed(pot, plan)
        }
    }
}

/** The own device's name as the siblings read it (`getOwnDeviceName`). */
internal fun AppCore.ownDeviceName(): String = ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "deviceName")).orNull() as? String ?: ""

/**
 * `syncUpsert`: the entry [id] of [pot] is new or changed here, with its own
 * [stamp] (`updatedAt`) — noted in the account's history and sent to the own
 * devices. Called AFTER the store took it. A pot without a row in [SyncPots]
 * is noted only. [item] where the pot does not hold all that travels.
 * [waits] = it waits for a device that is off (the web's `volatileItem` says no).
 */
internal fun AppCore.syncChanged(pot: String, id: String, stamp: String, item: JSONObject? = null, waits: Boolean = true) {
    val note = JSONObject().put("op", "upsert").put("pot", pot).put("id", id).put("stamp", stamp)
        .put("hidden", false).put("vol", !waits).put("origin", ownDeviceName()).put("resend", false)
    val plan = JSONTokener(act(CARD_ACCOUNT, JSONObject().put("sync", note).toString())).nextValue() as? JSONObject ?: return
    SyncEngine.toldChanged(pot, id, plan, item)
}

/** `syncRemove`: the entry [id] of [pot] is gone; the deletion note keeps every device from bringing it back. */
internal fun AppCore.syncRemoved(pot: String, id: String) {
    val note = JSONObject().put("op", "remove").put("pot", pot).put("ids", JSONArray().put(id)).put("many", false)
        .put("origin", ownDeviceName()).put("at", System.currentTimeMillis()).put("hidden", JSONArray().put(false))
    val plan = JSONTokener(act(CARD_ACCOUNT, JSONObject().put("sync", note).toString())).nextValue() as? JSONObject ?: return
    SyncEngine.toldRemoved(pot, plan)
}

/** `syncRemoveMany`; not [live]: noted for the next meeting, no packet each (the siblings hear of these by one note already). */
internal fun AppCore.syncRemovedMany(pot: String, ids: List<String>, live: Boolean) {
    val note = JSONObject().put("op", "remove").put("pot", pot).put("ids", JSONArray(ids)).put("many", true)
        .put("origin", ownDeviceName()).put("at", System.currentTimeMillis()).put("hidden", JSONArray(ids.map { !live }))
    val plan = JSONTokener(act(CARD_ACCOUNT, JSONObject().put("sync", note).toString())).nextValue() as? JSONObject ?: return
    SyncEngine.toldRemoved(pot, plan)
}

/** Whether an own device has told this one what is new since the app started. */
internal fun AppCore.siblingHeard(): Boolean = SyncEngine.siblingHeard()

/** Nothing unread is left on this device: a sleeping own device may take its message notices away. */
internal fun AppCore.allRead() = SyncEngine.toldAllRead()
