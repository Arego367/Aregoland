package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.help.NetProbe
import eu.aregoland.core.CoreFault
import eu.aregoland.core.PeerCatchUp
import eu.aregoland.core.PeerWake
import eu.aregoland.core.ServerLine
import org.json.JSONArray
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * The delivery wake of the native line (card 0 App Module.md 0.135, „The
 * wake"; cover 6147, part 6147bq): the web's `sendWakeup` over the core's
 * server line (route `push-wakeup`, signed with this device's key), its
 * series in the core ([PeerWake]: the 20 s rhythm, the easing after five
 * minutes, the catch-up of a held occasion, the 429 retry, the blinded chat
 * tags).
 *
 * Fire and forget as on the web: [wake] returns whether the wake-up went out;
 * the post runs on this class's own thread. A standing line to the target is
 * its sign of life ([alive]) and ends its series.
 */
class LineWake(
    private val line: ServerLine,
    private val keys: DeviceKeys,
) {
    private val book = PeerWake()
    private val thread = Executors.newSingleThreadScheduledExecutor { Thread(it, "aregoland-wake").apply { isDaemon = true } }
    private var catchUp: ScheduledFuture<*>? = null

    /** 6469: the app is in the background — nothing may wait for a timer there. */
    @Volatile
    private var stopped = false

    /**
     * `sendWakeup`: one wake-up of [kind] to [target], naming [chats] (null =
     * untagged). [answered] hears the web's result word: the server's status
     * (`200` …), `Netzfehler` without an answer, `pausiert` / `gedrosselt` when
     * the series held it (4477ef: the guardians' queue judges it, `wakeOutcome`).
     */
    fun wake(target: String, kind: String, chats: List<String>?, answered: ((String) -> Unit)? = null): Boolean {
        val d = book.ask(target, kind, chats, false, now())
        if (!d.send) {
            log(target, "wake $kind ${d.why}")
            if (stopped) sendHeld() else arm()
            answered?.let { a -> runCatching { a(when (d.why) { "paused" -> "pausiert"; "houseBudget" -> "Haus-Kontingent"; else -> "gedrosselt" }) } }
            return false
        }
        thread.execute { post(target, kind, chats, d.chatNonce, d.chatTags, answered) }
        return true
    }

    /** `clearMessageWakeupThrottle(target, true)`: the line to [target] stands. */
    fun alive(target: String) {
        book.alive(target, true)?.let { go(it) }
        arm()
    }

    /**
     * 6469: the app goes to the background — every held catch-up knocks now
     * (past its pause and the 20 s rhythm), before Android freezes the app and
     * its timer with it; what is held from here on goes at once too.
     */
    fun flush() {
        stopped = true
        sendHeld()
    }

    /** 6469: the app is in front again — the held ones wait for their time as always. */
    fun resume() {
        stopped = false
    }

    private fun sendHeld() {
        for (c in book.flush()) go(c)
        arm()
    }

    fun stop() {
        catchUp?.cancel(false)
        catchUp = null
    }

    private fun go(c: PeerCatchUp) {
        val d = book.ask(c.target, c.kind, c.chats, true, now())
        if (d.send) thread.execute { post(c.target, c.kind, c.chats, d.chatNonce, d.chatTags) }
    }

    private fun post(target: String, kind: String, chats: List<String>?, nonce: String?, tags: List<String>, answered: ((String) -> Unit)? = null) {
        val status: Int? = try {
            val identity = keys.current()
            if (identity == null) null else {
                val body = JSONArray()
                    .put(JSONArray().put("target_device_id").put(target))
                    .put(JSONArray().put("kind").put(kind))
                if (nonce != null && tags.isNotEmpty()) {
                    body.put(JSONArray().put("chat_nonce").put(nonce)).put(JSONArray().put("chat_tags").put(JSONArray(tags)))
                }
                // The target stands in the body only: the route has no path segment (7035).
                NetProbe.timed("push-wakeup", body) { b -> line.call("push-wakeup", identity.deviceId, emptyList(), "[]", b, identity.publicKeyJwk, null, keys.signer(identity)) }.status.toInt()
            }
        } catch (_: CoreFault) {
            // The key would not sign or no answer came: nothing went out.
            null
        }
        log(target, "wake $kind → ${status ?: "none"}")
        book.answered(target, kind, chats, status?.toUShort(), now())
        arm()
        answered?.let { a -> runCatching { a(status?.toString() ?: "Netzfehler") } }
    }

    /** Arms the next catch-up the series hold. */
    @Synchronized
    private fun arm() {
        catchUp?.cancel(false)
        val at = book.nextDue() ?: return
        val inMs = (at - now()).toLong().coerceAtLeast(0)
        catchUp = thread.schedule({
            for (c in book.due(now())) go(c)
            arm()
        }, inMs, TimeUnit.MILLISECONDS)
    }

    private fun now(): Double = System.currentTimeMillis().toDouble()

    private fun log(target: String, text: String) = Log.i(TAG, "${target.takeLast(8)} $text")

    private companion object {
        const val TAG = "LineWake"
    }
}
