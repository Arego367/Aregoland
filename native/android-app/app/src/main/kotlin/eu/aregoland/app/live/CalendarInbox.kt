package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.account.GuardianFacts
import eu.aregoland.app.account.HeldCalendarInvites
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.CalendarSend
import eu.aregoland.app.day.ChildProposals
import eu.aregoland.app.day.POT_INVITATION
import eu.aregoland.app.day.actDay
import eu.aregoland.app.day.addInvitation
import eu.aregoland.app.day.answerInvitation
import eu.aregoland.app.day.askDay
import eu.aregoland.app.day.foreign
import eu.aregoland.app.day.member
import eu.aregoland.app.day.sameAccountAnswer
import eu.aregoland.app.day.undefMark
import eu.aregoland.app.people.ShareGate
import eu.aregoland.app.people.ShareNotices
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
 * An invitation (4477ow, the web's `onCalendarInvite`) is read by card 5
 * `wire` `invite` (a broken one is `never`), and its organizer — the stored
 * one, else the first who sent it, else the named one — must be the line's
 * person. Then the consent gate ([ShareGate], card 5 `invitations` `gate`):
 * `held` waits for „Annehmen", `dropped` goes to the guardians of a child
 * under 12 ([HeldCalendarInvites.hold]) or is `never`, `apply` files it
 * (`invitations` `add`, held off by a deletion note). A viewer's entry and a
 * piece of a series I answered need no second answer; a guardian's invitation
 * is accepted at once and he is told ([CalendarSend.rsvp]).
 *
 * What starts to wait and what is new in the calendar is announced by
 * [ShareNotices]; a waiting one is answered in the dialog „Mit dir geteilt"
 * (`people/ShareConsent.kt`, 4477pi).
 *
 * A child's proposal and the guardian's answer to it (4477ny) are filed by
 * [ChildProposals], each only from the person it names, proven on the line.
 *
 * Not here yet: the group an invitation was made in (native has no groups).
 */
class CalendarInbox(
    private val core: AppCore,
    private val held: HeldCalendarInvites,
    private val send: CalendarSend,
    private val notices: ShareNotices,
    private val me: () -> String?,
) : PacketTaker {
    private val shares = ShareGate(core, me, notices::waiting)
    private val guardians = GuardianFacts(core)
    private val proposals = ChildProposals(core)

    override fun take(handler: String, room: String, peer: String?, packet: JSONObject): String? = when (handler) {
        "calendarInviteCb" -> invite(room, peer, packet)
        "calendarRsvpCb" -> rsvp(room, peer, packet)
        "calendarInviteCancelCb" -> cancel(room, peer, packet)
        "calendarProposalCb" -> proposal(room, peer, packet)
        "calendarProposalResponseCb" -> proposalAnswer(room, peer, packet)
        else -> null
    }

    private fun invite(room: String, peer: String?, p: JSONObject): String {
        val inv = core.askDay("wire", "invite", JSONObject().put("raw", foreign(p, 3))) as? JSONObject
            ?: return never(room, "invite: malformed")
        val eventId = inv.optString("eventId")
        val organizer = inv.optString("organizerDeviceId")
        val proven = provenOn(peer)
        // 2944c: the organizer is proven on the line; a stored or waiting invitation keeps the one it has.
        val existing = core.askDay("invitations", "get", JSONObject().put("eventId", eventId)) as? JSONObject
        val stored = existing?.member("organizerDeviceId") as? String
        val owner = stored ?: shares.sender("calendar", eventId) ?: organizer
        if (!proven(organizer) || !proven(owner)) return notYet(room, "invite: organizer not proven on this line")
        val record = record(inv, stored ?: organizer)

        val facts = JSONObject()
        var guardianAsked = false
        for (round in 0 until 4) {
            val q = JSONObject().put("invite", inv).put("peerId", peer).put("facts", facts)
            existing?.let { q.put("existing", it) }
            val s = core.askDay("invitations", "gate", q) as? JSONObject ?: throw IllegalStateException("invite gate: no answer")
            val done = s.optJSONObject("done")
            if (done != null) {
                guardianAsked = done.optBoolean("toGuardian")
                break
            }
            when (s.optString("ask")) {
                "series" -> facts.put("series", series(s.member("splitFrom") as? String, peer, proven) ?: undefMark())
                "share" -> facts.put("gate", shares.gate(s.getJSONObject("share"), JSONObject().put("invite", record), existing != null, proven))
                else -> facts.put("guardian", shares.toGuardian("calendar", eventId))
            }
        }
        val gate = facts.optString("gate")
        if (guardianAsked && held.hold(heldFacts(inv, record), inv.optString("organizerName"), JSONObject().put("invite", record))) {
            Log.i(TAG, "${room.takeLast(8)} invite filed (waits for the guardian)")
            return "yes"
        }
        when (gate) {
            "apply" -> Unit
            "held" -> {
                Log.i(TAG, "${room.takeLast(8)} invite filed (waits for my yes)")
                return "yes"
            }
            else -> return never(room, "invite: declined before or not taken from this sender")
        }

        val added = core.addInvitation(record) ?: return never(room, "invite: deleted here before")
        // 873g: only one that is new here, and nothing of a shielded one.
        if (existing == null && inv.member("blocked") != true) notices.filed(organizer)
        if (added.member("myStatus") == "pending") {
            val answered = (facts.opt("series") as? JSONObject)?.member("myStatus") as? String
            when {
                inv.member("viewer") == true -> store(eventId, "accepted")
                guardians.guardianOnLine(proven) -> core.answerInvitation(send, eventId, "accepted")
                // 3195f: the organizer took my answer along when he split the piece off.
                answered != null && answered != "pending" -> store(eventId, answered)
            }
        }
        Log.i(TAG, "${room.takeLast(8)} invite filed (applied)")
        return "yes"
    }

    /**
     * `onCalendarProposal`: a proposal counts only from a child of mine,
     * proven on the line (2944c #4); its link can still arrive (`not-yet`).
     */
    private fun proposal(room: String, peer: String?, p: JSONObject): String {
        val read = core.askDay("wire", "proposal", JSONObject().put("raw", foreign(p, 3))) as? JSONObject
            ?: return never(room, "proposal: malformed")
        val child = read.optString("childDeviceId")
        val mine = core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "isMine").put("id", child)) == true
        if (!mine || !provenOn(peer)(child)) return notYet(room, "proposal: sender is no proven child of mine")
        val me = me() ?: return notYet(room, "proposal: no identity")
        proposals.file(read, me)
        Log.i(TAG, "${room.takeLast(8)} proposal filed")
        return "yes"
    }

    /** `onCalendarProposalResponse`: my guardian's answer, bound to the guardian I asked ([ChildProposals.applied]). */
    private fun proposalAnswer(room: String, peer: String?, p: JSONObject): String {
        val read = core.askDay("wire", "proposalResponse", JSONObject().put("raw", foreign(p, 3))) as? JSONObject
            ?: return never(room, "proposal answer: malformed")
        return when (val done = proposals.applied(read, peer, provenOn(peer))) {
            "yes" -> done.also { Log.i(TAG, "${room.takeLast(8)} proposal answer filed") }
            "never" -> never(room, "proposal answer: no such proposal here")
            else -> notYet(room, "proposal answer: not from the guardian asked")
        }
    }

    /** The invitation as it is stored: the packet's checked fields, nothing of a shielded one but its time. */
    private fun record(inv: JSONObject, organizer: String): JSONObject {
        val blocked = inv.member("blocked") == true
        val out = JSONObject()
        for (k in KEPT) inv.member(k)?.let { out.put(k, it) }
        if (!blocked) for (k in listOf("note", "address")) inv.member(k)?.let { out.put(k, it) }
        return out.put("title", if (blocked) "" else inv.optString("title")).put("organizerDeviceId", organizer)
    }

    /** What a guardian is shown of it (`CalendarInviteFacts`). */
    private fun heldFacts(inv: JSONObject, record: JSONObject): JSONObject {
        val out = JSONObject()
        for (k in listOf("eventId", "title", "date", "startTime", "duration", "customDurationMinutes", "endDate", "address")) inv.member(k)?.let { out.put(k, it) }
        return out.put("organizerDeviceId", record.getString("organizerDeviceId"))
    }

    /** `seriesInvitationOf`: the series I took up that this piece was split from, of the line's person. */
    private fun series(splitFrom: String?, peer: String?, proven: (String) -> Boolean): JSONObject? {
        if (splitFrom == null || peer == null) return null
        return provenAsk("series", JSONObject().put("splitFrom", splitFrom).put("peerId", peer), proven)
    }

    /** `updateRsvp`: my answer, stored here only. */
    private fun store(eventId: String, status: String) {
        core.actDay("invitations", "rsvp", JSONObject().put("eventId", eventId).put("status", status))
    }

    /** One question of part `invitations`, asked again with whether the ids it names are the line's person. */
    private fun provenAsk(q: String, args: JSONObject, proven: (String) -> Boolean): JSONObject? {
        val first = core.askDay("invitations", q, args) as? JSONObject
        val need = first?.optJSONArray("need") ?: return first
        val ans = JSONArray()
        for (i in 0 until need.length()) ans.put((need.optJSONObject(i)?.member("t") as? String)?.let(proven) ?: false)
        return core.askDay("invitations", q, args.put("ans", ans)) as? JSONObject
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
        val to = provenAsk("cancelWay", args, proven) ?: JSONObject()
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

    private fun never(room: String, why: String): String {
        Log.i(TAG, "${room.takeLast(8)} $why, never filed")
        return "never"
    }

    private companion object {
        /** The packet's fields a stored invitation keeps as they came. */
        val KEPT = listOf(
            "eventId", "date", "startTime", "duration", "organizerName", "blocked", "viewer", "rrule", "exdates", "skipDays",
            "endDate", "spanMode", "customDurationMinutes", "splitFrom",
        )
        const val TAG = "CalendarInbox"
    }
}
