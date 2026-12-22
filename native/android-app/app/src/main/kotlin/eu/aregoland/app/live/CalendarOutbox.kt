package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.CalendarSend
import eu.aregoland.app.day.askDay
import eu.aregoland.app.day.invAsk
import eu.aregoland.app.day.member
import eu.aregoland.app.people.NameFacts
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * The calendar packets out (4477nv; card 0 App Module.md 0.135, card 5) —
 * the web's `onSendInvite` / `onSendInviteCancel` (`use-calendar-sync-outbox.ts`)
 * over the delivery door ([LineOutbox.deliver]), rows `calendar` and
 * `calendar-revoke`.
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
 * Native speaks as its main identity only (4476): an appointment another
 * device organizes is not sent from here. Not here yet: the resend of what
 * stays parked (4477oi) and the copies to the own devices (4476bq).
 */
class CalendarOutbox(
    private val core: AppCore,
    private val self: LineSelf,
    private val outbox: LineOutbox,
) : CalendarSend {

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

    /** `ownShareableName()`: the own name as it may be shared (card 0 `names` `ownShareable`), "" when none. */
    private fun ownName(): String = runCatching { NameFacts(core).names("ownShareable", JSONObject(), "") as? String }.getOrNull().orEmpty()

    private fun now(): Long = System.currentTimeMillis()

    private companion object {
        const val TAG = "CalendarOutbox"
        const val ROW_INVITE = "calendar"
        const val ROW_REVOKE = "calendar-revoke"
        const val WAY_INVITE = "sendCalendarInvite"
        const val WAY_CANCEL = "sendCalendarInviteCancel"
        const val FAMILY = "calendar"
        /** The sending history's kind (`recordContactSend(room, 'calendar_invite', id)`). */
        const val HIST = "calendar_invite"
    }
}
