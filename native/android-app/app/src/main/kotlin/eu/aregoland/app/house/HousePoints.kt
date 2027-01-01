package eu.aregoland.app.house

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.CARD_HOUSE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.DayTasks
import eu.aregoland.app.day.NumberChoice
import eu.aregoland.app.day.PointsLine
import eu.aregoland.app.day.PointsPage
import eu.aregoland.app.day.PointsReward
import eu.aregoland.app.day.PointsRules
import eu.aregoland.app.day.member
import eu.aregoland.app.day.needRoom
import eu.aregoland.app.day.noteChanged
import eu.aregoland.app.day.noteRemoved
import eu.aregoland.app.day.provenOn
import eu.aregoland.app.live.HousePointsOutbox
import eu.aregoland.core.AppCore
import eu.aregoland.core.ChangeListener
import eu.aregoland.core.HouseSide
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** A member of the house in its points. */
data class PointsMember(val id: String, val name: String)

/** A redemption that waits for the manager's yes or no. */
data class PointsRequest(val id: String, val who: PointsMember, val reward: String, val price: Int)

/** One place of the ranking; [points] = everything they collected. */
data class PointsPlace(val place: Int, val who: PointsMember, val points: Int)

/**
 * The points of one house that are set up. [mine] = what I have, the rewards
 * and how it is counted. [gaveWay] = whose points stand here instead of mine,
 * until I have read it; [gaveWayManages] = they still manage them. [requests]
 * are the manager's alone.
 */
data class HousePointsPage(
    val manager: PointsMember,
    val manages: Boolean,
    val gaveWay: PointsMember?,
    val gaveWayManages: Boolean,
    val mine: PointsPage,
    val requests: List<PointsRequest>,
    val ranking: List<PointsPlace>,
)

/** [page] null = not set up; then [start] = what setting them up begins with, for whoever may. */
data class HousePointsView(val me: PointsMember, val page: HousePointsPage?, val start: PointsRules?)

/** The manager's page of one member: what they collected, and what for. */
data class PointsPerson(val collected: Int, val lines: List<PointsLine>)

/**
 * The points of a house (Vision#124, card 6 6.142 „Native", 6791bd). Which
 * records there are, who may write which and what goes to whom is the core's
 * (`housePoints…`, the web's `house-points.ts`, `shared-points.ts` and
 * `node-house-points.ts`); every answer names in `out` what it leaves to do,
 * and here that is carried: to the members ([HousePointsOutbox]), to the
 * house's nodes ([HouseLine.toNodes]), to my own devices.
 *
 * After every change of a house, its tasks or its points it looks once
 * ([AppCore.housePointsLook]): my points follow my finished tasks.
 *
 * Blocking (core store): off the main thread. A press that was refused throws.
 */
