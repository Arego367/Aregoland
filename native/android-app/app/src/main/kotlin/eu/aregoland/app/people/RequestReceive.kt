package eu.aregoland.app.people

import android.util.Base64
import android.util.Log
import eu.aregoland.app.account.GuardianRelay
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_HOUSE
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.tombstonedAt
import eu.aregoland.app.nest.OwnNestMail
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * An incoming contact request (card 4 4.28, cover 6473) — the web's
 * `use-inbox-listener.ts` branch `contact_request` and its
 * `showContactRequest`, the one place both ways a request arrives end in: a
 * `contact_request` frame, and a pairing without evidence the server would
 * have let through as a request ([PairingReceive], `request_allowed`). The
 * frame comes in through my inbox room ([eu.aregoland.app.account.ServerFrames]);
 * the core's session hands it on only with the server's attestation (6470).
 *
 * Every rule is the core's; the order is the web's:
 *
 *  * expired (`exp`) or blocked (card 4 `blocked` `has`) — dropped; the key
 *    must certify the id (card 2 `sealKeys` `keyFits`, 454r) before the
 *    request is shown or handed to the guardians;
 *  * the sealed part (366x) opened with this device's opening key (the seal
 *    key, 6331): the name, the AL-ID and the sender's seal certificate
 *    ([learnSenderSeal], 6805); the clear payload is the fallback;
 *  * a sender I hold with that key (5734): the request goes and is answered
 *    with a pairing back ([PairingSend.sendSym]) at most once an hour per
 *    peer — this hour is shared with [PairingReceive]'s heal ask, as the web's
 *    `answerKnownContactRequest` is one;
 *  * declined here within the core's window (card 4 `requests` `declined`,
 *    1377f) — passed over silently; one already waiting is stored again
 *    (the youngest wins) but not announced twice;
 *  * a locked child (343d/437i): with „messages from strangers" off from the
 *    guardian (3404i) dropped, else handed to the guardians as `connect`
 *    ([GuardianRelay.forwardStranger]) and never shown on the child's device;
 *  * switched off (card 4 `menschen` `gate` `dropRequest`, 6660w: the switch
 *    for the house the frame names, else the one for recommendation and link)
 *    — dropped; the server has refused it openly before. A child below 12 gets
 *    none out of a house, and neither do its guardians;
 *  * else stored (card 4 `requests` `add`, with the account anchor's proofs
 *    the core names, card 2 `cert` `carried`, 1559) — the People list shows
 *    it at once through the core's change signal — and announced once with
 *    `contactRequest.incomingToast` ([notice]).
 *
 * Not on Android yet: requests to a further identity (profiles, 4476 — the
 * native app holds one identity), the test devices' partner exception (3481,
 * no native test mode), the toast's answer buttons and the system
 * notification (no native notification channel yet). Each exit writes one
 * content-free line (`request <outcome>`) to the log.
 */
