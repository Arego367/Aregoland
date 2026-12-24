package eu.aregoland.app.live

import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.sameAccountAnswer
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * What a fold over a sending asks for (card 0 `delivery` `srState`, 0.1.68;
 * the web's `sending-read.ts`): the ledger records as their text, the waiting
 * orders that name the object, and which of the devices are one person (card
 * 4). Everything here runs on the outbox's thread ([LineOutbox.read]).
 */
internal class SendingFacts(private val core: AppCore, private val outbox: LineOutbox) {

    /** `sendingId`: the name of a sending in the ledger. */
    fun id(kind: String, a: String, b: String? = null): String? {
        val q = JSONObject().put("q", "sendingId").put("kind", kind).put("a", a)
        if (b != null) q.put("b", b)
        return outbox.deliveryAsk(q) as? String
    }

    /** `readSending` of the sending the core names, as its text. */
    fun record(kind: String, a: String, b: String? = null): String? {
        val id = id(kind, a, b) ?: return null
        return (outbox.ledgerAct(JSONObject().put("op", "ledgerGet").put("id", id)) as? JSONObject)?.toString()
    }

    /** `readSendingsWithPrefix`, as their texts. */
    fun records(prefix: String): List<String> {
        val all = outbox.ledgerAct(JSONObject().put("op", "ledgerPrefix").put("prefix", prefix)) as? JSONArray ?: return emptyList()
        return (0 until all.length()).mapNotNull { all.optJSONObject(it)?.toString() }
    }

    /** `loadOrdersOfFamily`: every waiting order of [family]. */
    fun orders(family: String): JSONArray =
        outbox.queueAct(JSONObject().put("op", "qOfFamily").put("family", family)) as? JSONArray ?: JSONArray()

    /** Those of [all] that name the object [id], as the fold reads them (`coreOrder`). */
    fun naming(all: JSONArray, id: String): List<JSONObject> {
        if (all.length() == 0) return emptyList()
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

    fun ordersNaming(family: String, id: String): List<JSONObject> = naming(orders(family), id)

    fun targets(orders: List<JSONObject>): List<String> = orders.map { it.optString("target") }

    /** The devices the records name (`recordDevices`: parked, ended and, when [reached], reached). */
    fun devicesOf(records: List<String?>, reached: Boolean = true): List<String> {
        val named = JSONArray(records.filterNotNull())
        if (named.length() == 0) return emptyList()
        return strings(outbox.deliveryAsk(JSONObject().put("q", "recordDevices").put("records", named).put("reached", reached)) as? JSONArray)
    }

    fun devicesOf(vararg records: String?): List<String> = devicesOf(records.toList())

    /** Which of these devices are one person — card 4's answer, as ordered pairs. */
    fun samePairs(devices: List<String>): JSONArray {
        val out = JSONArray()
        val all = devices.filter { it.isNotEmpty() }.distinct()
        if (all.size < 2) return out
        val same = core.sameAccountAnswer()
        for (a in all) for (b in all) {
            if (a != b && same(JSONObject().put("k", "same").put("t", JSONArray().put(a).put(b)))) out.put(JSONArray().put(a).put(b))
        }
        return out
    }

    fun strings(list: JSONArray?): List<String> = (0 until (list?.length() ?: 0)).mapNotNull { list!!.opt(it) as? String }

    private companion object {
        val NAMES = listOf("kind", "eventId", "taskId", "listId")
    }
}
