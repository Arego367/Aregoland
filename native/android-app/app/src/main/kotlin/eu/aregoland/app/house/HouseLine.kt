package eu.aregoland.app.house

import android.util.Log
import eu.aregoland.app.account.OwnSession
import eu.aregoland.app.core.CARD_HOUSE
import eu.aregoland.app.live.LineSelf
import eu.aregoland.app.live.syncChanged
import eu.aregoland.app.people.NameFacts
import eu.aregoland.core.AppCore
import eu.aregoland.core.ChangeListener
import eu.aregoland.core.HouseSide
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * What this device sends into a house (card 6 6.23 „Native", cover 4478cy).
 * What goes to whom is the core's answer ([AppCore.houseMessage],
 * [AppCore.houseAsked], [AppCore.houseShown], [AppCore.houseOwed],
 * [AppCore.houseOpened]); here it is carried: each sending on its own through
 * [AppCore.houseSend], one after the other, over the house's own line
 * ([HouseNodes]) and nowhere else: our server sees none of it (4478gs). The core
 * waits a moment for a line on its way; without one the sending did not go and is
 * not kept — who missed one asks when the line opens. Only a closed house is told again until every
 * member has acknowledged it, and my leave until its founder answered.
 *
 * My channel keys follow the readers (4478ax, the web's
 * `sender-key-reader-watch.ts`): after every change of the houses the core looks
 * whether a device that holds one no longer reads there, and gives a fresh one to
 * those who do ([AppCore.houseKeys]).
 *
 * My own devices stand in each house as one signed list (4478di, the web's
 * `space-member-devices-sync.ts`): made anew when the account's list changed,
 * sent to the members and to the house's node ([AppCore.houseOwnDevices]).
 */
