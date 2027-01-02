package eu.aregoland.app.people

import android.util.Base64
import android.util.Log
import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.DeviceSealKey
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.app.help.NetProbe
import eu.aregoland.app.nest.RelayMailbox
import eu.aregoland.core.AppCore
import eu.aregoland.core.ChangeListener
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerLine
import eu.aregoland.core.sealForRecipient
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.security.MessageDigest
import java.security.SecureRandom
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The pairing back to a person whose request I accepted (card 4 4.17, the
 * web's `sendSymPairing`/`deliverShare` in `contact-pairing.ts`; cover
 * 4477ba). Every rule is the core's:
 *
 *  * my share payload: card 4 `pairing` `payload` (`createSharePayload` —
 *    my name only when „personal" is open to a new contact, card 4
 *    `visibility` `visible` for `["friends"]`; my AL-ID only then; 24 h);
 *  * which key seals: the job's, else the saved contact's (`pairing`
 *    `deliver`, 2943 H10); the sealed content: `pairing` `sealName`; the seal
 *    itself: the core's PWCv1 (`sealForRecipient`, 366x) — no key, no send:
 *    my name never goes out in clear. A target that opens with a certified
 *    seal key gets it sealed to that one ([sealTo], 6805), and my own
 *    certificate travels beside my name ([sealedName]): this device's
 *    identity key lies in the hardware and opens no answer;
 *  * what the server reads: `pairing` `strip` (no name, no AL-ID), base64;
 *    the request over the core's signed line, route `sym-pairing` (the core
 *    signs `sym-pairing|me|target|time` with the device key);
 *  * what an answer means and when to try again: `pairing` `postAnswer`
 *    (3 tries), then the outbox's `reconcile` (live handed → the job ends;
 *    target away, no information, no network → it stays), `pairing`
 *    `symAfter`/`symRetry` for the short resend after `delivered:false`
 *    (448bw);
 *  * what still waits goes again (4477aaq, the web's `flushContactOutbox`,
 *    `startContactRequestResends`, `onContactTargetOnline`,
 *    `onPairPeerPresent`): at every sign-in of the line (`outbox` `drain`),
 *    then on the core's schedule (`resend` `plan`: every 30 s at first) while
 *    the app runs, and when the target comes online (`outbox` `online`); a
 *    target that turns up in our pair room gets it again (`pairing`
 *    `present`). Posts are counted against the server's rate
 *    (`pairing` `count`, `resend` `budget`).
 *
 * My contact requests ([requests], 7109) wait in the same outbox and take the
 * same drain, schedule and post.
 *
 * The proof of a redeemed code (1859): each send reads the secret of the
 * target's code I redeemed ([ShortCodeRedeem]) and proves it in the seal, so
 * a resend and the outbox prove it too (4477aag). Without one the target
 * connects because it asked me.
 *
 * Not on Android yet: the Signal bundle in the payload (no native Signal),
 * my account key with its two proofs (the native app holds no account key —
 * the contact pairs without the anchor, as the web does without them, P14).
 * Profiles' jobs are left to the profile's keys, which this app does not hold.
 *
 * Blocking (the line, the key store, the resend's pauses): off the main thread.
 */
class PairingSend(
    private val core: AppCore,
    private val keys: DeviceKeys,
    private val line: ServerLine,
    /** This device's seal key; its certificate goes with every pairing. */
    private val seal: DeviceSealKey,
    /** One background thread: the sends go one after the other and outlive the screen that asked. */
    private val worker: Executor = Executors.newSingleThreadExecutor { r -> Thread(r, "pairing-send").apply { isDaemon = true } },
    private val pause: (Long) -> Unit = { Thread.sleep(it) },
    private val random: SecureRandom = SecureRandom(),
) {
    /** One post's outcome (`PostResult`): `delivered` true = handed live, false = target away, null = no information. */
    data class Sent(val ok: Boolean, val status: Int, val error: String?, val delivered: Boolean?)

    /** Where an answer to a request out of a house also waits (6682bp; set once it stands). */
    @Volatile var mailbox: RelayMailbox? = null

    /** My contact requests (7109): they go out through this class's post and come again with its drain and schedule. */
    val requests = RequestSend(core, keys, this)

    /** When this device posted in the last minute, per route (`pairingPosts`). */
    private val posts = HashMap<String, JSONArray>()

    /** Runs the timed resend and the held rest of a drain; its work goes to [worker]. */
    private val clock = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "pairing-clock").apply { isDaemon = true } }

    // The schedule below is touched on [worker] alone.
    /** Each waiting job's place in its kind's schedule: its target to its attempt and its next time (`ResendTrack`). */
    private val track = HashMap<String, LinkedHashMap<String, Pair<Double, Double>>>()
    private var next: ScheduledFuture<*>? = null
    private var held: ScheduledFuture<*>? = null
    private var watch: ULong? = null

    /** A look at the queue already waits on [worker]: a burst of changes of card 4 asks once. */
    private val looking = AtomicBoolean(false)

    @Volatile
    private var closed = false

    /** The signed-in line's frames: a sign-in drains the queue and starts the schedule anew; a target that is online gets what waits for it. */
    fun onFrame(type: String, frame: JSONObject) {
        when (type) {
            "auth_ok" -> later {
                // Nothing told may hold the drain up.
                runCatching { requests.tellEnded() }
                drain()
                track.clear()
                if (watch == null) {
                    watch = core.subscribe(object : ChangeListener {
                        // Nothing may leave a callback the core calls (4477ay).
                        override fun changed(card: UByte) {
                            if (card == CARD_PEOPLE) runCatching { look() }
                        }
                    })
                }
                tick()
                online(frame)
            }
            "presence_update" -> later { online(frame) }
        }
    }

    /**
     * The other side stands in our pair room [room]: it is there, so what waits
     * goes again. Nothing ends by it (7101): a co-member of a house or a group
     * keeps that room too without holding me as a contact, and a pairing sent
     * while its app was closed was lost the moment it opened.
     */
    fun onPeerPresent(room: String) = later {
        val me = keys.current()?.deviceId ?: return@later
        val two = room.split(':')
        val peer = if (two.size != 2) return@later else if (two[0] == me) two[1] else if (two[1] == me) two[0] else return@later
        val waiting = jobs(JSONObject().put("q", "forTarget").put("target", peer).put("from", JSONObject.NULL))
        if (waiting.isEmpty()) return@later
        val plan = people(
            "pairing",
            JSONObject().put("q", "present").put("touch", false).put("kinds", JSONArray(waiting.map { it.optString("kind") })),
        ) as JSONObject
        val resend = plan.getJSONArray("resend")
        for (i in 0 until resend.length()) again(waiting[resend.getInt(i)])
    }

    /** The screen that made this sender is gone: no timer runs on beside its successor's. */
    fun stop() {
        closed = true
        clock.shutdownNow()
        watch?.let { core.unsubscribe(it) }
        watch = null
    }

    private fun later(work: () -> Unit) {
        worker.execute { if (!closed) runCatching(work).onFailure { Log.w(TAG, "waiting pairings: ${it::class.simpleName}") } }
    }

    /** A new job joins the schedule, a gone one leaves it (`onResendOutboxChanged`). */
    private fun look() {
        if (looking.compareAndSet(false, true)) later {
            looking.set(false)
            tick()
        }
    }

    /** Who is online by this frame — a key that came along, or a status `true` — gets its jobs (`onContactTargetOnline`). */
    private fun online(frame: JSONObject) {
        val ids = LinkedHashSet<String>()
        frame.optJSONObject("keys")?.keys()?.forEach { ids.add(it) }
        frame.optJSONObject("statuses")?.let { st -> st.keys().forEach { if (st.opt(it) == true) ids.add(it) } }
        if (ids.isEmpty()) return
        val waiting = jobs(JSONObject().put("q", "running").put("now", System.currentTimeMillis())).map { it.optString("targetDeviceId") }.toSet()
        for (id in ids.intersect(waiting)) {
            for (job in jobs(JSONObject().put("q", "online").put("target", id).put("now", System.currentTimeMillis()).put("touch", false))) again(job)
        }
    }

    /** What waits, once each (`flushContactOutbox`, `drainCapped`): what the rate leaves no room for goes when the minute frees a slot. */
    private fun drain() {
        val now = System.currentTimeMillis()
        cappedDrain(jobs(JSONObject().put("q", "drain").put("now", now).put("touch", false)))
    }

    private fun cappedDrain(items: List<JSONObject>) {
        held?.cancel(false)
        held = null
        val rest = items.filter { job ->
            val room = budget(job.optString("kind")).getInt("budget") > 0
            if (room) again(job)
            !room
        }
        if (rest.isEmpty()) return
        val plan = people(
            "pairing",
            JSONObject().put("q", "drainHeld").put("touch", false).put("held", JSONArray(rest.map { it.optString("kind") }))
                .put("frees", JSONArray(rest.map { budget(it.optString("kind")).getDouble("freesAt") })).put("now", System.currentTimeMillis()),
        ) as JSONObject
        val delay = (plan.opt("delayMs").orNull() as? Number)?.toLong() ?: return
        val left = plan.getJSONArray("rest").let { l -> (0 until l.length()).map { rest[l.getInt(it)] } }
        held = at(delay) {
            // Only what is still being tried.
            val still = jobs(JSONObject().put("q", "running").put("now", System.currentTimeMillis()))
            cappedDrain(still.filter { s -> left.any { it.optString("kind") == s.optString("kind") && it.optString("targetDeviceId") == s.optString("targetDeviceId") } })
        }
    }

    /** One look at the schedule of the waiting requests and pairings (`tickContactRequestResends`): the due ones go, the clock is set to the next. */
    private fun tick() {
        next?.cancel(false)
        next = null
        val kinds = (people("pairing", JSONObject().put("q", "tables")) as JSONObject).getJSONArray("resentKinds")
        val wakeAt = (0 until kinds.length()).mapNotNull { resendDue(kinds.getString(it)) }.minOrNull() ?: return
        next = at(wakeAt - System.currentTimeMillis()) { tick() }
    }

    /** The due jobs of one [kind] go again; when its next one is due, or null. */
    private fun resendDue(kind: String): Long? {
        val now = System.currentTimeMillis()
        val waiting = jobs(JSONObject().put("q", "running").put("now", now)).filter { it.optString("kind") == kind && it.opt("fromIdentityId").orNull() == null }
        val known = track[kind].orEmpty()
        val ask = { rands: List<Double> ->
            people(
                "resend",
                JSONObject().put("q", "plan").put("pending", JSONArray(waiting.map { it.getString("targetDeviceId") }))
                    .put("track", JSONArray(known.map { (id, t) -> JSONArray().put(id).put(t.first).put(t.second) }))
                    .put("now", now).put("recent", posted(kind)).put("rands", JSONArray(rands)),
            ) as JSONObject
        }
        var plan = ask(emptyList())
        val need = plan.optInt("need")
        if (need > 0) plan = ask(List(need) { random.nextInt(RAND_STEPS) / RAND_STEPS.toDouble() })
        val rows = plan.getJSONArray("track")
        val placed = LinkedHashMap<String, Pair<Double, Double>>()
        for (i in 0 until rows.length()) {
            val row = rows.getJSONArray(i)
            val t = row.getJSONObject(1)
            placed[row.getString(0)] = t.getDouble("attempt") to t.getDouble("nextAt")
        }
        track[kind] = placed
        val due = plan.getJSONArray("due")
        for (i in 0 until due.length()) {
            val target = due.getString(i)
            if (stillQueued(target, kind)) waiting.firstOrNull { it.optString("targetDeviceId") == target }?.let(::again)
        }
        return (plan.opt("wakeAt").orNull() as? Number)?.toLong()
    }

    private fun at(delayMs: Long, work: () -> Unit): ScheduledFuture<*>? =
        runCatching { clock.schedule({ later(work) }, delayMs.coerceAtLeast(TIMER_FLOOR_MS), TimeUnit.MILLISECONDS) }.getOrNull()

    /** One waiting job goes again (`redeliverOutboxItem`), without a nested resend; a profile's job is left. */
    private fun again(job: JSONObject) {
        if (job.opt("fromIdentityId").orNull() != null) return
        val way = people(
            "pairing",
            JSONObject().put("q", "redeliver").put("kind", job.optString("kind")).put("profile", false)
                .put("hasKey", job.opt("recipientPublicKeyJwk").orNull() != null).put("hasRecommended", job.opt("recommended").orNull() != null),
        ) as JSONObject
        val target = job.getString("targetDeviceId")
        when (way.opt("path")) {
            "sym" -> runCatching { sendSym(target, job.optJSONObject("recipientPublicKeyJwk"), active = false) }
            "request" -> runCatching {
                requests.send(target, job.opt("targetDisplayName").orNull() as? String, job.optJSONObject("recipientPublicKeyJwk").takeIf { way.optBoolean("passKey") }, fromOutbox = true)
            }
            "share" -> job.optJSONObject("recommended")?.let { rec ->
                runCatching {
                    sendShare(target, rec.getString("deviceId"), rec.optString("displayName"), rec.opt("publicKeyJwk").orNull() as? JSONObject, fromOutbox = true)
                }
            }
        }
    }

    private fun jobs(q: JSONObject): List<JSONObject> {
        val all = JSONArray(people("outbox", q) as String)
        return (0 until all.length()).map(all::getJSONObject)
    }

    private fun posted(route: String): JSONArray = synchronized(posts) { JSONArray(posts[route]?.toString() ?: "[]") }

    private fun count(route: String) = synchronized(posts) {
        posts[route] = people("pairing", JSONObject().put("q", "count").put("posts", posts[route] ?: JSONArray()).put("now", System.currentTimeMillis())) as JSONArray
    }

    private fun budget(route: String): JSONObject =
        people("resend", JSONObject().put("q", "budget").put("recent", posted(route)).put("now", System.currentTimeMillis())) as JSONObject

    /** `sendSymPairing`: one send now; `active` (a fresh accept) restarts the job's deadline and may resend briefly. True when the server took it. */
    fun sendSym(target: String, key: JSONObject?, active: Boolean = true, now: Long = System.currentTimeMillis(), fromHouse: Boolean = false): Boolean {
        val plan = people("pairing", JSONObject().put("q", "sym").put("active", active)) as JSONObject
        if (plan.optBoolean("restart")) act("outbox", JSONObject().put("op", "restart").put("kind", SYM).put("target", target).put("from", JSONObject.NULL).put("now", now))
        val sent = deliver(target, key)
        val item = JSONObject().put("kind", SYM).put("targetDeviceId", target).put("recipientPublicKeyJwk", key ?: JSONObject.NULL).put("queuedAt", now)
        // 6682bp: kept in the job, so a resend need not say it again.
        if (fromHouse) item.put(FROM_HOUSE, true)
        reconcile(sent, item, if (fromHouse) SYM_KEYS + FROM_HOUSE else SYM_KEYS, now)
        if (sent.ok && sent.delivered != true && key != null) runCatching { layAnswer(target, key) }
        val after = people(
            "pairing",
            JSONObject().put("q", "symAfter").put("active", active).put("ok", sent.ok).put("delivered", sent.delivered ?: JSONObject.NULL).put("touch", false),
        ) as JSONObject
        // The short resend runs behind the answer (the web's `void retry…`): the accept sheet does not wait for it.
        if (after.optBoolean("retry")) worker.execute { runCatching { resend(target, key) } }
        return sent.ok
    }

    /**
     * 6682bp (the web's `layContactAnswer`, 4.132): the server took my answer
     * to a request out of a house but did not hand it over — it also waits
     * sealed on the relay mailbox, for at most 7 days. One parcel per job.
     */
    private fun layAnswer(target: String, key: JSONObject) {
        val relay = mailbox ?: return
        val job = { jobs(JSONObject().put("q", "forTarget").put("target", target).put("from", JSONObject.NULL)).firstOrNull { it.optString("kind") == SYM && it.optBoolean(FROM_HOUSE) } }
        val queuedAt = job()?.opt("queuedAt")?.orNull() as? Number ?: return
        val identity = keys.current() ?: return
        relay.layRequest(target, key, "answer|$target|${queuedAt.toLong()}", { id -> answerItem(identity, target, id) }) { job() != null }
    }

    /** The signed item: my share payload, valid as long as the relay keeps it, and my seal certificate, as the frame `sym_pairing`. */
    private fun answerItem(identity: DeviceKeys.Identity, target: String, id: String): JSONObject? {
        val now = System.currentTimeMillis()
        val ttl = (people("pairing", JSONObject().put("q", "tables")) as JSONObject).getLong("mailTtl")
        val share = JSONObject(payload(identity, now)).put("exp", now + ttl).toString()
        val frame = JSONObject().put("payload", Base64.encodeToString(share.toByteArray(Charsets.UTF_8), Base64.NO_WRAP))
        seal.ensureCert(identity)?.let { frame.put("seal_cert", JSONObject(it)) }
        val inner = JSONObject().put("tag", ANSWER_TAG).put("payload", frame.toString()).toString()
        val sha = MessageDigest.getInstance("SHA-256").digest(inner.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
        val signed = core.ask(CARD_CLOUD, "nestMail", JSONObject().put("q", "mailSigned").put("nestId", target).put("from", identity.deviceId).put("id", id).put("sha", sha)).orNull() as? String ?: return null
        val sig = keys.signer(identity).sign(signed) ?: return null
        val own = JSONObject(identity.publicKeyJwk)
        return JSONObject().put("id", id).put("from", identity.deviceId)
            .put("jwk", JSONObject().put("kty", "EC").put("crv", "P-256").put("x", own.optString("x")).put("y", own.optString("y")))
            .put("inner", inner).put("sig", sig).put("to", target).put("kind", ANSWER_TAG).put("at", iso(now))
    }

    /** `retrySymPairingDelivery`: after `delivered:false`, a few more tries in the core's gaps while the job still waits. */
    private fun resend(target: String, key: JSONObject?) {
        val gaps = (people("pairing", JSONObject().put("q", "tables")) as JSONObject).getJSONArray("symGapsMs")
        for (i in 0 until gaps.length()) {
            pause(gaps.getLong(i))
            if (!stillWaiting(target)) return
            // The minute is full: the schedule goes on with it (`retrySymPairingDelivery`).
            if (budget(SYM).getInt("budget") <= 0) return
            val sent = deliver(target, key)
            val next = people("pairing", JSONObject().put("q", "symRetry").put("delivered", sent.delivered ?: JSONObject.NULL).put("status", sent.status)) as String
            if (next == "remove") act("outbox", JSONObject().put("op", "remove").put("kind", SYM).put("target", target).put("from", JSONObject.NULL).put("now", System.currentTimeMillis()))
            if (next != "again") return
        }
    }

    private fun stillWaiting(target: String): Boolean = stillQueued(target, SYM)

    /**
     * `deliverShare(kind, …)`: a pairing or a contact request, sealed or not at
     * all. [house]: the house a request comes out of, the reason the server
     * checks. [healAsk]: a pairing that only asks a contact who still holds me
     * to answer (4936ax); the mark lies in the seal.
     */
    internal fun deliver(
        target: String,
        handedKey: JSONObject?,
        now: Long = System.currentTimeMillis(),
        kind: String = SYM,
        house: String? = null,
        healAsk: Boolean = false,
    ): Sent {
        val identity = keys.current() ?: return NOTHING
        val plan = people("pairing", JSONObject().put("q", "deliver").put("kind", kind).put("hasKey", handedKey != null)) as JSONObject
        val key = if (plan.optBoolean("lookContact")) savedKey(target) else handedKey
        key ?: return NOTHING
        val full = payload(identity, now)
        val stripped = people("pairing", JSONObject().put("q", "strip").put("payload", full)) as String
        val open = Base64.encodeToString(stripped.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
        val sealed = try {
            val proof = if (plan.optBoolean("proof")) codeProof(identity.deviceId, target, now) else null
            val content = people("pairing", JSONObject().put("q", "sealName").put("payload", full).put("proof", proof ?: JSONObject.NULL)) as String
            sealedName(identity, target, key, if (healAsk) JSONObject(content).put("heal_ask", true).toString() else content, open.length)
        } catch (_: CoreFault) {
            return NOTHING
        }
        val body = JSONArray()
            .put(JSONArray().put("payload").put(open))
            .put(JSONArray().put("sealed").put(sealed))
        house?.let { body.put(JSONArray().put("space_id").put(it)) }
        return post(kind, identity, target, body)
    }

    /**
     * My name sealed for [target], with my seal certificate (`seal_cert`, the
     * web's `sealOwnName`, 6805) — without it where the post would grow past
     * what the server takes: my name must arrive either way.
     */
    private fun sealedName(identity: DeviceKeys.Identity, target: String, key: JSONObject, content: String, payloadLength: Int): String {
        seal.ensureCert(identity)?.let { cert ->
            val whole = sealTo(target, key, JSONObject(content).put("seal_cert", JSONObject(cert)).toString())
            if (whole.length <= SEALED_MAX && whole.length + payloadLength + BODY_REST <= BODY_MAX) return whole
        }
        return sealTo(target, key, content)
    }

    /**
     * The one seal of this class (`encryptForRecipient`): to the target's
     * certified seal key where this device knows one for exactly [key], else to
     * [key] — an identity key in the hardware opens nothing.
     */
    internal fun sealTo(target: String, key: JSONObject, content: String): String {
        val certified = core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "sealing").put("device", target).put("identity", key.toString())).orNull() as? String
        return sealForRecipient(target, certified ?: key.toString(), content)
    }

    /** The proof that I redeemed a code of [target] (`redeemedPairingKeyFor`, `pairingProof`); null when I redeemed none. */
    private fun codeProof(me: String, target: String, now: Long): String? {
        val k = people("offers", JSONObject().put("q", "redeemedFor").put("issuer", target).put("now", now)).orNull() as? String ?: return null
        return people("offers", JSONObject().put("q", "proof").put("k", k).put("sender", me).put("target", target)) as String
    }

    /**
     * `sendContactShare` (343b „Teilen", card 4 4.29, cover 4477bk): the card
     * of [recId] recommended to my contact [target]; the target decides
     * itself whether to ask. Every rule is the core's (`pairing` `share`,
     * `recKey`, `shareSealed`, `settle`); my name and the recommended
     * person's name and key travel only sealed to the target's key — without
     * that key (or on a crypto error) the job stays queued, nothing goes out
     * in clear (2943 H10). True when the server took it.
     */
    fun sendShare(target: String, recId: String, recName: String, recKey: JSONObject? = null, fromOutbox: Boolean = false, now: Long = System.currentTimeMillis()): Boolean {
        val plan = people("pairing", JSONObject().put("q", "share").put("fromOutbox", fromOutbox).put("locked", OwnFacts(core).childLocked())) as JSONObject
        if (plan.optBoolean("restart")) act("outbox", JSONObject().put("op", "restart").put("kind", SHARE).put("target", target).put("from", JSONObject.NULL).put("now", now))
        if (plan.optBoolean("refuse")) return false
        val identity = keys.current() ?: return false
        val key = recommendedKey(recId, recKey)
        val item = JSONObject().put("kind", SHARE).put("targetDeviceId", target)
        val members = mutableListOf("kind", "targetDeviceId")
        savedContact(target)?.opt("displayName")?.orNull()?.let { item.put("targetDisplayName", it); members.add("targetDisplayName") }
        item.put("recommended", JSONObject().put("deviceId", recId).put("displayName", recName).put("publicKeyJwk", key ?: JSONObject.NULL)).put("queuedAt", now)
        members += listOf("recommended", "queuedAt")
        // 4351k: the job stands before anything goes out (`parkBeforeSend`).
        val parkedNow = stillQueued(target, SHARE).not().also { fresh ->
            if (fresh) act("outbox", JSONObject().put("op", "add").put("item", item.toString()).put("keys", JSONArray(members)).put("now", now))
        }
        val sent = shareSealed(identity, target, recId, recName, key, now)
        if (sent == null) {
            reconcile(NOTHING, item, members, now)
            return false
        }
        settle(sent, item, members, parkedNow, now)
        return sent.ok
    }

    /** `settleAfterSend`: what the answer does to the job, and whether one parked just now goes again. */
    internal fun settle(sent: Sent, item: JSONObject, members: List<String>, parkedNow: Boolean, now: Long) {
        reconcile(sent, item, members, now)
        val settle = people(
            "pairing",
            JSONObject().put("q", "settle").put("ok", sent.ok).put("status", sent.status).put("delivered", sent.delivered ?: JSONObject.NULL).put("parked", parkedNow),
        ) as JSONObject
        if (!settle.optBoolean("remove")) return
        act("outbox", JSONObject().put("op", "remove").put("kind", item.getString("kind")).put("target", item.getString("targetDeviceId")).put("from", JSONObject.NULL).put("now", now))
    }

    /** The sealed share and its post; null when nothing could go out (no target key, a crypto error, no key to sign). */
    private fun shareSealed(identity: DeviceKeys.Identity, target: String, recId: String, recName: String, recKey: JSONObject?, now: Long): Sent? {
        val targetKey = savedContact(target)?.optJSONObject("publicKeyJwk") ?: return null
        val full = payload(identity, now)
        val sealed = try {
            val content = people(
                "pairing",
                JSONObject().put("q", "shareSealed").put("personal", personalVisibleTo(target)).put("name", JSONObject.quote(askedName()))
                    .put("recId", recId).put("recName", JSONObject.quote(recName)).put("recKey", recKey?.toString() ?: "null")
                    .put("recAlId", savedContact(recId)?.opt("alId")?.orNull() ?: JSONObject.NULL)
                    // 6473n: what the recommended person opens with, as this device keeps it.
                    .put("recSealCert", recKey?.let { learnedCert(recId, it) } ?: JSONObject.NULL),
            ) as String
            sealTo(target, targetKey, content)
        } catch (_: CoreFault) {
            return null
        }
        val stripped = people("pairing", JSONObject().put("q", "strip").put("payload", full)) as String
        val body = JSONArray()
            .put(JSONArray().put("payload").put(Base64.encodeToString(stripped.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)))
            .put(JSONArray().put("sealed").put(sealed))
        return post(SHARE, identity, target, body).takeIf { it !== NOTHING }
    }

    /** `getLearnedSealCert`: the verified certificate this device keeps for [device] and exactly [key]. */
    private fun learnedCert(device: String, key: JSONObject): String? =
        core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "sealCert").put("device", device).put("identity", key.toString())).orNull() as? String

    /** `recommendedKey`: handed, my contact's, learned — the order is the core's (`recKey`). */
    private fun recommendedKey(recId: String, handed: JSONObject?): JSONObject? {
        val contact = savedContact(recId)?.optJSONObject("publicKeyJwk")
        val learned = (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "learned").put("device", recId)).orNull() as? String)
            ?.let { runCatching { JSONObject(it) }.getOrNull() }
        val which = people("pairing", JSONObject().put("q", "recKey").put("passed", handed != null).put("contact", contact != null).put("learned", learned != null))
        return when (which) {
            "passed" -> handed
            "contact" -> contact
            "learned" -> learned
            else -> null
        }
    }

    /** `profileFieldsVisibleTo({kind: "contact", deviceId}).has("personal")`: nothing for a blocked one; else its categories, „friends" when none. */
    private fun personalVisibleTo(target: String): Boolean {
        if (core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "has").put("id", target)) == true) return false
        val map = JSONObject(people("categories", JSONObject().put("q", "map")) as String)
        val categories = map.optJSONArray(target) ?: JSONArray(NEW_CONTACT_CATEGORIES)
        return people("visibility", JSONObject().put("q", "visible").put("field", "personal").put("categories", categories.toString()).put("vis", "null")) == true
    }

    private fun stillQueued(target: String, kind: String): Boolean {
        val jobs = JSONArray(people("outbox", JSONObject().put("q", "forTarget").put("target", target).put("from", JSONObject.NULL)) as String)
        return (0 until jobs.length()).any { jobs.getJSONObject(it).optString("kind") == kind }
    }

    /** `postWithRetry`: the core says what each answer means and how long to wait. */
    private fun post(route: String, identity: DeviceKeys.Identity, target: String, body: JSONArray): Sent {
        count(route)
        var last = 0.0
        var attempt = 0
        while (true) {
            var status: Int? = null
            var delivered: Any = JSONObject.NULL
            var error: Any = JSONObject.NULL
            try {
                val answer = NetProbe.timed(route, body) { b -> line.call(route, identity.deviceId, listOf(target), "[]", b, identity.publicKeyJwk, null, keys.signer(identity)) }
                status = answer.status.toInt()
                if (status in 200..299 || status in 400..499) {
                    (runCatching { JSONTokener(answer.body).nextValue() }.getOrNull() as? JSONObject)?.let {
                        delivered = it.opt("delivered") ?: JSONObject.NULL
                        error = it.opt("error") ?: JSONObject.NULL
                    }
                }
            } catch (_: CoreFault.Refused) {
                // The key would not sign: nothing went out (`signOwnership` null).
                return NOTHING
            } catch (_: CoreFault) {
                // No answer: the core decides whether to try again.
            }
            val step = people(
                "pairing",
                JSONObject().put("q", "postAnswer").put("attempt", attempt).put("status", status ?: JSONObject.NULL)
                    .put("delivered", delivered).put("error", error).put("last", last),
            ) as JSONObject
            step.optJSONObject("result")?.let { r ->
                return Sent(r.optBoolean("ok"), r.optInt("status"), r.opt("error").orNull() as? String, r.opt("delivered").orNull() as? Boolean)
            }
            last = step.optDouble("last", last)
            pause(step.optLong("wait"))
            attempt++
        }
    }

    /** `createSharePayload(identity)` through the core (card 4 `pairing` `payload`). */
    private fun payload(identity: DeviceKeys.Identity, now: Long): String {
        val name = storedName()
        val alId = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "alId")).orNull() as? String
        val personal = people(
            "visibility",
            JSONObject().put("q", "visible").put("field", "personal").put("categories", JSONArray(NEW_CONTACT_CATEGORIES).toString()).put("vis", "null"),
        ) == true
        val n = ByteArray(8).also(random::nextBytes).joinToString("") { "%02x".format(it) }
        return people(
            "pairing",
            JSONObject().put("q", "payload").put("deviceId", identity.deviceId).put("name", name).put("nickname", nickname() ?: JSONObject.NULL).put("publicKeyJwk", identity.publicKeyJwk)
                .put("alId", alId ?: JSONObject.NULL).put("personal", personal).put("now", now).put("n", n),
        ) as String
    }

    /** `createSharePayload(identity)` as it goes to somebody new (4478b): my card for my child, and what I say of myself at a link. Null without an identity. */
    internal fun ownShare(now: Long = System.currentTimeMillis()): JSONObject? = keys.current()?.let { JSONObject(payload(it, now)) }

    /** `ownAskedName`: the stored name, else the nickname (card 4 `pairing` `askedName`). */
    private fun askedName(): String =
        people("pairing", JSONObject().put("q", "askedName").put("name", storedName()).put("nickname", nickname() ?: JSONObject.NULL)) as String

    /** 6958: my profile's nickname — a person who set no other name introduces itself with it. */
    private fun nickname(): String? =
        runCatching { core.local(MyCode.PROFILE_KEY)?.let(::JSONObject)?.opt("nickname") as? String }.getOrNull()

    /** The stored identity's name (`loadIdentity().displayName`). */
    private fun storedName(): String {
        val stored = JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue() as? String
        return stored?.let(::JSONObject)?.optString("displayName").orEmpty()
    }

    /** The saved contact's key (`loadContacts().find(…)?.publicKeyJwk`). */
    private fun savedKey(target: String): JSONObject? = savedContact(target)?.optJSONObject("publicKeyJwk")

    /** `loadContacts().find((c) => c.deviceId === id)`. */
    internal fun savedContact(id: String): JSONObject? {
        val r = people("contacts", JSONObject().put("q", "list").put("me", JSONObject.NULL)) as JSONObject
        val all = JSONArray(r.getString("list"))
        for (i in 0 until all.length()) {
            val c = all.optJSONObject(i) ?: continue
            if (c.optString("deviceId") == id) return c
        }
        return null
    }

    /** `reconcileOutbox`: the core's rule for what this answer does to the job. */
    private fun reconcile(sent: Sent, item: JSONObject, keys: List<String>, now: Long) {
        act(
            "outbox",
            JSONObject().put("op", "reconcile").put("ok", sent.ok).put("status", sent.status).put("delivered", sent.delivered ?: JSONObject.NULL)
                .put("item", item.toString()).put("keys", JSONArray(keys)).put("now", now),
        )
    }

    private fun people(part: String, q: JSONObject): Any? = core.ask(CARD_PEOPLE, part, q).orNull()

    private fun act(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_PEOPLE, JSONObject().put(part, action).toString())).nextValue()

    companion object {
        /** What the server takes of a pairing: the sealed part, the whole body, and room for the line's signature and time. */
        private const val SEALED_MAX = 4096
        private const val BODY_MAX = 8192
        private const val BODY_REST = 400

        private const val SYM = "sym-pairing"
        private const val SHARE = "contact-share"
        private const val TAG = "PairingSend"
        private const val RAND_STEPS = 1000

        /** `TIMER_FLOOR_MS` of the core: no timer runs sooner. */
        private const val TIMER_FLOOR_MS = 1000L
        private val NOTHING = Sent(ok = false, status = 0, error = null, delivered = null)

        /** `NEW_CONTACT_CATEGORIES`: what a contact without an assignment sees (2943 K2). */
        private val NEW_CONTACT_CATEGORIES = listOf("friends")

        /** The members of a pairing job, in the web's order (`jobKeys`). */
        /** `new Date().toISOString()` (no java.time: minSdk 24). */
        private fun iso(ms: Long): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(ms))
        private const val FROM_HOUSE = "fromHouse"
        /** The web's `MAILED_ANSWER_TAG`. */
        private const val ANSWER_TAG = "sym_pairing"
        private val SYM_KEYS = listOf("kind", "targetDeviceId", "recipientPublicKeyJwk", "queuedAt")
    }
}
