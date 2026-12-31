package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.house.HouseLine
import eu.aregoland.core.AppCore
import org.json.JSONObject

/**
 * A house's tasks in (card 6 6.34 „Native", cover 4478au) — the web's
 * `onRoomTask*` (`use-p2p-handlers.ts`). The sender is the device the line
 * proves, never a name in the packet; whether it may change what it sends is
 * the core's ([AppCore.houseTaskTaken]). `yes` once taken in, `never` when the
 * house's rules refuse it — a resend would end the same way.
 */
class HouseTaskInbox(
    private val core: AppCore,
    private val line: HouseLine,
    private val me: () -> String?,
) : PacketTaker {
    override fun take(handler: String, room: String, peer: String?, packet: JSONObject): String? {
        if (handler !in HANDLERS) return null
        val mine = me()
        if (peer.isNullOrEmpty() || mine == null) return "not-yet"
        return try {
            val taken = core.houseTaskTaken(packet.toString(), peer, mine, line.side)
            Log.i(TAG, "${room.takeLast(8)} ${packet.optString("_t")}: ${if (taken) "taken" else "refused by the house's rules"}")
            if (taken) "yes" else "never"
        } catch (e: Exception) {
            Log.w(TAG, "${room.takeLast(8)} ${packet.optString("_t")} not taken, receipt withheld", e)
            "not-yet"
        }
    }

    private companion object {
        const val TAG = "HouseTaskInbox"
        /** The packet table's handlers (card 0 `packetrx`). */
        val HANDLERS = setOf("roomTaskUpsertCb", "roomTaskRemoveCb", "roomTaskCommentCb")
    }
}
