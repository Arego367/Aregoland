package eu.aregoland.app.live

import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import eu.aregoland.core.PeerIntroduced
import eu.aregoland.core.PeerOlm
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * This side of the peer links (card 0 App Module.md 0.135, „Olm on the
 * line"; cover 6147, parts 6147h and 6147az): what the own introduction is
 * made of and what a peer's introduction may change here — the app's half of
 * the web's `sendIdHandshake`/`idNameVisibleTo` and of `processIdFrame`'s
 * callers (`storeLearnedIdentityKey`, `onContactDiscovered`). The line itself
 * is the core's ([eu.aregoland.core.PeerIntro]).
 */
class LineSelf(
    private val core: AppCore,
    private val keys: DeviceKeys,
    /** The profile's Olm sessions; null when the core could not open them (the line stays on the line key). */
    val olm: PeerOlm?,
) {
    /** This device's id, null before sign-in. */
    fun me(): String? = keys.current()?.deviceId

    /**
     * The identity payload an introduction carries (`setIdentityPayload` of
     * BackgroundPiece): the id, the STORED name (a rename goes out at the
     * next introduction; an emptied one stands in as the id, which the
     * receiver never shows as a name) and the identity key.
     */
    fun identity(): String? {
        val id = keys.current() ?: return null
        val name = stored()?.takeIf { it.optString("deviceId") == id.deviceId }?.optString("displayName").orEmpty()
        val jwk = runCatching { JSONObject(id.publicKeyJwk) }.getOrNull() ?: return null
        return JSONObject().put("deviceId", id.deviceId).put("displayName", name.ifEmpty { id.deviceId }).put("publicKeyJwk", jwk).toString()
    }

    /** `signData(getSigningKey(identity), text)`: raw `r‖s`, base64, by the device key; null when it would not sign (6147df). */
    fun sign(text: String): String? {
        val id = keys.current() ?: return null
        return keys.signer(id).sign(text)
    }

    /** The device's public identity key (its JWK), null before sign-in. */
    fun publicJwk(): JSONObject? = keys.current()?.let { runCatching { JSONObject(it.publicKeyJwk) }.getOrNull() }

    /** The own signed live bundle (379e), signed by the device key; null when it would not sign. */
    fun bundle(now: Long = System.currentTimeMillis()): String? {
        val id = keys.current() ?: return null
        return runCatching { olm?.ownBundle(id.deviceId, now.toDouble(), keys.signer(id)) }.getOrNull()
    }

    /** `idNameVisibleTo` (2943 K MED 2): the core's rule (`idframe` `nameVisible`), the lookups it asks for. */
    fun nameVisible(peer: String?): Boolean {
        val f = JSONObject()
        repeat(5) {
            val out = core.ask(CARD_APP, "idframe", JSONObject().put("q", "nameVisible").put("a", JSONObject().put("f", f).toString())) as? JSONObject
                ?: return false
            if (out.has("v")) return out.optBoolean("v")
            runCatching {
                val need = out.optJSONArray("need") ?: JSONArray()
                for (i in 0 until need.length()) when (need.optString(i)) {
                    "peer" -> f.put("peer", peer ?: JSONObject.NULL)
                    "newPersonal" -> f.put("newPersonal", personal(NEW_CONTACT_CATEGORIES))
                    "ownDevice" -> f.put("ownDevice", roster().contains(peer))
                    "contactPersonal" -> f.put("contactPersonal", contactPersonal(peer.orEmpty()))
                }
            }.onFailure { f.put("threw", true) }
        }
        return false
    }

    /**
     * `ownNameMayReach(ids)` (card 4 `ownName` `reach`, 3005e): may my name go
     * to every one of [ids]? Native runs the main identity only (4476), so the
     * speaker is no further identity's; the list may carry it when each id is
     * empty, one of my own devices or a contact who may see my „Persönliche
     * Daten" (`memberListMayCarryMyName`). False when the core cannot say.
     */
    fun nameMayReach(ids: List<String>): Boolean {
        val answers = JSONObject()
        repeat(4) {
            val r = core.ask(
                CARD_PEOPLE, "ownName",
                JSONObject().put("q", "reach").put("ids", JSONArray(ids)).put("speaker", JSONObject.NULL).put("answers", answers.toString()),
            )
            if (r is Boolean) return r
            when ((r as? JSONObject)?.optString("need")) {
                "further" -> answers.put("further", false)
                "carry" -> {
                    val own = roster().toSet() + me()
                    answers.put("carry", ids.all { it.isEmpty() || it in own || contactPersonal(it) })
                }
                else -> return false
            }
        }
        return false
    }

    /**
     * `processIdFrame`'s effects: a key the core lets the introduction teach
     * is learned (374-A, `sealKeys` `store`); one that may reach the contact
     * store (only the Olm-sealed introduction does, 3207) gives a KNOWN
     * contact its chat row when it has none. A stranger gets no row from an
     * introduction alone: its first message makes one (6147k).
     * Returns a line for the trail.
     */
    fun introduced(i: PeerIntroduced, now: Long = System.currentTimeMillis()): String {
        if (i.learnKey) {
            val store = JSONObject().put("op", "store").put("device", i.deviceId).put("jwk", i.publicKeyJwk)
            if (!i.noName) i.displayName?.let { store.put("name", it) }
            if (i.dropName) store.put("dropName", true)
            runCatching { core.act(CARD_ACCOUNT, JSONObject().put("sealKeys", store).toString()) }
        }
        if (!i.contact) return "introduction read learnKey=${i.learnKey} bundle=${i.bundleKept}"
        return "introduction read (contact) " + contact(i, now)
    }

    /** `onContactDiscovered` for a known contact: its chat row, when it has none. */
    private fun contact(i: PeerIntroduced, now: Long): String {
        val status = core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "status").put("id", i.deviceId)) as? String
        if (status != null && runCatching { JSONTokener(status).nextValue() }.getOrNull() == "removed") return "removed"
        val ownPeer = core.ask(
            CARD_PEOPLE, "added",
            JSONObject().put("q", "ownPeer").put("deviceId", i.deviceId).put("identity", false).put("identityDevice", false).put("roster", JSONArray(roster())),
        ) == true
        if (ownPeer) return "own device"
        val known = contacts().firstOrNull { it.optString("deviceId") == i.deviceId } ?: return "stranger (row with its first message)"
        val me = me() ?: return "signed out"
        val chats = JSONArray(core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "list")) as String)
        for (k in 0 until chats.length()) if (chats.optJSONObject(k)?.optString("id") == i.deviceId) return "row stands"
        val room = core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "room").put("a", me).put("b", i.deviceId)) as String
        val name = known.opt("displayName")?.takeIf { it is String } ?: ""
        val chat = JSONObject()
            .put("id", i.deviceId).put("name", name).put("avatarUrl", "").put("isGroup", false).put("lastMessage", "")
            .put("roomId", room).put("time", clock(now)).put("sortKey", now).put("unreadCount", 0)
        val save = JSONObject().put("op", "save").put("chat", chat.toString()).put("keys", JSONArray(chat.keys().asSequence().toList()))
            .put("moved", false).put("removed", false).put("tag", JSONObject.NULL)
        core.act(CARD_PEOPLE, JSONObject().put("chats", save).toString())
        return "row made"
    }

    private fun stored(): JSONObject? = runCatching {
        (JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue() as? String)?.let(::JSONObject)
    }.getOrNull()

    /** The own account's devices (`getAccountRoster`). */
    private fun roster(): List<String?> = runCatching {
        val list = JSONArray(core.ask(CARD_ACCOUNT, "roster", JSONObject().put("q", "list")) as String)
        (0 until list.length()).map { list.optJSONObject(it)?.optString("deviceId") }
    }.getOrDefault(emptyList())

    private fun contacts(): List<JSONObject> {
        val r = core.ask(CARD_PEOPLE, "contacts", JSONObject().put("q", "list").put("me", JSONObject.NULL)) as JSONObject
        val all = JSONArray(r.getString("list"))
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }
    }

    /** `profileFieldsVisibleTo({kind: "contact", deviceId}).has("personal")`: nothing for a blocked one; else its categories, „friends" when none. */
    private fun contactPersonal(peer: String): Boolean {
        if (core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "has").put("id", peer)) == true) return false
        val map = JSONObject(core.ask(CARD_PEOPLE, "categories", JSONObject().put("q", "map")) as String)
        val categories = map.optJSONArray(peer) ?: JSONArray(NEW_CONTACT_CATEGORIES)
        return personal(categories)
    }

    private fun personal(categories: Any): Boolean {
        val list = if (categories is JSONArray) categories else JSONArray(categories as List<*>)
        return core.ask(CARD_PEOPLE, "visibility", JSONObject().put("q", "visible").put("field", "personal").put("categories", list.toString()).put("vis", "null")) == true
    }

    /** The clock label of a moment in the device's zone (`clockStamp`). */
    internal fun clock(now: Long): String = java.text.SimpleDateFormat("HH:mm", java.util.Locale.ROOT).format(java.util.Date(now))

    private companion object {
        val NEW_CONTACT_CATEGORIES = listOf("friends")
    }
}
