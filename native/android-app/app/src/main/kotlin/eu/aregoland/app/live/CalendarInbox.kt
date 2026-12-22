package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.day.actDay
import eu.aregoland.app.day.sameAccountAnswer
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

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
 * The cancellation (4477ov) and the invitation (4477ow) follow in their
 * own steps; until then their packets keep the old „no handler" receipt.
 */
class CalendarInbox(private val core: AppCore) : PacketTaker {

    override fun take(handler: String, room: String, peer: String?, packet: JSONObject): String? = when (handler) {
        "calendarRsvpCb" -> rsvp(room, peer, packet)
        else -> null
    }

    private fun rsvp(room: String, peer: String?, p: JSONObject): String {
        val responder = p.opt("responderDeviceId") as? String ?: ""
        val same = core.sameAccountAnswer()
        val proven = { id: String -> peer != null && id.isNotEmpty() && same(JSONObject().put("k", "same").put("t", JSONArray().put(id).put(peer))) }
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

    private fun notYet(room: String, why: String): String {
        Log.i(TAG, "${room.takeLast(8)} $why, receipt withheld")
        return "not-yet"
    }

    private companion object {
        const val TAG = "CalendarInbox"
    }
}
