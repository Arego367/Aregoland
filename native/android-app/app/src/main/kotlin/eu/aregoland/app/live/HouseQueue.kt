package eu.aregoland.app.live

import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.day.member
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * One queue of the travelling pot's family `house` (`circle-pot.ts`,
 * `circle-receipts.ts`): the list of a pair room with its marks, how it is
 * laid back, and what a receipt, a resend and the end of the trying do to it —
 * the core's rules (card 11 `receipts`, card 0 `delivery`). [rowOf] names an
 * entry's row of the delivery table, [keep] picks the entries that count, [wire]
 * makes the packet of one (its `msg`, unless its queue lays it down otherwise).
 * Every call runs on the outbox's thread.
 */
internal class HouseQueue(
    private val core: AppCore,
    private val outbox: LineOutbox,
    private val queue: String,
    private val rowOf: (JSONObject) -> String,
    private val wire: (JSONObject) -> JSONObject? = { it.optJSONObject("msg") },
    private val keep: (JSONArray) -> JSONArray,
) {
    /** One entry as it goes: what is sent, the receipt id it is cleared by (null: by its own send) and the one it lies under. */
    class Entry(val msg: JSONObject, val ob: String?, val parked: String?, val attempts: Int)

    // ── the orders in the pot ──────────────────────────────────────────────

    fun orders(room: String): JSONArray? {
        val target = outbox.targetOfRoom(room) ?: return null
        return outbox.queueAct(JSONObject().put("op", "qQueueOrders").put("target", target).put("family", FAMILY).put("queue", queue)) as? JSONArray
    }

    /** `loadCircleQueue`: the waiting entries of [room] with their marks. */
    fun all(room: String): JSONArray {
        val orders = orders(room)?.takeIf { it.length() > 0 } ?: return JSONArray()
        val items = outbox.deliveryAsk(JSONObject().put("q", "circleItems").put("orders", orders.toString())) as? JSONArray ?: return JSONArray()
        return keep(items)
    }

    fun load(room: String): List<JSONObject> = all(room).let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) } }

    /** `writeCircleQueue`: the whole list of [room]; false = it does not lie in the pot. */
    fun write(room: String, items: JSONArray): Boolean {
        val target = outbox.targetOfRoom(room) ?: return false
        val marks = outbox.deliveryAsk(JSONObject().put("q", "circleMarks").put("items", items.toString())) as? JSONArray ?: return false
        val kinds = JSONArray()
        val fresh = JSONArray()
        for (i in 0 until items.length()) {
            kinds.put(rowOf(items.optJSONObject(i) ?: JSONObject()))
            fresh.put(if (marks.optJSONObject(i)?.member("mark") == null) "c-" + java.util.UUID.randomUUID().toString().replace("-", "") else JSONObject.NULL)
        }
        val slots = outbox.deliveryAsk(JSONObject().put("q", "circleSlots").put("queue", queue).put("kinds", kinds).put("items", items.toString()).put("fresh", fresh)) ?: return false
        return outbox.queueAct(
            JSONObject().put("op", "qPlace").put("now", now()).put("target", target).put("family", FAMILY).put("queue", queue).put("slots", slots.toString()).put("shelfHolds", true),
        ) == true
    }

    // ── one entry's marks ──────────────────────────────────────────────────

    /** `stampReceipt`: [item] with its receipt id and its deadline. */
    fun stamped(item: JSONObject, ack: String?): JSONObject? =
        (receipts(JSONObject().put("q", "stamp").put("item", item.toString()).put("kind", rowOf(item)).put("ack", JSONObject.quote(ack ?: newAck())).put("now", now())) as? String)?.let { JSONObject(it) }

    /** `flushEntry`: null when its trying ended. */
    fun entry(item: JSONObject, waits: Boolean): Entry? {
        val e = receipts(JSONObject().put("q", "flushEntry").put("waits", waits).put("item", item.toString()).put("now", now())) as? JSONObject ?: return null
        if (!e.optBoolean("go")) return null
        val msg = wire(JSONObject(e.getString("wire"))) ?: return null
        val marks = JSONObject(e.getString("marks"))
        return Entry(msg, e.member("ob") as? String, marks.member("ackId") as? String, (marks.member("attempts") as? Number)?.toInt() ?: 0)
    }

    /** `flushWaits`: whether the receipt clears it on a line whose peer [acknowledges]. */
    fun waits(row: String, acknowledges: Boolean): Boolean =
        receipts(JSONObject().put("q", "flushWaits").put("kind", row).put("acknowledges", acknowledges)) == true

    /** [e] by [way] on [room]'s line, or to the recipient's Nest under the id it lies under. */
    fun go(room: String, way: String, e: Entry): Boolean {
        fun under(id: String?) = if (id == null) e.msg.toString() else JSONObject(e.msg.toString()).put("_ob", id).toString()
        return outbox.sendOrHand(room, way, under(e.ob), under(e.parked))
    }

    /** The line took it: without a receipt [clear] takes it off, else the run is counted. */
    fun went(room: String, row: String, e: Entry, again: Boolean, clear: () -> Unit) {
        when (receipts(JSONObject().put("q", "flushAfter").put("sent", true).put("ob", e.ob ?: JSONObject.NULL))) {
            "clear" -> clear()
            "bump" -> if (again) counted(room, row, e.ob!!) else outbox.deliveryAct(
                JSONObject().put("op", "noteSend").put("kind", row).put("room", room).put("receipt", e.ob).put("startedAt", now()).put("unacked", 0).put("now", now()),
            )
        }
    }

    /** `bumpAttempts`; at the row's cap the trying ends, the entry stays (P16). */
    private fun counted(room: String, row: String, ob: String) {
        val up = receipts(JSONObject().put("q", "bump").put("items", list(room)).put("ackId", ob).put("kind", row)) as? JSONObject ?: return
        changed(room, up)
        if (receipts(JSONObject().put("q", "flushEnds").put("kind", row).put("attempts", up.opt("attempts"))) == true) {
            changed(room, receipts(JSONObject().put("q", "end").put("items", list(room)).put("ackId", ob).put("until", now())))
        }
    }

    // ── the resend ─────────────────────────────────────────────────────────

    /** The receipt ids to ask for before a resend. */
    fun askIds(room: String): List<String> {
        val ids = receipts(JSONObject().put("q", "askIds").put("items", list(room))) as? JSONArray ?: return emptyList()
        return (0 until ids.length()).mapNotNull { ids.opt(it) as? String }
    }

    /**
     * `flushReceiptQueue` on [room]'s open line, in order: a deadline for who has
     * none, a receipt id where the peer [acknowledges], then each entry that is
     * due — [send] says whether the line took it, null = not its turn yet; the
     * first that does not go stops the room. An order of another own device goes
     * out here only where this device may deliver it. The count of what went.
     */
    fun flush(room: String, row: String, acknowledges: Boolean, clear: (JSONObject) -> Unit, send: (JSONObject, Entry) -> Boolean?): Int {
        changed(room, receipts(JSONObject().put("q", "deadlines").put("items", list(room)).put("kind", row).put("now", now())))
        val waits = waits(row, acknowledges)
        if (waits) minted(room)?.let { changed(room, it) }
        var sent = 0
        for (item in load(room)) {
            val e = entry(item, waits) ?: continue
            if (!turn(room, item, acknowledges)) continue
            if (!(send(item, e) ?: continue)) break
            sent++
            went(room, rowOf(item), e, again = true) { clear(item) }
        }
        return sent
    }

    /** `mayDeliverCircleItem`: may this device place it, and does the brake let it. */
    private fun turn(room: String, item: JSONObject, acknowledges: Boolean): Boolean {
        val mark = item.optJSONObject("_receipt")?.member("order") as? String ?: return false
        val order = orders(room)?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) }.firstOrNull { it.optString("receipt") == mark } } ?: return false
        return outbox.queueAct(JSONObject().put("op", "qMayDeliver").put("order", order.toString()).put("acknowledges", acknowledges).put("senderIsMine", false)) == true &&
            outbox.brakeTurn(room, order)
    }

    /** `ensureReceiptIds`: an entry parked without one gets its receipt id. */
    private fun minted(room: String): JSONObject? {
        val answers = JSONObject()
        repeat(2) {
            val said = receipts(JSONObject().put("q", "mint").put("items", list(room)).put("answers", answers)) as? JSONObject ?: return null
            val need = said.optJSONArray("need") ?: return said
            for (i in 0 until need.length()) need.optJSONObject(i)?.let { answers.put(it.getString("key"), newAck()) }
        }
        return null
    }

    /** `removeByAckIds`: what the receipt names is over there. */
    fun acked(room: String, ids: List<String>) {
        if (ids.isEmpty() || load(room).isEmpty()) return
        changed(room, receipts(JSONObject().put("q", "remove").put("items", list(room)).put("ackIds", JSONArray(ids).toString())))
    }

    private fun list(room: String): String = all(room).toString()

    /** Writes what a receipt rule changed; it names no `items` when nothing did. */
    private fun changed(room: String, said: Any?) {
        val items = (said as? JSONObject)?.member("items") as? String ?: return
        write(room, JSONArray(items))
    }

    private fun receipts(q: JSONObject): Any? = core.ask(CARD_CIRCLE, "receipts", q)

    /** `makeAckId`. */
    private fun newAck(): String = "ob-${now().toString(36)}-${(Math.random() * 2_176_782_336.0).toLong().toString(36)}"

    private fun now(): Long = System.currentTimeMillis()

    private companion object {
        const val FAMILY = "house"
    }
}
