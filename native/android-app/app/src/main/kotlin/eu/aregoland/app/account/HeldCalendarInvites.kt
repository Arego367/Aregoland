package eu.aregoland.app.account

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * Invitations to a child under 12 that wait here for a guardian's yes (4175;
 * the web's `calendar-guardian-hold.ts`). The rules and the store are the
 * core's (card 2 `childCalendar`); this side answers its date questions and
 * hands the question to the guardians' queue ([GuardianRelay]).
 */
class HeldCalendarInvites(private val core: AppCore, private val relay: GuardianRelay) {

    /**
     * `holdCalendarInviteForGuardian`: holds the invitation and asks the
     * guardians. True when it is held (or already was, unchanged) and the
     * question lies in their queue; false = nothing is held. [name] is the
     * organizer's name as it came; native knows no groups yet, so no group
     * name goes with it.
     */
    fun hold(facts: JSONObject, name: String, record: JSONObject, now: Long = System.currentTimeMillis()): Boolean {
        val out = calendar(true, JSONObject().put("op", "hold").put("facts", facts.toString()).put("name", JSONObject.quote(name))
            .put("record", record.toString()).put("now", now)) as? JSONObject ?: return false
        if (out.optString("result") != "held") return out.optString("result") == "same"
        if (relay.askCalendarInvite(out.getString("entry"))) return true
        // Not in the queue: nothing would ever ask, so nothing is held — a resend tries again.
        core.act(CARD_ACCOUNT, JSONObject().put("childCalendar", JSONObject().put("op", "restore").put("list", out.getString("undo"))).toString())
        return false
    }

    /** Whether the invitation waits here for the guardian's yes (`heldCalendarInvite`). */
    fun waits(eventId: String, now: Long = System.currentTimeMillis()): Boolean = one(eventId, now) != null

    private fun one(eventId: String, now: Long): JSONObject? =
        (calendar(false, JSONObject().put("q", "heldOne").put("event", eventId).put("now", now)).orNull() as? String)?.let(::JSONObject)

    /**
     * `withdrawHeldCalendarInvite`: the organizer took the invitation back —
     * the held one goes, and the guardians' card with it. True when there was
     * one and [proven] holds for its organizer on the line it came over.
     */
    fun withdraw(eventId: String, proven: (String) -> Boolean, now: Long = System.currentTimeMillis()): Boolean {
        val held = one(eventId, now) ?: return false
        if (!proven(held.opt("organizerDeviceId") as? String ?: "")) return false
        calendar(true, JSONObject().put("op", "release").put("event", eventId).put("now", now))
        relay.withdrawCalendarInvite(eventId)
        return true
    }

    /** `Date.parse` of a sender's stamp; JSON null where it does not read. */
    internal fun dateMs(stamp: String): Any = relay.parseDate(stamp)

    /** One call of card 2 `childCalendar`, answering the dates it asks about (`Date.parse`). */
    private fun calendar(act: Boolean, body: JSONObject): Any? {
        val answers = JSONObject()
        while (true) {
            val call = JSONObject().put("childCalendar", JSONObject(body.toString()).put("answers", answers)).toString()
            val out = JSONTokener(if (act) core.act(CARD_ACCOUNT, call) else core.query(CARD_ACCOUNT, call)).nextValue()
            val need: JSONArray = (out as? JSONObject)?.optJSONArray("need") ?: return out
            for (i in 0 until need.length()) {
                val n = need.getJSONObject(i)
                val text = n.getJSONArray("args").opt(0).orNull()?.let { JSONTokener(it.toString()).nextValue() as? String }
                answers.put(n.getString("key"), relay.parseDate(text))
            }
        }
    }
}
