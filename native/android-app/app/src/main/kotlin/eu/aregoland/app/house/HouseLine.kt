package eu.aregoland.app.house

import android.util.Log
import eu.aregoland.app.account.OwnSession
import eu.aregoland.app.live.LineSelf
import eu.aregoland.core.AppCore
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
 * [AppCore.houseSend], one after the other, over the signed-in session. A
 * sending that finds no session is not kept — the server keeps no house frame
 * either; who missed one asks. Only a closed house is told again until every
 * member has acknowledged it.
 */
class HouseLine(private val core: AppCore, private val self: LineSelf, private val session: OwnSession) {
    /** One thread: a house's sendings keep their order. */
    private val runner = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "house-line").apply { isDaemon = true } }
    private var owedWait = OWED_FIRST_MS
    private var owedNext: ScheduledFuture<*>? = null
    /** The house whose page is open, and when it asks again. */
    @Volatile private var open: String? = null
    private var askNext: ScheduledFuture<*>? = null

    /** The answers the core asks of this device ([HouseSide]). */
    internal val side = object : HouseSide {
        // Nothing may leave a callback the core calls (4477ay).
        override fun answer(rule: String, args: String): String? = try {
            when (rule) {
                "identity" -> self.me()?.let { me -> self.publicJwk()?.let { JSONObject().put("deviceId", me).put("publicKeyJwk", it).toString() } }
                "bundle" -> self.bundle()
                "signDevice" -> (JSONTokener(JSONArray(args).getString(0)).nextValue() as? String)?.let(self::sign)?.let(::houseText)
                else -> houseRule(rule, JSONArray(args))?.let(::houseText)
            }
        } catch (e: Throwable) {
            Log.w(TAG, "no answer for $rule: ${e.javaClass.simpleName}")
            null
        }
    }

    /** Sends each of [sendings], the core's list. */
    fun send(house: String, sendings: JSONArray?) {
        for (i in 0 until (sendings?.length() ?: 0)) sendings?.optJSONObject(i)?.let { one -> run { post(house, one) } }
    }

    /** The own line is signed in: what is owed goes, and the open house asks again. */
    fun signedIn() = run {
        owedWait = OWED_FIRST_MS
        owed()
        open?.let { ask(it, "back") }
    }

    /** A house of mine was closed or its closing passed on: what is still owed goes on being told. */
    fun owedSoon() = run { if (owedNext?.isDone != false) owedLater() }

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

    /** Its page closed. */
    fun closed(house: String) {
        if (open == house) open = null
    }

    fun stop() {
        open = null
        runner.shutdownNow()
    }

    private fun post(house: String, sending: JSONObject) {
        val me = self.me() ?: return
        val line = session.ensure() ?: return
        line.waitToken(TOKEN_WAIT_MS.toULong())
        val done = JSONObject(core.houseSend(house, sending.toString(), me, line, self.olm, side))
        val what = if (sending.has("state")) "state" else (JSONObject(sending.optString("message", "{}")).optString("kind")).ifEmpty { "message" }
        val how = if (done.optBoolean("ok")) "sent" else "not sent: ${done.optString("reason")} ${done.opt("status") ?: ""}"
        Log.i(TAG, "${house.takeLast(8)} $what to ${sending.optString("to").takeLast(8)} $how")
    }

    private fun ask(house: String, cause: String) {
        if (open != house) return
        val me = self.me() ?: return
        val line = session.ensure() ?: return
        line.waitToken(TOKEN_WAIT_MS.toULong())
        val done = JSONObject(core.houseAsk(house, me, cause, line, side))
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
        /** `App.tsx`: a closing nobody acknowledged goes again after 30 s, doubling up to 17 min. */
        const val OWED_FIRST_MS = 30_000L
        const val OWED_LAST_MS = 17 * 60_000L
    }
}
