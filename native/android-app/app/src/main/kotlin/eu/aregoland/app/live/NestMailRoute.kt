package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import eu.aregoland.core.PairNote
import eu.aregoland.core.PairSend
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * Handing a packet to the recipient's Nest (card 0 App Module.md 0.135,
 * „Nest mail out"; cover 6147, part 6147df) — the web's `nest-mail-send.ts`
 * inbox way (v1). When a content packet finds no ready line (the core's send
 * row answers `Held("nest")`), the same packet goes to the Nest of the person
 * behind the room's peer, when their roster carried a Nest card (6147de):
 *
 *   {type:'nest_mail', v:1, id, from, jwk, sealed} into `inbox:<Nest>`
 *     sealed = PWv1 to the Nest's key of {inner, sig, to, kind, at, hold: 1}
 *     sig    = my identity key over `aregoland/nest-mail/v1|<nest>|<me>|<id>|sha256hex(inner)`
 *
 * The line did not take it, so the door parks and wakes as before. The Nest
 * answers in MY inbox (`inbox:<me>`), signed by its key (card 10 `nestMail`
 * `answerHolds` checks it whole): `ack` clears the order like the device's own
 * receipt ([onAck]); `held` (option C, 5975) keeps the mail as held — no bytes
 * again, at most every `askMs` the light ask; `undeliverable` ends the order's
 * trying ([onUndeliverable]). The held mails survive a restart (card 10
 * `nestMail` `heldSave`, the web's `aregoland_nest_mail_held`).
 *
 * The rules (which Nest, what the receipt clears, who may hand over, the
 * mail id, the open mails' timing, the seal and the cap) are the core's;
 * here stay the rooms, the timers and the device key's signature. The line
 * to a contact's Nest (v2, bodies) is part 6147dg; my own Nest's carry 6147dh.
 */
class NestMailRoute(
    private val core: AppCore,
    private val line: PairLineHost,
    private val self: LineSelf,
) {
    /** The Nest took it: clear like the device's own receipt (set by [LineOutbox]). */
    @Volatile var onAck: (room: String, msgIds: List<String>, packetIds: List<String>) -> Unit = { _, _, _ -> }

    /** Nobody took it within 7 days: the trying of exactly these ends (set by [LineOutbox]). */
    @Volatile var onUndeliverable: (room: String, receipts: List<String>) -> Unit = { _, _ -> }

    private data class Pending(val room: String, val nestId: String, val msgIds: List<String>, val packetIds: List<String>, val at: Long, val proof: String)
    private data class Held(val id: String, val room: String, val nestId: String, val msgIds: List<String>, val packetIds: List<String>, val proof: String, val heldAt: Long, var askedAt: Long)

    private val timer = Executors.newSingleThreadScheduledExecutor { Thread(it, "aregoland-nestmail").apply { isDaemon = true } }
    private val pending = HashMap<String, Pending>()
    private val held = LinkedHashMap<String, Held>()
    private val waiting = HashMap<String, MutableList<String>>()
    private val idle = HashMap<String, ScheduledFuture<*>>()
    private var ownInbox: String? = null
    private var stopHearing: (() -> Unit)? = null

    fun start() = timer.execute {
        if (stopHearing != null) return@execute
        loadHeld()
        stopHearing = line.listen { note -> timer.execute { runCatching { heard(note) }.onFailure { Log.w(TAG, "note not taken: ${it::class.simpleName}") } } }
    }

    fun stop() = timer.execute {
        stopHearing?.invoke()
        stopHearing = null
        for (room in idle.keys.toList()) leave(room)
    }

    /**
     * `offer`: hands one packet of [room] to the Nest of the person behind
     * [peer]. Fire and forget — the answer comes into my inbox.
     */
    fun offer(room: String, peer: String, tag: String, payload: String) = timer.execute {
        runCatching { hand(room, peer, tag, payload) }.onFailure { Log.w(TAG, "${room.takeLast(8)} not handed: ${it::class.simpleName}") }
    }

    // ── the hand-over ──────────────────────────────────────────────────────

    private fun hand(room: String, peer: String, tag: String, payload: String) {
        if (core.ask(CARD_APP, "sendtable", JSONObject().put("q", "nestMayHand").put("room", room)).orNull() != true) return
        val nest = nestForPeer(peer) ?: return
        val nestId = nest.optString("nestId").ifEmpty { return }
        val ids = parsed(mail(JSONObject().put("q", "offerIds").put("tag", tag).put("payload", payload))) as? JSONObject ?: return
        val me = self.me() ?: return
        if (mail(JSONObject().put("q", "offerMay").put("me", JSONObject.quote(me)).put("touch", false).put("nestId", nestId).put("roomId", room)) != true) return
        val t = now()
        val open = JSONArray()
        for ((id, p) in pending) open.put(JSONObject().put("id", id).put("at", p.at).put("running", false))
        (parsed(mail(JSONObject().put("q", "pendingSweep").put("now", t).put("pending", open.toString()))) as? JSONArray)?.let { stale ->
            for (i in 0 until stale.length()) pending.remove(stale.optString(i))
        }
        val inner = JSONObject().put("tag", tag).put("payload", payload).toString()
        val id = mail(JSONObject().put("q", "mailId").put("roomId", room).put("inner", inner)) as? String ?: return
        val limits = mail(JSONObject().put("q", "limits"))
        val holdMs = ((parsed(limits) as? JSONObject)?.optDouble("holdMs") ?: HELD_KEEP_FALLBACK_MS.toDouble()).toLong() * 2
        val askMs = ((parsed(limits) as? JSONObject)?.optDouble("askMs") ?: 600_000.0).toLong()
        if (held.values.removeIf { t - it.heldAt >= holdMs }) saveHeld()
        held[id]?.let { kept ->
            // The Nest holds this one: no bytes again, the light ask at most every askMs.
            if (t - kept.askedAt >= askMs) {
                kept.askedAt = t
                saveHeld()
                listen(me)
                mail(JSONObject().put("q", "askFrame").put("id", id).put("from", me).put("proof", kept.proof))?.let { sendInto("$INBOX$nestId", it as String) }
            }
            return
        }
        val had = pending[id]?.let { JSONObject().put("running", false).put("at", it.at).toString() }
        if (mail(JSONObject().put("q", "resendHold").put("now", t).put("had", had ?: "null")) == true) return
        val proof = sha256Hex(inner)
        val signed = mail(JSONObject().put("q", "mailSigned").put("nestId", nestId).put("from", me).put("id", id).put("sha", proof)) as? String ?: return
        val sig = self.sign(signed) ?: return
        val jwk = self.publicJwk() ?: return
        val frame = core.act(CARD_CLOUD, JSONObject().put("nestMail", JSONObject().put("op", "inboxFrame")
            .put("nestId", nestId).put("nestJwk", nest.opt("jwk").toString()).put("id", id).put("from", me)
            .put("jwk", JSONObject().put("kty", "EC").put("crv", "P-256").put("x", jwk.optString("x")).put("y", jwk.optString("y")).toString())
            .put("inner", inner).put("sig", sig).put("to", peer).put("kind", tag).put("at", isoOf(t))).toString())
        val text = parsed(frame) as? String ?: return Unit.also { Log.i(TAG, "${room.takeLast(8)} mail ${id.takeLast(6)} over the inbox cap or no Nest key") }
        pending[id] = Pending(room, nestId, strings(ids.optJSONArray("msgIds")), strings(ids.optJSONArray("packetIds")), t, proof)
        listen(me)
        sendInto("$INBOX$nestId", text)
        Log.i(TAG, "${room.takeLast(8)} mail ${id.takeLast(6)} handed to the Nest")
    }

    /** `nestForPeer`: the contact whose anchor or attested device [peer] is, and that contact's Nest card. */
    private fun nestForPeer(peer: String): JSONObject? {
        val all = (core.local(CONTACT_NESTS)?.let { runCatching { JSONObject(it) }.getOrNull() }) ?: return null
        val anchors = all.keys().asSequence().toList()
        val list = JSONArray()
        for (a in anchors) {
            val attested = runCatching {
                JSONArray(core.ask(CARD_ACCOUNT, "rosters", JSONObject().put("q", "attested").put("contact", a).put("ids", JSONArray(LineRoster.proven[a].orEmpty()))) as String)
            }.getOrNull() ?: JSONArray()
            val ids = JSONArray()
            for (i in 0 until attested.length()) attested.optJSONObject(i)?.optString("deviceId")?.ifEmpty { null }?.let(ids::put)
            list.put(JSONObject().put("anchor", a).put("attested", ids))
        }
        val at = (mail(JSONObject().put("q", "nestForPeer").put("peer", peer).put("nests", list.toString())) as? Number)?.toInt() ?: -1
        return if (at >= 0) all.optJSONObject(anchors[at]) else null
    }

    // ── the answers in my inbox ────────────────────────────────────────────

    private fun heard(note: PairNote) {
        when (note) {
            is PairNote.Joined -> flush(note.room)
            is PairNote.Signal -> if (note.room == ownInbox) answer(note.text)
            is PairNote.Rejected -> if (note.room.startsWith(INBOX)) Log.i(TAG, "inbox room refused: ${note.reason}")
            else -> Unit
        }
    }

    private fun answer(text: String) {
        val me = self.me() ?: return
        val msg = runCatching { JSONObject(text) }.getOrNull() ?: return
        val id = msg.optString("id")
        val p = pending[id]
        val h = held[id]
        val nestId = p?.nestId ?: h?.nestId ?: return
        val kind = mail(JSONObject().put("q", "answerHolds").put("msg", text).put("me", me).put("nestId", nestId)) as? String ?: return
        val room = p?.room ?: h!!.room
        val msgIds = p?.msgIds ?: h!!.msgIds
        val packetIds = p?.packetIds ?: h!!.packetIds
        if (kind == "held") {
            pending.remove(id)
            if (h == null && p != null) {
                held[id] = Held(id, p.room, p.nestId, p.msgIds, p.packetIds, p.proof, now(), now())
                saveHeld()
            }
            Log.i(TAG, "${room.takeLast(8)} mail ${id.takeLast(6)} held by the Nest")
            return
        }
        pending.remove(id)
        if (held.remove(id) != null) saveHeld()
        Log.i(TAG, "${room.takeLast(8)} mail ${id.takeLast(6)} $kind")
        if (kind == "ack") onAck(room, msgIds, packetIds) else onUndeliverable(room, msgIds + packetIds)
    }

    // ── the rooms ──────────────────────────────────────────────────────────

    /** My inbox stays joined while an answer is out. */
    private fun listen(me: String) {
        val room = "$INBOX$me"
        if (ownInbox != room || !line.isJoined(room)) {
            ownInbox = room
            line.join(room)
        }
        touch(room)
    }

    private fun sendInto(room: String, frame: String) {
        touch(room)
        if (line.isJoined(room) && line.send(room, frame) == PairSend.SENT) return
        waiting.getOrPut(room) { mutableListOf() }.add(frame)
        line.join(room)
    }

    private fun flush(room: String) {
        val frames = waiting.remove(room) ?: return
        for (f in frames) line.send(room, f)
    }

    private fun touch(room: String) {
        idle.remove(room)?.cancel(false)
        idle[room] = timer.schedule({
            idle.remove(room)
            if (room == ownInbox && (pending.isNotEmpty() || held.isNotEmpty())) touch(room) else leave(room)
        }, ROOM_IDLE_MS, TimeUnit.MILLISECONDS)
    }

    private fun leave(room: String) {
        idle.remove(room)?.cancel(false)
        waiting.remove(room)
        line.leave(room)
        if (room == ownInbox) ownInbox = null
    }

    // ── the held store ─────────────────────────────────────────────────────

    private fun loadHeld() {
        val list = core.local(HELD_KEY)?.let { runCatching { JSONArray(it) }.getOrNull() } ?: return
        for (i in 0 until list.length()) {
            val o = list.optJSONObject(i) ?: continue
            val id = o.optString("id")
            if (id.isEmpty()) continue
            // A new run asks at its first chance (askedAt 0): the late receipt may have come while it was closed.
            held[id] = Held(id, o.optString("roomId"), o.optString("nestId"), strings(o.optJSONArray("msgIds")), strings(o.optJSONArray("packetIds")), o.optString("proof"), o.optLong("heldAt"), 0)
        }
    }

    private fun saveHeld() {
        val list = JSONArray()
        for (h in held.values) {
            list.put(JSONObject().put("id", h.id).put("roomId", h.room).put("nestId", h.nestId).put("msgIds", JSONArray(h.msgIds))
                .put("packetIds", JSONArray(h.packetIds)).put("proof", h.proof).put("heldAt", h.heldAt).put("askedAt", h.askedAt))
        }
        runCatching { core.act(CARD_CLOUD, JSONObject().put("nestMail", JSONObject().put("op", "heldSave").put("list", list.toString())).toString()) }
            .onFailure { Log.w(TAG, "held mails not kept: ${it::class.simpleName}") }
    }

    // ── small ──────────────────────────────────────────────────────────────

    private fun mail(q: JSONObject): Any? = core.ask(CARD_CLOUD, "nestMail", q).orNull()
    private fun parsed(v: Any?): Any? = if (v is String) runCatching { JSONTokener(v).nextValue().orNull() }.getOrNull() else v
    private fun strings(a: JSONArray?): List<String> = if (a == null) emptyList() else (0 until a.length()).mapNotNull { a.optString(it).ifEmpty { null } }
    private fun sha256Hex(text: String): String = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    private fun now(): Long = System.currentTimeMillis()

    /** `new Date(t).toISOString()`: UTC, milliseconds always. */
    private fun isoOf(t: Long): String =
        SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(t))

    companion object {
        private const val TAG = "NestMail"

        /** The inbox rooms (`inbox:<device>`) — not pair rooms: the peer links leave them alone. */
        const val INBOX = "inbox:"
        private const val CONTACT_NESTS = "aregoland_contact_nests"
        private const val HELD_KEY = "aregoland_nest_mail_held"

        /** An inbox room joined only for mail is left after this much quiet. */
        private const val ROOM_IDLE_MS = 30_000L

        /** The hold before a Nest deletes (7 days) when the core's limits do not answer; kept twice that (the sender's 7 + 7). */
        private const val HELD_KEEP_FALLBACK_MS = 7L * 24 * 60 * 60 * 1000
    }
}
