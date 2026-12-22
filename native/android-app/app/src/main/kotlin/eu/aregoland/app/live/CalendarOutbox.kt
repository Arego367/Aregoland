package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.CalendarSend
import eu.aregoland.app.day.ChildProposals
import eu.aregoland.app.day.Sending
import eu.aregoland.app.day.askDay
import eu.aregoland.app.day.invAsk
import eu.aregoland.app.day.member
import eu.aregoland.app.day.sameAccountAnswer
import eu.aregoland.app.people.NameFacts
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * The calendar packets out (4477nv; card 0 App Module.md 0.135, card 5) —
 * the web's `onSendInvite` / `onSendInviteCancel` (`use-calendar-sync-outbox.ts`)
 * over the delivery door ([LineOutbox.deliver]), rows `calendar` and
 * `calendar-revoke`; and `onSendRsvp`, my answer to an invitation, row
 * `calendar-rsvp` (4477ow); and `onSendProposal`, a child's wish to its
 * guardians, row `calendar-proposal` (4477nx), with `onSendProposalResponse`,
 * a guardian's answer to it, row `calendar-proposal-response` (4477ny).
 *
 * What the invitee gets is card 5's (`invitations` `message`, the privacy
 * shield per recipient, 1179), my name in it only where it may go (card 4
 * `ownName` `reach`, [LineSelf.nameMayReach]); each target's packet is built
 * once and the queue holds exactly what went. Parking is card 5's too
 * (`invitations` `park`: an un-invitation drops that target's waiting
 * invitation of the same appointment), into the travelling pot's `calendar`
 * family, and the sending ledger learns the target and the receipt
 * (`noteSendingParked`, card 0.89). The receipt clears the order
 * ([LineOutbox.acked]).
 *
 * What stays parked goes again on the same line (4477oi, [QueueFamily]): it
 * is a source of the ask before a resend (`invitations` `askItems`); the
 * flush after the text's runs the web's `flushCalendarPendingQueueOnce` —
 * card 5's `step` per order (FIFO per room), the pot's `qMayDeliver` and
 * brake, the resend door's spacing (`resendOpen`/`noteSend`), then `after`
 * (cleared by the own send towards a peer without plan receipts, else the
 * attempt counted and at `capped` the trying ended — the entry stays); a
 * receipt clears by `byAck` and the sending ledger learns „reached" (and the
 * first invitation's record); the delta answer rebuilds an invitation from
 * the appointment as it stands now (`calendar_invite`).
 *
 * Native speaks as its main identity only (4476): an appointment another
 * device organizes is not sent from here. Not here yet: the copies to the
 * own devices (4476bq).
 */
