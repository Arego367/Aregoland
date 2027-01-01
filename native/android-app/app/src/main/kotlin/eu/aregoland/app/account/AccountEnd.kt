package eu.aregoland.app.account

import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.help.NetProbe
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerLine
import org.json.JSONArray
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
 *
 * THE OWN AL-ID (cover 6506, the web's `askAccountTruth` after `auth_ok` with
 * `saveAlId`, 376q/1245). The server names the account's AL-ID only in this
 * proven answer, so the same ask learns it: once at start, again at every
 * sign-in (`auth_ok`, a forced change 2.1.19 shows there), at most every
 * [LEARN_GAP_MS] once it is known; an ask without answer is tried again after
 * [LEARN_RETRY_MS].
 * The core reads the body (card 2 `truth` ask `alId`) and keeps it (card 2
 * `identity` `saveAlId`); the own QR card, the own code's `al_id` and the
 * kept reports read it from there. No answer or no AL-ID in it: the stored one
 * stays (S10).
 *
 * THE LINKED CHILDREN (cover 4478ak). The same proven answer names a
 * guardian's children; [LinkedChildren] keeps them. A link made or ended
 * while the app runs comes as `child_linked` or `child_unlinked`: again only a
 * wake call, the answer decides. It is asked soon ([LEARN_RETRY_MS] since the
 * last ask), so a stranger laying such frames into the open room cannot make
 * this device ask without end. After the person's own „Bestätigen" the app asks
 * at once ([childrenNow], cover 4478b); who waits for the new list hears of it
 * through [onChildren]. The same answer says whether this device is confirmed
 * ([deviceConfirmed]).
 */
