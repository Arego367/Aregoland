package eu.aregoland.app.people

import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.help.NetProbe
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerLine
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The switch „Kontakt-Anfragen von Unbekannten" (card 4 4.30, the web's
 * `contact-request-policy.ts`; cover 6515). The server enforces it at sending
 * (the receiver may be offline), so the server row of THIS device is the
 * source of truth; the device keeps the last known value for the switch and
 * carries it to the own devices (pot `setting_contact_request_policy`).
 * Every rule is the core's (card 4 `policy`):
 *
 *  * [load]: the stored value, else the default by age (`self` = card 0's
 *    „self-determined");
 *  * [set]: the value stands locally at once (`policy` `set`), then the signed
 *    POST, route `contact-request-policy`, body `accept` (the core adds
 *    `deviceId`, signature, stamp and key); a failed push from the switch does
 *    not mark (`pushed` `mark:false`), as on the web;
 *  * [fetch]: the signed GET, route `contact-request-policy-get`, path = my
 *    device id; `policy` `fetched` says which value holds — while a push is
 *    pending or the local value is the block, the local value goes to the
 *    server instead ([push], which marks a failure for a later try).
 *
 * Blocking (the line and the key store): call it off the main thread.
 */
class RequestPolicy(
    private val core: AppCore,
    private val keys: DeviceKeys,
    private val line: ServerLine,
) {
    private val own = OwnFacts(core)

    /** `loadContactRequestPolicy()`: "allow" or "block". */
    fun load(): String = core.ask(CARD_PEOPLE, "policy", JSONObject().put("q", "load").put("self", own.selfDetermined())) as? String ?: BLOCK

    /** `setContactRequestPolicy(p)`: false when the server did not take it (the local value stands anyway). */
    fun set(p: String): Boolean {
        act(JSONObject().put("op", "set").put("p", p))
        val ok = post(p)
        act(JSONObject().put("op", "pushed").put("ok", ok).put("mark", false))
        return ok
    }

    /** `pushContactRequestPolicyToServer()`: this device's stored value to its server row; a failure is marked. */
    fun push(): Boolean {
        val p = core.ask(CARD_PEOPLE, "policy", JSONObject().put("q", "setting")) as? String ?: return false
        if (keys.current() == null) return false
        val ok = post(p)
        act(JSONObject().put("op", "pushed").put("ok", ok).put("mark", true))
        return ok
    }

    /** `fetchContactRequestPolicy()`: the value that holds after the server's answer; null when none came. */
    fun fetch(): String? {
        val identity = keys.current() ?: return null
        val answer = try {
            NetProbe.timed(GET, "[]") {
                line.call(GET, identity.deviceId, listOf(identity.deviceId), "[]", "[]", identity.publicKeyJwk, null, keys.signer(identity))
            }
        } catch (_: CoreFault) {
            return null
        }
        if (answer.status.toInt() !in 200..299) return null
        val d = runCatching { act(JSONObject().put("op", "fetched").put("data", answer.body)) as? JSONObject }.getOrNull() ?: return null
        if (d.optBoolean("push")) push()
        return d.optString("value").takeIf { it == ALLOW || it == BLOCK }
    }

    /** One signed POST; true on a 2xx. */
    private fun post(p: String): Boolean {
        val identity = keys.current() ?: return false
        val body = JSONArray().put(JSONArray().put("accept").put(p == ALLOW)).toString()
        return try {
            NetProbe.timed(POST, body) {
                line.call(POST, identity.deviceId, emptyList(), "[]", body, identity.publicKeyJwk, null, keys.signer(identity))
            }.status.toInt() in 200..299
        } catch (_: CoreFault) {
            false
        }
    }

    private fun act(action: JSONObject): Any? =
        JSONTokener(core.act(CARD_PEOPLE, JSONObject().put("policy", action).toString())).nextValue()

    companion object {
        const val ALLOW = "allow"
        const val BLOCK = "block"
        private const val POST = "contact-request-policy"
        private const val GET = "contact-request-policy-get"
    }
}