class CalendarOutbox(
    private val core: AppCore,
    private val self: LineSelf,
    private val outbox: LineOutbox,
) : CalendarSend, QueueFamily {

    private val sendings = CalendarSendingRead(core, outbox)

    init {
        outbox.add(this)
    }

    // 4477jj: what the appointment card reads about the sendings.
    override fun invitationState(ev: JSONObject): Sending? = self.me()?.let { sendings.invitation(ev, it) }
    override fun answerState(eventId: String): Sending? = sendings.answer(eventId)
    override fun declinedOnTheirWay(eventIds: List<String>): Set<String> = sendings.declinedOnTheirWay(eventIds)
    override fun listen(onChange: () -> Unit): () -> Unit = outbox.listenSendings(onChange)

    override fun invite(ev: JSONObject, ids: List<String>) {
        val me = self.me() ?: return
        val eventId = ev.optString("id")
        val organizer = ev.member("organizerDeviceId") as? String ?: me
        if (organizer != me || eventId.isEmpty() || ids.isEmpty()) {
            if (organizer != me) Log.i(TAG, "invite ${eventId.takeLast(6)} not sent: organized by another device")
            return
        }
        val name = ownName()
        // One packet per target (`jeZiel`): the shield makes it differ per recipient.
        val built = HashMap<String, JSONObject?>()
        fun message(room: String): JSONObject? = built.getOrPut(room) {
            val to = outbox.targetOfRoom(room) ?: return@getOrPut null
            val shared = if (name.isNotEmpty() && self.nameMayReach(listOf(to))) name else ""
            core.invAsk("message", JSONObject().put("ev", ev).put("to", to).put("me", me).put("name", shared)) as? JSONObject
        }
        fun withAck(m: JSONObject, ack: String?): JSONObject = if (ack == null) m else JSONObject(m.toString()).put("_ob", ack)
        outbox.deliver(object : DoorPacket {
            override val kind = ROW_INVITE
            override val anchors = ids
            override val notes = true
            override val revoke = false
            override fun park(room: String, ack: String?): Boolean {
                val m = message(room) ?: return false
                val item = JSONObject().put("kind", "invite").put("eventId", eventId).put("invite", withAck(m, ack))
                if (ack != null) item.put("ackId", ack)
                return park(room, item)
            }
            override fun send(room: String, ack: String?): Boolean {
                val m = message(room) ?: return false
                return outbox.sendOn(room, WAY_INVITE, withAck(m, ack).toString())
            }
            override fun note(room: String, phase: String) {
                // The sending history (`recordContactSend` / `markPacketSent`): the delta answer finds it there.
                if (phase == "queued") outbox.deliveryAct(JSONObject().put("op", "cRecord").put("room", room).put("kind", HIST).put("key", eventId).put("now", now()))
                else outbox.deliveryAct(JSONObject().put("op", "cMark").put("key", "$room|$HIST|$eventId").put("unacked", 0).put("now", now()))
            }
        })
    }

    override fun cancel(eventId: String, ids: List<String>, origin: String, sender: String, deletedAt: String) {
        val me = self.me() ?: return
        if (eventId.isEmpty() || ids.isEmpty() || sender != me) return
        // 817h: origin and the organizer, so the receiver shows „Behalten/Löschen" bound to the account.
        val cancel = JSONObject().put("_t", "calendar_invite_cancel").put("eventId", eventId).put("senderDeviceId", sender)
            .put("origin", origin).put("deletedAt", deletedAt)
        fun withAck(ack: String?): JSONObject = if (ack == null) cancel else JSONObject(cancel.toString()).put("_ob", ack)
        outbox.deliver(object : DoorPacket {
            override val kind = ROW_REVOKE
            override val anchors = ids
            override val notes = false
            override val revoke = false
            override fun park(room: String, ack: String?): Boolean {
                val item = JSONObject().put("kind", "invite_cancel").put("eventId", eventId).put("cancel", withAck(ack))
                if (ack != null) item.put("ackId", ack)
                return park(room, item)
            }
            override fun send(room: String, ack: String?): Boolean = outbox.sendOn(room, WAY_CANCEL, withAck(ack).toString())
        })
    }

    /** `onSendRsvp` (1740): the answer with its receipt id, cleared only when the organizer filed it. */
    override fun rsvp(eventId: String, organizer: String, status: String) {
        val me = self.me() ?: return
        if (eventId.isEmpty() || organizer.isEmpty() || organizer == me) return
        val name = ownName().takeIf { it.isNotEmpty() && self.nameMayReach(listOf(organizer)) } ?: ""
        val rsvp = JSONObject().put("_t", "calendar_rsvp").put("eventId", eventId).put("responderDeviceId", me)
            .put("responderName", name).put("status", status)
        fun withAck(ack: String?): JSONObject = if (ack == null) rsvp else JSONObject(rsvp.toString()).put("_ob", ack)
        outbox.deliver(object : DoorPacket {
            override val kind = ROW_RSVP
            override val anchors = listOf(organizer)
            override val notes = false
            override val revoke = false
            override fun park(room: String, ack: String?): Boolean {
                val item = JSONObject().put("kind", "rsvp").put("eventId", eventId).put("rsvp", withAck(ack))
                if (ack != null) item.put("ackId", ack)
                return park(room, item)
            }
            override fun send(room: String, ack: String?): Boolean = outbox.sendOn(room, WAY_RSVP, withAck(ack).toString())
        })
    }

    /**
     * `onSendProposal` (1083, 1975): a child's wish to one guardian device,
     * parked before the send and cleared only when that device filed it. The
     * shared id of one submit (`proposalGroupId`) stays in the outbox entry.
     */
    override fun proposal(proposal: JSONObject) {
        val me = self.me() ?: return
        val id = proposal.optString("proposalId")
        val guardian = proposal.optString("parentDeviceId")
        if (id.isEmpty() || guardian.isEmpty() || guardian == me) return
        val wish = JSONObject().put("_t", "calendar_proposal")
        for (k in ChildProposals.PROPOSAL_FIELDS) proposal.member(k)?.let { wish.put(k, it) }
        fun withAck(ack: String?): JSONObject = if (ack == null) wish else JSONObject(wish.toString()).put("_ob", ack)
        outbox.deliver(object : DoorPacket {
            override val kind = ROW_PROPOSAL
            override val anchors = listOf(guardian)
            override val notes = false
            override val revoke = false
            override fun park(room: String, ack: String?): Boolean {
                val item = JSONObject().put("kind", "proposal").put("proposalId", id).put("proposal", withAck(ack))
                if (ack != null) item.put("ackId", ack)
                return park(room, item)
            }
            override fun send(room: String, ack: String?): Boolean = outbox.sendOn(room, WAY_PROPOSAL, withAck(ack).toString())
        })
    }

    /**
     * `onSendProposalResponse` (1083, 1975): my answer to a child's proposal,
     * parked before the send and cleared only when the child filed it. My
     * child is told my name as it may be shared.
     */
    override fun proposalAnswer(proposalId: String, child: String, approved: Boolean, note: String?, eventId: String?) {
        val me = self.me() ?: return
        if (proposalId.isEmpty() || child.isEmpty() || child == me) return
        val answer = JSONObject().put("_t", "calendar_proposal_response").put("proposalId", proposalId).put("parentDeviceId", me)
            .put("parentName", ownName()).put("approved", approved)
        if (note != null) answer.put("declineNote", note)
        if (approved && eventId != null) answer.put("eventId", eventId)
        fun withAck(ack: String?): JSONObject = if (ack == null) answer else JSONObject(answer.toString()).put("_ob", ack)
        outbox.deliver(object : DoorPacket {
            override val kind = ROW_PROPOSAL_ANSWER
            override val anchors = listOf(child)
            override val notes = false
            override val revoke = false
            override fun park(room: String, ack: String?): Boolean {
                val item = JSONObject().put("kind", "proposal_response").put("proposalId", proposalId).put("response", withAck(ack))
                if (ack != null) item.put("ackId", ack)
                return park(room, item)
            }
            override fun send(room: String, ack: String?): Boolean = outbox.sendOn(room, WAY_PROPOSAL_ANSWER, withAck(ack).toString())
        })
    }

    /**
     * `addCalendarPending`: card 5 says what the entry drops, its order, row
     * and receipt (`invitations` `park`); the pot's `calendar` family holds it
     * for [room]'s target; the sending ledger learns target and receipt (and the
     * first invitation's record once, 2076).
     */
    private fun park(room: String, item: JSONObject): Boolean {
        val target = outbox.targetOfRoom(room) ?: return false
        val orders = outbox.queueAct(JSONObject().put("op", "qLoadOf").put("target", target).put("family", FAMILY)) as? JSONArray ?: JSONArray()
        val plan = core.askDay("invitations", "park", JSONObject().put("orders", orders).put("item", item)) as? JSONObject ?: return false
        val drops = plan.optJSONArray("drops") ?: JSONArray()
        if (drops.length() > 0) outbox.queueAct(JSONObject().put("op", "qRemove").put("target", target).put("receipts", drops))
        val receipt = plan.opt("receipt").orNull() as? String ?: "local-${now().toString(36)}-${(Math.random() * 2_176_782_336.0).toLong().toString(36)}"
        val row = plan.opt("row").orNull() ?: JSONObject.NULL
        val parked = outbox.queueAct(
            JSONObject().put("op", "qEnqueue").put("now", now()).put("family", FAMILY).put("kind", row).put("target", target)
                .put("receipt", receipt).put("order", (plan.optJSONObject("order") ?: JSONObject()).toString()).put("tried", plan.opt("attempts") ?: 0),
        ) == true
        if (!parked) return false
        (plan.opt("sending").orNull() as? String)?.let { noteParked(it, target, receipt) }
        (plan.opt("first").orNull() as? String)?.let { first ->
            val record = outbox.ledgerAct(JSONObject().put("op", "ledgerGet").put("id", first)) as? JSONObject
            if (record?.optJSONObject("parked")?.has(target) != true) noteParked(first, target, receipt)
        }
        return true
    }

    /** `noteSendingParked`: the record of [sending] learns the target and the receipt now on its way. */
    private fun noteParked(sending: String, target: String, receipt: String) {
        outbox.ledgerAct(JSONObject().put("op", "parked").put("id", sending).put("target", target).put("receipt", receipt).put("now", now()))
    }

    // ── the resend (4477oi) ────────────────────────────────────────────────

    private fun orders(target: String): JSONArray =
        outbox.queueAct(JSONObject().put("op", "qLoadOf").put("target", target).put("family", FAMILY)) as? JSONArray ?: JSONArray()

    /** `registerAskSource("calendar")`: the waiting entries that carry a receipt id (`invitations` `askItems`). */
    override fun askCandidates(room: String, target: String): List<Pair<String?, String>> {
        val items = core.askDay("invitations", "askItems", JSONObject().put("orders", orders(target))) as? JSONArray ?: return emptyList()
        return (0 until items.length()).mapNotNull { items.optJSONObject(it) }.mapNotNull { i ->
            val id = i.optString("id").ifEmpty { return@mapNotNull null }
            (i.opt("kind").orNull() as? String) to id
        }
    }

    /** `flushCalendarPendingQueueOnce`: card 5 says per order what to do; FIFO — the first one that does not go stops the room. */
    override fun flush(room: String) {
        if (!outbox.lineOpen(room)) return
        val target = outbox.targetOfRoom(room) ?: return
        // 1831: stock entries get their deadline first (S15).
        outbox.queueAct(JSONObject().put("op", "qDeadlines").put("now", now()).put("target", target).put("until", JSONObject.NULL).put("receipt", JSONObject.NULL))
        val acks = outbox.planAck(room)
        val list = orders(target)
        var sent = 0
        for (i in 0 until list.length()) {
            val order = list.optJSONObject(i) ?: continue
            val item = core.askDay("invitations", "item", JSONObject().put("order", order)) as? JSONObject ?: continue
            val step = core.askDay("invitations", "step", JSONObject().put("item", item).put("acks", acks)) as? JSONObject ?: break
            when (step.optString("do")) {
                // 3300g: an appointment request an older version parked goes without a send.
                "former" -> {
                    outbox.queueAct(JSONObject().put("op", "qRemove").put("target", target).put("receipts", JSONArray().put(order.optString("receipt"))))
                    continue
                }
                "ended" -> {
                    (step.opt("hist").orNull() as? String)?.let { forget(room, it, step.optString("key")) }
                    continue
                }
                "send" -> Unit
                else -> break
            }
            if (outbox.queueAct(JSONObject().put("op", "qMayDeliver").put("order", order.toString()).put("acknowledges", acks).put("senderIsMine", false)) != true) continue
            if (outbox.queueAct(JSONObject().put("op", "qBrakeTurn").put("now", now()).put("order", order.toString())) != true) continue
            val way = when (step.optString("way")) {
                "invite" -> WAY_INVITE
                "cancel" -> WAY_CANCEL
                "rsvp" -> WAY_RSVP
                "proposal" -> WAY_PROPOSAL
                "response" -> WAY_PROPOSAL_ANSWER
                // The counter-proposal has no native sender yet: the room stops here (FIFO).
                else -> break
            }
            val row = step.optString("row")
            val key = step.optString("key")
            val receipt = step.opt("receipt").orNull() as? String
            val ok = resend(room, row, receipt, (item.opt("attempts") as? Number)?.toInt() ?: 0, "queue") {
                outbox.sendOn(room, way, step.opt("msg").toString())
            } ?: continue
            if (!ok) break
            sent++
            if (core.askDay("invitations", "after", JSONObject().put("item", item).put("acks", acks)) == "remove") {
                val gone = match(target, item.optString("kind"), key)
                if (gone.length() > 0) outbox.queueAct(JSONObject().put("op", "qRemove").put("target", target).put("receipts", gone))
                continue
            }
            // 1831: at the cap nothing leaves — the trying ends, the entry stays with the sender (P16).
            val first = match(target, item.optString("kind"), key).optString(0).ifEmpty { null }
            val n = first?.let { (outbox.queueAct(JSONObject().put("op", "qAttempt").put("now", now()).put("target", target).put("receipt", it)) as? Number)?.toInt() } ?: 0
            val cap = core.askDay("invitations", "capped", JSONObject().put("item", item).put("n", n)) as? JSONObject
            if (cap?.optBoolean("end") == true) {
                val receipts = match(target, item.optString("kind"), key)
                for (j in 0 until receipts.length()) {
                    outbox.queueAct(JSONObject().put("op", "qDeadlines").put("now", now()).put("target", target).put("until", now()).put("receipt", receipts.optString(j)))
                }
                (cap.opt("hist").orNull() as? String)?.let { forget(room, it, key) }
            }
        }
        if (sent > 0) Log.i(TAG, "${room.takeLast(8)} pending resent (calendar) n=$sent")
    }

    /**
     * `removeCalendarPendingByAckIds` + the receipt handler: the entries the
     * receipt names leave the queue (`invitations` `byAck`), their sending
     * history is forgotten, and the ledger learns „reached" for exactly those.
     */
    override fun acked(room: String, ids: List<String>) {
        if (ids.isEmpty()) return
        val target = outbox.targetOfRoom(room) ?: return
        val list = orders(target)
        if (list.length() == 0) return
        val weg = core.askDay("invitations", "byAck", JSONObject().put("orders", list).put("ackIds", JSONArray(ids))) as? JSONObject ?: return
        val receipts = weg.optJSONArray("receipts") ?: return
        if (receipts.length() == 0) return
        weg.optJSONArray("forget")?.let { f ->
            for (i in 0 until f.length()) f.optJSONArray(i)?.let { forget(room, it.optString(0), it.optString(1)) }
        }
        val gone = outbox.queueAct(JSONObject().put("op", "qRemove").put("target", target).put("receipts", receipts)) as? JSONArray ?: return
        for (i in 0 until gone.length()) {
            val o = gone.optJSONObject(i) ?: continue
            val r = o.optString("receipt")
            val entry = o.optJSONObject("order") ?: continue
            (core.askDay("invitations", "sending", JSONObject().put("item", entry)).orNull() as? String)?.let { reached(it, target, r) }
            // 2076: any version of the invitation reaching this target means the first one arrived.
            if (entry.optString("kind") == "invite") {
                val first = "invite-first:${entry.optString("eventId")}"
                val record = outbox.ledgerAct(JSONObject().put("op", "ledgerGet").put("id", first)) as? JSONObject
                val fr = core.askDay("invitations", "firstReached", JSONObject().put("record", record ?: JSONObject.NULL).put("target", target)).orNull() as? String
                if (fr != null) reached(first, target, fr)
            }
        }
    }

    /**
     * The `calendar_invite` rebuilder (1645a): the invitation from the
     * appointment as it stands now, without `_ob`, through the resend door
     * (`via: delta`). Gone when the appointment went, is the 1389 stock case
     * or the peer is no longer invited.
     */
    override fun rebuild(room: String, kind: String, key: String): String? {
        if (kind != HIST) return null
        val me = self.me() ?: return "failed"
        val peer = outbox.targetOfRoom(room) ?: return "gone"
        val ev = core.askDay("events", "load") as? JSONArray
        val event = (0 until (ev?.length() ?: 0)).mapNotNull { ev!!.optJSONObject(it) }.firstOrNull { it.optString("id") == key } ?: return "gone"
        if (core.askDay("invitations", "withheld", JSONObject().put("ev", JSONObject().put("shielded", event.opt("shielded") ?: JSONObject.NULL).put("shieldedRecipients", event.opt("shieldedRecipients") ?: JSONObject.NULL))) == true) return "gone"
        if (!stillInvolved(event, peer)) return "gone"
        val packet = "$room|$HIST|$key"
        if (outbox.deliveryAct(JSONObject().put("op", "cRecent").put("key", packet).put("unacked", 0).put("now", now())) == true) return "sent"
        val name = ownName().takeIf { it.isNotEmpty() && self.nameMayReach(listOf(peer)) } ?: ""
        val m = core.invAsk("message", JSONObject().put("ev", event).put("to", peer).put("me", me).put("name", name)) as? JSONObject ?: return "failed"
        val ok = resend(room, ROW_INVITE, null, null, "delta") { outbox.sendOn(room, WAY_INVITE, m.toString()) } ?: return "sent"
        if (ok) outbox.deliveryAct(JSONObject().put("op", "cMark").put("key", packet).put("unacked", 0).put("now", now()))
        return if (ok) "sent" else "failed"
    }

    /** `peerStillInvolved(ev.invitees, peer)`: card 5 `taskinvites` `involved`, the same-person facts asked as needed. */
    private fun stillInvolved(ev: JSONObject, peer: String): Boolean {
        val same = JSONObject()
        val sameOf = core.sameAccountAnswer()
        repeat(4) {
            val r = core.askDay("taskinvites", "involved", JSONObject().put("members", ev.opt("invitees") ?: JSONArray()).put("peer", peer).put("facts", JSONObject().put("same", same)))
            if (r is Boolean) return r
            val need = (r as? JSONObject)?.optJSONArray("need") ?: return false
            for (i in 0 until need.length()) {
                val t = need.optJSONObject(i)?.optString("t") ?: continue
                same.put(t, sameOf(JSONObject().put("k", "same").put("t", JSONArray().put(t).put(peer))))
            }
        }
        return false
    }

    /**
     * `resendFromQueue`: the resend door's spacing (`resendOpen`) — null when
     * not due yet — then the send, noted when spaced (`noteSend`).
     */
    private fun resend(room: String, row: String, receipt: String?, unacked: Int?, via: String, send: () -> Boolean): Boolean? {
        val plan = outbox.deliveryAct(
            JSONObject().put("op", "resendOpen").put("kind", row).put("room", room).put("receipt", receipt ?: JSONObject.NULL)
                .put("unacked", unacked ?: JSONObject.NULL).put("via", via).put("now", now()),
        ) as? JSONObject ?: return false
        if (plan.optBoolean("notDue")) return null
        val startedAt = now()
        val ok = send()
        if (ok && plan.optBoolean("spaced")) {
            outbox.deliveryAct(
                JSONObject().put("op", "noteSend").put("kind", row).put("room", room).put("receipt", receipt ?: JSONObject.NULL)
                    .put("startedAt", startedAt).put("unacked", plan.opt("noteUnacked") ?: 0).put("now", now()),
            )
        }
        return ok
    }

    /** `receiptsOf(target, kind, key)`: the stored orders of one entry (`invitations` `match`). */
    private fun match(target: String, kind: String, key: String): JSONArray =
        core.askDay("invitations", "match", JSONObject().put("orders", orders(target)).put("kind", kind).put("key", key)) as? JSONArray ?: JSONArray()

    /** `forgetContactSend`: the sending history forgets the entry. */
    private fun forget(room: String, hist: String, key: String) {
        outbox.deliveryAct(JSONObject().put("op", "cForget").put("room", room).put("kind", hist).put("key", key))
    }

    /** `noteSendingReached`: the record of [sending] learns that [target] has [receipt]. */
    private fun reached(sending: String, target: String, receipt: String) {
        outbox.ledgerAct(JSONObject().put("op", "reached").put("id", sending).put("target", target).put("receipt", receipt).put("now", now()))
    }

    /** `ownShareableName()`: the own name as it may be shared (card 0 `names` `ownShareable`), "" when none. */
    private fun ownName(): String = runCatching { NameFacts(core).names("ownShareable", JSONObject(), "") as? String }.getOrNull().orEmpty()

    private fun now(): Long = System.currentTimeMillis()

    private companion object {
        const val TAG = "CalendarOutbox"
        const val ROW_INVITE = "calendar"
        const val ROW_REVOKE = "calendar-revoke"
        const val ROW_RSVP = "calendar-rsvp"
        const val ROW_PROPOSAL = "calendar-proposal"
        const val ROW_PROPOSAL_ANSWER = "calendar-proposal-response"
        const val WAY_INVITE = "sendCalendarInvite"
        const val WAY_CANCEL = "sendCalendarInviteCancel"
        const val WAY_RSVP = "sendCalendarRsvp"
        const val WAY_PROPOSAL = "sendCalendarProposal"
        const val WAY_PROPOSAL_ANSWER = "sendCalendarProposalResponse"
        const val FAMILY = "calendar"
        /** The sending history's kind (`recordContactSend(room, 'calendar_invite', id)`). */
        const val HIST = "calendar_invite"
    }
}
