package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.day.HouseholdSend
import eu.aregoland.app.day.askDay
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * The household's shopping list out (card 5 5.62, card 0 0.135; 4477zy) — the
 * web's `onSendShoppingList` with the queue of `shopping-list.ts`. One order
 * per person waits in the travelling pot (family `house`, queue `shopping`):
 * the whole list travels, so a newer version takes the place of the waiting
 * one. What a receipt clears, how it goes again and when the trying ends are
 * the core's ([HouseQueue]); without a line the list
 * goes to the recipient's Nest under the same receipt id. Every call runs on
 * the outbox's thread.
 */
class ShoppingOutbox(
    private val core: AppCore,
    private val self: LineSelf,
    private val outbox: LineOutbox,
) : HouseholdSend, QueueFamily {
    private val queue = HouseQueue(core, outbox, QUEUE, { ROW }) { items ->
        (core.askDay("tasks", "shopQueueKeep", JSONObject().put("items", items)) as? JSONObject)?.optJSONArray("ret") ?: JSONArray()
    }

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
            override fun park(room: String, ack: String?): Boolean =
                queue.stamped(JSONObject().put("msg", msg), ack)?.let { queue.write(room, JSONArray().put(it)) } == true
            override fun send(room: String, ack: String?): Boolean {
                val item = queue.load(room).firstOrNull() ?: return false
                val entry = queue.entry(item, queue.waits(ROW, outbox.shoppingAck(room))) ?: return false
                if (!queue.go(room, WAY, entry)) return false
                queue.went(room, ROW, entry, again = false) { cleared(room, item) }
                return true
            }
        })
    }

    /** Off the queue without a receipt — only this very version (2945). */
    private fun cleared(room: String, item: JSONObject) {
        val sent = item.optJSONObject("msg")?.opt("payload") ?: return
        (core.askDay("tasks", "shopAfterSend", JSONObject().put("items", queue.all(room)).put("sent", sent)) as? JSONObject)?.optJSONArray("ret")?.let { queue.write(room, it) }
    }

    override fun askCandidates(room: String, target: String): List<Pair<String?, String>> = queue.askIds(room).map { ROW to it }

    /** `flushShoppingPendingQueue`. */
    override fun flush(room: String) {
        if (queue.load(room).isEmpty() || !outbox.lineOpen(room)) return
        val sent = queue.flush(room, ROW, outbox.shoppingAck(room), { cleared(room, it) }) { _, e ->
            outbox.resend(room, ROW, e.ob, e.attempts, "queue") { queue.go(room, WAY, e) }
        }
        if (sent > 0) Log.i(TAG, "${room.takeLast(8)} shopping list sent again")
    }

    /** `removeShoppingByAckIds`. */
    override fun acked(room: String, ids: List<String>) = queue.acked(room, ids)

    private companion object {
        const val TAG = "ShoppingOutbox"
        const val ROW = "shopping-list"
        const val WAY = "sendShoppingList"
        const val QUEUE = "shopping"
    }
}
