package eu.aregoland.app.live

import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.Sending
import eu.aregoland.app.day.member
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * What the appointment card reads about its sendings (4477jj, card 0 0.89,
 * 0.1.68) — the web's `readInvitationState`, `readAnswerState` and
 * `readDeclinedAnswersOnTheirWay` (`sending-read.ts`). The folds are the
 * core's (card 0 `delivery` `srState`, `srRows`); this brings them what they
 * ask for: the ledger records as their text, the waiting `calendar` orders
 * that name the appointment, and which of the devices are one person (card 4).
 * It writes nothing.
 */
internal class CalendarSendingRead(core: AppCore, private val outbox: LineOutbox) {
    private val facts = SendingFacts(core, outbox)

    /** The state of the invitation of my appointment [ev]; null = nothing was sent from here. */
    fun invitation(ev: JSONObject, me: String): Sending? = outbox.read {
        val id = ev.optString("id")
        val list = ev.optJSONArray("invitees")
        val invitees = (0 until (list?.length() ?: 0)).mapNotNull { list!!.optJSONObject(it)?.member("deviceId") as? String }
        val record = facts.record("invite", id)
        val first = facts.record("inviteFirst", id)
        val removal = facts.record("withdraw", "event", id)
        val orders = facts.ordersNaming("calendar", id)
        val q = JSONObject().put("kind", "invitation").put("id", id).put("invitees", JSONArray(invitees)).put("me", me)
            .put("record", record ?: JSONObject.NULL).put("first", first ?: JSONObject.NULL).put("removal", removal ?: JSONObject.NULL)
            .put("calendar", JSONArray(orders)).put("same", facts.samePairs(invitees + facts.targets(orders) + facts.devicesOf(record, first, removal)))
        state(q)
    }

    /** The state of my answer to the invitation [eventId]; null = none was sent from here. */
    fun answer(eventId: String): Sending? = outbox.read { answerOf(eventId) }

    /** Of [declined] (event ids) those whose answer is still on its way or did not arrive: they stay visible (0.1.68). */
    fun declinedOnTheirWay(declined: List<String>): Set<String> {
        if (declined.isEmpty()) return emptySet()
        return outbox.read {
            val answers = JSONArray()
            for (id in declined) {
                val s = answerOf(id)
                answers.put(JSONObject().put("id", id).put("state", s?.state ?: JSONObject.NULL).put("nextChangeAt", s?.nextChangeAt ?: JSONObject.NULL))
            }
            val r = outbox.deliveryAsk(JSONObject().put("q", "srRows").put("part", "declined").put("answers", answers)) as? JSONObject
            facts.strings(r?.optJSONArray("eventIds")).toSet()
        } ?: emptySet()
    }

    private fun answerOf(eventId: String): Sending? {
        val record = facts.record("answer", eventId)
        val orders = facts.ordersNaming("calendar", eventId)
        return state(
            JSONObject().put("kind", "answer").put("id", eventId).put("record", record ?: JSONObject.NULL)
                .put("calendar", JSONArray(orders)).put("same", facts.samePairs(facts.targets(orders) + facts.devicesOf(record))),
        )
    }

    private fun state(q: JSONObject): Sending? {
        val r = outbox.deliveryAsk(q.put("q", "srState").put("now", System.currentTimeMillis())) as? JSONObject ?: return null
        val state = r.opt("state").orNull() as? String ?: return null
        return Sending(
            state = state,
            change = r.optString("word") == "change",
            endedInvitees = facts.strings(r.optJSONArray("endedInvitees")),
            endedRemoved = facts.strings(r.optJSONArray("endedRemoved")),
            nextChangeAt = (r.opt("nextChangeAt").orNull() as? Number)?.toLong(),
        )
    }
}
