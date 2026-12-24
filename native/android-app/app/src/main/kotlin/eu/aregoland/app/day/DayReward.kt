package eu.aregoland.app.day

import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/** One part of what the reward card says under the points; [say] is the text's key under `reward.`. */
data class RewardSaid(val say: String, val count: Int, val active: Int, val goal: Int)

/** The reward card of „Tag": all points so far and what stands under them. */
data class DayRewardCard(val points: Int, val said: List<RewardSaid>)

/**
 * The reward for done tasks (card 5 5.64, cover 4477wy) — the web's
 * `task-rewards.ts` as `DayView.tsx` uses it. The points are read from the
 * done tasks each time, nothing counts them; what a week that is over was
 * worth is written down once (`rwSettleWeeks`) and only grows. Every rule is
 * the core's (`rewards.rs`); a write is noted for the own devices by
 * [TaskStore] (`rewardChanged`).
 */
class DayReward internal constructor(private val core: AppCore, private val store: TaskStore) {

    /** The card on [date]; null on any other day than [today] (it is a running total, no day's value) and while it is switched off. */
    fun card(date: String, today: String = DayView.today()): DayRewardCard? {
        val me = core.myDeviceId()
        val activity = store.ask(
            "rwActivity",
            JSONObject().put("tasks", store.ask("load") ?: JSONArray()).put("myDeviceId", me ?: undefMark()).put("own", JSONArray(store.ownIds(me))),
        ) ?: return null
        store.act("rwSettleWeeks", JSONObject().put("activity", activity))
        if (date != today) return null
        val config = store.ask("rwLoad") as? JSONObject ?: return null
        if (config.member("enabled") != true) return null
        val scheme = config.member("scheme") ?: return null
        val stats = store.ask(
            "rwCompute",
            JSONObject().put("activity", activity).put("scheme", scheme).put("today", today).put("ledger", config.member("ledger") ?: undefMark()),
        ) as? JSONObject ?: return null
        val said = store.ask("rwSaid", JSONObject().put("stats", stats).put("scheme", scheme)) as? JSONArray ?: JSONArray()
        return DayRewardCard(
            stats.optInt("totalPoints"),
            (0 until said.length()).mapNotNull { said.optJSONObject(it) }.map { RewardSaid(it.optString("say"), it.optInt("count"), it.optInt("active"), it.optInt("goal")) },
        )
    }
}

/**
 * A guardian's reward setting taken over on the child's device
 * (`applyGuardianRewardSetting`, Aras 2944q): whether the value changed, null
 * for one the core does not read (strictly: an unknown field, a bound).
 */
internal fun AppCore.applyGuardianReward(payload: String): Boolean? {
    val store = TaskStore(this)
    val setting = store.ask("rwParseGuardian", JSONObject().put("raw", payload)) ?: return null
    return store.act("rwApplyGuardian", JSONObject().put("s", setting)) == true
}
