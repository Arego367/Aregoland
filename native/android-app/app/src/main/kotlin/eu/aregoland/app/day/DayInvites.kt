package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.personInputs
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/*
 * Card 5 part `invitations`' questions that ask back (4477nv, the web's
 * `invAsk` with `sameAccountAnswer`): a question may answer `{need: [{k:
 * "same", t: [a, b]}, …]}` — whether two device ids are one person — and is
 * asked again with `ans`, one answer per need. Card 0 `delivery`
 * `sameAccount` answers each, with the person ids card 4's proven index
 * (`persons` `picker` over the contacts) gives.
 */

/** What an appointment change has to send, and to whom (card 5 `invitations`). */
interface CalendarSend {
    /** The invitation to [ids] (new and already invited: the current state of [ev]). */
    fun invite(ev: JSONObject, ids: List<String>)

    /** The cancellation to [ids]: `origin` `deleted` (the appointment went) or `removed` (they are no longer invited). */
    fun cancel(eventId: String, ids: List<String>, origin: String, sender: String, deletedAt: String)

    /** My answer to a received invitation (`accepted`, `declined`, `maybe`), to its [organizer]. */
    fun rsvp(eventId: String, organizer: String, status: String)

    /** A child's proposal to the guardian device it names (`parentDeviceId`, 4477nx). */
    fun proposal(proposal: JSONObject)

    /** A guardian's answer to a [child]'s proposal (4477ny): a yes names the appointment [eventId], a no may carry a [note]. */
    fun proposalAnswer(proposalId: String, child: String, approved: Boolean, note: String?, eventId: String?)

    /**
     * A clash over an appointment (5.52, 4477ada), to [target]: [alternative]
     * carries `eventId`, `proposalId`, `kind` — `counter` with the proposed
     * `counterDate`, `counterStartTime`, `counterDurationMinutes`, at a series
     * the `occurrenceDate` it is about, or `decline` — and an optional `note`.
     */
    fun alternative(alternative: JSONObject, target: String)

    /** The state of the invitation of my appointment [ev] (4477jj); null = nothing was sent from here. */
    fun invitationState(ev: JSONObject): Sending?

    /** The state of my answer to the invitation [eventId]; null = none was sent from here. */
    fun answerState(eventId: String): Sending?

    /** Of these declined invitations those whose answer is still on its way or did not arrive. */
    fun declinedOnTheirWay(eventIds: List<String>): Set<String>

    /** Calls [onChange] when a sending's state may have changed; returns what stops it. */
    fun listen(onChange: () -> Unit): () -> Unit
}

/**
 * The state of a sending as a line shows it (0.1.68): [state] is
 * `in-delivery`, `delivered` or `not-delivered`; [change] = the word speaks of
 * a change, not of the first invitation (2076). [endedInvitees] and
 * [endedRemoved] are whom „Erneut senden" goes to — never shown.
 * [nextChangeAt] is when it changes by the clock alone.
 */
data class Sending(
    val state: String,
    val change: Boolean = false,
    val endedInvitees: List<String> = emptyList(),
    val endedRemoved: List<String> = emptyList(),
    val nextChangeAt: Long? = null,
)

/** The sync pot of received invitations (`calendar-sync.ts`). */
internal const val POT_INVITATION = "cal_invitation"

/** `tombstonedAt`: when [id] of [pot] was deleted here (ms), 0 = no deletion note. */
internal fun AppCore.tombstonedAt(pot: String, id: String): Double =
    (ask(CARD_ACCOUNT, "sync", JSONObject().put("q", "tombstonedAt").put("pot", pot).put("id", id)) as? Number)?.toDouble() ?: 0.0

/** `isSenderAccountProven(id, line)`: whether an id is the person on the other end of the line to [line]. */
internal fun AppCore.provenOn(line: String?): (String) -> Boolean {
    val same = sameAccountAnswer()
    return { id -> !line.isNullOrEmpty() && id.isNotEmpty() && same(JSONObject().put("k", "same").put("t", JSONArray().put(id).put(line))) }
}

