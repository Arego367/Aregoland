package eu.aregoland.app.house

import android.util.Log
import eu.aregoland.app.live.SyncPot
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/** The pot of a person's houses on all own devices (6.140). */
internal const val POT_OWN_HOUSE = "own_house"

/**
 * `own_house` (4478dc, the web's `own-house-mirror.ts`): a house between the
 * person's own devices — its state, my leave, its closing. That is how a second
 * device gets its houses. What is offered, and what counts of an entry, is the
 * core's ([AppCore.houseOwnOffered], [AppCore.houseOwnTake]); a state goes the
 * way of one that came over the house's line ([HouseInbox.fromOwnDevice]).
 * What changed here is sent by [HouseLine] after every change of the houses.
 */
internal class OwnHousePot(private val core: AppCore, private val line: HouseLine, private val inbox: HouseInbox) : SyncPot(POT_OWN_HOUSE) {
    override fun idOf(item: JSONObject) = item.opt("id") as? String

    override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

    override fun read(): List<JSONObject> {
        val all = JSONArray(core.houseOwnOffered(line.side))
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }
    }

    override fun take(item: JSONObject): Boolean {
        val house = idOf(item) ?: return false
        val done = JSONObject(core.houseOwnTake(item.toString(), line.side))
        val how = done.getString("how")
        Log.i("OwnHousePot", "${house.takeLast(8)} from an own device: $how ${done.optString("why")}".trimEnd())
        if (how == "state") inbox.fromOwnDevice(house, done.getString("from"), done.getString("state"))
        return how != "refused"
    }

    /** A house goes by a leave, a removal or its closing, each with a word of its own. */
    override fun drop(id: String) = false
}
