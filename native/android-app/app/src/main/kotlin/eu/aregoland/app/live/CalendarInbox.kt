package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.account.HeldCalendarInvites
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.actDay
import eu.aregoland.app.day.askDay
import eu.aregoland.app.day.member
import eu.aregoland.app.day.sameAccountAnswer
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * A handler of the live line's packet table (card 0 `packetrx`, 4931aa) on
 * native: it files the packet the core named it for and answers the verdict
 * the receipt hangs on (1844) — `yes`, `never` or `not-yet` — or null when
 * this handler is not its, so the next one is asked.
 */
interface PacketTaker {
    fun take(handler: String, room: String, peer: String?, packet: JSONObject): String?
}

/**
 * The calendar packets in (4477nw; card 0 App Module.md 0.135, card 5) —
 * the web's `onCalendarRsvp` (`use-p2p-handlers.ts`, `applyReceivedRsvp`).
 *
 * An answer to my appointment is bound to the line, not to the id it claims:
 * the responder must be the line's person (card 0 `delivery` `sameAccount`
 * over card 4's proven index), and card 5 `events` `rsvp` finds the
 * appointment and names its invitees, of which the line must prove one.
 * Every „no" is `not-yet` — the device list can still arrive, a missing
 * appointment cannot be told from one not yet here — so the answer stays
 * queued with its sender. A resent answer already recorded is filed and not
 * written again.
 *
 * A cancellation (4477ov, the web's `handleCalendarInviteCancel`) counts only
 * from the stored organizer's person: card 5 `invitations` `cancelWay` names
 * the way, `cancel` marks the invitation withdrawn (the 817h banner state) —
 * a blocked one (privacy shield) goes, with its deletion note against a late
 * invitation. With no invitation here it may still wait: in the consent queue
 * (card 4 `consent` `withdraw`) or on a child for the guardian's yes
 * ([HeldCalendarInvites]); neither → `not-yet`.
 *
 * The invitation itself follows (4477ow); until then its packet keeps the
 * „no handler" receipt.
 */
class CalendarInbox(private val core: AppCore, private val held: HeldCalendarInvites) : PacketTaker {

    override fun take(handler: String, room: String, peer: String?, packet: JSONObject): String? = when (handler) {
        "calendarRsvpCb" -> rsvp(room, peer, packet)
        "calendarInviteCancelCb" -> cancel(room, peer, packet)
        else -> null
    }

    private fun rsvp(room: String, peer: String?, p: JSONObject): String {
        val responder = p.opt("responderDeviceId") as? String ?: ""
        val proven = provenOn(peer)
        if (!proven(responder)) return notYet(room, "rsvp: responder not proven on this line")
        val args = JSONObject().put("eventId", p.opt("eventId") ?: JSONObject.NULL).put("status", p.opt("status") ?: JSONObject.NULL)
        var done = core.actDay("events", "rsvp", args)
        val need = (done as? JSONObject)?.optJSONArray("need")
        if (need != null) {
            val ans = JSONArray()
            for (i in 0 until need.length()) ans.put((need.opt(i) as? String)?.let(proven) ?: false)
            done = core.actDay("events", "rsvp", JSONObject(args.toString()).put("proven", ans))
        }
        return when (done) {
            "noEvent" -> notYet(room, "rsvp: no such appointment here")
            "noInvitee" -> notYet(room, "rsvp: responder is no proven invitee")
            else -> {
                Log.i(TAG, "${room.takeLast(8)} rsvp filed (${if (done == "same") "already recorded" else "written"})")
                "yes"
            }
        }
    }

    private fun cancel(room: String, peer: String?, p: JSONObject): String {
        val eventId = p.opt("eventId") as? String ?: ""
        val proven = provenOn(peer)
        val args = JSONObject().put("eventId", eventId)
        (p.opt("origin") as? String)?.let { args.put("origin", it) }
        (p.opt("deletedAt") as? String)?.let { args.put("deletedAt", it).put("parsed", held.dateMs(it)) }
        var way = core.askDay("invitations", "cancelWay", args) as? JSONObject
        val need = way?.optJSONArray("need")
        if (need != null) {
            val ans = JSONArray()
            for (i in 0 until need.length()) ans.put((need.optJSONObject(i)?.member("t") as? String)?.let(proven) ?: false)
            way = core.askDay("invitations", "cancelWay", args.put("ans", ans)) as? JSONObject
        }
        val to = way ?: JSONObject()
        val done = when (to.optString("do")) {
            "held" -> if (withdrawShare(eventId, peer, proven) || held.withdraw(eventId, proven)) "withdrawn while waiting" else null
            "cancel" -> {
                val a = JSONObject().put("eventId", eventId).put("origin", to.opt("origin")).put("at", to.opt("at"))
                when (val r = core.actDay("invitations", "cancel", a)) {
                    "none" -> null
                    "removed" -> { noteRemoved(eventId); "removed" }
                    else -> if (r == "same") "already withdrawn" else "marked withdrawn"
                }
            }
            else -> null
        } ?: return notYet(room, "cancel: no invitation of this sender here")
        Log.i(TAG, "${room.takeLast(8)} cancel filed ($done)")
        return "yes"
    }

    /** `withdrawHeldShare("calendar", …)`: an invitation still waiting for „Annehmen" goes, without a decline note. */
    private fun withdrawShare(eventId: String, peer: String?, proven: (String) -> Boolean): Boolean {
        val answers = JSONObject()
        repeat(3) {
            val r = action(CARD_PEOPLE, "consent", JSONObject().put("op", "withdraw").put("kind", "calendar").put("objectId", eventId)
                .put("peer", peer ?: JSONObject.NULL).put("answers", answers.toString())) as? JSONObject ?: return false
            if (!r.has("need")) return r.optBoolean("done")
            answers.put("proven", proven(r.opt("from") as? String ?: ""))
        }
        return false
    }

    /** `broadcastInvitationRemove`: the deletion note (card 2 `sync` `remove`) that holds off a late invitation. */
    private fun noteRemoved(eventId: String) {
        val origin = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "deviceName")).orNull() as? String ?: ""
        action(CARD_ACCOUNT, "sync", JSONObject().put("op", "remove").put("pot", POT_INVITATION).put("ids", JSONArray().put(eventId))
            .put("many", false).put("origin", origin).put("at", System.currentTimeMillis()).put("hidden", JSONArray().put(false)))
    }

    private fun action(card: UByte, part: String, a: JSONObject): Any? =
        JSONTokener(core.act(card, JSONObject().put(part, a).toString())).nextValue().orNull()

    /** `isSenderAccountProven(id, peer)`: whether an id is the person on the other end of this line. */
    private fun provenOn(peer: String?): (String) -> Boolean {
        val same = core.sameAccountAnswer()
        return { id -> !peer.isNullOrEmpty() && id.isNotEmpty() && same(JSONObject().put("k", "same").put("t", JSONArray().put(id).put(peer))) }
    }

    private fun notYet(room: String, why: String): String {
        Log.i(TAG, "${room.takeLast(8)} $why, receipt withheld")
        return "not-yet"
    }

    private companion object {
        const val TAG = "CalendarInbox"

        /** The sync pot of received invitations (`calendar-sync.ts`). */
        const val POT_INVITATION = "cal_invitation"
    }
}
