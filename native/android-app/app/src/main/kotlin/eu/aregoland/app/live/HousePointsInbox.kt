package eu.aregoland.app.live

import eu.aregoland.app.house.HousePoints
import org.json.JSONObject

/**
 * A house's points in (card 6 6.142 „Native", 6791bd) — the web's
 * `onHousePoints`. The sender is the device the line proves; which member it
 * speaks for and what that member may write are the core's.
 */
class HousePointsInbox(private val points: HousePoints) : PacketTaker {
    override fun take(handler: String, room: String, peer: String?, packet: JSONObject): String? =
        if (handler != "housePointsCb") null else if (peer.isNullOrEmpty()) "not-yet" else points.taken(packet, peer)
}
