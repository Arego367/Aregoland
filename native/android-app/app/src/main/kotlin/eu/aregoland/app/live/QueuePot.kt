package eu.aregoland.app.live

import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.askDay
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * One family of the travelling pot (`calendar`, `task`; 1817ag, 4477rb) as its
 * queue uses it: the waiting orders, parking what card 5 planned, the resend
 * door's spacing, the end of the trying, the sending history and the ledger.
 * The rules are the core's — card 0 `delivery` for the pot, [part] of card 5
 * (`invitations`, `taskinvites`) for the entries. Every call runs on the
 * outbox's thread.
 */
internal class QueuePot(
    private val core: AppCore,
    private val outbox: LineOutbox,
    private val family: String,
    private val part: String,
) {
    /** One question of the family's part. */
    fun rule(q: String, args: JSONObject): Any? = core.askDay(part, q, args)

    fun orders(target: String): JSONArray =
        outbox.queueAct(JSONObject().put("op", "qLoadOf").put("target", target).put("family", family)) as? JSONArray ?: JSONArray()

    /** The waiting entries that carry a receipt id, for the ask before a resend (`askItems`). */
    fun askCandidates(target: String): List<Pair<String?, String>> {
        val items = rule("askItems", JSONObject().put("orders", orders(target))) as? JSONArray ?: return emptyList()
        return (0 until items.length()).mapNotNull { items.optJSONObject(it) }.mapNotNull { i ->
            val id = i.optString("id").ifEmpty { return@mapNotNull null }
            (i.opt("kind").orNull() as? String) to id
        }
    }

    /**
     * Parks [item] for [target] as the core plans it (`park`): what it drops
     * goes, the order lies under its row and receipt, and the ledger learns
     * the target and the receipt (the first invitation's record once, 2076).
     */
    fun park(target: String, item: JSONObject): Boolean {
        val plan = rule("park", JSONObject().put("orders", orders(target)).put("item", item).put("target", target)) as? JSONObject ?: return false
        remove(target, plan.optJSONArray("drops") ?: JSONArray())
        val receipt = plan.opt("receipt").orNull() as? String ?: "local-${now().toString(36)}-${(Math.random() * 2_176_782_336.0).toLong().toString(36)}"
        val parked = outbox.queueAct(
            JSONObject().put("op", "qEnqueue").put("now", now()).put("family", family).put("kind", plan.opt("row").orNull() ?: JSONObject.NULL).put("target", target)
                .put("receipt", receipt).put("order", (plan.optJSONObject("order") ?: JSONObject()).toString()).put("tried", plan.opt("attempts") ?: 0),
        ) == true
        if (!parked) return false
        (plan.opt("sending").orNull() as? String)?.let { noteParked(it, target, receipt) }
        (plan.opt("first").orNull() as? String)?.let { first ->
            if (record(first)?.optJSONObject("parked")?.has(target) != true) noteParked(first, target, receipt)
        }
        return true
    }

    /**
     * The receipt ids of one delivery under [row], one per room (6147im). The
     * door gives none where the row clears by the receipt only of a peer that
     * acknowledges it (`ack-if-acknowledged`): the wish and its answer, the two
     * approvals, a family point. The web sends those outside the door, always
     * with an id of its own (`makeAckId`) — so the entry waits for its receipt,
     * and the recipient's Nest takes the packet (`offerIds` wants an id).
     */
    inner class Receipts(private val row: String) {
        private val own = HashMap<String, String>()

        fun of(room: String, ack: String?): String =
            ack ?: own.getOrPut(room) { "ob-${now().toString(36)}-${(Math.random() * 2_176_782_336.0).toLong().toString(36)}" }

        /** The first send of [packet] on [room]'s line, or to the recipient's Nest when none stands; true when the line took it. */
        fun send(room: String, way: String, packet: JSONObject): Boolean {
            val startedAt = now()
            val body = packet.toString()
            if (!outbox.sendOrHand(room, way, body, body)) return false
            // `sendFirst`: under an id of mine the door notes and clears nothing.
            val id = own[room] ?: return true
            if (outbox.planAck(room)) {
                outbox.deliveryAct(
                    JSONObject().put("op", "noteSend").put("kind", row).put("room", room).put("receipt", id)
                        .put("startedAt", startedAt).put("unacked", 0).put("now", now()),
                )
            } else outbox.targetOfRoom(room)?.let { remove(it, JSONArray().put(id)) }
            return true
        }
    }

    /** The receipts of the stored orders of one entry (`match`). */
    fun match(target: String, kind: String, key: String): JSONArray =
        rule("match", JSONObject().put("orders", orders(target)).put("kind", kind).put("key", key)) as? JSONArray ?: JSONArray()

    /** The orders under [receipts] leave the pot; what really went. */
    fun remove(target: String, receipts: JSONArray): JSONArray {
        if (receipts.length() == 0) return JSONArray()
        return outbox.queueAct(JSONObject().put("op", "qRemove").put("target", target).put("receipts", receipts)) as? JSONArray ?: JSONArray()
    }

    /** 1831: stock entries of [target] get their deadline first (S15). */
    fun stampDeadlines(target: String) {
        outbox.queueAct(JSONObject().put("op", "qDeadlines").put("now", now()).put("target", target).put("until", JSONObject.NULL).put("receipt", JSONObject.NULL))
    }

    /** Whether this device may take its turn on [order]: may it deliver it, and does the brake let it. */
    fun turn(room: String, order: JSONObject, acks: Boolean): Boolean =
        outbox.queueAct(JSONObject().put("op", "qMayDeliver").put("order", order.toString()).put("acknowledges", acks).put("senderIsMine", false)) == true &&
            outbox.brakeTurn(room, order)

    /**
     * After a send the line took ([item] = [kind] under [key]): cleared by the
     * own send towards a peer without plan receipts (`after`), else the run is
     * counted; at the cap (`capped`) the trying ends and the entry stays with
     * the sender (1831, P16) — the core's answer then, for its history to be
     * forgotten; null while it goes on.
     */
    fun sent(target: String, item: JSONObject, kind: String, key: String, acks: Boolean): JSONObject? {
        val receipts = match(target, kind, key)
        if (rule("after", JSONObject().put("item", item).put("acks", acks)) == "remove") {
            remove(target, receipts)
            return null
        }
        val first = receipts.optString(0).ifEmpty { null }
        val n = first?.let { (outbox.queueAct(JSONObject().put("op", "qAttempt").put("now", now()).put("target", target).put("receipt", it)) as? Number)?.toInt() } ?: 0
        val end = (rule("capped", JSONObject().put("item", item).put("n", n)) as? JSONObject)?.takeIf { it.optBoolean("end") } ?: return null
        for (i in 0 until receipts.length()) {
            outbox.queueAct(JSONObject().put("op", "qDeadlines").put("now", now()).put("target", target).put("until", now()).put("receipt", receipts.optString(i)))
        }
        return end
    }

    /** The resend door's spacing around [send] ([LineOutbox.resend]); null when not due yet. */
    fun resend(room: String, row: String, receipt: String?, unacked: Int?, via: String, send: () -> Boolean): Boolean? =
        outbox.resend(room, row, receipt, unacked, via, send)

    // ── the sending history (the delta answer finds an entry there) ────────

    /** The door's `note`: `queued` records the send, `sent` marks it (`recordContactSend`, `markPacketSent`). */
    fun note(room: String, hist: String, key: String, phase: String) {
        if (phase == "queued") outbox.deliveryAct(JSONObject().put("op", "cRecord").put("room", room).put("kind", hist).put("key", key).put("now", now()))
        else mark(room, hist, key)
    }

    fun mark(room: String, hist: String, key: String) {
        outbox.deliveryAct(JSONObject().put("op", "cMark").put("key", "$room|$hist|$key").put("unacked", 0).put("now", now()))
    }

    /** `wasRecentlySent`. */
    fun recentlySent(room: String, hist: String, key: String): Boolean =
        outbox.deliveryAct(JSONObject().put("op", "cRecent").put("key", "$room|$hist|$key").put("unacked", 0).put("now", now())) == true

    /** `forgetContactSend`. */
    fun forget(room: String, hist: String, key: String) {
        outbox.deliveryAct(JSONObject().put("op", "cForget").put("room", room).put("kind", hist).put("key", key))
    }

    // ── the sending ledger ─────────────────────────────────────────────────

    fun record(sending: String): JSONObject? = outbox.ledgerAct(JSONObject().put("op", "ledgerGet").put("id", sending)) as? JSONObject

    /** `noteSendingParked`: the record of [sending] learns the target and the receipt now on its way. */
    private fun noteParked(sending: String, target: String, receipt: String) {
        outbox.ledgerAct(JSONObject().put("op", "parked").put("id", sending).put("target", target).put("receipt", receipt).put("now", now()))
    }

    /** `noteSendingReached`: the record of [sending] learns that [target] has [receipt]. */
    fun reached(sending: String, target: String, receipt: String) {
        outbox.ledgerAct(JSONObject().put("op", "reached").put("id", sending).put("target", target).put("receipt", receipt).put("now", now()))
    }

    private fun now(): Long = System.currentTimeMillis()
}
