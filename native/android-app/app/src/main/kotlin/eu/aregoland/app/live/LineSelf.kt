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
    fun nameMayReach(ids: List<String>): Boolean =
        ownName(JSONObject().put("q", "reach").put("ids", JSONArray(ids)).put("speaker", JSONObject.NULL)) == true

    /**
     * A shared task's invitation (`task_invite`) as it may go to [recipients]
     * (card 4 `ownName` `task`, 3005e; the web's `taskInviteWithOwnNameGated`):
     * the task reaches every member, so unless all of them may see my name,
     * the sender's name and my rows and call-offs in it go without. Null when
     * the core cannot say — then nothing is sent.
     */
    fun gatedTask(msg: JSONObject, recipients: List<String>): JSONObject? {
        val members = msg.optJSONArray("members") ?: JSONArray()
        val task = msg.optJSONObject("task") ?: return null
        val facts = nameFacts(msg, recipients).put("task", taskFacts(task)).put("members", rows(members))
        val plan = ownName(JSONObject().put("q", "task").put("facts", facts.toString())) as? JSONObject ?: return null
        if (!plan.has("gate")) return null
        if (!plan.optBoolean("gate")) return msg
        val out = JSONObject(msg.toString()).put("senderName", "")
        blankRows(out.optJSONArray("members"), plan.optJSONArray("members"))
        out.optJSONObject("task")?.let { blankTask(it, plan.optJSONObject("task")) }
        return out
    }

    /** The same for a list (`task_list_invite`, the web's `taskListInviteWithOwnNameGated`): its members and its entries. */
    fun gatedList(msg: JSONObject, recipients: List<String>): JSONObject? {
        val list = msg.optJSONObject("list") ?: return null
        val items = list.optJSONArray("items")
        val facts = nameFacts(msg, recipients)
            .put("invitedMembers", list.optJSONArray("invitedMembers")?.let(::rows) ?: JSONObject.NULL)
            .put("invitedBy", list.opt("invitedBy") as? String ?: JSONObject.NULL)
            .put("items", items?.let { a -> JSONArray().also { o -> for (i in 0 until a.length()) o.put(taskFacts(a.optJSONObject(i) ?: JSONObject())) } } ?: JSONObject.NULL)
        val plan = ownName(JSONObject().put("q", "taskList").put("facts", facts.toString())) as? JSONObject ?: return null
        if (!plan.has("gate")) return null
        if (!plan.optBoolean("gate")) return msg
        val out = JSONObject(msg.toString()).put("senderName", "")
        val wire = out.getJSONObject("list")
        blankRows(wire.optJSONArray("invitedMembers"), plan.optJSONArray("members"))
        val plans = plan.optJSONArray("items")
        wire.optJSONArray("items")?.let { a -> for (i in 0 until a.length()) a.optJSONObject(i)?.let { blankTask(it, plans?.optJSONObject(i)) } }
        return out
    }

    /**
     * The household's shopping list as it may go out (card 4 `ownName` `rows`,
     * 3005ai; the web's `shoppingPayloadWithOwnNameGated`): the roster reaches
     * every member, so unless all of [readers] may see my name, my row and my
     * „gekauft" marks go without. Null when the core cannot say.
     */
    fun gatedShopping(payload: JSONObject, readers: List<String>): JSONObject? {
        val items = payload.optJSONArray("items") ?: JSONArray()
        val sets = JSONObject()
        payload.optJSONArray("members")?.let { sets.put("members", rows(it)) }
        for (i in 0 until items.length()) items.optJSONObject(i)?.optJSONArray("boughtBy")?.let { sets.put("item$i", rows(it)) }
        val facts = JSONObject().put("people", JSONArray(readers)).put("speaker", JSONObject.NULL)
            .put("own", JSONArray((roster() + me()).filterNotNull().distinct())).put("sets", sets).put("fields", JSONObject())
        val plan = ownName(JSONObject().put("q", "rows").put("facts", facts.toString())) as? JSONObject ?: return null
        if (!plan.has("gate")) return null
        if (!plan.optBoolean("gate")) return payload
        val hit = plan.optJSONObject("sets")
        val out = JSONObject(payload.toString())
        blankRows(out.optJSONArray("members"), hit?.optJSONArray("members"))
        for (i in 0 until items.length()) blankRows(out.optJSONArray("items")?.optJSONObject(i)?.optJSONArray("boughtBy"), hit?.optJSONArray("item$i"))
        return out
    }

    private fun nameFacts(msg: JSONObject, recipients: List<String>) = JSONObject()
        .put("recipients", JSONArray(recipients)).put("speaker", msg.opt("senderDeviceId") as? String ?: JSONObject.NULL)
        .put("own", JSONArray((roster() + me()).filterNotNull().distinct()))

    /** `[id, named]` of each member. */
    private fun rows(members: JSONArray) = JSONArray().also { out ->
        for (i in 0 until members.length()) members.optJSONObject(i).let { m -> out.put(JSONArray().put(m?.opt("deviceId") as? String ?: "").put(named(m))) }
    }

    private fun named(o: JSONObject?): Boolean = !(o?.opt("name") as? String).isNullOrEmpty()

    private fun taskFacts(task: JSONObject): JSONObject {
        val marks = task.optJSONObject("cancelMarks")?.let { m ->
            JSONArray().also { out -> for (k in m.keys()) m.optJSONObject(k).let { c -> out.put(JSONArray().put(k).put(c?.opt("by") as? String ?: "").put(named(c))) } }
        }
        return JSONObject().put("rows", task.optJSONArray("invitedMembers")?.let(::rows) ?: JSONObject.NULL)
            .put("invitedBy", task.opt("invitedBy") as? String ?: JSONObject.NULL).put("marks", marks ?: JSONObject.NULL)
    }

    private fun blankRows(rows: JSONArray?, at: JSONArray?) {
        for (i in 0 until (at?.length() ?: 0)) rows?.optJSONObject(at!!.optInt(i, -1))?.put("name", "")
    }

    private fun blankTask(task: JSONObject, plan: JSONObject?) {
        blankRows(task.optJSONArray("invitedMembers"), plan?.optJSONArray("rows"))
        val marks = plan?.optJSONArray("marks") ?: return
        for (i in 0 until marks.length()) task.optJSONObject("cancelMarks")?.optJSONObject(marks.optString(i))?.put("name", "")
    }

    /** One question of card 4's `ownName`, what it needs answered; null when it cannot say. */
    private fun ownName(q: JSONObject): Any? {
        val answers = JSONObject()
        repeat(4) {
            val r = core.ask(CARD_PEOPLE, "ownName", q.put("answers", answers.toString()))
            val need = (r as? JSONObject)?.takeIf { it.has("need") } ?: return r
            when (need.optString("need")) {
                "further" -> answers.put("further", false)
                "carry" -> {
                    val own = roster().toSet() + me()
                    val ids = need.optJSONArray("ids") ?: JSONArray()
                    answers.put("carry", (0 until ids.length()).all { i -> ids.optString(i).let { it.isEmpty() || it in own || contactPersonal(it) } })
                }
                else -> return null
            }
        }
        return null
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
