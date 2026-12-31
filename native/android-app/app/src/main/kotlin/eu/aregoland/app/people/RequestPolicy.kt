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
 * The two switches for contact requests (card 4 4.30, the web's
 * `contact-request-policy.ts`; cover 6515, two since 6660w): out of a house
 * ([Which.HOUSE], off unless switched on), and by recommendation or link
 * ([Which.LINK], on unless switched off; from 12 to 17 off unless switched on,
 * 6937). The server enforces them at sending
 * (the receiver may be offline), so the server row of THIS device is the
 * source of truth; the device keeps the last known values for the switches.
 * Every rule is the core's (card 4 `policy`):
 *
 *  * [load]: the stored value, else the default;
 *  * [set]: the signed POST first, route `contact-request-state`, the words of
 *    `policy` `state` with this one switch changed (no house list here: the
 *    row's own choices for houses stay as they are); only what the server took
 *    is stored (`policy` `set`), as on the web (4477ajq);
 *  * [fetch]: the signed GET, route `contact-request-policy-get`, path = my
 *    device id; `policy` `fetched` says which values hold — while a push is
 *    pending or a local value is the block, the local ones go to the server
 *    instead ([push], which marks a failure for a later try).
 *
 * Blocking (the line and the key store): call it off the main thread.
 */
class RequestPolicy(
    private val core: AppCore,
    private val keys: DeviceKeys,
    private val line: ServerLine,
) {
    private val own = OwnFacts(core)

    enum class Which(val wire: String) { HOUSE("house"), LINK("link") }

    /** `loadContactRequestPolicy(which)`: "allow" or "block". */
    fun load(which: Which): String =
        core.ask(CARD_PEOPLE, "policy", JSONObject().put("q", "load").put("which", which.wire).put("self", own.selfDetermined()).put("adult", own.adultLevel())) as? String ?: BLOCK

    /** `setContactRequestPolicy(p, which)`: false when the server did not take it; then nothing changed here. */
    fun set(which: Which, p: String): Boolean {
        if (!post(which to p)) return false
        act(JSONObject().put("op", "set").put("which", which.wire).put("p", p))
        act(JSONObject().put("op", "pushed").put("ok", true).put("mark", false))
        return true
    }

    /**
     * `noteHouseRequestChoice(spaceId, p)` (6660w): the choice made while
     * joining [house]. It lies ready here and goes to the server with the next
     * [push], once I am in the house.
     */
    fun noteHouse(house: String, allow: Boolean) {
        val at = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.ROOT)
            .apply { timeZone = java.util.TimeZone.getTimeZone("UTC") }.format(java.util.Date())
        act(JSONObject().put("op", "setHouse").put("space", house).put("p", if (allow) ALLOW else BLOCK).put("self", own.selfDetermined()).put("at", at))
    }

    /** `pushContactRequestPolicyToServer()`: this device's stored values to its server row; a failure is marked. */
    fun push(): Boolean {
        if (keys.current() == null) return false
        val ok = post()
        act(JSONObject().put("op", "pushed").put("ok", ok).put("mark", true))
        return ok
    }

    /** `fetchContactRequestPolicy()`: the values that hold after the server's answer; null when none came. */
    fun fetch(): Map<Which, String>? {
        val identity = keys.current() ?: return null
        val answer = try {
            NetProbe.timed(GET, JSONArray()) { b ->
                line.call(GET, identity.deviceId, listOf(identity.deviceId), "[]", b, identity.publicKeyJwk, null, keys.signer(identity))
            }
        } catch (_: CoreFault) {
            return null
        }
        if (answer.status.toInt() !in 200..299) return null
        val d = runCatching { act(JSONObject().put("op", "fetched").put("data", answer.body)) as? JSONObject }.getOrNull() ?: return null
        if (d.optBoolean("push")) push()
        return mapOf(Which.HOUSE to d.optString("value"), Which.LINK to d.optString("link"))
    }

    /** One signed POST of both switches, [change] as if it were stored; true on a 2xx. */
    private fun post(change: Pair<Which, String>? = null): Boolean {
        val identity = keys.current() ?: return false
        val question = JSONObject().put("q", "state").put("id", identity.deviceId).put("self", own.selfDetermined())
        if (change != null) question.put("which", change.first.wire).put("p", change.second)
        val state = core.ask(CARD_PEOPLE, "policy", question) as? JSONObject
            ?: return false
        val body = JSONArray()
        for (k in listOf("house", "link", "houses")) body.put(JSONArray().put(k).put(state.getString(k)))
        return try {
            NetProbe.timed(POST, body) { b ->
                line.call(POST, identity.deviceId, emptyList(), "[]", b, identity.publicKeyJwk, null, keys.signer(identity))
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
        private const val POST = "contact-request-state"
        private const val GET = "contact-request-policy-get"
    }
}