class HousePoints(
    private val core: AppCore,
    private val line: HouseLine,
    private val outbox: HousePointsOutbox,
    private val me: () -> String?,
    /** Whether the line to this own device of mine is open. */
    private val beside: (String) -> Boolean,
) {
    private val runner = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "house-points").apply { isDaemon = true } }
    /** A look is ordered. No lock: the core's callback may never wait for a press that waits for the core. */
    private val ordered = AtomicBoolean()

    private val watch = core.subscribe(object : ChangeListener {
        override fun changed(card: UByte) {
            // Nothing may leave a callback the core calls (4477ay).
            if (card == CARD_HOUSE || card == CARD_CIRCLE) runCatching { soon() }
        }
    })

    init {
        soon()
    }

    fun stop() {
        core.unsubscribe(watch)
        runner.shutdownNow()
    }

    // ── what the page shows ────────────────────────────────────────────────

    /** Null = nothing here for me: no house, a guest, or not set up and not mine to do. [name] = how a member is called. */
    fun read(house: String, name: (String) -> String): HousePointsView? {
        val own = me() ?: return null
        val v = JSONTokener(core.housePointsPage(house, own, side)).nextValue() as? JSONObject ?: return null
        if (!v.optBoolean("shown")) return null
        val who = { id: String -> PointsMember(id, name(id)) }
        return HousePointsView(
            me = who(v.getString("me")),
            page = v.optJSONObject("page")?.let { pageOf(it, who) },
            start = v.optJSONObject("start")?.let(::rulesOf),
        )
    }

    /** Null for anybody but the manager. */
    fun person(house: String, member: String): PointsPerson? {
        val own = me() ?: return null
        val v = JSONTokener(core.housePointsPerson(house, member, own, side)).nextValue() as? JSONObject ?: return null
        return PointsPerson(v.optInt("collected"), linesOf(v))
    }

    private fun pageOf(p: JSONObject, who: (String) -> PointsMember) = HousePointsPage(
        manager = who(p.getString("manager")),
        manages = p.optBoolean("manages"),
        gaveWay = p.optJSONObject("gaveWay")?.let { who(it.getString("to")) },
        gaveWayManages = p.optJSONObject("gaveWay")?.optBoolean("manages") == true,
        mine = PointsPage(
            points = p.optInt("points"),
            activeDays = p.optInt("activeDays"),
            expiresOn = p.member("expiresOn") as? String,
            lines = linesOf(p),
            rewards = p.optJSONArray("rewards").records().map {
                PointsReward(it.getString("id"), it.getString("name"), it.optInt("price"), it.optInt("missing"), it.member("state") as? String, it.member("declinedOn") as? String)
            },
            rules = rulesOf(p),
            setAside = p.optInt("setAside"),
        ),
        requests = p.optJSONArray("requests").records().map { PointsRequest(it.getString("id"), who(it.getString("member")), it.getString("name"), it.optInt("price")) },
        ranking = p.optJSONArray("ranking").records().mapIndexed { i, r -> PointsPlace(i + 1, who(r.getString("member")), r.optInt("points")) },
    )

    private fun linesOf(o: JSONObject): List<PointsLine> = o.optJSONArray("lines").records().map {
        PointsLine(it.optString("day"), it.optInt("points"), it.optString("kind"), it.member("note") as? String, it.optInt("count"))
    }

    private fun rulesOf(o: JSONObject): PointsRules {
        val set = o.getJSONObject("settings")
        val choices = o.getJSONObject("choices")
        fun of(k: String) = NumberChoice.of(JSONObject().put("value", set.optInt(k)).put("choices", choices.optJSONArray(k)), "value", "choices")
        return PointsRules(of("task"), of("goal"), of("bonus"), set.optString("expire"))
    }

    // ── presses ────────────────────────────────────────────────────────────

    /** I set them up and become the manager. */
    fun create(house: String, rules: PointsRules) = press(house, JSONObject().put("do", "create").put("settings", settings(rules)))

    /** [how] on the settings as they stand now, so of two quick taps both count. */
    @Synchronized
    fun rules(house: String, how: (PointsRules) -> PointsRules) {
        val own = me() ?: throw IllegalStateException("points: nobody is signed in")
        val page = JSONObject(core.housePointsPage(house, own, side)).optJSONObject("page") ?: throw IllegalStateException("points: not set up any more")
        press(house, JSONObject().put("do", "settings").put("settings", settings(how(rulesOf(page)))))
    }

    /** Without [id] a new reward. */
    fun saveReward(house: String, id: String?, name: String, price: Int) =
        press(house, JSONObject().put("do", "reward").put("name", name).put("price", price).also { if (id != null) it.put("id", id) })

    fun removeReward(house: String, id: String) = press(house, JSONObject().put("do", "removeReward").put("id", id))

    /** [points] below zero takes them. */
    fun give(house: String, member: String, points: Int, note: String) =
        press(house, JSONObject().put("do", "give").put("member", member).put("points", points).put("note", note))

    fun decide(house: String, request: String, yes: Boolean) = press(house, JSONObject().put("do", "decide").put("id", request).put("yes", yes))

    /** True = it waits for the manager. */
    fun redeem(house: String, reward: String): Boolean = press(house, JSONObject().put("do", "redeem").put("reward", reward))

    /** Everything goes, for everybody. */
    fun end(house: String) = press(house, JSONObject().put("do", "end"))

    /** I read whose points stand here instead of mine. */
    fun seen(house: String) = press(house, JSONObject().put("do", "seen"))

    private fun settings(r: PointsRules) = JSONObject().put("task", r.task.value).put("goal", r.goal.value).put("bonus", r.bonus.value).put("expire", r.expire)

    @Synchronized
    private fun press(house: String, press: JSONObject): Boolean {
        core.needRoom()
        val own = me() ?: throw IllegalStateException("points: nobody is signed in")
        val done = JSONObject(core.housePointsDo(house, press.toString(), own, side))
        carry(done.optJSONObject("out"))
        if (!done.optBoolean("ok")) throw IllegalStateException("points ${press.optString("do")}: ${done.optString("why")}")
        return done.optBoolean("waits")
    }

    // ── what happens without a press ───────────────────────────────────────

    /** I finished the occurrence [day] of the series [task]. */
    fun finished(house: String, task: String, day: String) = run("occurrence") {
        me()?.let { own -> carry(JSONObject(core.housePointsFinished(house, task, day, own, side))) }
    }

    /** A member's packet from its device [sender]: `yes`, `never` or `not-yet`. */
    @Synchronized
    fun taken(packet: JSONObject, sender: String): String = try {
        val own = me()
        if (own == null) "not-yet" else {
            val done = JSONObject(core.housePointsTaken(packet.toString(), sender, own, acts(own), side))
            carry(done.optJSONObject("out"))
            val filed = done.getString("filed")
            Log.i(TAG, "${sender.takeLast(8)} ${packet.optString("kind")}: $filed ${done.member("why") ?: ""}")
            filed
        }
    } catch (e: Exception) {
        Log.w(TAG, "${sender.takeLast(8)} not taken, receipt withheld: ${e.javaClass.simpleName}")
        "not-yet"
    }

    /** The word of [house]'s [node]. It may write to the node, so never on a thread that must not wait. */
    fun fromNode(house: String, node: String, message: String) {
        val own = me() ?: return
        line.pointsFromNode(house, node, message, acts(own), side)?.let(::carry)
    }

    /** A burst of changes (a house arrived, my own booking) is one look. */
    private fun soon() {
        if (!ordered.compareAndSet(false, true)) return
        runCatching {
            runner.schedule({
                ordered.set(false)
                guarded("look") { look() }
            }, LOOK_MS, TimeUnit.MILLISECONDS)
        }
    }

    private fun look() {
        val own = me() ?: return
        carry(JSONObject(core.housePointsLook(own, acts(own), side)))
    }

    private fun run(what: String, job: () -> Unit) { runCatching { runner.execute { guarded(what, job) } } }

    private fun guarded(what: String, job: () -> Unit) {
        try {
            synchronized(this, job)
        } catch (e: Exception) {
            Log.w(TAG, "$what failed: ${e.javaClass.simpleName}")
        }
    }

    // ── carrying ───────────────────────────────────────────────────────────

    /** What the core left to do. */
    private fun carry(out: JSONObject?) {
        if (out == null) return
        // The old system's packets go before anything new is laid down.
        out.optJSONArray("forget").records().forEach { outbox.forget(it.getString("spaceId"), it.getString("system")) }
        out.optJSONArray("changed").records().forEach { core.noteChanged(it.getString("pot"), it.getString("id"), it.optString("stamp")) }
        out.optJSONArray("removed").records().forEach { core.noteRemoved(it.getString("pot"), it.getString("id")) }
        out.optJSONArray("sends").records().forEach { s ->
            val to = s.getJSONArray("to")
            outbox.send(s.getJSONObject("packet"), (0 until to.length()).map(to::getString), s.optBoolean("silent"))
        }
        out.optJSONArray("nodes").records().groupBy { it.getString("spaceId") }.forEach { (house, all) -> line.toNodes(house, JSONArray(all)) }
    }

    /** `actsForOwnDevices`: of my devices that are here only the first answers for all. */
    private fun acts(own: String): Boolean {
        val order = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "orderCached")) as? JSONArray ?: return true
        val here = JSONArray((0 until order.length()).mapNotNull { order.opt(it) as? String }.filter { it != own && beside(it) })
        val q = JSONObject().put("q", "acting").put("order", order.toString()).put("me", houseText(own)).put("present", here.toString())
        val first = (core.ask(CARD_ACCOUNT, "founder", q) as? String)?.let { JSONTokener(it).nextValue().orNull() }
        return first == null || first == own
    }

    /** What the points ask beside the house's own questions ([HouseLine.side]). */
    private val side = object : HouseSide {
        // Nothing may leave a callback the core calls (4477ay).
        override fun answer(rule: String, args: String): String? = try {
            fun told(at: Int): String? = (JSONArray(args).opt(at) as? String)?.let { JSONTokener(it).nextValue() as? String }
            when (rule) {
                "localDay" -> told(0)?.let(DayTasks::stampMs)?.let { houseText(SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(Date(it))) }
                "accountProven" -> core.provenOn(told(1))(told(0).orEmpty()).toString()
                else -> line.side.answer(rule, args)
            }
        } catch (e: Throwable) {
            Log.w(TAG, "no answer for $rule: ${e.javaClass.simpleName}")
            null
        }
    }

    private fun JSONArray?.records(): List<JSONObject> = (0 until (this?.length() ?: 0)).mapNotNull { this?.optJSONObject(it) }

    private companion object {
        const val TAG = "HousePoints"
        const val LOOK_MS = 300L
    }
}
