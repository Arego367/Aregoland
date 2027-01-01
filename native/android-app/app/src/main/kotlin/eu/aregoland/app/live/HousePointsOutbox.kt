package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.day.member
import eu.aregoland.app.house.askHouse
import eu.aregoland.app.house.houseText
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * A house's points out (card 6 6.142 „Native", 6791bd) — the web's
 * `aregoland-send-house-points` with the queue `house-points` of
 * `house-points.ts`. A waiting entry is the packet itself, as the web lays it
 * down: both may work on one queue of the travelling pot. A record waits once,
 * its newer state takes the place of the older.
 */
class HousePointsOutbox(private val core: AppCore, private val outbox: LineOutbox) : QueueFamily {
    private val queue = HouseQueue(core, outbox, QUEUE, { ROW }, ::packetOf) { it }

    init {
        outbox.add(this)
    }

    /** [packet] to the devices [to]; [silent] = nobody is woken for it. */
    fun send(packet: JSONObject, to: List<String>, silent: Boolean) {
        val people = to.filter { it.isNotEmpty() }.distinct()
        if (people.isEmpty()) return
        outbox.deliver(object : DoorPacket {
            override val kind = ROW
            override val anchors = people
            override val notes = false
            override val revoke = false
            override val wakes = !silent
            override fun park(room: String, ack: String?): Boolean {
                val others = queue.load(room).filter { keyOf(it) != keyOf(packet) }
                // A full line refuses the new one: the send stays open.
                if (others.size >= CAP) return false
                val stamped = queue.stamped(packet, ack) ?: return false
                return queue.write(room, JSONArray(others).put(stamped))
            }
            override fun send(room: String, ack: String?): Boolean {
                val lying = queue.load(room).firstOrNull { keyOf(it) == keyOf(packet) } ?: return false
                val entry = queue.entry(lying, queue.waits(ROW, acknowledges = true)) ?: return false
                if (!queue.go(room, WAY, entry)) return false
                queue.went(room, ROW, entry, again = false) { taken(room, lying) }
                return true
            }
        })
    }

    /** Another system stands in [house]: nothing of the old one, [system], still goes out but the word of its end. */
    fun forget(house: String, system: String) {
        for (room in outbox.houseRooms()) outbox.onThread(room) {
            val lying = queue.load(room)
            val kept = lying.filterNot { it.member("spaceId") == house && isOf(it, system) }
            if (kept.size < lying.size) queue.write(room, JSONArray(kept))
        }
    }

    private fun isOf(packet: JSONObject, system: String): Boolean {
        fun of(kind: String, item: JSONObject?): Boolean = item?.member(if (kind == "system") "id" else "system") == system
        if (packet.optString("kind") == "system" && packet.optJSONObject("item")?.optBoolean("deleted") == true) return false
        if (packet.optString("kind") != "bundle") return of(packet.optString("kind"), packet.optJSONObject("item"))
        val rows = packet.optJSONArray("item") ?: return false
        return (0 until rows.length()).any { of("entry", rows.optJSONObject(it)?.optJSONObject("item")) }
    }

    private fun taken(room: String, packet: JSONObject) {
        queue.write(room, JSONArray(queue.load(room).filter { keyOf(it) != keyOf(packet) }))
    }

    /** `pointsSendingKey`. */
    private fun keyOf(packet: JSONObject): String = "${packet.optString("kind")}:${packet.optString("id")}"

    /** `housePointsWire`: the receipt marks stay here. */
    private fun packetOf(lying: JSONObject): JSONObject {
        val packet = JSONObject().put("_t", "house_points")
        for (k in listOf("spaceId", "kind", "id", "item")) packet.put(k, lying.opt(k) ?: JSONObject.NULL)
        return if (lying.opt("relay") == true) packet.put("relay", true) else packet
    }

    private fun closed(packet: JSONObject): Boolean =
        core.askHouse("roles", "isSpaceDead", JSONObject().put("spaceId", houseText(packet.opt("spaceId")))) == true

    override fun askCandidates(room: String, target: String): List<Pair<String?, String>> = queue.askIds(room).map { ROW to it }

    /** `flushHousePoints`; what a closed house left lying goes with it. */
    override fun flush(room: String) {
        val lying = queue.load(room)
        if (lying.isEmpty()) return
        lying.filter(::closed).forEach { taken(room, it) }
        if (!outbox.lineOpen(room)) return
        val sent = queue.flush(room, ROW, acknowledges = true, { taken(room, it) }) { _, e ->
            outbox.resend(room, ROW, e.ob, e.attempts, "queue") { queue.go(room, WAY, e) }
        }
        if (sent > 0) Log.i(TAG, "${room.takeLast(8)} house points sent again n=$sent")
    }

    /** `removeHousePointsByAckIds`. */
    override fun acked(room: String, ids: List<String>) = queue.acked(room, ids)

    private companion object {
        const val TAG = "HousePointsOutbox"
        const val QUEUE = "house-points"
        const val ROW = "house-points"
        const val WAY = "sendHousePoints"
        const val CAP = 500
    }
}
