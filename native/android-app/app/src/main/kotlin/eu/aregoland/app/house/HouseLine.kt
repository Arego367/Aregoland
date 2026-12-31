package eu.aregoland.app.house

import android.util.Log
import eu.aregoland.app.account.OwnSession
import eu.aregoland.app.core.CARD_HOUSE
import eu.aregoland.app.live.LineSelf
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
 * [AppCore.houseSend], one after the other, over the signed-in session and the
 * house's own line ([HouseNodes]). A sending that finds no session is not kept
 * — the server keeps no house frame either; who missed one asks. Only a closed house is told again until every
 * member has acknowledged it.
 *
 * My channel keys follow the readers (4478ax, the web's
 * `sender-key-reader-watch.ts`): after every change of the houses the core looks
 * whether a device that holds one no longer reads there, and gives a fresh one to
 * those who do ([AppCore.houseKeys]).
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
    /** 4478cz: the houses' own lines — a sending goes there too. */
    var nodes: HouseNodes? = null

    private var keysNext: ScheduledFuture<*>? = null
    private val watch = core.subscribe(object : ChangeListener {
        override fun changed(card: UByte) {
            // Nothing may leave a callback the core calls (4477ay).
            if (card == CARD_HOUSE) runCatching { keysSoon() }
        }
    })

    /** Several changes in a row are one look. */
    @Synchronized
    private fun keysSoon() {
        if (keysNext?.isDone == false) return
        keysNext = later(KEYS_GAP_MS) { keysFollow() }
    }

    private fun keysFollow() {
        val me = self.me() ?: return
        val line = session.ensure() ?: return
        line.waitToken(TOKEN_WAIT_MS.toULong())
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
                line.waitToken(TOKEN_WAIT_MS.toULong())
                val done = JSONObject(core.houseNodeSend(house, one.toString(), me, line, nodes?.current(), self.olm, side))
                Log.i(TAG, "${house.takeLast(8)} ${one.optString("kind")} to its nodes: ${done.opt("took")} of ${done.opt("nodes")}")
            }
        }
    }

    /** The own line is signed in: what is owed goes, and the open house asks again. */
    fun signedIn() = run {
        owedWait = OWED_FIRST_MS
        owed()
        open?.let { ask(it, "back") }
        keysSoon()
    }

    /**
     * The line to [house]'s node came open: what waits for a [cleared] house goes
     * now; an open page whose ask is still unanswered asks again.
     */
    fun houseOpen(house: String, cleared: Boolean) = run {
        if (cleared) owed() else if (open == house) ask(house, "open")
    }

    /** A house of mine was closed or its closing passed on: what is still owed goes on being told. */
    fun owedSoon() = run { if (owedNext?.isDone != false) owedLater() }

    /**
     * I was let into [house] just now: the founder sends its state on his own,
     * and is asked for it once when none came until then (2957cl).
     */
    fun joined(house: String) {
        later(JOINED_ASK_MS) {
            val me = self.me() ?: return@later
            val line = session.ensure() ?: return@later
            line.waitToken(TOKEN_WAIT_MS.toULong())
            val done = JSONObject(core.houseAsk(house, me, "joined", line, nodes?.current(), side))
            Log.i(TAG, "${house.takeLast(8)} let in, asked ${done.optBoolean("asked")}, taken ${done.optBoolean("taken")}")
        }
    }

    /** The page of [house] opened: it hears what it lacks of me, and its founder is asked for the state. */
    fun opened(house: String) {
        open = house
        run {
            val me = self.me() ?: return@run
            val came = JSONObject(core.houseOpened(house, me, side))
            came.optJSONArray("send")?.let { a -> for (i in 0 until a.length()) a.optJSONObject(i)?.let { post(house, it) } }
            ask(house, "open")
        }
    }

    /**
     * A sealed message of a house's node (4478eb), opened: the core's answer
     * ([AppCore.houseNodeOpened]). It may ask the server's node list, so never
     * on a thread that must not wait.
     */
    internal fun nodeMessage(frame: JSONObject): JSONObject? {
        val line = session.ensure() ?: return null
        line.waitToken(TOKEN_WAIT_MS.toULong())
        return JSONObject(core.houseNodeOpened(frame.toString(), line, self.olm, side))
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
        line.waitToken(TOKEN_WAIT_MS.toULong())
        val done = JSONObject(core.houseSend(house, sending.toString(), me, line, nodes?.current(), self.olm, side))
        val what = if (sending.has("state")) "state" else if (sending.has("key") || sending.has("keys")) "channel key" else (JSONObject(sending.optString("message", "{}")).optString("kind")).ifEmpty { "message" }
        val how = if (done.optBoolean("ok")) "sent" else "not sent: ${done.optString("reason")} ${done.opt("status") ?: ""}"
        Log.i(TAG, "${house.takeLast(8)} $what to ${sending.optString("to").takeLast(8)} $how")
    }

    private fun ask(house: String, cause: String) {
        if (open != house) return
        val me = self.me() ?: return
        val line = session.ensure() ?: return
        line.waitToken(TOKEN_WAIT_MS.toULong())
        val done = JSONObject(core.houseAsk(house, me, cause, line, nodes?.current(), side))
        if (done.optBoolean("asked")) Log.i(TAG, "${house.takeLast(8)} asked for its state, taken ${done.optBoolean("taken")}")
        askNext?.cancel(false)
        askNext = if (done.isNull("next")) null else later(done.getDouble("next").toLong()) { ask(house, "open") }
    }

    /** Tells the closed houses to whoever has not acknowledged yet, and again after a while that doubles. */
    private fun owed() {
        val list = JSONArray(core.houseOwed(side))
        for (i in 0 until list.length()) {
            val one = list.getJSONObject(i)
            post(JSONObject(one.getString("message")).optString("space_id"), one)
        }
        owedNext?.cancel(false)
        owedNext = null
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
        const val TOKEN_WAIT_MS = 10_000L
        const val JOINED_ASK_MS = 4_000L
        const val KEYS_GAP_MS = 500L
        /** `App.tsx`: a closing nobody acknowledged goes again after 30 s, doubling up to 17 min. */
        const val OWED_FIRST_MS = 30_000L
        const val OWED_LAST_MS = 17 * 60_000L
    }
}
