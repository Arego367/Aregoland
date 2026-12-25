package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.day.HouseholdSend
import eu.aregoland.app.day.askDay
import eu.aregoland.app.day.member
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * The household's shopping list out (card 5 5.62, card 0 0.135; 4477zy) — the
 * web's `onSendShoppingList` with the queue of `shopping-list.ts`. One order
 * per person waits in the travelling pot (family `house`, queue `shopping`):
 * the whole list travels, so a newer version takes the place of the waiting
 * one. What a receipt clears, how it goes again and when the trying ends are
 * the core's (card 11 `receipts`, card 0 `delivery`); without a line the list
 * goes to the recipient's Nest under the same receipt id. Every call runs on
 * the outbox's thread.
 */
class ShoppingOutbox(
    private val core: AppCore,
    private val self: LineSelf,
    private val outbox: LineOutbox,
) : HouseholdSend, QueueFamily {

    init {
        outbox.add(this)
    }

    override fun list(payload: JSONObject, to: List<String>, readers: List<String>, silent: Boolean) {
        val me = self.me() ?: return
        val people = to.filter { it.isNotEmpty() && it != me }.distinct()
        if (people.isEmpty()) return
        val gated = self.gatedShopping(payload, readers)
        if (gated == null) {
            Log.w(TAG, "shopping list not sent: the core cannot say whether my name may go along")
            return
        }
        val msg = JSONObject().put("_t", "shopping_list_post").put("senderDeviceId", me).put("payload", gated)
        outbox.deliver(object : DoorPacket {
            override val kind = ROW
            override val anchors = people
            override val notes = false
            override val revoke = false
            override val wakes = !silent
            override fun park(room: String, ack: String?): Boolean {
                val item = JSONObject().put("msg", msg).toString()
                val stamped = receipts(JSONObject().put("q", "stamp").put("item", item).put("kind", ROW).put("ack", JSONObject.quote(ack ?: newAck())).put("now", now())) as? String
                return stamped != null && write(room, JSONArray().put(JSONObject(stamped)))
            }
            override fun send(room: String, ack: String?): Boolean {
                val item = load(room).firstOrNull() ?: return false
                val entry = entry(item, waits(room)) ?: return false
                if (!go(room, entry)) return false
                went(room, item, entry, again = false)
                return true
            }
        })
    }

    /** One waiting list as it goes: its message, the receipt id it is cleared by (null: by its own send) and the one it lies under. */
    private class Entry(val msg: JSONObject, val ob: String?, val parked: String?, val attempts: Int)

    /** `flushEntry`: null when its trying ended. */
    private fun entry(item: JSONObject, waits: Boolean): Entry? {
        val e = receipts(JSONObject().put("q", "flushEntry").put("waits", waits).put("item", item.toString()).put("now", now())) as? JSONObject ?: return null
        if (!e.optBoolean("go")) return null
        val msg = JSONObject(e.getString("wire")).optJSONObject("msg") ?: return null
        val marks = JSONObject(e.getString("marks"))
        return Entry(msg, e.member("ob") as? String, marks.member("ackId") as? String, (marks.member("attempts") as? Number)?.toInt() ?: 0)
    }

    /** `flushWaits`: whether the receipt clears it on [room]'s line. */
    private fun waits(room: String): Boolean =
        receipts(JSONObject().put("q", "flushWaits").put("kind", ROW).put("acknowledges", outbox.shoppingAck(room))) == true

    private fun go(room: String, e: Entry): Boolean {
        fun under(id: String?) = if (id == null) e.msg.toString() else JSONObject(e.msg.toString()).put("_ob", id).toString()
        return outbox.sendOrHand(room, WAY, under(e.ob), under(e.parked))
    }

    /** The line took it: without a receipt it is cleared — only this very version (2945) —, else the run is counted. */
    private fun went(room: String, item: JSONObject, e: Entry, again: Boolean) {
        when (receipts(JSONObject().put("q", "flushAfter").put("sent", true).put("ob", e.ob ?: JSONObject.NULL))) {
            "clear" -> {
                val sent = item.optJSONObject("msg")?.opt("payload") ?: return
                (core.askDay("tasks", "shopAfterSend", JSONObject().put("items", all(room)).put("sent", sent)) as? JSONObject)?.optJSONArray("ret")?.let { write(room, it) }
            }
            "bump" -> if (again) counted(room, e.ob!!) else outbox.deliveryAct(
                JSONObject().put("op", "noteSend").put("kind", ROW).put("room", room).put("receipt", e.ob).put("startedAt", now()).put("unacked", 0).put("now", now()),
            )
        }
    }

    /** `bumpAttempts`; at the row's cap the trying ends, the entry stays (P16). */
    private fun counted(room: String, ob: String) {
        val up = receipts(JSONObject().put("q", "bump").put("items", list(room)).put("ackId", ob).put("kind", ROW)) as? JSONObject ?: return
        changed(room, up)
        if (receipts(JSONObject().put("q", "flushEnds").put("kind", ROW).put("attempts", up.opt("attempts"))) == true) {
            changed(room, receipts(JSONObject().put("q", "end").put("items", list(room)).put("ackId", ob).put("until", now())))
        }
    }

    // ── the resend ─────────────────────────────────────────────────────────

    override fun askCandidates(room: String, target: String): List<Pair<String?, String>> {
        val ids = receipts(JSONObject().put("q", "askIds").put("items", list(room))) as? JSONArray ?: return emptyList()
        return (0 until ids.length()).mapNotNull { ids.opt(it) as? String }.map { ROW to it }
    }

    /** `flushShoppingPendingQueue`. An order of another own device goes out here only where this device may deliver it. */
    override fun flush(room: String) {
        if (load(room).isEmpty() || !outbox.lineOpen(room)) return
        changed(room, receipts(JSONObject().put("q", "deadlines").put("items", list(room)).put("kind", ROW).put("now", now())))
        val acks = outbox.shoppingAck(room)
        val waits = waits(room)
        if (waits) minted(room)?.let { changed(room, it) }
        for (item in load(room)) {
            val e = entry(item, waits) ?: continue
            if (!turn(room, item, acks)) continue
            val ok = outbox.resend(room, ROW, e.ob, e.attempts, "queue") { go(room, e) } ?: continue
            if (!ok) break
            Log.i(TAG, "${room.takeLast(8)} shopping list sent again")
            went(room, item, e, again = true)
        }
    }

    /** `mayDeliverCircleItem`: may this device place it, and does the brake let it. */
    private fun turn(room: String, item: JSONObject, acks: Boolean): Boolean {
        val mark = item.optJSONObject("_receipt")?.member("order") as? String ?: return false
        val order = orders(room)?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) }.firstOrNull { it.optString("receipt") == mark } } ?: return false
        return outbox.queueAct(JSONObject().put("op", "qMayDeliver").put("order", order.toString()).put("acknowledges", acks).put("senderIsMine", false)) == true &&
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

    /** `removeShoppingByAckIds`: what the receipt names is over there. */
    override fun acked(room: String, ids: List<String>) {
        if (ids.isEmpty() || load(room).isEmpty()) return
        changed(room, receipts(JSONObject().put("q", "remove").put("items", list(room)).put("ackIds", JSONArray(ids).toString())))
    }

    // ── the orders in the pot (`circle-pot.ts`) ────────────────────────────

    private fun orders(room: String): JSONArray? {
        val target = outbox.targetOfRoom(room) ?: return null
        return outbox.queueAct(JSONObject().put("op", "qQueueOrders").put("target", target).put("family", FAMILY).put("queue", QUEUE)) as? JSONArray
    }

    /** `loadQueue`: the waiting entries of [room] with their marks. */
    private fun all(room: String): JSONArray {
        val orders = orders(room)?.takeIf { it.length() > 0 } ?: return JSONArray()
        val items = outbox.deliveryAsk(JSONObject().put("q", "circleItems").put("orders", orders.toString())) as? JSONArray ?: return JSONArray()
        return (core.askDay("tasks", "shopQueueKeep", JSONObject().put("items", items)) as? JSONObject)?.optJSONArray("ret") ?: JSONArray()
    }

    private fun load(room: String): List<JSONObject> = all(room).let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) } }

    private fun list(room: String): String = all(room).toString()

    /** `writeCircleQueue`: the whole list of [room]; false = it does not lie in the pot. */
    private fun write(room: String, items: JSONArray): Boolean {
        val target = outbox.targetOfRoom(room) ?: return false
        val marks = outbox.deliveryAsk(JSONObject().put("q", "circleMarks").put("items", items.toString())) as? JSONArray ?: return false
        val kinds = JSONArray()
        val fresh = JSONArray()
        for (i in 0 until items.length()) {
            kinds.put(ROW)
            fresh.put(if (marks.optJSONObject(i)?.member("mark") == null) "c-" + java.util.UUID.randomUUID().toString().replace("-", "") else JSONObject.NULL)
        }
        val slots = outbox.deliveryAsk(JSONObject().put("q", "circleSlots").put("queue", QUEUE).put("kinds", kinds).put("items", items.toString()).put("fresh", fresh)) ?: return false
        return outbox.queueAct(
            JSONObject().put("op", "qPlace").put("now", now()).put("target", target).put("family", FAMILY).put("queue", QUEUE).put("slots", slots.toString()).put("shelfHolds", true),
        ) == true
    }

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
        const val TAG = "ShoppingOutbox"
        const val ROW = "shopping-list"
        const val WAY = "sendShoppingList"
        const val FAMILY = "house"
        const val QUEUE = "shopping"
    }
}