/** `addInvitation`: a received invitation stored; its record, or null when a deletion note holds it off. */
internal fun AppCore.addInvitation(invite: JSONObject): JSONObject? {
    val tomb = tombstonedAt(POT_INVITATION, invite.optString("eventId"))
    val added = actDay("invitations", "add", JSONObject().put("inv", invite).put("tombstoned", tomb > 0)) as? JSONObject
    return if (added?.optBoolean("saved") == true) added.optJSONObject("record") ?: JSONObject() else null
}

/**
 * `answerInvitation`: the answer stored and handed to [send] in one move
 * (1988). The way is the core's (`invitations` `answerWay`): a viewer's answer
 * stays here (4115r). False when no such invitation is stored.
 */
internal fun AppCore.answerInvitation(send: CalendarSend, eventId: String, status: String): Boolean {
    val way = askDay("invitations", "answerWay", JSONObject().put("eventId", eventId)) as? JSONObject ?: return false
    actDay("invitations", "rsvp", JSONObject().put("eventId", eventId).put("status", status))
    val organizer = way.member("organizer") as? String
    if (way.optBoolean("send") && !organizer.isNullOrEmpty()) send.rsvp(eventId, organizer, status)
    return true
}

/** `removeInvitation`: the received invitation goes, with its deletion note against a late one. */
internal fun AppCore.removeInvitation(eventId: String) {
    actDay("invitations", "remove", JSONObject().put("eventId", eventId))
    noteInvitationRemoved(eventId)
}

/** `broadcastInvitationRemove`: the deletion note (card 2 `sync` `remove`) that holds off a late invitation. */
internal fun AppCore.noteInvitationRemoved(eventId: String) {
    val origin = ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "deviceName")).orNull() as? String ?: ""
    val note = JSONObject().put("op", "remove").put("pot", POT_INVITATION).put("ids", JSONArray().put(eventId))
        .put("many", false).put("origin", origin).put("at", System.currentTimeMillis()).put("hidden", JSONArray().put(false))
    act(CARD_ACCOUNT, JSONObject().put("sync", note).toString())
}

/** One question of part `invitations`, asked again with the same-person answers it needs. */
internal fun AppCore.invAsk(q: String, args: JSONObject): Any? {
    val first = askDay("invitations", q, args)
    val need = (first as? JSONObject)?.takeIf { it.length() == 1 }?.optJSONArray("need") ?: return first
    val same = sameAccountAnswer()
    val ans = JSONArray()
    for (i in 0 until need.length()) ans.put(same(need.optJSONObject(i) ?: JSONObject()))
    return askDay("invitations", q, JSONObject(args.toString()).put("ans", ans))
}

/** `sameAccountAnswer()`: one need `{k: "same", t: [a, b]}` → whether a and b are one person. The index is read once. */
internal fun AppCore.sameAccountAnswer(): (JSONObject) -> Boolean {
    val personOf by lazy { personIndex() }
    return { n ->
        val t = n.optJSONArray("t")
        val a = t?.opt(0) as? String ?: ""
        val b = t?.opt(1) as? String ?: ""
        n.optString("k") == "same" && ask(
            CARD_APP, "delivery",
            JSONObject().put("q", "sameAccount").put("a", a).put("b", b)
                .put("personA", if (a.isEmpty()) "" else personOf[a] ?: a).put("personB", if (b.isEmpty()) "" else personOf[b] ?: b),
        ).let { it == true || it == "true" }
    }
}

/** device id → person id, from card 4's proven index over the contacts (`persons` `picker`); an unknown device is its own person. */
private fun AppCore.personIndex(): Map<String, String> {
    val contacts = NameFacts(this).contacts()
    val input = personInputs()
    val q = JSONObject().put("q", "picker")
        .put("ids", JSONArray(contacts.map { it.optString("deviceId") }).toString())
        .put("rosters", input.getJSONArray("rosters").toString())
        .put("verbund", input.getJSONArray("verbund").toString())
        .put("pairs", input.getJSONArray("pairs").toString())
    val r = ask(CARD_PEOPLE, "persons", q) as? JSONObject ?: return emptyMap()
    val out = HashMap<String, String>()
    val persons = r.optJSONArray("persons") ?: return out
    for (i in 0 until persons.length()) {
        val pair = persons.optJSONArray(i) ?: continue
        val members = pair.optJSONArray(1) ?: continue
        for (j in 0 until members.length()) out[members.optString(j)] = pair.optString(0)
    }
    return out
}
