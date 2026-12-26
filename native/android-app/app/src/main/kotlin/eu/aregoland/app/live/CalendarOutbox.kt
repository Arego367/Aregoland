package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.CalendarSend
import eu.aregoland.app.day.ChildProposals
import eu.aregoland.app.day.Sending
import eu.aregoland.app.day.askDay
import eu.aregoland.app.day.invAsk
import eu.aregoland.app.day.member
import eu.aregoland.app.day.onWire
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
    private val pot = QueuePot(core, outbox, FAMILY, "invitations")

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
            (core.invAsk("message", JSONObject().put("ev", ev).put("to", to).put("me", me).put("name", shared)) as? JSONObject)?.onWire()
        }
        val receipts = pot.Receipts(ROW_INVITE)
        fun withAck(m: JSONObject, room: String, ack: String?): JSONObject = JSONObject(m.toString()).put("_ob", receipts.of(room, ack))
        outbox.deliver(object : DoorPacket {
            override val kind = ROW_INVITE
            override val anchors = ids
            override val notes = true
            override val revoke = false
            override fun park(room: String, ack: String?): Boolean {
                val m = message(room) ?: return false
                val item = JSONObject().put("kind", "invite").put("eventId", eventId).put("invite", withAck(m, room, ack))
                item.put("ackId", receipts.of(room, ack))
                return park(room, item)
            }
            override fun send(room: String, ack: String?): Boolean {
                val m = message(room) ?: return false
                return receipts.send(room, WAY_INVITE, withAck(m, room, ack))
            }
            override fun note(room: String, phase: String) {
                // The sending history (`recordContactSend` / `markPacketSent`): the delta answer finds it there.
                pot.note(room, HIST, eventId, phase)
            }
        })
    }

    override fun cancel(eventId: String, ids: List<String>, origin: String, sender: String, deletedAt: String) {
        val me = self.me() ?: return
        if (eventId.isEmpty() || ids.isEmpty() || sender != me) return
        // 817h: origin and the organizer, so the receiver shows „Behalten/Löschen" bound to the account.
        val cancel = JSONObject().put("_t", "calendar_invite_cancel").put("eventId", eventId).put("senderDeviceId", sender)
            .put("origin", origin).put("deletedAt", deletedAt)
        val receipts = pot.Receipts(ROW_REVOKE)
        fun withAck(room: String, ack: String?): JSONObject = JSONObject(cancel.toString()).put("_ob", receipts.of(room, ack))
        outbox.deliver(object : DoorPacket {
            override val kind = ROW_REVOKE
            override val anchors = ids
            override val notes = false
            override val revoke = false
            override fun park(room: String, ack: String?): Boolean {
                val item = JSONObject().put("kind", "invite_cancel").put("eventId", eventId).put("cancel", withAck(room, ack))
                item.put("ackId", receipts.of(room, ack))
                return park(room, item)
            }
            override fun send(room: String, ack: String?): Boolean = receipts.send(room, WAY_CANCEL, withAck(room, ack))
        })
    }

    /** `onSendRsvp` (1740): the answer with its receipt id, cleared only when the organizer filed it. */
    override fun rsvp(eventId: String, organizer: String, status: String) {
        val me = self.me() ?: return
        if (eventId.isEmpty() || organizer.isEmpty() || organizer == me) return
        val name = ownName().takeIf { it.isNotEmpty() && self.nameMayReach(listOf(organizer)) } ?: ""
        val rsvp = JSONObject().put("_t", "calendar_rsvp").put("eventId", eventId).put("responderDeviceId", me)
            .put("responderName", name).put("status", status)
        val receipts = pot.Receipts(ROW_RSVP)
        fun withAck(room: String, ack: String?): JSONObject = JSONObject(rsvp.toString()).put("_ob", receipts.of(room, ack))
        outbox.deliver(object : DoorPacket {
            override val kind = ROW_RSVP
            override val anchors = listOf(organizer)
            override val notes = false
            override val revoke = false
            override fun park(room: String, ack: String?): Boolean {
                val item = JSONObject().put("kind", "rsvp").put("eventId", eventId).put("rsvp", withAck(room, ack))
                item.put("ackId", receipts.of(room, ack))
                return park(room, item)
            }
            override fun send(room: String, ack: String?): Boolean = receipts.send(room, WAY_RSVP, withAck(room, ack))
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
        val receipts = pot.Receipts(ROW_PROPOSAL)
        fun withAck(room: String, ack: String?): JSONObject = JSONObject(wish.toString()).put("_ob", receipts.of(room, ack))
        outbox.deliver(object : DoorPacket {
            override val kind = ROW_PROPOSAL
            override val anchors = listOf(guardian)
            override val notes = false
            override val revoke = false
            override fun park(room: String, ack: String?): Boolean {
                val item = JSONObject().put("kind", "proposal").put("proposalId", id).put("proposal", withAck(room, ack))
                item.put("ackId", receipts.of(room, ack))
                return park(room, item)
            }
            override fun send(room: String, ack: String?): Boolean = receipts.send(room, WAY_PROPOSAL, withAck(room, ack))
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
        val receipts = pot.Receipts(ROW_PROPOSAL_ANSWER)
        fun withAck(room: String, ack: String?): JSONObject = JSONObject(answer.toString()).put("_ob", receipts.of(room, ack))
        outbox.deliver(object : DoorPacket {
            override val kind = ROW_PROPOSAL_ANSWER
            override val anchors = listOf(child)
            override val notes = false
            override val revoke = false
            override fun park(room: String, ack: String?): Boolean {
                val item = JSONObject().put("kind", "proposal_response").put("proposalId", proposalId).put("response", withAck(room, ack))
                item.put("ackId", receipts.of(room, ack))
                return park(room, item)
            }
            override fun send(room: String, ack: String?): Boolean = receipts.send(room, WAY_PROPOSAL_ANSWER, withAck(room, ack))
        })
    }

    /**
     * `onSendEventAlt` (1080b, 1975): a counter-proposal or a decline over a
     * clash, parked before the send and cleared by the receipt — this side
     * keeps nothing of it. My name goes only where it may.
     */
    override fun alternative(alternative: JSONObject, target: String) {
        val me = self.me() ?: return
        val id = alternative.optString("proposalId")
        if (target.isEmpty() || target == me || id.isEmpty() || alternative.optString("eventId").isEmpty()) return
        val name = ownName().takeIf { it.isNotEmpty() && self.nameMayReach(listOf(target)) } ?: ""
        val msg = JSONObject().put("_t", "event_alternative_proposal").put("fromDeviceId", me).put("fromName", name)
        for (k in ALTERNATIVE_FIELDS) alternative.member(k)?.let { msg.put(k, it) }
        val receipts = pot.Receipts(ROW_COUNTER)
        fun withAck(room: String, ack: String?): JSONObject = JSONObject(msg.toString()).put("_ob", receipts.of(room, ack))
        outbox.deliver(object : DoorPacket {
            override val kind = ROW_COUNTER
            override val anchors = listOf(target)
            override val notes = false
            override val revoke = false
            override fun park(room: String, ack: String?): Boolean {
                val item = JSONObject().put("kind", "event_alternative_proposal").put("proposalId", id).put("message", withAck(room, ack))
                item.put("ackId", receipts.of(room, ack))
                return park(room, item)
            }
            override fun send(room: String, ack: String?): Boolean = receipts.send(room, WAY_COUNTER, withAck(room, ack))
        })
    }

    /** `addCalendarPending`: parked for [room]'s target as card 5 plans it ([QueuePot.park]). */
    private fun park(room: String, item: JSONObject): Boolean = outbox.targetOfRoom(room)?.let { pot.park(it, item) } ?: false

    // ── the resend (4477oi) ────────────────────────────────────────────────

    /** `registerAskSource("calendar")`: the waiting entries that carry a receipt id. */
    override fun askCandidates(room: String, target: String): List<Pair<String?, String>> = pot.askCandidates(target)

    /** `flushCalendarPendingQueueOnce`: card 5 says per order what to do; FIFO — the first one that does not go stops the room. */
    override fun flush(room: String) {
        if (!outbox.lineOpen(room)) return
        val target = outbox.targetOfRoom(room) ?: return
        pot.stampDeadlines(target)
        val acks = outbox.planAck(room)
        val list = pot.orders(target)
        var sent = 0
        for (i in 0 until list.length()) {
            val order = list.optJSONObject(i) ?: continue
            val item = core.askDay("invitations", "item", JSONObject().put("order", order)) as? JSONObject ?: continue
            val step = core.askDay("invitations", "step", JSONObject().put("item", item).put("acks", acks)) as? JSONObject ?: break
            when (step.optString("do")) {
                // 3300g: an appointment request an older version parked goes without a send.
                "former" -> {
                    pot.remove(target, JSONArray().put(order.optString("receipt")))
                    continue
                }
                "ended" -> {
                    (step.opt("hist").orNull() as? String)?.let { pot.forget(room, it, step.optString("key")) }
                    continue
                }
                "send" -> Unit
                else -> break
            }
            if (!pot.turn(room, order, acks)) continue
            val way = when (step.optString("way")) {
                "invite" -> WAY_INVITE
                "cancel" -> WAY_CANCEL
                "rsvp" -> WAY_RSVP
                "proposal" -> WAY_PROPOSAL
                "response" -> WAY_PROPOSAL_ANSWER
                "alternative" -> WAY_COUNTER
                else -> break
            }
            val row = step.optString("row")
            val key = step.optString("key")
            val receipt = step.opt("receipt").orNull() as? String
            val ok = pot.resend(room, row, receipt, (item.opt("attempts") as? Number)?.toInt() ?: 0, "queue") {
                step.opt("msg").toString().let { outbox.sendOrHand(room, way, it, it) }
            } ?: continue
            if (!ok) break
            sent++
            val end = pot.sent(target, item, item.optString("kind"), key, acks)
            (end?.opt("hist").orNull() as? String)?.let { pot.forget(room, it, key) }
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
        val list = pot.orders(target)
        if (list.length() == 0) return
        val weg = core.askDay("invitations", "byAck", JSONObject().put("orders", list).put("ackIds", JSONArray(ids))) as? JSONObject ?: return
        val receipts = weg.optJSONArray("receipts") ?: return
        if (receipts.length() == 0) return
        weg.optJSONArray("forget")?.let { f ->
            for (i in 0 until f.length()) f.optJSONArray(i)?.let { pot.forget(room, it.optString(0), it.optString(1)) }
        }
        val gone = pot.remove(target, receipts)
        for (i in 0 until gone.length()) {
            val o = gone.optJSONObject(i) ?: continue
            val r = o.optString("receipt")
            val entry = o.optJSONObject("order") ?: continue
            (core.askDay("invitations", "sending", JSONObject().put("item", entry)).orNull() as? String)?.let { pot.reached(it, target, r) }
            // 2076: any version of the invitation reaching this target means the first one arrived.
            if (entry.optString("kind") == "invite") {
                val first = "invite-first:${entry.optString("eventId")}"
                val record = pot.record(first)
                val fr = core.askDay("invitations", "firstReached", JSONObject().put("record", record ?: JSONObject.NULL).put("target", target)).orNull() as? String
                if (fr != null) pot.reached(first, target, fr)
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
        if (pot.recentlySent(room, HIST, key)) return "sent"
        val name = ownName().takeIf { it.isNotEmpty() && self.nameMayReach(listOf(peer)) } ?: ""
        val m = (core.invAsk("message", JSONObject().put("ev", event).put("to", peer).put("me", me).put("name", name)) as? JSONObject)?.onWire() ?: return "failed"
        val ok = pot.resend(room, ROW_INVITE, null, null, "delta") { outbox.sendOn(room, WAY_INVITE, m.toString()) } ?: return "sent"
        if (ok) pot.mark(room, HIST, key)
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

    /** `ownShareableName()`: the own name as it may be shared (card 0 `names` `ownShareable`), "" when none. */
    private fun ownName(): String = runCatching { NameFacts(core).names("ownShareable", JSONObject(), "") as? String }.getOrNull().orEmpty()

    private companion object {
        const val TAG = "CalendarOutbox"
        const val ROW_INVITE = "calendar"
        const val ROW_REVOKE = "calendar-revoke"
        const val ROW_RSVP = "calendar-rsvp"
        const val ROW_PROPOSAL = "calendar-proposal"
        const val ROW_PROPOSAL_ANSWER = "calendar-proposal-response"
        const val ROW_COUNTER = "calendar-counter"
        const val WAY_INVITE = "sendCalendarInvite"
        const val WAY_CANCEL = "sendCalendarInviteCancel"
        const val WAY_RSVP = "sendCalendarRsvp"
        const val WAY_PROPOSAL = "sendCalendarProposal"
        const val WAY_PROPOSAL_ANSWER = "sendCalendarProposalResponse"
        const val WAY_COUNTER = "sendEventAlternativeProposal"
        val ALTERNATIVE_FIELDS = listOf("eventId", "proposalId", "kind", "counterDate", "counterStartTime", "counterDurationMinutes", "occurrenceDate", "note")
        const val FAMILY = "calendar"
        /** The sending history's kind (`recordContactSend(room, 'calendar_invite', id)`). */
        const val HIST = "calendar_invite"
    }
}
