package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.R
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.help.NetProbe
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.PairingSend
import eu.aregoland.app.people.RequestReceive
import eu.aregoland.app.people.ShortCodeRedeem
import eu.aregoland.core.AppCore
import eu.aregoland.core.ChangeListener
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerLine
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.security.SecureRandom
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Linking a child, the guardian's side (card 11 11.76, card 2 2.5; cover
 * 4478b) — the web's `child-link-tickets.ts`, `child-link-requests.ts`,
 * `child-link-name.ts` (its asking half) and the guardian's half of
 * `handleChildLinked`.
 *
 *  * [issue]: a new one-time part and the code that carries it. The part must
 *    be stored, or this device would not know the child's request again
 *    (1589): then there is no code at all.
 *  * [onFrame] `child_link_request`: the relay is blind, so the core checks
 *    everything (card 2 `childLinkPending` `acceptRequest`: for me, the key
 *    certifies the id, the signature, the time, the one-time part). A refused
 *    one is dropped without a word: an answer would tell a stranger whether a
 *    code is open. A request that names nobody is asked back once per copy
 *    ([askWho], 7105), at most a few times.
 *  * [confirm]: my signature beside the child's, to the server; only then the
 *    link exists. Which refusals end the request is the core's
 *    (`dropsRequest`), which sentence they get too (`childConsent` `errorKey`).
 *  * [decline]: the request goes, and the child is told, signed.
 *  * after a link (`child_linked`, or my own „Bestätigen"): the frame proves
 *    nothing, my own account must list the child ([AccountEnd], the proven
 *    answer). Then my contact card goes to the child (`family-card.ts`), again
 *    once when the child pulls what I hold, and the person is told once.
 *
 * Not here: the question to a guardian the child already has (4478bt), the
 * notes of the change log bound to a new device (4478bx).
 *
 * [requests] writes expired requests away; the core tells nobody of these
 * writes, so who shows them listens through [subscribe].
 * Blocking (core store, key store, HTTPS): off the main thread.
 */
class ChildLink(
    private val core: AppCore,
    private val keys: DeviceKeys,
    private val line: ServerLine,
    private val session: OwnSession,
    private val seal: DeviceSealKey,
    private val pairing: PairingSend,
    private val account: AccountEnd,
    /** `signData` by the device key; null when it would not sign. */
    private val sign: (String) -> String?,
    /** The notice of a link that stands (`guardianNotice.childLinkedParent`). */
    private val notice: () -> Unit,
) {
    /** A child's request as its card shows it. */
    class Request(val raw: JSONObject, val name: String?, val alId: String?, val at: Long) {
        val child: String = raw.optString("childId")
        val key: String = "$child|${raw.optString("timestamp")}"
    }

    /** A linked child, one per person (`loadLinkedChildPersons`). [name] null = nothing names it. */
    class Child(val id: String, val name: String?, val level: Int, val devices: Int)

    /** The pages' whole state in one read. */
    class View(
        val requests: List<Request>,
        val children: List<Child>,
        /** This is a child's account: it links no children. */
        val childAccount: Boolean,
        /** From level 18 on a person may link a child. */
        val adult: Boolean,
        val deviceConfirmed: Boolean,
    )

    /** Why „Bestätigen" did not go through. [ended]: the request is gone with it. */
    class Refusal(val text: Int, val status: Int?, val ended: Boolean)

    private val own = OwnFacts(core)
    private val names = NameFacts(core)
    private val random = SecureRandom()
    private val watchers = CopyOnWriteArrayList<() -> Unit>()
    private val runner = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "child-link").apply { isDaemon = true } }

    init {
        account.onChildren = ::settle
    }

    fun subscribe(onChange: () -> Unit): () -> Unit {
        watchers.add(onChange)
        val id = core.subscribe(object : ChangeListener {
            // Nothing may leave a callback the core calls (4477ay). The children stand with card 4, the level with card 0.
            override fun changed(card: UByte) {
                if (card == CARD_PEOPLE || card == 0.toUByte()) runCatching { onChange() }
            }
        })
        return {
            watchers.remove(onChange)
            core.unsubscribe(id)
        }
    }

    private fun changed() = watchers.forEach { runCatching(it) }

    fun read(): View = View(
        requests = requests().map { r ->
            val child = r.optString("childId")
            val said = r.opt("childAlId").orNull() as? String
            val contact = names.contacts().firstOrNull { it.optString("deviceId") == child }?.opt("alId").orNull() as? String
            Request(r, names.requestKnown(child, r.opt("childName").orNull() as? String, said), contact ?: said, r.optLong("receivedAt"))
        },
        children = children(),
        childAccount = own.childAccount(),
        adult = own.adultLevel(),
        deviceConfirmed = account.deviceConfirmed,
    )

    private fun children(): List<Child> {
        val rows = JSONArray(core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "persons")) as String)
        return (0 until rows.length()).mapNotNull { rows.optJSONObject(it) }.map { r ->
            val ids = r.optJSONArray("deviceIds").let { l -> (0 until (l?.length() ?: 0)).map { l!!.optString(it) } }
            // 1187: a device id standing as the name is no name.
            fun word(k: String) = (r.opt(k) as? String)?.trim()?.takeIf { it.isNotEmpty() && it !in ids }
            val name = listOfNotNull(word("firstName"), word("lastName")).joinToString(" ").ifEmpty { null } ?: word("displayName") ?: word("alId")
            Child(r.optString("childId"), name, (r.opt("fsk_stufe") as? Number)?.toInt() ?: 0, ids.size)
        }
    }

    /** `loadIncomingChildLinkRequests`: the live ones. */
    private fun requests(): List<JSONObject> {
        val list = JSONArray((act("childLinkPending", JSONObject().put("op", "loadRequests")) as JSONObject).getString("live"))
        return (0 until list.length()).map(list::getJSONObject)
    }

    /** `issueChildLinkTicket` and `createChildLinkPayload`: the code to show, null when the device could not keep its one-time part. */
    fun issue(): String? {
        val me = keys.current()?.deviceId ?: return null
        val ticket = ByteArray(TICKET_BYTES).also(random::nextBytes).joinToString("") { "%02x".format(it) }
        val stored = (act("childConsent", JSONObject().put("op", "issue").put("ticket", ticket)) as? JSONObject)?.optBoolean("stored") == true
        if (!stored) return null
        val text = core.ask(CARD_ACCOUNT, "childLink", JSONObject().put("q", "payload").put("deviceId", JSONObject.quote(me)).put("ticket", JSONObject.quote(ticket))) as String
        return JSONTokener(text).nextValue() as String
    }

    // ── what comes in ──────────────────────────────────────────────────────

    /** The line's frames ([ServerFrames]). */
    fun onFrame(type: String, frame: JSONObject) {
        when (type) {
            "child_link_request" -> later("request") { incoming(frame) }
            "child_linked" -> if (frame.opt("role") == "parent") (frame.opt("child_id") as? String)?.ifEmpty { null }?.let { later("linked") { linked(it) } }
            // A link made anew is told and answered anew.
            "child_unlinked" -> (frame.opt("child_id") as? String)?.let { later("unlinked") { told.remove(it); handedOnPull.remove(it) } }
            "child_pull_guardian_settings" -> (frame.opt("child_id") as? String)?.ifEmpty { null }?.let { later("pull") { pulled(it) } }
        }
    }

    /** `acceptIncomingChildLinkRequest`. */
    private fun incoming(msg: JSONObject) {
        val me = keys.current()?.deviceId ?: return
        val child = msg.opt("child_id") as? String ?: ""
        val op = JSONObject().put("op", "acceptRequest").put("message", msg.toString()).put("me", me).put("myChild", mine(child))
        val sealed = (msg.opt("sealed") as? String)?.takeIf { it.length <= SEALED_MAX }
        sealed?.let { RequestReceive.open(core, seal.openingKey(), me, it) }?.let { who ->
            op.put("name", who.opt("displayName") as? String ?: "").put("alId", ShortCodeRedeem.normalizeAlId(who.opt("al_id")) ?: "")
        }
        val out = act("childLinkPending", op) as? JSONObject
        if (out?.optBoolean("accepted") != true) {
            Log.i(TAG, "request dropped")
            return
        }
        Log.i(TAG, "request from ${child.take(8)} waits, named=${out.optBoolean("named")}")
        changed()
        val back = msg.opt("ask_back") == true
        if (!out.optBoolean("named") || back) askWho(msg, child, me, back)
    }

    /** `askWhoAsks` (7105): who asks? My key and my own name, sealed to the child, go along. */
    private fun askWho(msg: JSONObject, child: String, me: String, back: Boolean) {
        val identity = keys.current() ?: return
        val cert = seal.ensureCert(identity)
        // The hardware key opens no seal: without a certified one the answer would stay shut here.
        if (cert == null && !back) return
        if (!roundLeft("$child|$me|${msg.optString("timestamp")}")) return
        val key = msg.getJSONObject("child_public_key_jwk")
        msg.opt("seal_cert").orNull()?.let {
            RequestReceive.learnSenderSeal(core, JSONObject().put("deviceId", child).put("publicKeyJwk", key).put(RequestReceive.SENDER_SEAL, it))
        }
        val ask = JSONObject().put("type", "child_link_name_ask").put("parent_id", me).put("child_id", child)
            .put("timestamp", msg.get("timestamp")).put("guardian_public_key_jwk", JSONObject(identity.publicKeyJwk))
        cert?.let { ask.put("seal_cert", JSONObject(it)) }
        runCatching {
            val share = pairing.ownShare() ?: return@runCatching
            val who = JSONObject().put("displayName", share.optString("displayName"))
            share.opt("al_id").orNull()?.let { who.put("al_id", it) }
            ask.put("sealed", pairing.sealTo(child, key, who.toString()))
        }
        session.relayToInbox(child, ask.toString(), once = true)
    }

    /** When each request was asked about (`nameRoundLeft`); in memory, touched on [runner] alone. */
    private val rounds = HashMap<String, List<Long>>()

    private fun roundLeft(request: String, now: Long = System.currentTimeMillis()): Boolean {
        rounds.entries.removeAll { (_, at) -> at.all { now - it >= ASK_WITHIN_MS } }
        val recent = rounds[request].orEmpty().filter { now - it < ASK_WITHIN_MS }
        if (recent.size >= ASK_TIMES) return false
        rounds[request] = recent + now
        return true
    }

    // ── the answer ─────────────────────────────────────────────────────────

    /** `confirmChildLinkRequest`: null when the link stands. */
    fun confirm(req: Request): Refusal? {
        val identity = keys.current() ?: return NETWORK
        val child = req.child
        val stamp = req.raw.getString("timestamp")
        val at = OwnLevel.isoNow()
        val data = pending(JSONObject().put("q", "confirmData").put("guardian", identity.deviceId).put("child", child).put("timestamp", stamp).put("guardianTs", at)) as String
        val signature = sign(data) ?: return NETWORK
        val body = JSONObject(
            pending(
                JSONObject().put("q", "confirmBody").put("request", req.raw.toString()).put("me", identity.deviceId)
                    .put("signature", signature).put("timestamp", at).put("key", identity.publicKeyJwk),
            ) as String,
        )
        val fields = JSONArray()
        for (k in body.keys()) fields.put(JSONArray().put(k).put(body.get(k)))
        val answer = try {
            NetProbe.timed(ROUTE, fields) { b -> line.call(ROUTE, identity.deviceId, emptyList(), "[]", b, null, null, keys.signer(identity)) }
        } catch (_: CoreFault) {
            return NETWORK
        }
        val status = answer.status.toInt()
        if (status !in 200..299) {
            val code = (runCatching { JSONTokener(answer.body).nextValue() }.getOrNull() as? JSONObject)?.opt("error") as? String ?: ""
            Log.i(TAG, "confirm refused: $status $code")
            val ended = pending(JSONObject().put("q", "dropsRequest").put("code", code)) == true
            if (ended) remove(child)
            val said = core.ask(CARD_ACCOUNT, "childConsent", JSONObject().put("q", "errorKey").put("code", code)) as JSONObject
            return Refusal(SENTENCES[said.optString("key")] ?: R.string.common__error, status.takeIf { said.optBoolean("status") }, ended)
        }
        act("childLinkPending", JSONObject().put("op", "confirmed").put("child", child).put("timestamp", stamp))
        remove(child)
        later("confirmed") { linked(child) }
        account.childrenNow()
        return null
    }

    /** `declineChildLinkRequest`: the request goes, the child is told — signed, or it would wait in vain. */
    fun decline(req: Request) {
        remove(req.child)
        val identity = keys.current() ?: return
        val at = OwnLevel.isoNow()
        val data = pending(JSONObject().put("q", "declineData").put("guardian", identity.deviceId).put("child", req.child).put("timestamp", at)) as String
        val signature = sign(data) ?: return
        val frame = JSONObject().put("type", "child_link_declined").put("parent_id", identity.deviceId).put("child_id", req.child)
            .put("guardian_public_key_jwk", JSONObject(identity.publicKeyJwk)).put("signature", signature).put("timestamp", at)
        if (!session.relayToInbox(req.child, frame.toString())) Log.w(TAG, "decline not sent: no line")
    }

    private fun remove(child: String) {
        act("childLinkPending", JSONObject().put("op", "removeRequest").put("child", child))
        changed()
    }

    // ── after the link ─────────────────────────────────────────────────────

    /** Children announced as linked, until my own account lists them; touched on [runner] alone. */
    private val awaited = LinkedHashSet<String>()

    /** Children told and handed my card in this run (the web's session marks). */
    private val told = HashSet<String>()
    private val handedOnPull = HashSet<String>()

    private fun linked(child: String) {
        if (child in told) return
        awaited.add(child)
        finish()
    }

    /** A new children's list stands ([AccountEnd.onChildren]). */
    private fun settle() {
        changed()
        later("settle") { finish() }
    }

    private fun finish() {
        for (child in awaited.filter(::mine)) {
            awaited.remove(child)
            told.add(child)
            // The other side may be away for a moment or not have the link yet.
            LINK_CARD_DELAYS_MS.forEach { runner.schedule({ guarded("card") { handCard(child) } }, it, TimeUnit.MILLISECONDS) }
            notice()
        }
    }

    /** `handFamilyCardOnPull`: my child is online now — one card per run. */
    private fun pulled(child: String) {
        if (mine(child) && handedOnPull.add(child)) handCard(child)
    }

    /** `contact_reverse` on my own proven line; the server delivers it only between guardian and child. */
    private fun handCard(child: String) {
        val share = pairing.ownShare() ?: return
        val payload = KeyMath.b64(share.toString().toByteArray(Charsets.UTF_8))
        session.sendFrame(JSONObject().put("type", "contact_reverse").put("target_id", child).put("payload", payload).toString())
    }

    private fun mine(id: String): Boolean = core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "isMine").put("id", id)) == true

    private fun pending(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "childLinkPending", q).orNull()

    private fun act(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put(part, action).toString())).nextValue().orNull()

    private fun later(what: String, job: () -> Unit) = runner.execute { guarded(what, job) }

    private fun guarded(what: String, job: () -> Unit) {
        try {
            job()
        } catch (e: Exception) {
            Log.w(TAG, "$what failed: ${e.javaClass.simpleName}")
        }
    }

    private companion object {
        const val TAG = "ChildLink"
        const val ROUTE = "child-link-confirm"

        /** 48 bits, the shape the core's rule asks for (`child_link.rs`). */
        const val TICKET_BYTES = 6

        /** The longest sealed part taken, as at a contact request. */
        const val SEALED_MAX = 4096

        /** `NAME_ASKS`. */
        const val ASK_TIMES = 5
        const val ASK_WITHIN_MS = 10 * 60_000L

        /** `LINK_ATTEMPT_DELAYS_MS` (family-card.ts). */
        val LINK_CARD_DELAYS_MS = listOf(0L, 1_500L, 4_000L, 9_000L, 16_000L, 22_000L)

        val NETWORK = Refusal(R.string.qrScreen__childLinkNetworkError, null, ended = false)

        /** The sentences the core names (`childConsent` `errorKey`). */
        val SENTENCES = mapOf(
            "qrScreen.childLinkErrMaxParents" to R.string.qrScreen__childLinkErrMaxParents,
            "qrScreen.childLinkErrTimestamp" to R.string.qrScreen__childLinkErrTimestamp,
            "qrScreen.childLinkErrGuardianClock" to R.string.qrScreen__childLinkErrGuardianClock,
            "qrScreen.childLinkErrSignature" to R.string.qrScreen__childLinkErrSignature,
            "qrScreen.childLinkErrGuardianRequired" to R.string.qrScreen__childLinkErrGuardianRequired,
            "qrScreen.childLinkErrChildIsAdult" to R.string.qrScreen__childLinkErrChildIsAdult,
            "qrScreen.childLinkErrSpent" to R.string.qrScreen__childLinkErrSpent,
            "qrScreen.childLinkErrTicketRequired" to R.string.qrScreen__childLinkErrTicketRequired,
            "qrScreen.childLinkErrAccountDeleted" to R.string.qrScreen__childLinkErrAccountDeleted,
            "qrScreen.childLinkErrConsentRequired" to R.string.qrScreen__childLinkErrConsentRequired,
            "qrScreen.childLinkErrConsentInvalid" to R.string.qrScreen__childLinkErrConsentInvalid,
            "qrScreen.childLinkErrGeneric" to R.string.qrScreen__childLinkErrGeneric,
        )
    }
}
