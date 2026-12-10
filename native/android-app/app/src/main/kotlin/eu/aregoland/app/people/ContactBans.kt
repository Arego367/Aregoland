package eu.aregoland.app.people

import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.help.NetProbe
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerLine
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.Executor
import java.util.concurrent.Executors

/**
 * The server mirror of a personal block (card 4 4.12, the web's
 * `contact-bans.ts`, 418b; cover 4477aw): the server turns the blocked
 * profile into its account anchor and keeps that, so a new or split-off
 * profile of the same person cannot ask again. The blocker never learns the
 * anchor. Every rule is the core's:
 *
 *  * whether a mirror may go at all: card 4 `small` `banMay` (never on myself);
 *  * the wish is kept before sending (card 4 `bans` `note`; the newest wish for
 *    a target replaces an older one), so a crash mid-request leaves it queued;
 *  * the request: the core's signed line, route `contact-ban-set` (or
 *    `contact-ban-revoke`), body `target_id`, signed by the device key (the
 *    core adds signature, stamp and key);
 *  * what the answer means: card 4 `small` `banAfter` — a 2xx settles the wish
 *    (`bans` `settle`, exactly this one, not a newer one noted meanwhile) and
 *    sends the other waiting wishes; 408/429/5xx/no answer keeps it for later;
 *    another 4xx is final.
 *
 * [retry] sends every remembered wish once (the web: at start, when the
 * device comes back online, before each new block). Best effort: the local
 * block stands at once whatever the server says. Blocking (the line and the
 * key store both are): call it off the main thread.
 */
class ContactBans(
    private val core: AppCore,
    private val keys: DeviceKeys,
    private val line: ServerLine,
    /** One background thread: the mirrors go one after the other and outlive the screen that asked. */
    private val worker: Executor = Executors.newSingleThreadExecutor { r -> Thread(r, "contact-bans").apply { isDaemon = true } },
) {
    /** [register] in the background — the screen closes at once, the local block already stands. */
    fun registerLater(target: String) {
        worker.execute { runCatching { register(target) } }
    }

    /** [retry] in the background (at start, a little after boot as the web). */
    fun retryLater() {
        worker.execute { runCatching { retry() } }
    }


    /** `registerContactBan(target)`: true when the server took it now. */
    fun register(target: String): Boolean = mirror(target, "set")

    /** `revokeContactBan(target)`: the unblock's mirror. */
    fun revoke(target: String): Boolean = mirror(target, "revoke")

    /** `retryPendingContactBans()`: every remembered wish once; stops at the first that says „later". */
    fun retry() {
        val pending = JSONArray(core.ask(CARD_PEOPLE, "bans", JSONObject().put("q", "pending")) as String)
        for (i in 0 until pending.length()) {
            val e = pending.getJSONObject(i)
            val after = after(send(e.getString("target"), e.getString("op")))
            if (after.optBoolean("settle")) settle(e)
            if (after.optBoolean("stop")) break
        }
    }

    private fun mirror(target: String, op: String): Boolean {
        val me = keys.current()?.deviceId
        val may = core.ask(CARD_PEOPLE, "small", JSONObject().put("q", "banMay").put("op", op).put("me", me ?: JSONObject.NULL).put("target", target))
        if (may != true) return false
        val entry = JSONTokener(act("bans", JSONObject().put("op", "note").put("target", target).put("kind", op)) as String).nextValue() as JSONObject
        val after = after(send(target, op))
        if (after.optBoolean("settle")) settle(entry)
        if (after.optBoolean("retryOthers")) retry()
        return after.optBoolean("ok")
    }

    /** One signed request; the HTTP status, or null when none went out (no identity, no answer, the signer said no). */
    internal fun send(target: String, op: String): Int? {
        val identity = keys.current() ?: return null
        val route = if (op == "revoke") "contact-ban-revoke" else "contact-ban-set"
        val body = JSONArray().put(JSONArray().put("target_id").put(target))
        return try {
            NetProbe.timed(route, body.toString()) { line.call(route, identity.deviceId, emptyList(), "[]", body.toString(), identity.publicKeyJwk, null, keys.signer(identity)) }.status.toInt()
        } catch (_: CoreFault) {
            null
        }
    }

    private fun after(status: Int?): JSONObject =
        core.ask(CARD_PEOPLE, "small", JSONObject().put("q", "banAfter").put("status", status ?: JSONObject.NULL)) as JSONObject

    private fun settle(entry: JSONObject) {
        act("bans", JSONObject().put("op", "settle").put("entry", entry.toString()))
    }

    private fun act(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_PEOPLE, JSONObject().put(part, action).toString())).nextValue()
}
