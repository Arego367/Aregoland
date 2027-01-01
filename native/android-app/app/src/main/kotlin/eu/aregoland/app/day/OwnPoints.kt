package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.security.SecureRandom

/** One line of the history; [kind] = `task`, `week`, `older`, `redeemed` or `expired`, [day] = YYYY-MM-DD. */
data class PointsLine(val day: String, val points: Int, val kind: String, val note: String?, val count: Int)

/**
 * A reward and its price; [missing] = how many points are still wanting for it.
 * Where somebody else confirms it, [state] = my redemption waits (`asked`) or
 * was `declined` on [declinedOn].
 */
data class PointsReward(val id: String, val name: String, val price: Int, val missing: Int, val state: String? = null, val declinedOn: String? = null)

/** How points are counted; [expire] = `never`, `month` or `year`. */
data class PointsRules(val task: NumberChoice, val goal: NumberChoice, val bonus: NumberChoice, val expire: String)

/** My points in one system; [points] = not redeemed yet, [setAside] of them for what waits, [expiresOn] = the day they go, null = never. */
data class PointsPage(
    val points: Int,
    val activeDays: Int,
    val expiresOn: String?,
    val lines: List<PointsLine>,
    val rewards: List<PointsReward>,
    val rules: PointsRules,
    val setAside: Int = 0,
)

/**
 * The points somebody collects for themselves (Vision#124, card 5 5.64), the
 * web's `own-points.ts` and, of `points.ts`, what the own system needs. What
 * was earned comes from the own finished tasks (card 5, `rwEarned`); the
 * rewards, what was redeemed and the expiry are card 11's part `points`. How
 * they count stands in the reward settings, because a finished week keeps the
 * rule it was closed with. Every change is noted for the own devices; nobody
 * else gets anything of it.
 *
 * Blocking (core store): off the main thread. A write that was refused throws.
 */
class OwnPoints internal constructor(private val core: AppCore, private val store: TaskStore) {
    private val random = SecureRandom()

    /** What the card of „Tag" counts: the points not redeemed yet. */
    fun left(): Int? = page()?.optInt("points")

    /** Null while nobody is signed in here. */
    fun read(): PointsPage? {
        val p = page() ?: return null
        val rules = store.ask("rwSettings") as? JSONObject ?: return null
        return PointsPage(
            points = p.optInt("points"),
            activeDays = p.optInt("activeDays"),
            expiresOn = p.member("expiresOn") as? String,
            lines = p.optJSONArray("lines").records { PointsLine(it.optString("day"), it.optInt("points"), it.optString("kind"), it.member("note") as? String, it.optInt("count")) },
            rewards = p.optJSONArray("rewards").records { PointsReward(it.optString("id"), it.optString("name"), it.optInt("price"), it.optInt("missing")) },
            rules = PointsRules(
                NumberChoice.of(rules, "task", "tasks"), NumberChoice.of(rules, "goal", "goals"), NumberChoice.of(rules, "bonus", "bonuses"),
                p.optJSONObject("settings")?.optString("expire") ?: "never",
            ),
        )
    }

    /** [how] on the rules as they stand now; what it changed is written. */
    fun rules(how: (PointsRules) -> PointsRules) {
        val now = read()?.rules ?: throw IllegalStateException("points: nobody is signed in")
        val new = how(now)
        if (new.task != now.task) counting("task", new.task.value)
        if (new.goal != now.goal) counting("goal", new.goal.value)
        if (new.bonus != now.bonus) counting("bonus", new.bonus.value)
        if (new.expire != now.expire) expire(new.expire)
    }

    private fun expire(how: String) {
        val now = page()?.optJSONObject("settings") ?: throw IllegalStateException("points: nobody is signed in")
        act(JSONObject().put("op", "settings").put("settings", now.put("expire", how)).put("today", DayView.today()))
    }

    /** Without [id] a new reward. */
    fun saveReward(id: String?, name: String, price: Int) {
        val a = JSONObject().put("op", "reward").put("name", name).put("price", price)
        if (id != null) a.put("id", id)
        act(a)
    }

    fun removeReward(id: String) = act(JSONObject().put("op", "removeReward").put("id", id))

    /** Holds at once: nobody confirms it. */
    fun redeem(reward: String) = act(JSONObject().put("op", "redeem").put("reward", reward).put("earned", earned(me())).put("today", DayView.today()))

