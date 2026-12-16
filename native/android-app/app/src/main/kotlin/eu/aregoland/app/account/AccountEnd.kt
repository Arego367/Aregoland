package eu.aregoland.app.account

import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import eu.aregoland.app.help.NetProbe
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerLine
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The end of this account on the native app (card 2 „Account end on Android";
 * cover 6463) — the web's `bestaetigeKontoEnde` (use-inbox-listener.ts, 1301b)
 * and `endAccountSession` (App.tsx, 2099d).
 *
 * WHAT WAKES IT. Two words of the server, both only wake calls, never proof
 * (anyone can lay a frame into the open inbox room, S17):
 *  * the session refused with `auth_error` `account_deleted` (the core keeps
 *    it as [eu.aregoland.core.SessionState.Refused], 6147gn);
 *  * the roomless `account_deleted` ping ([ServerFrames]).
 *
 * WHAT DECIDES. This device asks itself, over HTTPS with its owner proof:
 * route `whoami-proof` (`POST /whoami/<id>`, signature over
 * `<id>whoami<ts>`, the web's `buildWhoamiUrl`). Only a 410 whose body is the
 * server's own `{error:"account_deleted"}` counts (2942: a proxy's bare 410
 * proves nothing, `isAccountDeletedAnswer`). No answer, any other status, an
 * unreadable body or no key: nothing changes (S10).
 *
 * WHAT IT DOES THEN — the session ends, the data stays (2099d,
 * `auth/account-ended.ts`): the session is signed out and bolted, so the app
 * stops knocking at a server that refuses it, and [ended] stands for the
 * surface that tells the person. Nothing is wiped: the local deletion is the
 * person's own press. Held in memory only — every start asks again, as the
 * web does, because a refused session at the next start wakes it once more.
 */
class AccountEnd(
    private val keys: DeviceKeys,
    private val line: ServerLine,
    private val session: OwnSession,
) {
    /** The server proved this account gone in this run (a 410 with its own body). */
    var ended: Boolean by mutableStateOf(false)
        private set

    @Volatile
    private var thread: Thread? = null

    @Volatile
    private var lastAsk = 0L

    /** A ping came; the watch asks on its own thread (the frame reader must not wait for HTTPS). */
    @Volatile
    private var pinged = false

    /** The line's roomless frames ([ServerFrames]): only the `account_deleted` ping. */
    fun onFrame(type: String, @Suppress("UNUSED_PARAMETER") frame: JSONObject) {
        if (type == "account_deleted") pinged = true
    }

    /** Starts the watch on the session's refusal, once. */
    @Synchronized
    fun start() {
        if (thread != null) return
        thread = Thread({ watch() }, "account-end").apply {
            isDaemon = true
            start()
        }
    }

    private fun watch() {
        while (true) {
            if (ended) {
                pinged = false
            } else if (pinged) {
                pinged = false
                lastAsk = 0L
                check(why = "ping")
            } else if (session.refusal() == "account_deleted") {
                check(why = "auth_error")
            }
            Thread.sleep(WATCH_EVERY_MS)
        }
    }

    /** Asks the server once (not again within [ASK_GAP_MS]); ends the session on proof. */
    @Synchronized
    private fun check(why: String) {
        if (ended) return
        val now = System.currentTimeMillis()
        if (now - lastAsk < ASK_GAP_MS) return
        lastAsk = now
        when (val truth = ask()) {
            Truth.DELETED -> {
                Log.w(TAG, "account gone (410 account_deleted after $why): session ends, data stays")
                session.end()
                ended = true
            }
            else -> Log.i(TAG, "$why not confirmed: $truth, nothing changes")
        }
    }

    /** What the server said about this account, read as `askAccountTruth` reads it. */
    enum class Truth { DELETED, LIVES, UNKNOWN }

    /**
     * „Beim Server erneut nachfragen" on the notice (6463j, the web's
     * `AccountEndedScreen` `recheck`): asks once more. Only [Truth.LIVES] —
     * which needs the owner proof — takes the end back: the session may start
     * again and the notice goes. [Truth.DELETED] and [Truth.UNKNOWN] leave
     * everything as it is. Blocking: off the main thread.
     */
    fun recheck(): Truth {
        val truth = ask()
        Log.i(TAG, "recheck: $truth")
        if (truth == Truth.LIVES) {
            synchronized(this) {
                session.reopen()
                lastAsk = 0L
                ended = false
            }
        }
        return truth
    }

    /** `askAccountTruth` (account-truth.ts) as far as the end needs it. Blocking. */
    private fun ask(): Truth {
        val identity = keys.current() ?: return Truth.UNKNOWN
        val answer = try {
            NetProbe.timed("whoami-proof", "[]") {
                line.call("whoami-proof", identity.deviceId, listOf(identity.deviceId), "[]", "[]", identity.publicKeyJwk, null, keys.signer(identity))
            }
        } catch (_: CoreFault) {
            return Truth.UNKNOWN
        }
        val status = answer.status.toInt()
        if (status == 410) {
            val body = runCatching { JSONTokener(answer.body).nextValue() }.getOrNull() as? JSONObject
            return if (body?.optString("error") == "account_deleted") Truth.DELETED else Truth.UNKNOWN
        }
        return if (status in 200..299) Truth.LIVES else Truth.UNKNOWN
    }

    private companion object {
        const val TAG = "AccountEnd"

        /** How often the watch looks at the session's state. */
        const val WATCH_EVERY_MS = 5_000L

        /** One ask per refusal episode: a refused line that keeps knocking asks at most this often. */
        const val ASK_GAP_MS = 5 * 60_000L
    }
}
