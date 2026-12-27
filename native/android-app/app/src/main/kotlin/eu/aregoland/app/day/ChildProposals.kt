package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * A child's appointment proposals (card 5 5.30, 4477nx/ny) — the web's
 * `calendar-proposals.ts` with `respondToProposal` (`CalendarScreen.tsx`)
 * and `applyReceivedProposalResponse` (`calendar-events-store.ts`). The two
 * stores are card 2's (`childCalendar`): what this child sent with its
 * answer, and what the children of this guardian sent. What an answer files
 * on the child's device is card 5's (`alt` `proposalAnswer`). Blocking (core
 * store): off the main thread.
 */
internal class ChildProposals(private val core: AppCore) {

    /** The appointment id of a yes not through yet, by proposal. */
    private val tried = java.util.concurrent.ConcurrentHashMap<String, String>()

    /** `loadOutbox`: what this child sent, the oldest first. */
    fun sent(): JSONArray = list("outbox")

    /** `loadInbox`, the ones not answered yet. */
    fun open(): List<JSONObject> = list("inbox").let { l -> (0 until l.length()).mapNotNull { l.optJSONObject(it) } }.filter { it.member("resolved") != true }

    /** `addOutboxEntry`: pending until a guardian answers. */
    fun addSent(proposal: JSONObject) = act(JSONObject().put("op", "addOutbox").put("proposal", proposal.toString()))

    /** `addInboxEntry`: a proposal that came in, as card 5 `wire` `proposal` read it; the same one again replaces the first. */
    fun file(read: JSONObject, me: String) {
        val entry = JSONObject()
        for (k in PROPOSAL_FIELDS) read.member(k)?.let { entry.put(k, it) }
        val now = isoNow()
        entry.put("parentDeviceId", me).put("createdAt", now)
        act(JSONObject().put("op", "addInbox").put("proposal", entry.toString()).put("at", now))
    }

    /**
     * `respondToProposal`: a yes becomes my appointment with the child as
     * accepted — no invitation goes out for it, the answer names it (2944c
     * #6) —, the proposal leaves the list, then the answer goes to the child:
     * what the store refuses is thrown and nothing was sent (4477agc). False
     * when it is no longer there (answered already).
     */
    fun answer(id: String, approved: Boolean, note: String?, send: CalendarSend?): Boolean {
        val p = open().firstOrNull { it.optString("proposalId") == id } ?: return false
        val child = p.optString("childDeviceId")
        var eventId: String? = null
        if (approved) {
            // One id over the tries: a second press after half a refusal makes no second appointment.
            val ev = JSONObject().put("id", tried.getOrPut(id, ::newId)).put("reminder", "none").put("reminders", JSONArray()).put("color", "pink")
            for (k in EVENT_FIELDS) p.member(k)?.let { ev.put(k, it) }
            ev.put("invitees", JSONArray().put(JSONObject().put("deviceId", child).put("displayName", p.member("childName") as? String ?: "").put("status", "accepted")))
            keep(ev)
            eventId = ev.getString("id")
        }
        act(JSONObject().put("op", "removeInbox").put("id", id))
        tried.remove(id)
        runCatching { send?.proposalAnswer(id, child, approved, note.takeUnless { approved }, eventId) }
        return true
    }

    /**
     * `applyReceivedProposalResponse`: what a guardian's answer [res] files
     * here; [proven] says whether an id is the person on this line ([peer]).
     * The verdict of the receipt: `yes`, `never` (no such proposal here) or
     * `not-yet` (not from the guardian asked).
     */
    fun applied(res: JSONObject, peer: String?, proven: (String) -> Boolean): String {
        val args = JSONObject().put("outbox", sent()).put("res", res).put("peer", peer ?: JSONObject.NULL)
        var plan = core.askDay("alt", "proposalAnswer", args) as? JSONObject ?: return "not-yet"
        plan.optJSONArray("need")?.let { need ->
            args.put("proven", (need.opt(0) as? String)?.let(proven) ?: false)
            plan = core.askDay("alt", "proposalAnswer", args) as? JSONObject ?: return "not-yet"
        }
        when (plan.optString("verdict")) {
            "filed" -> Unit
            "never" -> return "never"
            else -> return "not-yet"
        }
        val id = res.optString("proposalId")
        if (plan.member("status") == "declined") {
            status(id, "declined", res.member("declineNote") as? String)
            return "yes"
        }
        (plan.member("invitation") as? JSONObject)?.let { inv ->
            core.addInvitation(inv)
            core.actDay("invitations", "rsvp", JSONObject().put("eventId", inv.optString("eventId")).put("status", "accepted"))
        }
        // A guardian from before 2944 names no appointment: an own copy.
        (plan.member("copy") as? JSONObject)?.let { keep(it.put("id", newId())) }
        if (plan.member("status") == "approved") status(id, "approved", null)
        return "yes"
    }

    /** An own appointment stored as planned (card 5 `events` `upsertPlan`: organizer, stamp), without telling anybody. */
    private fun keep(ev: JSONObject) {
        val args = JSONObject().put("ev", ev).put("me", core.myDeviceId() ?: undefMark()).put("newId", newId())
        val plan = core.askDay("events", "upsertPlan", args) as? JSONObject ?: throw IllegalStateException("upsertPlan: no answer")
        core.actDay("events", "save", JSONObject().put("events", plan.opt("next")))
    }

    private fun status(id: String, status: String, note: String?) {
        val a = JSONObject().put("op", "setStatus").put("id", id).put("status", status).put("at", isoNow())
        if (note != null) a.put("note", note)
        act(a)
    }

    private fun list(q: String): JSONArray =
        (core.ask(CARD_ACCOUNT, "childCalendar", JSONObject().put("q", q)) as? String)?.let(::JSONArray) ?: JSONArray()

    private fun act(a: JSONObject) {
        core.act(CARD_ACCOUNT, JSONObject().put("childCalendar", a).toString())
    }

    private fun newId(): String = java.util.UUID.randomUUID().toString()

    companion object {
        /** What of a proposal travels and is kept (`onSendProposal`); an absent one is left out. */
        val PROPOSAL_FIELDS = listOf("proposalId", "childDeviceId", "childName", "title", "date", "startTime", "duration", "customDurationMinutes", "note")
        private val EVENT_FIELDS = listOf("title", "date", "startTime", "duration", "customDurationMinutes", "note")
    }
}
