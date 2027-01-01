package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.house.HouseLine
import eu.aregoland.app.house.askHouse
import eu.aregoland.app.house.houseText
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * A house's tasks out (card 6 6.34 „Native", cover 4478au) — the web's
 * `aregoland-send-room-task-*` with the queue of `room-task-pending.ts`. What a
 * press changes and what goes to whom is the core's answer
 * ([AppCore.houseTaskDo]): a task, its comment or its removal to every device
 * of the other members, each over its 1:1 line and without one to its Nest
 * ([HouseQueue], queue `room-task`), and to the house's nodes, which keep it
 * for who is away ([HouseLine.toNodes]). A newer version takes the place of the
 * waiting one, and a removal takes the task's waiting changes along.
 */
class HouseTaskOutbox(
    private val core: AppCore,
    private val self: LineSelf,
    private val outbox: LineOutbox,
    private val line: HouseLine,
    /** The photos [ids] of a container to its people ([PhotoOutbox.send]). */
    private val photos: (container: String, ids: List<String>, to: List<String>) -> Unit,
) : QueueFamily {
    private val queue = HouseQueue(core, outbox, QUEUE, ::rowOf) { items ->
        rule("roomTasksAsLoaded", JSONObject().put("queue", items.toString())) as? JSONArray ?: JSONArray()
    }

    /** 6791bd: an occurrence of a series was finished — house, task, its day; its points are booked by it. */
    var finished: ((String, String, String) -> Unit)? = null

    init {
        outbox.add(this)
    }

    /** One press on the tasks of [house]; the changed task's id, null when nothing changed; [letGo] hears of the photos it took off a task. Blocks on the core's store. */
    fun press(house: String, press: JSONObject, letGo: (List<String>) -> Unit = {}): String? {
        val me = self.me() ?: return null
        val done = JSONObject(core.houseTaskDo(house, press.toString(), me, line.side))
        done.optJSONArray("sends")?.let { all -> for (i in 0 until all.length()) all.optJSONObject(i)?.let { deliver(it.getJSONObject("item"), it.getJSONArray("to")) } }
        line.toNodes(house, done.optJSONArray("nodes"))
        done.optJSONObject("finished")?.let { finished?.invoke(house, it.getString("task"), it.getString("day")) }
        // After the task itself, so their device knows it by then.
        done.optJSONObject("photos")?.let { photos(it.getString("container"), texts(it.optJSONArray("ids")), texts(it.optJSONArray("to"))) }
        texts(done.optJSONArray("letGo")).let { if (it.isNotEmpty()) letGo(it) }
        return if (done.isNull("task")) null else done.optString("task")
    }

    private fun texts(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { a?.opt(it) as? String }

    private fun deliver(item: JSONObject, to: JSONArray) {
        val people = (0 until to.length()).mapNotNull { to.opt(it) as? String }.filter { it.isNotEmpty() }.distinct()
        if (people.isEmpty()) return
        val key = keyOf(item)
        outbox.deliver(object : DoorPacket {
            override val kind = rowOf(item)
            override val anchors = people
            override val notes = false
            override val revoke = item.optString("kind") == REMOVE
            override fun park(room: String, ack: String?): Boolean {
                val stamped = queue.stamped(item, ack) ?: return false
                val list = rule("roomTasksParked", JSONObject().put("queue", queue.all(room).toString()).put("item", stamped.toString())) as? JSONArray
                return list != null && queue.write(room, list)
            }
            override fun send(room: String, ack: String?): Boolean {
                val lying = queue.load(room).firstOrNull { it.optString("kind") == item.optString("kind") && keyOf(it) == key } ?: return false
                val entry = queue.entry(lying, queue.waits(kind, outbox.roomTaskAck(room))) ?: return false
                if (!queue.go(room, wayOf(lying), entry)) return false
                queue.went(room, kind, entry, again = false) { cleared(room, lying) }
                return true
            }
        })
    }

    /** Off the queue without a receipt: exactly this message; a newer version of the task stays. */
    private fun cleared(room: String, item: JSONObject) {
        val q = JSONObject().put("queue", queue.all(room).toString()).put("kind", houseText(item.optString("kind"))).put("key", houseText(keyOf(item))).put("msg", item.optJSONObject("msg").toString())
        (rule("roomTasksWithout", q) as? JSONArray)?.let { queue.write(room, it) }
    }

    private fun keyOf(item: JSONObject): String? = rule("roomTaskPendingKey", JSONObject().put("item", item.toString())) as? String

    private fun rowOf(item: JSONObject): String = if (item.optString("kind") == REMOVE) ROW_REVOKE else ROW

    private fun wayOf(item: JSONObject): String = when (item.optString("kind")) {
        REMOVE -> "sendRoomTaskRemove"
        COMMENT -> "sendRoomTaskComment"
        else -> "sendRoomTaskUpsert"
    }

    private fun rule(q: String, args: JSONObject): Any? = core.askHouse("roles", q, args)

    // ── the resend ─────────────────────────────────────────────────────────

    override fun askCandidates(room: String, target: String): List<Pair<String?, String>> = queue.askIds(room).map { ROW to it }

    /** `flushRoomTaskPendingQueue`. */
    override fun flush(room: String) {
        if (queue.load(room).isEmpty() || !outbox.lineOpen(room)) return
        val sent = queue.flush(room, ROW, outbox.roomTaskAck(room), { cleared(room, it) }) { item, e ->
            outbox.resend(room, rowOf(item), e.ob, e.attempts, "queue") { queue.go(room, wayOf(item), e) }
        }
        if (sent > 0) Log.i(TAG, "${room.takeLast(8)} house tasks sent again n=$sent")
    }

    /** `removeRoomTasksByAckIds`. */
    override fun acked(room: String, ids: List<String>) = queue.acked(room, ids)

    private companion object {
        const val TAG = "HouseTaskOutbox"
        const val QUEUE = "room-task"
        const val ROW = "room-task"
        const val ROW_REVOKE = "room-task-revoke"
        const val REMOVE = "room_task_remove"
        const val COMMENT = "room_task_comment"
    }
}