class RequestReceive(
    private val core: AppCore,
    private val relay: GuardianRelay?,
    private val pairing: PairingSend?,
    /** This device's id, null before an identity stands. */
    private val me: () -> String?,
    /** This device's opening key (the seal key's private JWK), null when there is none. */
    private val openingKey: () -> String?,
    /** 7101: this frame was dealt with ([eu.aregoland.app.account.OwnSession.taken]); a failed one is not named and comes again. */
    private val taken: (JSONObject) -> Unit,
    /** The announcement of a new request (`contactRequest.incomingToast`): the known name, null for „unknown". */
    private val notice: (name: String?) -> Unit,
) {
    private val runner = Executors.newSingleThreadExecutor { r -> Thread(r, "request-receive").apply { isDaemon = true } }
    private val own = OwnFacts(core)
    private val names = NameFacts(core)

    /** 5734: the last answer to a held contact's request or heal ask, per peer (in memory, as on the web). */
    private val answeredAt = ConcurrentHashMap<String, Long>()

    /** The line's frames: only `contact_request` with its payload. */
    fun onFrame(type: String, frame: JSONObject) {
        if (type != TYPE || frame.opt("payload") !is String) return
        runner.execute {
            try {
                take(frame)
                taken(frame)
            } catch (e: Exception) {
                Log.w(TAG, "request failed: ${e.javaClass.simpleName}")
            }
        }
    }

    /**
     * 6682bj (the web's `takeMailedRequest`): a request that waited on the relay
     * mailbox. Only its author's signature was checked, so the core's `mailed`
     * and my own copy of the house judge it before the usual gates. true = off
     * the relay; false = it stays (the author is not in my copy of the house).
     * Call off the main thread.
     */
    fun takeMailed(from: String, payload: String): Boolean = runner.submit(
        Callable {
            val now = System.currentTimeMillis()
            val r = core.ask(
                CARD_PEOPLE, "pairing",
                JSONObject().put("q", "mailed").put("payload", payload).put("from", from).put("now", now).put("removedAt", core.tombstonedAt("contact", from)),
            ) as? JSONObject ?: return@Callable false
            val frame = r.optJSONObject("frame") ?: run { note("dropped", from, "mailed why=${r.optString("drop")}"); return@Callable true }
            // The house card takes and gives values as JSON text.
            val gate = JSONObject().put("q", "isSpaceMemberDevice").put("spaceId", JSONObject.quote(r.getString("space"))).put("deviceId", JSONObject.quote(from))
            if (core.ask(CARD_HOUSE, "gate", gate)?.toString() != "true") {
                note("waits", from, "mailed, not in my copy of the house")
                return@Callable false
            }
            take(frame, now)
            true
        },
    ).get()

    private fun take(msg: JSONObject, now: Long = System.currentTimeMillis()) {
        val p = decode(msg.getString("payload")) ?: return note("dropped", "-", "why=payload")
        val from = p.getString("deviceId")
        if (p.getDouble("exp") < now) return note("dropped", from, "why=expired")
        if (core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "has").put("id", from)) == true) return note("dropped", from, "why=blocked")
        val key = p.getJSONObject("publicKeyJwk")
        if (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "keyFits").put("device", from).put("jwk", key.toString())) != true) {
            return note("dropped", from, "why=key-not-self-certifying")
        }
        var displayName = p.optString("displayName")
        var alId = ShortCodeRedeem.normalizeAlId(p.opt("al_id"))
        val sealed = msg.opt("sealed") as? String
        val opened = sealed?.let { s -> me()?.let { open(core, openingKey(), it, s) } }
        (opened?.opt("displayName") as? String)?.takeIf { it.isNotEmpty() }?.let { displayName = it }
        ShortCodeRedeem.normalizeAlId(opened?.opt("al_id"))?.let { alId = it }
        opened?.opt("seal_cert")?.orNull()?.let { p.put(SENDER_SEAL, it) }
        // 6682bj: a mailed request was sealed whole; its certificate stands beside the payload.
        if (opened == null) msg.opt("seal_cert")?.orNull()?.let { p.put(SENDER_SEAL, it) }
        show(p, displayName, alId, now, (msg.opt("space_id") as? String)?.takeIf { it.isNotEmpty() })
    }

    /**
     * `showContactRequest`: a checked payload (not expired, not blocked, key
     * fits the id) shown as a request, handed to the guardians, answered as a
     * held contact's — or passed over. Called from [PairingReceive] too.
     */
    fun show(p: JSONObject, displayName: String, alId: String?, now: Long = System.currentTimeMillis(), house: String? = null) {
        val from = p.getString("deviceId")
        val key = p.getJSONObject("publicKeyJwk")
        val kin = kin(p)
        if (holds(from, key) || kin.held) {
            learnSenderSeal(core, p)
            people("requests", JSONObject().put("op", "remove").put("id", from))
            return note("held", from, if (answerKnown(from, key, now, fromHouse = house != null)) "answered" else "not-answered (hour gap or send failed)")
        }
        // 7091: the other device of somebody blocked here.
        if (RequestKin.blockedAsking(core, alId)) return note("dropped", from, "why=blocked-person")
        val accountKey = RequestKin.provenKey(core, p)
        // The entry id of a request to the page is the peer itself (no further identities here).
        val declined = JSONObject().put("q", "declined").put("id", from).put("now", now)
        accountKey?.let { declined.put("key", it.toString()) }
        if (core.ask(CARD_PEOPLE, "requests", declined) == true) {
            return note("dropped", from, "why=declined")
        }
        val waiting = core.ask(CARD_PEOPLE, "requests", JSONObject().put("q", "get").put("id", from)).orNull() != null

        if (own.childLocked()) {
            if (own.gate("strangers") == true) return note("dropped", from, "why=child-strangers-off")
            if (house != null && dropRequest(from, house)) return note("dropped", from, "why=child-house")
            learnSenderSeal(core, p)
            val queued = relay?.let { r ->
                runCatching { r.forwardStranger(GuardianRelay.Stranger(from, displayName, key, "connect", fromAlId = alId), now, accountKey) }.getOrDefault(false)
            } ?: false
            return note("guardians", from, if (queued) "queued" else "not-queued")
        }

        if (dropRequest(from, house)) return note("dropped", from, "why=requests-off")

        // Before the request can be answered: the accept seals my name at once.
        learnSenderSeal(core, p)
        // 7091: the person's other device asked already — its row stands for the person.
        if (kin.waiting) return note("dropped", from, "why=person-asked-already")
        val req = JSONObject()
            .put("deviceId", from)
            .put("displayName", displayName)
            .put("publicKeyJwk", key)
            .put("receivedAt", now)
        alId?.let { req.put("alId", it) }
        // 6682bp: the answer to a request out of a house may wait on the relay mailbox.
        if (house != null) req.put("fromHouse", true)
        // 454k: the requester's Signal bundle kept with the request (rough shape only, as on the web).
        p.optJSONObject("signalBundle")?.takeIf { it.optInt("v") == 2 }?.let { req.put("signalBundle", it) }
        // 1559: the account anchor's proofs travel with the request; proven only at the accept.
        carried(p)?.let { anchor -> for (k in anchor.keys()) req.put(k, anchor.get(k)) }
        people("requests", JSONObject().put("op", "add").put("req", req.toString()))
        if (waiting) return note("stored", from, "again")
        note("stored", from, "new")
        runCatching { notice(names.requestKnown(from, displayName, alId)) }
    }

    /** 7091: whose request this is — a person held already, or one whose other device waits here ([RequestKin]). */
    internal fun kin(p: JSONObject): RequestKin.Kin = RequestKin.of(core, names, p)

    /** `holdsContact`: an entry not marked removed, its key the sender's where it stored one (4936bn). */
    fun holds(from: String, key: JSONObject): Boolean {
        if (status(from) == "removed") return false
        val c = names.contacts().firstOrNull { it.optString("deviceId") == from } ?: return false
        val stored = c.optJSONObject("publicKeyJwk") ?: return true
        return sameKey(stored, key)
    }

    /** `answerKnownContactRequest`: a pairing back, at most once an hour per peer. */
    fun answerKnown(from: String, key: JSONObject, now: Long, fromHouse: Boolean = false): Boolean {
        val last = answeredAt[from]
        if (last != null && now - last < HOUR_GAP_MS) return false
        answeredAt[from] = now
        return pairing?.let { runCatching { it.sendSym(from, key, active = true, now = now, fromHouse = fromHouse) }.getOrDefault(false) } ?: false
    }

    private fun status(id: String): String? {
        val text = core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "status").put("id", id)).orNull() as? String ?: return null
        return runCatching { JSONTokener(text).nextValue() as? String }.getOrNull()
    }

    /** `shouldDropContactRequestFrom`: card 4 `menschen` `gate` `dropRequest`, answering what it asks for. */
    private fun dropRequest(from: String, house: String?): Boolean {
        val q = JSONObject().put("q", "gate").put("kind", "dropRequest").put("id", from).put("me", me() ?: JSONObject.NULL)
            .put("self", own.selfDetermined()).put("adult", own.adultLevel()).put("further", JSONObject.NULL)
        house?.let { q.put("house", it) }
        repeat(GATE_ROUNDS) {
            val r = core.ask(CARD_PEOPLE, "menschen", q)
            if (r is Boolean) return r
            when ((r as? JSONObject)?.optString("need")) {
                "persons" -> core.personInputs().let { i ->
                    q.put("rosters", i.getJSONArray("rosters").toString()).put("verbund", i.getJSONArray("verbund").toString())
                        .put("pairs", i.getJSONArray("pairs").toString())
                }
                // No self-unlock of reachability on native (the web's live switch stays off here).
                else -> q.put("canSelf", false)
            }
        }
        // The core kept asking: the safe side for a stranger is no request row.
        return true
    }

    /** `carriedAccountAnchor`: the anchor's fields the core names in the share, or none. */
    private fun carried(p: JSONObject): JSONObject? {
        val share = JSONObject()
        for (k in ANCHOR_KEYS) p.opt(k)?.orNull()?.let { share.put(k, it) }
        val text = core.ask(CARD_ACCOUNT, "cert", JSONObject().put("q", "carried").put("share", share.toString())).orNull() as? String
            ?: return null
        return runCatching { JSONObject(text) }.getOrNull()
    }

    private fun people(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_PEOPLE, JSONObject().put(part, action).toString())).nextValue()

    /** Content-free: the outcome, the sender's short id and the reason. */
    private fun note(event: String, from: String, detail: String = "") {
        Log.i(TAG, "request $event from=${from.take(8)}${if (detail.isNotEmpty()) " $detail" else ""}")
    }

    companion object {
        private const val TAG = "RequestReceive"
        private const val TYPE = "contact_request"
        private const val SEALED_PREFIX = "enc:pw1:"
        private const val GATE_ROUNDS = 5

        /** `KNOWN_REQUEST_ANSWER_GAP_MS`. */
        private const val HOUR_GAP_MS = 60 * 60_000L

        /** The account anchor's fields of a share (`carriedAccountAnchor`'s input). */
        private val ANCHOR_KEYS = listOf("accountKeyJwk", "accountKeyCert", "accountKeySignature")

        /** The opened payload's member for the sender's seal certificate (the web's `sealCert`). */
        internal const val SENDER_SEAL = "sealCert"

        /**
         * 6805 (`learnSenderSeal`): a sender whose identity key opens no seal
         * names in its sealed part the key that does; learned (the core checks
         * it against the identity key) where I answer or keep it, else my name
         * in the answer reached it unreadable.
         */
        internal fun learnSenderSeal(core: AppCore, p: JSONObject) {
            val cert = p.opt(SENDER_SEAL)?.orNull() ?: return
            runCatching {
                core.act(
                    CARD_ACCOUNT,
                    JSONObject().put("sealKeys", JSONObject().put("op", "learnSeal").put("device", p.getString("deviceId"))
                        .put("identity", p.getJSONObject("publicKeyJwk").toString()).put("cert", cert.toString())).toString(),
                )
            }
        }

        /** `decodePayload` for a share payload (the name and AL-ID may be stripped): v 1, id, key, end, nonce. */
        internal fun decode(encoded: String): JSONObject? = runCatching {
            val text = String(Base64.decode(encoded.trim(), Base64.DEFAULT), Charsets.UTF_8)
            val p = JSONTokener(text).nextValue() as? JSONObject ?: return null
            val ok = p.optInt("v") == 1 && p.opt("deviceId") is String && p.optJSONObject("publicKeyJwk") != null &&
                p.opt("exp") is Number && p.opt("n") is String
            if (!ok) return null
            if (p.opt("displayName") !is String) p.put("displayName", "")
            p
        }.getOrNull()

        /** `decryptStringFromSender`: `enc:pw1:` + base64 PWv1, opened with my opening key; null when it does not open here. */
        internal fun open(core: AppCore, opening: String?, mine: String, sealed: String): JSONObject? = runCatching {
            if (opening == null || !sealed.startsWith(SEALED_PREFIX)) return null
            val buf = Base64.decode(sealed.substring(SEALED_PREFIX.length), Base64.DEFAULT)
            val plain = OwnNestMail.openSealed(core, opening, mine, buf) ?: return null
            JSONTokener(String(plain, Charsets.UTF_8)).nextValue() as? JSONObject
        }.getOrNull()

        /** `sameDeviceKey`: the public parts only. */
        internal fun sameKey(a: JSONObject, b: JSONObject): Boolean =
            listOf("kty", "crv", "x", "y", "n", "e").all { a.opt(it)?.orNull() == b.opt(it)?.orNull() }
    }
}
