package eu.aregoland.app.account

import eu.aregoland.app.help.NetProbe
import eu.aregoland.core.CoreFault
import eu.aregoland.core.PairSend
import eu.aregoland.core.RequestSigner
import eu.aregoland.core.ServerAnswer
import eu.aregoland.core.ServerSession
import eu.aregoland.core.SessionState
import org.json.JSONArray
import org.json.JSONObject
import java.security.SecureRandom

/**
 * This device's session at the server (card 0 App Module.md 0.133, „The
 * server session"; cover 6085): the signed-in signaling line and its session
 * token, the web's inbox login (`use-inbox-listener.ts` `handleOpen` →
 * `auth_ok`) and `session-token.ts`. The core does all of it
 * ([ServerSession]: the line, the v3 proof, reconnect, the token's end, the
 * relogin after a refused token); this class only starts it for the stored
 * identity, signed by the device key, and hands calls through.
 *
 * Nothing is signed in before the first run made an identity: [ensure]
 * answers null then, and every call is `Refused("sign")`, as [OwnLevel]
 * answers without a key. The token lives in the core's memory only (3359).
 * Blocking calls ([call], [waitToken]): off the main thread.
 */
class OwnSession(
    private val keys: DeviceKeys,
    private val server: String,
    /** This device's seal key (6331): its certificate goes with the login. */
    private val seal: DeviceSealKey? = null,
    private val open: (String, String, String, RequestSigner, String?) -> ServerSession = { base, id, jwk, signer, cert -> ServerSession.start(base, id, jwk, signer, cert) },
) {
    private var session: ServerSession? = null

    /** 6463: the server proved this account gone ([end]); no session starts again in this run. */
    @Volatile
    private var gone = false

    /**
     * 6573: this session's screen was torn down ([shut]); a fresh composition
     * (activity recreate: language, rotation, leaving and reopening) makes its
     * own. Never opened again, so a late caller of the old screen cannot start
     * a second signed-in line of the same device.
     */
    @Volatile
    private var shutDown = false

    /** The running session; started when there is an identity and none runs. */
    @Synchronized
    fun ensure(): ServerSession? {
        if (gone || shutDown) return null
        session?.takeIf { it.state() !is SessionState.Closed }?.let { return it }
        val identity = keys.current() ?: return null
        // 6331: the own seal certificate (made once, silently; null on a locked
        // phone — the next session start makes up for it) rides the login as
        // `sealCert`, so the server hands it to whoever gets this device's key.
        val cert = seal?.ensureCert(identity)
        seal?.tidyLearned()
        return open(server, identity.deviceId, identity.publicKeyJwk, keys.signer(identity), cert).also { session = it }
    }

    /** The token now, if one is held (for [eu.aregoland.core.ServerLine.call]'s `token`). */
    fun token(): String? = current()?.token()

    /** The token, waiting up to [timeoutMs] for the login to bring one. */
    fun waitToken(timeoutMs: Long): String? = ensure()?.waitToken(timeoutMs.coerceAtLeast(0).toULong())

    /**
     * One call of the core's route table as this device with the session
     * (fields as for [eu.aregoland.core.ServerLine.call]). A session route
     * waits up to [waitMs] for the first login; without a token it is
     * `Refused("session")` and nothing is sent. [requestId] names one support
     * request (`x-support-request`, [newRequestId]) on a route that reads one;
     * the same id on a retry gets the ticket that already stands (6095).
     */
    fun call(route: String, path: List<String>, query: String, body: JSONArray, publicJwk: String? = null, waitMs: Long = LOGIN_WAIT_MS, requestId: String? = null): ServerAnswer {
        val s = ensure() ?: throw notSent(route, if (gone) "account gone" else "no identity")
        if (s.token() == null && waitMs > 0) s.waitToken(waitMs.toULong())
        return try {
            NetProbe.timed(route, body) { b -> s.call(route, path, query, b, publicJwk, requestId) }
        } catch (f: CoreFault.Refused) {
            NetProbe.notSent(route, "${f.rule}, session ${word(s)}")
            throw f
        }
    }

    /**
     * A short code redeemed (route `code-redeem`, `GET /code/<code>`), with a
     * contact QR's presence proof as `x-arego-presence` where the code was
     * scanned (1349e, 4477ex); a typed code passes none. Without a line to the
     * server after the wait it is `Net`, as for any call that found none
     * (4477ajt): `Refused("session")` stays for a login the server did not give.
     */
    fun redeemCode(code: String, presence: String?, waitMs: Long = LOGIN_WAIT_MS): ServerAnswer {
        val s = ensure() ?: throw notSent("code-redeem", "no identity")
        if (s.token() == null && waitMs > 0) s.waitToken(waitMs.toULong())
        return try {
            NetProbe.timed("code-redeem", JSONArray()) { s.redeemCode(code, presence) }
        } catch (f: CoreFault.Refused) {
            NetProbe.notSent("code-redeem", "${f.rule}, session ${word(s)}")
            // 4477fq: the token can go between taps (a relogin after another
            // call's 401); wait for the new login once instead of answering
            // a typed code with „no connection".
            if (f.rule != "session" || waitMs <= 0) throw f
            s.waitToken(waitMs.toULong())
            if (s.token() == null) {
                throw if (s.state() is SessionState.Down || s.state() is SessionState.Connecting) CoreFault.Net("code-redeem: no line, ${word(s)}") else f
            }
            NetProbe.timed("code-redeem", JSONArray()) { s.redeemCode(code, presence) }
        }
    }

    /** The network came back or the app came to the front. */
    fun wake() = current()?.wake()

    /**
     * 6147cx: a frame of the signed-in line itself, outside any room
     * (`guardian_relay`, `update_presence`; card 0.133 „Roomless frames").
     * Waits up to [waitMs] for the first login; `LineDown` before it was
     * answered. Blocking: off the main thread.
     */
    fun sendFrame(frame: String, waitMs: Long = LOGIN_WAIT_MS): PairSend {
        val s = ensure() ?: return PairSend.CLOSED
        if (s.token() == null && waitMs > 0) s.waitToken(waitMs.toULong())
        return s.sendFrame(frame)
    }

    /**
     * 7101: the answer to a contact frame (`contact_request`, `sym_pairing`):
     * `inbox_taken` with the frame's `hand`, sent once this app has dealt with
     * it (the web's `inbox-taken.ts`). Only then the server tells the sender
     * „delivered"; without it (a frozen app, a failure, a frame no listener
     * reads yet) the sender's job stays and the frame comes again. The same
     * answer whatever was done with it: shown, blocked or declined. Only on the
     * line that stands now: on a later one the server does not take it.
     */
    fun taken(frame: JSONObject) {
        val hand = frame.opt("hand") as? String ?: return
        runCatching { current()?.sendFrame(JSONObject().put("type", "inbox_taken").put("hand", hand).toString()) }
    }

    /**
     * 6147fy: `relayToInbox` — [frame] (a JSON object's text) into the inbox
     * room of [targetId] over a short socket of its own (core
     * `ServerSession.relayToInbox`): sent at 0, 1.5, 4 and 9 s, or once.
     * Returns at once; false when it could not start.
     */
    fun relayToInbox(targetId: String, frame: String, once: Boolean = false): Boolean {
        val s = ensure() ?: return false
        return s.relayToInbox(targetId, frame, once)
    }

    /**
     * 6147cx: the roomless frames the server sent this device (every
     * `auth_ok` reply among them, with who is online; `presence_update`,
     * `guardian_relay_ack`, …), oldest first, waiting up to [timeoutMs] for
     * the first. Blocking: a reader thread of its own.
     */
    fun nextFrames(timeoutMs: Long): List<String> = ensure()?.nextFrames(timeoutMs.coerceAtLeast(0).toULong()).orEmpty()

    /** Signs out for good (account gone, app torn down); [ensure] starts anew. */
    @Synchronized
    fun signOut() {
        session?.signOut()
        session = null
    }

    /**
     * 6463: the account is proven gone ([AccountEnd]): signed out, and [ensure]
     * starts nothing more in this run — every call is `Refused("sign")` as
     * without an identity, and the line stops knocking at a server that
     * refuses it. The data stays (2099d).
     */
    @Synchronized
    fun end() {
        gone = true
        signOut()
    }

    /**
     * 6573: the screen that made this session is gone — the line closes and
     * [ensure] never starts it again. Without it every activity recreate left
     * the old signed-in line standing beside the new one; the server hands a
     * live frame (`contact_request`, `sym_pairing`, …) to EVERY line of the
     * device (`onlineUsers` is a set), and each line's reader took it again.
     */
    @Synchronized
    fun shut() {
        shutDown = true
        signOut()
    }

    /** 6463j: the server answered for this account after all (the notice's recheck): sessions may start again. */
    @Synchronized
    fun reopen() {
        gone = false
    }

    /** 6463: the server's `auth_error` word while the session stands refused, else null. */
    fun refusal(): String? = (current()?.state() as? SessionState.Refused)?.error

    @Synchronized
    private fun current(): ServerSession? = session

    /** 6147gn: no identity — noted, then the refusal every caller already expects. */
    private fun notSent(route: String, why: String): CoreFault.Refused {
        NetProbe.notSent(route, why)
        return CoreFault.Refused("sign")
    }

    /** The session's state for a probe line; when the line is down, why (the core's [ServerSession.lineFault]). */
    private fun word(s: ServerSession): String = when (val state = s.state()) {
        is SessionState.Proven -> "proven"
        is SessionState.Unproven -> "unproven"
        is SessionState.Refused -> "refused ${state.error}"
        is SessionState.Down, is SessionState.Connecting -> "${if (state is SessionState.Down) "down" else "connecting"} (${runCatching { s.lineFault() }.getOrNull() ?: "no fault noted"})"
        is SessionState.Closed -> "closed"
    }

    companion object {
        /** How long a call waits for the first login (connect 10 s + nonce + answer). */
        const val LOGIN_WAIT_MS = 15_000L

        /**
         * A new support request id: 16 random bytes as 32 lowercase hex
         * digits, the server's form (the web's `newSupportRequestId`).
         */
        fun newRequestId(): String {
            val bytes = ByteArray(16).also { SecureRandom().nextBytes(it) }
            return bytes.joinToString("") { "%02x".format(it.toInt() and 0xff) }
        }
    }
}