class HouseLine(
    private val core: AppCore,
    private val self: LineSelf,
    private val session: OwnSession,
    /** The word for a house without a name (`spaces.unnamedHouse`). */
    private val unnamed: String,
) {
    /** One thread: a house's sendings keep their order. */
    private val runner = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "house-line").apply { isDaemon = true } }
    private var owedWait = OWED_FIRST_MS
    private var owedNext: ScheduledFuture<*>? = null
    /** The house whose page is open, and when it asks again. */
    @Volatile private var open: String? = null
    private var askNext: ScheduledFuture<*>? = null
    /** 4478cz: the houses' own lines — the one way of a sending. */
    var nodes: HouseNodes? = null

    /** The server's list of my account's devices; null until it named this one. */
    @Volatile private var cluster: List<String>? = null

    private var keysNext: ScheduledFuture<*>? = null
    private val watch = core.subscribe(object : ChangeListener {
        override fun changed(card: UByte) {
            // Nothing may leave a callback the core calls (4477ay).
            if (card == CARD_HOUSE) runCatching {
                keysSoon()
                ownSoon()
            }
        }
    })

    /** Several changes in a row are one look. */
    @Synchronized
    private fun keysSoon() {
        if (keysNext?.isDone == false) return
        keysNext = later(KEYS_GAP_MS) { keysFollow() }
    }

    private var ownNext: ScheduledFuture<*>? = null

    /** What changed of a house goes to my other devices ([OwnHousePot], 4478dc); a burst of changes is one entry. */
    @Synchronized
    private fun ownSoon() {
        if (ownNext?.isDone == false) return
        ownNext = later(OWN_GAP_MS) {
            val all = JSONArray(core.houseOwnScan(side))
            for (i in 0 until all.length()) all.getJSONObject(i).let { one ->
                // A state is offered whole at every meeting: only a leave and a closing wait for a device that is off.
                core.syncChanged(POT_OWN_HOUSE, one.getString("id"), one.optString("updatedAt"), one, waits = !one.has("payload"))
            }
            if (all.length() > 0) Log.i(TAG, "${all.length()} houses changed for my other devices")
        }
    }

    init {
        ownSoon()
    }

    private fun keysFollow() {
        val me = self.me() ?: return
        val line = session.ensure() ?: return
        val done = JSONObject(core.houseKeys("left", null, null, me, line, nodes?.current(), self.olm, side))
        val fresh = done.optJSONArray("rotated")?.length() ?: 0
        if (fresh > 0) Log.i(TAG, "fresh keys for $fresh channels: held ${done.opt("held")}, missed ${done.opt("missed")}")
    }

    /** The answers the core asks of this device ([HouseSide]). */
    internal val side = object : HouseSide {
        // Nothing may leave a callback the core calls (4477ay).
        override fun answer(rule: String, args: String): String? = try {
            when (rule) {
                "identity" -> self.me()?.let { me -> self.publicJwk()?.let { JSONObject().put("deviceId", me).put("publicKeyJwk", it).toString() } }
                "bundle" -> self.bundle()
                "ownName" -> houseText(ownName(told(args, 0) as? String))
                // Whoever reads this list may see my name, or it goes in without (3005e).
                "listName" -> houseText((told(args, 1) as? JSONArray)?.takeIf { ids -> self.nameMayReach((0 until ids.length()).map { ids.optString(it) }) }?.let { ownName(told(args, 0) as? String) }.orEmpty())
                "unnamedHouse" -> houseText(unnamed)
                "signDevice" -> (JSONTokener(JSONArray(args).getString(0)).nextValue() as? String)?.let(self::sign)?.let(::houseText)
                else -> houseRule(rule, JSONArray(args))?.let(::houseText)
            }
        } catch (e: Throwable) {
            Log.w(TAG, "no answer for $rule: ${e.javaClass.simpleName}")
            null
        }
    }

    private fun told(args: String, at: Int): Any? = (JSONArray(args).opt(at) as? String)?.let { JSONTokener(it).nextValue() }

    /** `ownShareableNameAs`. */
    private fun ownName(me: String?): String =
        NameFacts(core).names("ownAs", JSONObject().put("id", me ?: JSONObject.NULL), me.orEmpty()) as? String ?: ""

    /** Sends each of [sendings], the core's list. */
    fun send(house: String, sendings: JSONArray?) {
        for (i in 0 until (sendings?.length() ?: 0)) sendings?.optJSONObject(i)?.let { one -> run { post(house, one) } }
    }

    /**
     * Each of [messages], the core's list, sealed to the nodes of [house]
     * (4478au): they keep it for who is away. No node, or none that takes it:
     * nothing is kept here, the members' own lines carry it.
     */
    fun toNodes(house: String, messages: JSONArray?) {
        for (i in 0 until (messages?.length() ?: 0)) messages?.optJSONObject(i)?.let { one ->
            run {
                val me = self.me() ?: return@run
                val line = session.ensure() ?: return@run
                val done = JSONObject(core.houseNodeSend(house, one.toString(), me, line, nodes?.current(), self.olm, side))
                Log.i(TAG, "${house.takeLast(8)} ${one.optString("kind")} to its nodes: ${done.opt("took")} of ${done.opt("nodes")}")
            }
        }
    }

    /**
     * The line to [house]'s node came open: what waited for it goes now, and the
     * house is asked for what was said meanwhile — also without its page, Alltag
     * shows its appointments, names and colours (4478gy; the core's five-minute gate). Of a [cleared] house only its
     * closing or my leave still waits. [without]: the node holds no house yet, it
     * gets the whole one whatever this device sent before.
     */
    fun houseOpen(house: String, cleared: Boolean, without: Boolean = false) = run {
        owedWait = OWED_FIRST_MS
        owed(house)
        if (cleared) return@run
        // 5530jo: the node lets a new device of mine in by this list, without the founder.
        nodes?.current()?.let { if (core.houseTellOwnDevices(house, it, side)) Log.i(TAG, "${house.takeLast(8)} my devices to its node") }
        if (open == house) ask(house, "back") else if (!askJoined(house)) askOnce(house, "open")
        version(house, null)
        if (without || stateOwed.containsKey(house)) stateSoon(house)
        keysSoon()
    }

    // ── the whole house to its node (`node-house-state.ts`) ────────────────

    /** My other devices in reach now: one of the founder's devices acts at a time. */
    @Volatile var present: () -> List<String> = { emptyList() }
    /** On [runner]: a house whose node is told in a moment, and one whose node did not take it, with the wait. */
    private val stateNext = HashMap<String, ScheduledFuture<*>?>()
    private val stateOwed = HashMap<String, Pair<Double, ScheduledFuture<*>?>>()
    private val stateSent = HashSet<String>()

    /** One send per burst: a change goes to every member in a row, the node gets the latest state once. */
    private fun stateSoon(house: String) {
        if (stateNext[house]?.isDone == false) return
        stateNext[house] = later(STATE_GAP_MS) { stateToNodes(house) }
    }

    private fun stateToNodes(house: String) {
        stateNext.remove(house)
        val before = stateOwed.remove(house)
        before?.second?.cancel(false)
        stateSent += house
        val me = self.me() ?: return
        val server = session.ensure() ?: return
        val done = JSONObject(core.houseStateToNodes(house, me, present(), before?.first, server, nodes?.current(), self.olm, side))
        if (done.optInt("took") + done.optInt("missed") > 0) Log.i(TAG, "${house.takeLast(8)} whole house to its nodes: took ${done.opt("took")}, missed ${done.opt("missed")}")
        if (done.isNull("next")) return
        val wait = done.getDouble("next")
        stateOwed[house] = wait to later(wait.toLong()) { stateToNodes(house) }
    }

    /** My account's devices changed, or the server listed them ([listed]): my houses hear it. */
    fun ownDevices(listed: List<String>? = null) = run {
        listed?.let { cluster = it }
        renewDevices(null)
    }

    /** An own device can be sealed to now: it gets its houses. */
    fun ownDeviceLearned(device: String) = run { deliver(core.houseOwnDeviceLearned(device, side)) }

    private fun renewDevices(house: String?) = deliver(core.houseOwnDevices(house, cluster, nodes?.current(), side))

    private fun deliver(answer: String) {
        val houses = JSONArray(answer)
        for (i in 0 until houses.length()) {
            val one = houses.getJSONObject(i)
            val house = one.getString("house")
            Log.i(TAG, "${house.takeLast(8)} goes out with my devices")
            val sendings = one.getJSONArray("send")
            for (k in 0 until sendings.length()) post(house, sendings.getJSONObject(k))
        }
    }

    /** A house of mine was closed or its closing passed on: what is still owed goes on being told. */
    fun owedSoon() = run { if (owedNext?.isDone != false) owedLater() }

    /** I left a house: those who take me out hear it now, and again until one answered. */
    fun left() = run {
        owedWait = OWED_FIRST_MS
        owed()
    }

    /**
     * I was let into [house] just now: the founder sends its state on his own,
     * and is asked for it once when none came until then (2957cl).
     */
    fun joined(house: String) {
        later(JOINED_ASK_MS) { askJoined(house) }
    }

    /** Asks for the state of a house that let me in and sent none since; any other house is not asked. */
    private fun askJoined(house: String): Boolean = askOnce(house, "joined")

    private fun askOnce(house: String, cause: String): Boolean {
        val me = self.me() ?: return false
        val line = session.ensure() ?: return false
        val done = JSONObject(core.houseAsk(house, me, cause, line, nodes?.current(), side))
        if (done.optBoolean("asked")) Log.i(TAG, "${house.takeLast(8)} asked for its state ($cause), taken ${done.optBoolean("taken")}")
        return done.optBoolean("asked")
    }

    // ── a change is announced (`space-version-probe`, 4478gy) ──────────────

    /** On [runner]: when a house's announced version is asked for. */
    private val versionNext = HashMap<String, ScheduledFuture<*>?>()

    /** A frame of [house]'s meta room came in. */
    fun metaFrame(house: String, frame: JSONObject) = run { version(house, frame) }

    /** [frame] null: the line came open, into the meta room. */
    private fun version(house: String, frame: JSONObject?) {
        val me = self.me() ?: return
        val lines = nodes?.current() ?: return
        val done = JSONObject(core.houseVersionHeard(house, me, frame?.toString(), lines, side))
        done.optJSONArray("send")?.let { a -> for (i in 0 until a.length()) a.optJSONObject(i)?.let { post(house, it) } }
        if (done.has("ask")) versionAskLater(house, done.getLong("ask"))
    }

    private fun versionAskLater(house: String, ms: Long) {
        versionNext[house]?.cancel(false)
        versionNext[house] = later(ms) { versionAsk(house) }
    }

    private fun versionAsk(house: String) {
        val me = self.me() ?: return
        val lines = nodes?.current() ?: return
        val done = JSONObject(core.houseVersionAsk(house, me, lines, side))
        if (done.optBoolean("asked")) Log.i(TAG, "${house.takeLast(8)} a newer version was announced, asked for it")
        if (!done.isNull("next")) versionAskLater(house, done.getLong("next"))
    }

    /**
     * A change of this device to [house] is stored: its room hears the new
     * version, so whoever is there asks for the house, and its node gets it
     * ([AppCore.houseVersionSay], 4478av). Without an open line both wait for the next one.
     */
    fun changed(house: String) = run {
        val me = self.me() ?: return@run
        nodes?.current()?.let { if (core.houseVersionSay(house, me, it, side)) Log.i(TAG, "${house.takeLast(8)} changed here, said so") }
        stateSoon(house)
    }

    /** The page of [house] opened: it hears what it lacks of me, and its founder is asked for the state. */
    fun opened(house: String) {
        open = house
        run {
            val me = self.me() ?: return@run
            val came = JSONObject(core.houseOpened(house, me, side))
            came.optJSONArray("send")?.let { a -> for (i in 0 until a.length()) a.optJSONObject(i)?.let { post(house, it) } }
            renewDevices(house)
            ask(house, "open")
            // Once per run: a state that was owed when the app closed is made up.
            if (house !in stateSent) stateSoon(house)
        }
    }

    /**
     * A sealed message of a house's node (4478eb), opened: the core's answer
     * ([AppCore.houseNodeOpened]). It may ask the server's node list, so never
     * on a thread that must not wait.
     */
    internal fun nodeMessage(frame: JSONObject): JSONObject? {
        val line = session.ensure() ?: return null
        return JSONObject(core.houseNodeOpened(frame.toString(), line, self.olm, side))
    }

    /** What a house's node says of its points (6791bd): the core's answer, null when nobody is signed in. Waits as [nodeMessage]. */
    internal fun pointsFromNode(house: String, node: String, message: String, acts: Boolean, points: HouseSide): JSONObject? {
        val me = self.me() ?: return null
        val line = session.ensure() ?: return null
        return JSONObject(core.housePointsFromNode(house, node, message, me, acts, line, nodes?.current(), self.olm, points))
    }

    /** Its page closed. */
    fun closed(house: String) {
        if (open == house) open = null
    }

    fun stop() {
        open = null
        core.unsubscribe(watch)
        runner.shutdownNow()
    }

    private fun post(house: String, sending: JSONObject) {
        val me = self.me() ?: return
        val line = session.ensure() ?: return
        val done = JSONObject(core.houseSend(house, sending.toString(), me, line, nodes?.current(), self.olm, side))
        val what = if (sending.has("state")) "state" else if (sending.has("key") || sending.has("keys")) "channel key" else (JSONObject(sending.optString("message", "{}")).optString("kind")).ifEmpty { "message" }
        val how = if (done.optBoolean("ok")) "sent" else "not sent: ${done.optString("reason")} ${done.opt("status") ?: ""}"
        Log.i(TAG, "${house.takeLast(8)} $what to ${sending.optString("to").takeLast(8)} $how")
        if (sending.has("state")) stateSoon(house)
    }

    private fun ask(house: String, cause: String) {
        if (open != house) return
        val me = self.me() ?: return
        val line = session.ensure() ?: return
        val done = JSONObject(core.houseAsk(house, me, cause, line, nodes?.current(), side))
        if (done.optBoolean("asked")) Log.i(TAG, "${house.takeLast(8)} asked for its state, taken ${done.optBoolean("taken")}")
        askNext?.cancel(false)
        askNext = if (done.isNull("next")) null else later(done.getDouble("next").toLong()) { ask(house, "open") }
    }

    /** Tells closings and leaves to whoever has not answered yet, and again after a while that doubles; [only] = this house's now. */
    private fun owed(only: String? = null) {
        val list = JSONArray(core.houseOwed(side))
        for (i in 0 until list.length()) {
            val one = list.getJSONObject(i)
            val house = JSONObject(one.getString("message")).optString("space_id")
            if (only == null || house == only) post(house, one)
        }
        owedNext?.cancel(false)
        owedNext = null
        // Only a leave notes the day it was taken.
        val leaves = (0 until list.length()).any { list.getJSONObject(it).has("done") }
        if (leaves) owedWait = owedWait.coerceAtMost(LEAVE_LAST_MS)
        if (list.length() > 0) owedLater() else owedWait = OWED_FIRST_MS
    }

    private fun owedLater() {
        owedNext = later(owedWait) { owed() }
        owedWait = (owedWait * 2).coerceAtMost(OWED_LAST_MS)
    }

    private fun run(job: () -> Unit) { runCatching { runner.execute { guarded(job) } } }

    private fun later(ms: Long, job: () -> Unit): ScheduledFuture<*>? = runCatching { runner.schedule({ guarded(job) }, ms, TimeUnit.MILLISECONDS) }.getOrNull()

    private fun guarded(job: () -> Unit) {
        try {
            job()
        } catch (e: Exception) {
            Log.w(TAG, "not sent: ${e.javaClass.simpleName}")
        }
    }

    private companion object {
        const val TAG = "HouseLine"
        const val JOINED_ASK_MS = 4_000L
        const val KEYS_GAP_MS = 500L
        /** `SCAN_DEBOUNCE_MS`. */
        const val OWN_GAP_MS = 1_500L
        /** `NODE_STATE_COALESCE_MS`. */
        const val STATE_GAP_MS = 1_500L
        /** `App.tsx`: a closing nobody acknowledged goes again after 30 s, doubling up to 17 min. */
        const val OWED_FIRST_MS = 30_000L
        const val OWED_LAST_MS = 17 * 60_000L
        /** A leave at least this often (`RESEND_INTERVAL_MS`). */
        const val LEAVE_LAST_MS = 5 * 60_000L
    }
}
