package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.live.LineSelf
import eu.aregoland.app.live.syncChanged
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The person's own devices with what proves each of them (card 2 part
 * `roster`; cover 4476, part 4476fd) — the web's `account-devices.ts`. Every
 * device writes its own entry: id and key, the certificate its device key gave
 * the account key ([AccountKey]), the seal key's certificate ([DeviceSealKey]),
 * the signed bundle for Olm ([LineSelf.bundle]) and its name. The entries meet
 * over the pot `account_device`; one is taken only when its key certifies the
 * id. A device goes from the list when the server's list no longer names it.
 *
 * Every rule and stored value is the core's. Blocking: off the main thread.
 */
internal class AccountDevices(
    private val core: AppCore,
    private val keys: DeviceKeys,
    private val seal: DeviceSealKey,
    private val line: LineSelf,
    private val accountKey: AccountKey,
    /** This installation as the list names it: `kind`, `shell`, `appVersion`, and the kind in the person's language. */
    private val facts: () -> Pair<JSONObject, String>,
) {
    /** What my houses follow (4478di): null — the list or the key says something else; an id — that device can be sealed to only now. */
    @Volatile var onHouses: (learned: String?) -> Unit = {}
    /** `ACCOUNT_DEVICES_UPDATED_EVENT`: the list says something else now; my contacts get it anew ([eu.aregoland.app.live.OwnRoster]). */
    @Volatile var onChanged: () -> Unit = {}

    init {
        accountKey.onChanged = ::keyChanged
    }

    /** At every start: the key, its proofs, the own entry (`initAccountKeySync`, `initAccountDevices`). */
    fun start() = safely("start") {
        accountKey.prime()
        accountKey.ensure()
        accountKey.proofs()
        val me = keys.current() ?: return@safely
        seal.ensureCert(me)
        val (own, label) = facts()
        if (roster(JSONObject().put("op", "refresh").put("selfId", me.deviceId).put("facts", own.toString()).put("label", label)) == true) onChanged()
        announce()
        askBare(me.deviceId)
    }

    private fun keyChanged() = safely("key") {
        accountKey.proofs()
        announce()
        onHouses(null)
    }

    /** `getAccountRoster`, with the own entry as it stands now. */
    fun list(): List<JSONObject> {
        ensureSelf()
        val all = JSONArray(ask(JSONObject().put("q", "list")) as String)
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }
    }

    /** `getShareUpdatedAt`: the version the contacts tell two lists apart by. */
    fun sharedAt(): String = roster(JSONObject().put("op", "shareAt")) as String

    /** `mergeDevice`: a sibling's entry, or its word about one. True when something changed here. */
    fun take(device: JSONObject): Boolean {
        val me = keys.current()?.deviceId.orEmpty()
        val text = device.toString()
        if (ask(JSONObject().put("q", "admit").put("device", text).put("forgotten", false).put("selfId", me)) != true) return false
        val id = device.optString("deviceId")
        val jwk = device.optJSONObject("publicKeyJwk") ?: return false
        // `isKeySelfCertifying`: a key that is not the id's own is no device of mine.
        if (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "keyFits").put("device", id).put("jwk", jwk.toString())) != true) return false
        device.opt("sealCert")?.orNull()?.let { cert ->
            act("sealKeys", JSONObject().put("op", "learnSeal").put("device", id).put("identity", jwk.toString()).put("cert", cert.toString()))
        }
        val learned = id != me && device.optJSONObject("signalBundle")?.let { learn(id, jwk, it) } == true
        val changed = roster(JSONObject().put("op", "merge").put("device", text).put("selfId", me)) == true
        // 7180: a sibling held only a note about this device — it gets the whole entry.
        if (changed && id == me) announce()
        if (changed) onHouses(null)
        if (learned) onHouses(id)
        if (changed) onChanged()
        return changed
    }

    /** True when the device can be sealed to now and could not before. */
    private fun learn(id: String, jwk: JSONObject, bundle: JSONObject): Boolean = runCatching {
        val olm = line.olm ?: return@runCatching false
        val before = olm.usable(id, System.currentTimeMillis().toDouble())
        olm.learnBundle(id, jwk.toString(), bundle.toString()) && !before
    }.getOrDefault(false)

    /** `pruneUnlinked`: [listed] is the server's list, taken only when it names this device (1131a). */
    fun prune(listed: List<String>) = safely("prune") {
        val me = keys.current()?.deviceId ?: return@safely
        val cluster = JSONObject().put("self", "listed").put("devices", JSONArray(listed.map { JSONObject().put("deviceId", it) }))
        if (roster(JSONObject().put("op", "prune").put("cluster", cluster.toString()).put("selfId", me)) == true) {
            Log.i(TAG, "a device left the account's list")
            onChanged()
        }
    }

    /** `announceSelfDevice`: the own entry to the other devices, only when it says something new. */
    private fun announce() {
        val self = ensureSelf() ?: return
        send(POT, self)
    }

    /** `askBareSiblings` (7180): a sibling this device knows only from the pairing is asked for its whole entry. */
    private fun askBare(me: String) {
        val notes = JSONArray(ask(JSONObject().put("q", "bare").put("selfId", me)) as String)
        for (i in 0 until notes.length()) notes.optJSONObject(i)?.let { send("$POT:${it.optString("deviceId")}", it) }
    }

    private fun send(mark: String, entry: JSONObject) {
        if (act("sync", JSONObject().put("op", "announceOwn").put("pot", mark).put("text", entry.toString())) != true) return
        core.syncChanged(POT, entry.optString("deviceId"), entry.optString("updatedAt"), entry)
    }

    /** `ensureSelf`: this device's entry built anew; its stamp rises only when it says something else. */
    private fun ensureSelf(): JSONObject? {
        val me = keys.current() ?: return null
        val stored = (act("identity", JSONObject().put("op", "load")) as? String)?.let(::JSONObject)
        val parts = JSONObject().put("op", "ensure").put("deviceId", me.deviceId).put("publicKeyJwk", me.publicKeyJwk)
            .put("isMain", stored?.opt("isMainDevice") == true)
        accountKey.certificate()?.let { parts.put("accountKeyCert", JSONObject.quote(it)) }
        seal.ownCert()?.let { parts.put("sealCert", it) }
        line.bundle()?.let { parts.put("signalBundle", it) }
        val made = roster(parts) as? JSONObject ?: return null
        if (made.optBoolean("changed")) onChanged()
        return JSONObject(made.getString("entry"))
    }

    private fun ask(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "roster", q).orNull()

    private fun roster(action: JSONObject): Any? = act("roster", action)

    private fun act(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put(part, action).toString())).nextValue().orNull()

    private fun safely(what: String, run: () -> Unit) {
        try {
            run()
        } catch (e: Exception) {
            Log.w(TAG, "$what failed: ${e.javaClass.simpleName}")
        }
    }

    companion object {
        private const val TAG = "AccountDevices"
        const val POT = "account_device"
    }
}
