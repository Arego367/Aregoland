package eu.aregoland.app.live

import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.Sending
import eu.aregoland.app.day.member
import eu.aregoland.app.day.sameAccountAnswer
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
internal class CalendarSendingRead(private val core: AppCore, private val outbox: LineOutbox) {

    /** The state of the invitation of my appointment [ev]; null = nothing was sent from here. */
    fun invitation(ev: JSONObject, me: String): Sending? = outbox.read {
        val id = ev.optString("id")
        val list = ev.optJSONArray("invitees")
        val invitees = (0 until (list?.length() ?: 0)).mapNotNull { list!!.optJSONObject(it)?.member("deviceId") as? String }
        val record = record("invite", id)
        val first = record("inviteFirst", id)
        val removal = record("withdraw", "event", id)
        val orders = ordersNaming(id)
        val q = JSONObject().put("kind", "invitation").put("id", id).put("invitees", JSONArray(invitees)).put("me", me)
            .put("record", record ?: JSONObject.NULL).put("first", first ?: JSONObject.NULL).put("removal", removal ?: JSONObject.NULL)
            .put("calendar", JSONArray(orders)).put("same", samePairs(invitees + targets(orders) + devicesOf(record, first, removal)))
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
            strings(r?.optJSONArray("eventIds")).toSet()
        } ?: emptySet()
    }

    private fun answerOf(eventId: String): Sending? {
        val record = record("answer", eventId)
        val orders = ordersNaming(eventId)
        return state(
            JSONObject().put("kind", "answer").put("id", eventId).put("record", record ?: JSONObject.NULL)
                .put("calendar", JSONArray(orders)).put("same", samePairs(targets(orders) + devicesOf(record))),
        )
    }

    private fun state(q: JSONObject): Sending? {
        val r = outbox.deliveryAsk(q.put("q", "srState").put("now", System.currentTimeMillis())) as? JSONObject ?: return null
        val state = r.opt("state").orNull() as? String ?: return null
        return Sending(
            state = state,
            change = r.optString("word") == "change",
            endedInvitees = strings(r.optJSONArray("endedInvitees")),
            endedRemoved = strings(r.optJSONArray("endedRemoved")),
            nextChangeAt = (r.opt("nextChangeAt").orNull() as? Number)?.toLong(),
        )
    }

    /** `readSending` of the sending the core names (`sendingId`), as its text. */
    private fun record(kind: String, a: String, b: String? = null): String? {
        val q = JSONObject().put("q", "sendingId").put("kind", kind).put("a", a)
        if (b != null) q.put("b", b)
        val id = outbox.deliveryAsk(q) as? String ?: return null
        return (outbox.ledgerAct(JSONObject().put("op", "ledgerGet").put("id", id)) as? JSONObject)?.toString()
    }

    /** The waiting `calendar` orders that name this appointment, as the fold reads them (`coreOrder`). */
    private fun ordersNaming(id: String): List<JSONObject> {
        val all = outbox.queueAct(JSONObject().put("op", "qOfFamily").put("family", "calendar")) as? JSONArray ?: return emptyList()
        val rows = JSONArray()
        for (i in 0 until all.length()) {
            val o = all.optJSONObject(i)?.optJSONObject("order")
            rows.put(JSONArray().put(o?.opt("eventId") ?: JSONObject.NULL).put(o?.opt("taskId") ?: JSONObject.NULL).put(o?.opt("listId") ?: JSONObject.NULL))
        }
        val hits = outbox.deliveryAsk(JSONObject().put("q", "ordersNaming").put("orders", rows).put("id", id)) as? JSONArray ?: return emptyList()
        return (0 until hits.length()).mapNotNull { all.optJSONObject(hits.optInt(it, -1)) }.map { o ->
            val out = JSONObject().put("target", o.optString("target")).put("receipt", o.optString("receipt"))
            o.opt("triesUntil").orNull()?.let { out.put("triesUntil", it) }
            for (k in NAMES) (o.optJSONObject("order")?.opt(k) as? String)?.let { out.put(k, it) }
            out
        }
    }

    private fun targets(orders: List<JSONObject>): List<String> = orders.map { it.optString("target") }

    /** The devices the records name (`recordDevices`: parked, reached, ended). */
    private fun devicesOf(vararg records: String?): List<String> {
        val named = JSONArray(records.filterNotNull())
        if (named.length() == 0) return emptyList()
        return strings(outbox.deliveryAsk(JSONObject().put("q", "recordDevices").put("records", named).put("reached", true)) as? JSONArray)
    }

    /** Which of these devices are one person — card 4's answer, as ordered pairs. */
    private fun samePairs(devices: List<String>): JSONArray {
        val out = JSONArray()
        val all = devices.filter { it.isNotEmpty() }.distinct()
        if (all.size < 2) return out
        val same = core.sameAccountAnswer()
        for (a in all) for (b in all) {
            if (a != b && same(JSONObject().put("k", "same").put("t", JSONArray().put(a).put(b)))) out.put(JSONArray().put(a).put(b))
        }
        return out
    }

    private fun strings(list: JSONArray?): List<String> = (0 until (list?.length() ?: 0)).mapNotNull { list!!.opt(it) as? String }

    private companion object {
        val NAMES = listOf("kind", "eventId", "taskId", "listId")
    }
}