    /** The finished weeks are closed first, so they keep the rule they ran under. */
    private fun counting(what: String, value: Int) {
        val activity = store.ask("rwActivity", mine(me()))
        if (activity != null) store.act("rwSettleWeeks", JSONObject().put("activity", activity))
        store.act("rwSet", JSONObject().put("set", JSONObject().put(what, value)))
    }

    private fun page(): JSONObject? {
        val me = core.myDeviceId() ?: return null
        val q = JSONObject().put("q", "page").put("scope", OWN).put("me", me).put("members", JSONArray().put(me))
            .put("earned", earned(me)).put("today", DayView.today())
        return asked(q) { core.ask(CARD_CIRCLE, PART, it).orNull() } as? JSONObject
    }

    private fun me(): String = core.myDeviceId() ?: throw IllegalStateException("points: nobody is signed in")

    private fun mine(me: String): JSONObject =
        JSONObject().put("tasks", store.ask("load") ?: JSONArray()).put("myDeviceId", me).put("own", JSONArray(store.ownIds(me)))

    /** `rewardEarned`: what my finished tasks gave, line by line. */
    private fun earned(me: String): JSONArray {
        val config = store.ask("rwLoad") as? JSONObject
        val q = mine(me).put("today", DayView.today()).put("scheme", config?.member("scheme") ?: undefMark()).put("ledger", config?.member("ledger") ?: undefMark())
        return store.ask("rwEarned", q) as? JSONArray ?: throw IllegalStateException("points: what was earned did not read")
    }

    /** One action; what it changed is noted for the own devices. */
    private fun act(a: JSONObject) {
        core.needRoom()
        a.put("scope", OWN).put("me", me())
        val done = asked(a) { JSONTokener(core.act(CARD_CIRCLE, JSONObject().put(PART, it).toString())).nextValue().orNull() } as? JSONObject ?: JSONObject()
        if (!done.optBoolean("ok")) throw IllegalStateException("points ${a.optString("op")}: ${done.optString("why")}")
        done.optJSONArray("items").records { it }.forEach { i ->
            val item = i.optJSONObject("item") ?: return@forEach
            when (i.optString("kind")) {
                "system" -> store.noteChanged("points_system", item.optString("scope"), later(item, "updatedAt"))
                "entry" -> store.noteChanged("points_entry", item.optString("id"), later(item, "updatedAt"))
                "redemption" -> store.noteChanged("points_redemption", item.optString("id"), later(item, if (item.member("decidedAt") != null) "decidedAt" else "askedAt"))
            }
        }
        done.optJSONArray("gone").records { it }.forEach { store.noteRemoved("points_${it.optString("kind")}", it.optString("id")) }
    }

    /** A record that came back here is new again: after `here`. */
    private fun later(item: JSONObject, stamp: String): String = maxOf(item.member(stamp) as? String ?: "", item.member("here") as? String ?: "")

    /** Asked again with what the core needs (`circle-core.ts`): a fresh id, whether two ids are one person. */
    private fun asked(q: JSONObject, run: (JSONObject) -> Any?): Any? {
        val answers = JSONObject()
        repeat(MAX_ROUNDS) {
            val done = run(q.put("answers", answers))
            val need = (done as? JSONObject)?.optJSONArray("need") ?: return done
            need.records { it }.forEach { n ->
                val args = n.optJSONArray("args") ?: JSONArray()
                val text = { i: Int -> (args.opt(i) as? String)?.let { JSONTokener(it).nextValue() as? String }.orEmpty() }
                answers.put(
                    n.optString("key"),
                    when (val fn = n.optString("fn")) {
                        "freshId" -> text(0) + ByteArray(ID_BYTES).also(random::nextBytes).joinToString("") { "%02x".format(it) }
                        "accountProven" -> core.provenOn(text(1))(text(0))
                        else -> throw IllegalStateException("points: the core asks for $fn")
                    },
                )
            }
        }
        throw IllegalStateException("points: the core kept asking")
    }

    private fun <T> JSONArray?.records(of: (JSONObject) -> T): List<T> = (0 until (this?.length() ?: 0)).mapNotNull { this?.optJSONObject(it) }.map(of)

    companion object {
        const val PRICE_MAX = 9_999
        const val NAME_MAX = 200
        private const val PART = "points"
        private const val OWN = "own"
        private const val ID_BYTES = 12
        private const val MAX_ROUNDS = 10
    }
}
