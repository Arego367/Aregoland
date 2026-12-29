package eu.aregoland.app.account

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.help.NetProbe
import eu.aregoland.app.people.NameFacts
import eu.aregoland.core.AppCore
import eu.aregoland.core.ServerLine
import org.json.JSONArray
import org.json.JSONObject

/**
 * This device confirmed with EUDI (card 2 2.7.2) — the web's
 * `confirmThisDeviceWithLocalProof` and `isGuardianHeldDevice`
 * (`auth/device-trust.ts`). In the test phase the proof is the account's
 * stored anchor and the device's signature (route `identity-confirm-device`,
 * signed by the core's table); the real wallet replaces it in
 * `submitDeviceConfirmation` there and here in [confirm]. The server decides
 * and keeps the state; nothing is kept here.
 */
class DeviceConfirm(private val core: AppCore, private val keys: DeviceKeys, private val line: ServerLine) {
    private val own = OwnFacts(core)
    private val guardians = GuardianFacts(core)

    /** Blocking: off the main thread. True when the server confirmed this device. */
    fun confirm(): Boolean = runCatching {
        val identity = keys.current() ?: return false
        val anchor = (own.identity("eudiHash") as? String)?.ifEmpty { null } ?: return false
        val body = JSONArray().put(JSONArray().put("eudi_hash").put(anchor))
        NetProbe.timed(ROUTE, body) { b -> line.call(ROUTE, identity.deviceId, emptyList(), "[]", b, identity.publicKeyJwk, null, keys.signer(identity)) }
            .status.toInt() in 200..299
    }.getOrDefault(false)

    /**
     * A child below the self-deciding level with a confirmed guardian never
     * confirms itself: its guardians' names then (none known: empty), else null.
     */
    fun heldBy(): List<String>? {
        if (!own.childAccount()) return null
        val decides = core.ask(CARD_ACCOUNT, "guardianLock", JSONObject().put("q", "selfDeterminedLevel").put("level", own.level())) == true
        val ids = guardians.guardians()
        if (decides || ids.isEmpty() || !guardians.confirmed()) return null
        val names = NameFacts(core)
        return ids.mapNotNull { names.known(it) }.distinct()
    }

    private companion object {
        const val ROUTE = "identity-confirm-device"
    }
}
