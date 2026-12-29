package eu.aregoland.app.people

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * The answer to an incoming contact request on the native People screen
 * (card 4 4.28, the web's `ContactRequestDialog` and App.tsx's
 * `handleRejectContactRequest`/`handleBlockContactRequest`; cover 4477ar).
 * Every rule is the core's:
 *
 *  * the request: card 4 `requests` `get` (by the peer or its entry id);
 *    its name: card 0 `names` `requestKnown` ([NameFacts.requestName]) —
 *    a nameless sender carries its id as the name, which is never shown;
 *  * Decline: the request removed (`requests` `remove`) and the decline
 *    remembered under its entry id (`requests` `entryId`, `decline`) — the
 *    sender's app sends an unanswered request once a day for 30 days and
 *    this device passes it over silently (1377f). Nothing leaves the device;
 *  * Block: card 4 `blocked` `block` with the sender's name and AL-ID as the
 *    label (the blocked list can still say who it was), against the unblock's
 *    tombstone (card 2 `sync` `tombstonedAt` pot `blocked`; a fresh block
 *    overtakes it and clears it, 370), then the request removed.
 *
 *  * Accept (`handleAcceptContactRequest`, 4477as): the account anchor bound
 *    only when proven (card 2 `cert` `proven` over the request, 1559/1843);
 *    the contact saved through the core's rule (card 4 `contacts` `save` with
 *    my account's devices and the contact tombstone; a younger save clears it,
 *    370) and marked mutual (`chats` `setStatus`); the 1:1 chat row in the
 *    pair room (card 4 `pairing` `room`) unless one stands; the request
 *    removed; the pairing back queued in the sender outbox (`outbox` `add`,
 *    kind `sym-pairing` with the requester's key, 366x) — the web's offline
 *    path — then sent at once ([PairingSend.sendSym], 4477ba; the sheet says
 *    „verbunden" when the server took it). A request to a profile is accepted only AS that profile, whose keys
 *    the native app does not hold (no further identities, 4476): refused, as
 *    the web refuses it without them.
 *
 * A block that took is mirrored to the server in the background
 * ([ContactBans.registerLater], 4477aw). Not yet, because unreachable on
 * Android today: the block to the own other devices (no native device
 * linking — 4476bq) and the call grants it takes back for my children (no
 * native child linking — 4478d).
 */
class RequestAnswer(
    private val core: AppCore,
    private val bans: ContactBans? = null,
    private val pairing: PairingSend? = null,
) {

    private val names = NameFacts(core)

    /** What the dialog shows; [senderNamed]: the name is the sender's own word, as the AL-ID always is (6958). */
    data class Shown(val request: JSONObject, val deviceId: String, val name: String, val initials: String, val alId: String?, val senderNamed: Boolean)

    /** The open request by its peer or entry id, or null when it is gone (answered elsewhere). */
    fun read(id: String, unknown: String): Shown? {
        val text = core.ask(CARD_PEOPLE, "requests", JSONObject().put("q", "get").put("id", id)).orNull() as? String ?: return null
        val req = JSONTokener(text).nextValue() as? JSONObject ?: return null
        val deviceId = req.optString("deviceId")
        val shared = req.opt("displayName").orNull() as? String
        val alId = req.optString("alId").ifEmpty { null }
        val name = names.requestName(deviceId, shared, unknown, alId)
        return Shown(req, deviceId, name, PeopleRow.initials(name), alId, names.senderNamed(deviceId, shared, alId))
    }

    /** What an accept did: the name to say it with, and whether the pairing back reached the server already. */
    data class Accepted(val name: String, val sent: Boolean)

    /**
     * „Annehmen": the contact stands here at once, the answer to the sender is
     * queued. Null when the store refused it (own device, own account, a
     * younger removal) or it is a profile's request.
     */
    fun accept(req: JSONObject, unknown: String, now: Long = System.currentTimeMillis()): Accepted? {
        if (req.opt("identityId").orNull() != null) return null
        val id = req.optString("deviceId")
        val alId = req.optString("alId").ifEmpty { null }
        if (!addMutual(req, alId, now)) return null
        remove(req)
        val sent = pairBack(id, req, now)
        return Accepted(names.requestName(id, req.opt("displayName").orNull() as? String, unknown, alId), sent)
    }

    /**
     * `acceptContactPayload` (contact-accept.ts, 4477di): a redeemed or
     * scanned code's share payload, already checked (not expired, nonce
     * unused, key fits the id), added as a mutual contact at once — the code
     * itself is the consent; the pairing back goes as at an accept. Null when
     * the store refused it (own device, own account, a younger removal).
     */
    fun acceptShared(share: JSONObject, alId: String?, unknown: String, now: Long = System.currentTimeMillis()): Accepted? {
        val id = share.optString("deviceId")
        if (!addMutual(share, alId, now)) return null
        val sent = pairBack(id, share, now)
        return Accepted(names.requestName(id, share.opt("displayName").orNull() as? String, unknown, alId), sent)
    }

    /**
     * An incoming pairing with evidence ([PairingReceive], 6470): the contact
     * saved, marked mutual and given its 1:1 row — no pairing back, the
     * frame is the answer. False when the store refused it.
     */
    fun takePairing(share: JSONObject, alId: String?, now: Long = System.currentTimeMillis()): Boolean = addMutual(share, alId, now)

    /** The contact saved, marked mutual and given its 1:1 row; false when the store refused it. */
    private fun addMutual(share: JSONObject, alId: String?, now: Long): Boolean {
        val id = share.optString("deviceId")
        val me = me() ?: return false
        val contact = JSONObject()
            .put("deviceId", id)
            .put("displayName", share.opt("displayName") ?: JSONObject.NULL)
            .put("publicKeyJwk", share.opt("publicKeyJwk") ?: JSONObject.NULL)
            .put("addedAt", iso(now))
        alId?.let { contact.put("alId", it) }
        val anchor = provenAnchor(share)
        for (k in anchor.keys()) contact.put(k, anchor.get(k))
        if (!saveContact(contact, me)) return false
        people("chats", JSONObject().put("op", "setStatus").put("id", id).put("status", MUTUAL))
        chatRow(id, me, share.opt("displayName").orNull() as? String ?: "", now)
        return true
    }

    /** The pairing back, queued in the sender outbox (the offline path) and sent at once (4477ba); true when the server took it. */
    private fun pairBack(id: String, share: JSONObject, now: Long): Boolean {
        people(
            "outbox",
            JSONObject().put("op", "add").put("now", now).put("keys", JSONArray(OUTBOX_KEYS)).put(
                "item",
                JSONObject()
                    .put("kind", SYM_PAIRING)
                    .put("targetDeviceId", id)
                    .put("targetDisplayName", share.opt("displayName").orNull() ?: JSONObject.NULL)
                    .put("recipientPublicKeyJwk", share.opt("publicKeyJwk") ?: JSONObject.NULL)
                    .put("queuedAt", now)
                    .toString(),
            ),
        )
        // Whatever it answers, the job stays queued until the core ends it.
        val key = share.optJSONObject("publicKeyJwk")
        return pairing?.let { p -> runCatching { p.sendSym(id, key, active = true, now = now, fromHouse = share.optBoolean("fromHouse")) }.getOrDefault(false) } ?: false
    }

    /** `provenAccountAnchor(req)`: the anchor's fields to bind, or none (unproven, refused, contested). */
    private fun provenAnchor(req: JSONObject): JSONObject {
        val text = core.ask(CARD_ACCOUNT, "cert", JSONObject().put("q", "proven").put("share", req.toString())).orNull() as? String
            ?: return JSONObject()
        return JSONObject(text).optJSONObject("anchor") ?: JSONObject()
    }

    /** `saveContact` (`saveThroughCore`): the core's save, asked again with the retired keys it names. */
    private fun saveContact(contact: JSONObject, me: String): Boolean {
        val own = JSONArray()
        val roster = JSONArray(core.ask(CARD_ACCOUNT, "roster", JSONObject().put("q", "list")) as String)
        for (i in 0 until roster.length()) own.put(roster.optJSONObject(i)?.opt("deviceId") ?: JSONObject.NULL)
        val tomb = core.ask(CARD_ACCOUNT, "sync", JSONObject().put("q", "tombstonedAt").put("pot", POT_CONTACT).put("id", contact.getString("deviceId"))) as? Number
        val base = JSONObject()
            .put("op", "save")
            .put("contact", contact.toString())
            .put("keys", JSONArray(contact.keys().asSequence().toList()))
            .put("me", me)
            .put("own", own)
            .put("tomb", tomb?.toDouble() ?: 0.0)
        var r = people("contacts", base) as JSONObject
        r.optJSONArray("need")?.let { need ->
            val retired = JSONArray()
            for (i in 0 until need.length()) {
                val jwk = need.getString(i)
                if (core.ask(CARD_ACCOUNT, "lineage", JSONObject().put("q", "retiredSync").put("jwk", jwk)) == true) retired.put(jwk)
            }
            r = people("contacts", JSONObject(base.toString()).put("retired", retired)) as JSONObject
        }
        val stored = r.optBoolean("stored")
        if (stored) core.act(CARD_ACCOUNT, JSONObject().put("sync", JSONObject().put("op", "clear").put("pot", POT_CONTACT).put("id", contact.getString("deviceId"))).toString())
        return stored
    }

    /** The 1:1 row in our pair room, unless the person already has one. */
    private fun chatRow(id: String, me: String, name: String, now: Long) {
        val all = JSONArray(core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "list")) as String)
        for (i in 0 until all.length()) if (all.optJSONObject(i)?.optString("id") == id) return
        val room = core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "room").put("a", me).put("b", id)) as String
        val chat = JSONObject()
            .put("id", id).put("name", name).put("avatarUrl", "").put("isGroup", false).put("lastMessage", "")
            .put("roomId", room).put("time", clock(now)).put("sortKey", now).put("unreadCount", 0)
        people(
            "chats",
            JSONObject().put("op", "save").put("chat", chat.toString()).put("keys", JSONArray(chat.keys().asSequence().toList()))
                .put("moved", false).put("removed", false).put("tag", JSONObject.NULL),
        )
    }

    /** `loadIdentity()?.deviceId`. */
    private fun me(): String? {
        val text = JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue() as? String
        return text?.let(::JSONObject)?.optString("deviceId")?.ifEmpty { null }
    }

    /** „Ablehnen": dropped here and remembered, the sender learns nothing (P9). */
    fun decline(req: JSONObject, now: Long = System.currentTimeMillis()) {
        val entry = entryId(req)
        remove(req)
        val decline = JSONObject().put("op", "decline").put("id", entry).put("now", now)
        // 7091: the same request from the person's other device stays away too.
        RequestKin.provenKey(core, req)?.let { decline.put("key", it.toString()) }
        people("requests", decline)
    }

    /** „Blockieren": blocked with its label, the request dropped. Returns whether the block took (an unblock may be younger). */
    fun block(req: JSONObject): Boolean {
        val id = req.optString("deviceId")
        val label = JSONObject()
        req.opt("displayName").orNull()?.let { label.put("displayName", it) }
        req.opt("alId").orNull()?.let { label.put("alId", it) }
        val blocked = ContactBlock(core, bans).block(id, label)
        remove(req)
        return blocked
    }

    /** `contactRequestEntryId(req)`: `<peer>@<identityId>` for a profile's request, else the peer. */
    private fun entryId(req: JSONObject): String {
        val key = JSONObject().put("deviceId", req.optString("deviceId"))
        req.opt("identityId").orNull()?.let { key.put("identityId", it) }
        val text = core.ask(CARD_PEOPLE, "requests", JSONObject().put("q", "entryId").put("req", key.toString())).orNull() as? String
        return text?.let { JSONTokener(it).nextValue() as? String } ?: req.optString("deviceId")
    }

    private fun remove(req: JSONObject) {
        val a = JSONObject().put("op", "remove").put("id", req.optString("deviceId"))
        req.opt("identityId").orNull()?.let { a.put("identityId", it) }
        people("requests", a)
    }

    private fun people(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_PEOPLE, JSONObject().put(part, action).toString())).nextValue()

    companion object {
        /** The device-sync pot of the contacts (`definePot("contact")`). */
        const val POT_CONTACT = "contact"

        private const val MUTUAL = "mutual"
        private const val SYM_PAIRING = "sym-pairing"

        /** The members of a queued pairing, in the web's order (`jobKeys`). */
        private val OUTBOX_KEYS = listOf("kind", "targetDeviceId", "targetDisplayName", "recipientPublicKeyJwk", "queuedAt")

        /** `new Date().toISOString()`. */
        private fun iso(at: Long): String =
            SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(at))

        /** `clockStamp()`: hours and minutes in this device's zone. */
        private fun clock(at: Long): String = SimpleDateFormat("HH:mm", Locale.ROOT).format(Date(at))
    }
}