class AccountEnd(
    private val core: AppCore,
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

    /** A sign-in came (or the run started): the watch learns the own AL-ID anew. */
    @Volatile
    private var learnWanted = true

    @Volatile
    private var lastLearn = 0L

    @Volatile
    private var learnt = false

    /** A child was linked or unlinked: the long gap of a known AL-ID does not hold for the next ask. */
    @Volatile
    private var childrenMoved = false

    internal val children = LinkedChildren(core)

    /** The children's list of a proven answer is stored (cover 4478b: a new link is finished then). */
    @Volatile
    var onChildren: () -> Unit = {}

    /**
     * The web's `getDeviceTrust`: whether this device may do what needs a
     * confirmed one, as the last proven answer said (`eudi_verified`). Until
     * one came it counts as confirmed, as on the web; the server decides.
     */
    @Volatile
    var deviceConfirmed: Boolean = true
        private set

    /** Asks for the children's list at once, after the person's own act (never on a frame). Blocking: off the main thread. */
    fun childrenNow() {
        childrenMoved = true
        learnWanted = true
        lastLearn = 0L
        learnOwnAlId()
    }

    /** The line's roomless frames ([ServerFrames]): the `account_deleted` ping and the sign-in answer. */
    fun onFrame(type: String, @Suppress("UNUSED_PARAMETER") frame: JSONObject) {
        when (type) {
            "account_deleted" -> pinged = true
            "auth_ok" -> learnWanted = true
            "child_linked", "child_unlinked" -> {
                childrenMoved = true
                learnWanted = true
            }
        }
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
            } else {
                learnOwnAlId()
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
        when (val truth = ask().first) {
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
        val (truth, body) = ask()
        Log.i(TAG, "recheck: $truth")
        if (truth == Truth.LIVES) {
            synchronized(this) {
                session.reopen()
                lastAsk = 0L
                ended = false
            }
            keepAlId(body)
            keepChildren(body)
        }
        return truth
    }

    /** Learns the own AL-ID when a sign-in or the start asks for it (see the class head). */
    @Synchronized
    private fun learnOwnAlId() {
        val now = System.currentTimeMillis()
        val gap = if (learnt && !childrenMoved) LEARN_GAP_MS else LEARN_RETRY_MS
        if (!learnWanted) return
        if (now - lastLearn < gap) return
        lastLearn = now
        // Taken down before the ask: a link made while it runs asks once more.
        val moved = childrenMoved
        childrenMoved = false
        learnWanted = false
        val (truth, body) = ask()
        if (truth != Truth.LIVES) {
            learnWanted = true
            if (moved) childrenMoved = true
        }
        if (truth == Truth.DELETED) {
            // A 410 with the server's body outside a refusal: the watch's own path decides.
            pinged = true
            return
        }
        if (truth != Truth.LIVES) {
            Log.i(TAG, "own AL-ID not learnt: $truth")
            return
        }
        // A proven answer: asked again only at the next sign-in (even without an AL-ID in it).
        learnt = keepAlId(body) || learnt
        keepChildren(body)
    }

    private fun keepChildren(body: String?) {
        body ?: return
        runCatching { (JSONTokener(body).nextValue() as? JSONObject)?.opt("eudi_verified") as? Boolean }.getOrNull()?.let { deviceConfirmed = it }
        try {
            children.take(body)
        } catch (e: Exception) {
            Log.w(TAG, "linked children not kept: ${e.javaClass.simpleName}")
        }
        runCatching { onChildren() }.onFailure { Log.w(TAG, "after the children's list: ${it.javaClass.simpleName}") }
    }

    /** The core reads the proven body (card 2 `truth` `alId`) and keeps it (`identity` `saveAlId`); whether an AL-ID stood in it. */
    private fun keepAlId(body: String?): Boolean {
        body ?: return false
        return try {
            val question = JSONObject().put("truth", JSONObject().put("ask", "alId").put("body", body))
            val read = JSONTokener(core.query(CARD_ACCOUNT, question.toString())).nextValue() as? String ?: run {
                Log.i(TAG, "own AL-ID: none in the proven answer, the stored one stays")
                return false
            }
            val alId = JSONTokener(read).nextValue() as? String ?: return false
            val action = JSONObject().put("identity", JSONObject().put("op", "saveAlId").put("value", alId))
            val done = JSONTokener(core.act(CARD_ACCOUNT, action.toString())).nextValue()
            Log.i(TAG, "own AL-ID learnt (changed: ${(done as? JSONObject)?.opt("ret") ?: done})")
            true
        } catch (e: Exception) {
            Log.w(TAG, "own AL-ID not kept: ${e.javaClass.simpleName}")
            false
        }
    }

    /** `askAccountTruth` (account-truth.ts): the truth, and the body of a 2xx (JSON text). Blocking. */
    private fun ask(): Pair<Truth, String?> {
        val identity = keys.current() ?: return Truth.UNKNOWN to null
        val answer = try {
            NetProbe.timed("whoami-proof", JSONArray()) { b ->
                line.call("whoami-proof", identity.deviceId, listOf(identity.deviceId), "[]", b, identity.publicKeyJwk, null, keys.signer(identity))
            }
        } catch (_: CoreFault) {
            return Truth.UNKNOWN to null
        }
        val status = answer.status.toInt()
        if (status == 410) {
            val body = runCatching { JSONTokener(answer.body).nextValue() }.getOrNull() as? JSONObject
            return (if (body?.optString("error") == "account_deleted") Truth.DELETED else Truth.UNKNOWN) to null
        }
        return if (status in 200..299) Truth.LIVES to answer.body else Truth.UNKNOWN to null
    }

    private companion object {
        const val TAG = "AccountEnd"

        /** How often the watch looks at the session's state. */
        const val WATCH_EVERY_MS = 5_000L

        /** One ask per refusal episode: a refused line that keeps knocking asks at most this often. */
        const val ASK_GAP_MS = 5 * 60_000L

        /** A known AL-ID is asked again at a sign-in, not more often than this. */
        const val LEARN_GAP_MS = 10 * 60_000L

        /** While the AL-ID is not known: the next try after this. */
        const val LEARN_RETRY_MS = 60_000L
    }
}
