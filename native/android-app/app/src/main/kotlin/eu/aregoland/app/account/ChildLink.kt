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
import eu.aregoland.app.people.PersonPurge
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
import java.util.concurrent.ConcurrentHashMap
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
 *  * [decide]: a child I already guard asks whether a second guardian may join
 *    (`child_link_consent_request`, 1586, the web's `child-link-consent.ts`).
 *    The core checks the question (card 2 `childConsent` `accept`) and keeps
 *    the answer with its signature: the child asks on until it has it, and a
 *    repeated question is answered from there, unseen. A yes stays as my
 *    witness of the co-guardian (1752).
 *
 *  * [unlink]: my own place on every device of the child, given up with my
 *    signature; [freePlace]: the place of another guardian. The server decides
 *    both. After an unlink the child leaves this device whole ([forget]: the
 *    children's list, its profile, what waits for it, the person). A
 *    `child_unlinked` frame proves nothing (2941g): the child is noted, and
 *    only the proven answer that no longer lists it lets it go ([finish]).
 *
 * Not here: the notes of the change log, neither bound to a new device nor the
 * signed farewell of an unlink (7283g).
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
    /** A short notice to the person: a link that stands, a child that is gone (text id). */
    private val notice: (Int) -> Unit,
) {
    /** Something that waits for my yes or no. */
    sealed interface Asked {
        /** This one question. */
        val key: String

        /** Who asks: a newer question of the same asker takes the older one's place. */
        val asker: String
    }

    /** A child's request as its card shows it. */
    class Request(val raw: JSONObject, val name: String?, val alId: String?, val at: Long) : Asked {
        val child: String = raw.optString("childId")
        override val key: String = "$child|${raw.optString("timestamp")}"
        override val asker: String get() = child
    }

    /** May [who] become a second guardian of my child [childName]? Null = nothing names them. */
    class Question(val raw: JSONObject, val childName: String?, val who: String?, val alId: String?, val at: Long) : Asked {
        override val asker: String = "${raw.optString("childId")}|${raw.optString("newParentId")}"
        override val key: String = "$asker|${raw.optString("childTimestamp")}"
    }

    /** A linked child, one per person (`loadLinkedChildPersons`). [name] null = nothing names it. */
    class Child(
        val id: String,
        val name: String?,
        val level: Int,
        val ids: List<String>,
        /** From here on the child decides over its account itself (987). */
        val selfDetermined: Boolean,
        /** The guardians beside me; null = the server has not said yet, which is not „nobody". */
        val others: List<Guardian>?,
    ) {
        val devices: Int get() = ids.size
    }

    /** Another guardian of a child. [senior]: longer than I am, so I cannot free that place (1586t). */
    class Guardian(val id: String, val alId: String?, val senior: Boolean)

    /** The pages' whole state in one read. */
    class View(
        val requests: List<Request>,
        val questions: List<Question>,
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

    fun read(): View {
        val children = children()
        return View(
            requests = requests().map { r ->
                val (name, alId) = person(r.optString("childId"), r.opt("childName"), r.opt("childAlId"))
                Request(r, name, alId, r.optLong("receivedAt"))
            },
            questions = questions().map { q ->
                val (name, alId) = person(q.optString("newParentId"), q.opt("newParentName"), q.opt("newParentAlId"))
                val child = q.optString("childId")
                Question(q, children.firstOrNull { child in it.ids }?.name, name ?: alId, alId, q.optLong("receivedAt"))
            },
            children = children,
            childAccount = own.childAccount(),
            adult = own.adultLevel(),
            deviceConfirmed = account.deviceConfirmed,
        )
    }

    /** Who [id] is by the order of a contact request (7105): the name and the AL-ID, what they said of themselves last. */
    private fun person(id: String, saidName: Any?, saidAlId: Any?): Pair<String?, String?> {
        val said = saidAlId.orNull() as? String
        val contact = names.contacts().firstOrNull { it.optString("deviceId") == id }?.opt("alId").orNull() as? String
        return names.requestKnown(id, saidName.orNull() as? String, said) to (contact ?: said)
    }

    private fun children(): List<Child> {
        val rows = JSONArray(core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "persons")) as String)
        return (0 until rows.length()).mapNotNull { rows.optJSONObject(it) }.map { r ->
            val ids = r.optJSONArray("deviceIds").let { l -> (0 until (l?.length() ?: 0)).map { l!!.optString(it) } }
            // 1187: a device id standing as the name is no name.
            fun word(k: String) = (r.opt(k) as? String)?.trim()?.takeIf { it.isNotEmpty() && it !in ids }
            val name = listOfNotNull(word("firstName"), word("lastName")).joinToString(" ").ifEmpty { null } ?: word("displayName") ?: word("alId")
            val id = r.optString("childId")
            val level = (r.opt("fsk_stufe") as? Number)?.toInt() ?: 0
            val decides = core.ask(CARD_ACCOUNT, "guardianLock", JSONObject().put("q", "selfDeterminedLevel").put("level", level)) == true
            val others = account.children.others(id)?.let { o -> o.ids.map { Guardian(it, person(it, null, null).second, it in o.senior) } }
            Child(id, name, level, ids, decides, others)
        }
    }

    /** `loadIncomingChildLinkRequests`: the live ones. */
    private fun requests(): List<JSONObject> {
        val list = JSONArray((act("childLinkPending", JSONObject().put("op", "loadRequests")) as JSONObject).getString("live"))
        return (0 until list.length()).map(list::getJSONObject)
    }

    /** `loadIncomingConsentRequests`: live and not answered yet. */
    private fun questions(): List<JSONObject> {
        val list = JSONArray((act("childConsent", JSONObject().put("op", "load")) as JSONObject).getString("open"))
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
            "child_link_consent_request" -> later("question") { asked(frame) }
            "child_linked" -> if (frame.opt("role") == "parent") (frame.opt("child_id") as? String)?.ifEmpty { null }?.let { later("linked") { linked(it) } }
            // A link made anew is told and answered anew.
            "child_unlinked" -> (frame.opt("child_id") as? String)?.let { later("unlinked") { unlinked(it) } }
            "child_pull_guardian_settings" -> (frame.opt("child_id") as? String)?.ifEmpty { null }?.let { later("pull") { pulled(it) } }
        }
    }

    /** `acceptIncomingChildLinkRequest`. */
    private fun incoming(msg: JSONObject) {
        val me = keys.current()?.deviceId ?: return
        val child = msg.opt("child_id") as? String ?: ""
        val op = JSONObject().put("op", "acceptRequest").put("message", msg.toString()).put("me", me).put("myChild", mine(child))
        addWho(op, msg, me)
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

    /** `openLinkWho` (7105): what the sealed part of [msg] says of a person goes along with [op]; one that stays shut adds nothing. */
    private fun addWho(op: JSONObject, msg: JSONObject, me: String) {
        val sealed = (msg.opt("sealed") as? String)?.takeIf { it.length <= SEALED_MAX } ?: return
        val who = RequestReceive.open(core, seal.openingKey(), me, sealed) ?: return
        op.put("name", who.opt("displayName") as? String ?: "").put("alId", ShortCodeRedeem.normalizeAlId(who.opt("al_id")) ?: "")
    }

    /** `acceptIncomingConsentRequest`: a refused question is dropped without a word, or the answer would tell whose child this is. */
    private fun asked(msg: JSONObject) {
        val me = keys.current()?.deviceId ?: return
        val op = JSONObject().put("op", "accept").put("message", msg.toString()).put("me", me).put("myChild", mine(msg.opt("child_id") as? String ?: ""))
        addWho(op, msg, me)
        val out = act("childConsent", op) as? JSONObject ?: return
        val verdict = out.optString("verdict")
        Log.i(TAG, "question about a second guardian: $verdict")
        when (verdict) {
            "relay" -> JSONObject(out.getString("request")).let { known -> known.optJSONObject("decision")?.let { tell(known, it) } }
            "stored" -> changed()
        }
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

    /** `decide` (child-link-consent.ts): null when it is decided. Without my signature nothing is, and the question stays. */
    fun decide(question: Question, yes: Boolean): Refusal? {
        val identity = keys.current() ?: return UNSIGNED
        val child = question.raw.getString("childId")
        val newParent = question.raw.getString("newParentId")
        val asked = question.raw.getString("childTimestamp")
        val at = OwnLevel.isoNow()
        val data = core.ask(
            CARD_ACCOUNT, "childConsent",
            JSONObject().put("q", if (yes) "consentData" else "declineData").put("guardian", identity.deviceId).put("child", child)
                .put("newParent", newParent).put("childTs", asked).put("ts", at),
        ) as String
        val signature = sign(data) ?: return UNSIGNED
        val decision = JSONObject().put("granted", yes).put("guardianId", identity.deviceId)
            .put("publicKeyJwk", JSONObject(identity.publicKeyJwk)).put("signature", signature).put("timestamp", at)
        act("childConsent", JSONObject().put("op", "decide").put("child", child).put("newParent", newParent).put("childTs", asked).put("decision", decision.toString()))
        if (yes) act("childConsent", JSONObject().put("op", "rememberCoGuardian").put("child", child).put("guardian", newParent).put("at", at))
        Log.i(TAG, "second guardian ${if (yes) "agreed" else "refused"}")
        tell(question.raw, decision)
        changed()
        return null
    }

    /** `relayDecision`: the signed answer goes to the child, which carries it on to the new guardian. */
    private fun tell(question: JSONObject, decision: JSONObject) {
        val child = question.getString("childId")
        val frame = JSONObject().put("type", if (decision.optBoolean("granted")) "child_link_consent" else "child_link_consent_declined")
            .put("child_id", child).put("parent_id", question.get("newParentId")).put("child_timestamp", question.get("childTimestamp"))
            .put("guardian_id", decision.get("guardianId")).put("guardian_public_key_jwk", decision.get("publicKeyJwk"))
            .put("signature", decision.get("signature")).put("timestamp", decision.get("timestamp"))
        if (!session.relayToInbox(child, frame.toString())) Log.w(TAG, "answer about a second guardian not sent: no line")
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

    /** Children announced as unlinked, each with the devices it had, until my own account no longer lists them; touched on [runner] alone. */
    private val leaving = LinkedHashMap<String, List<String>>()

    /** The devices my own [unlink] is giving up right now: their frame is my own echo. */
    private val mineToEnd = ConcurrentHashMap.newKeySet<String>()

    private fun unlinked(child: String) {
        told.remove(child)
        handedOnPull.remove(child)
        if (child in mineToEnd || !mine(child)) return
        leaving[child] = devicesOf(child)
    }

    private fun devicesOf(child: String): List<String> = children().firstOrNull { child in it.ids }?.ids ?: listOf(child)

    private fun linked(child: String) {
        leaving.remove(child)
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
            notice(R.string.guardianNotice__childLinkedParent)
        }
        for ((child, devices) in leaving.filterKeys { !mine(it) }) {
            leaving.remove(child)
            forget(listOf(child), devices)
            notice(R.string.guardianNotice__aboutChild__removed)
        }
    }

    /**
     * The child devices [gone] leave this device, and the person with them
     * once none of its [devices] is mine any more (1589: gone, not hidden).
     */
    private fun forget(gone: List<String>, devices: List<String>) {
        for (id in gone) {
            act("guardianOutbox", JSONObject().put("op", "clear").put("child", id))
            account.children.remove(id)
        }
        if (devices.none(::mine)) PersonPurge(core).person(gone.first(), devices)
        Log.i(TAG, "unlinked: ${gone.size} devices")
        changed()
    }

    // ── ending it ──────────────────────────────────────────────────────────

    /** `handleUnlinkChild`: my place on every device of [child]; null when it is given up. */
    fun unlink(child: Child): Refusal? {
        mineToEnd.addAll(child.ids)
        try {
            val answers = child.ids.associateWith { signed(UNLINK, "child_id" to it) }
            val gone = answers.filterValues { it == DONE }.keys.toList()
            // Some device may still hold the link; the list asked anew below shows it again.
            if (gone.isEmpty()) return Refusal(UNLINK_SENTENCES[answers.values.last()] ?: R.string.settings__childUnlinkErrorGeneric, null, ended = false)
            forget(gone, child.ids)
            later("own unlink") { gone.forEach { told.remove(it); handedOnPull.remove(it); leaving.remove(it) } }
        } finally {
            mineToEnd.removeAll(child.ids.toSet())
        }
        account.childrenNow()
        return null
    }

    /** `handleRemoveCoGuardian`: the place of [other] on [child]; null when it is free. The list shown after it is the server's. */
    fun freePlace(child: Child, other: Guardian): Refusal? {
        val answer = signed(FREE_PLACE, "child_id" to child.id, "target_guardian_id" to other.id)
        if (answer != DONE) return Refusal(PLACE_SENTENCES[answer] ?: R.string.settings__coGuardianRemoveError, null, ended = false)
        account.childrenNow()
        return null
    }

    /** One call the core signs with my key: [DONE], [OFFLINE], or the server's code (empty when it names none). */
    private fun signed(route: String, vararg fields: Pair<String, String>): String {
        val identity = keys.current() ?: return OFFLINE
        val body = JSONArray()
        for ((k, v) in fields) body.put(JSONArray().put(k).put(v))
        val answer = try {
            NetProbe.timed(route, body) { b -> line.call(route, identity.deviceId, emptyList(), "[]", b, identity.publicKeyJwk, null, keys.signer(identity)) }
        } catch (_: CoreFault) {
            return OFFLINE
        }
        if (answer.status.toInt() in 200..299) return DONE
        val code = (runCatching { JSONTokener(answer.body).nextValue() }.getOrNull() as? JSONObject)?.opt("error") as? String ?: ""
        Log.i(TAG, "$route refused: ${answer.status} $code")
        return code
    }

    /** The page of a child asks who else is its guardian. Blocking. */
    fun refresh() = account.childrenNow()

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
        const val UNLINK = "child-unlink"
        const val FREE_PLACE = "child-remove-co-guardian"

        /** The outcomes of [signed] that are no code of the server. */
        const val DONE = "·done"
        const val OFFLINE = "·offline"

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

        val UNSIGNED = Refusal(R.string.settings__childLinkConsentSignError, null, ended = false)

        /** `unlinkErrorMessage`. */
        val UNLINK_SENTENCES = mapOf(
            OFFLINE to R.string.settings__childUnlinkNetworkError,
            "invalid_signature" to R.string.settings__childUnlinkErrorSignature,
            "not_guardian" to R.string.settings__childUnlinkErrorNotGuardian,
            "timestamp_expired" to R.string.settings__childUnlinkErrorTimestamp,
            "child_not_found" to R.string.settings__childUnlinkErrorNotFound,
        )

        /** The refusals of a freed place; `child_self_verified` names the child. */
        val PLACE_SENTENCES = mapOf(
            OFFLINE to R.string.settings__coGuardianRemoveNetworkError,
            "guardian_not_confirmed" to R.string.settings__coGuardianRemoveErrorNotConfirmed,
            "child_self_verified" to R.string.settings__coGuardianRemoveErrorSelfVerified,
            "target_not_guardian" to R.string.settings__coGuardianRemoveErrorNotGuardian,
            "target_is_self" to R.string.settings__coGuardianRemoveErrorSelf,
            "target_linked_earlier" to R.string.settings__coGuardianRemoveErrorLinkedEarlier,
        )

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
