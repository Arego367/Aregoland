package eu.aregoland.app.day

import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/** One part of what the reward card says under the points; [say] is the text's key under `reward.`. */
data class RewardSaid(val say: String, val count: Int, val active: Int, val goal: Int)

/** The reward card of „Tag": the points not redeemed yet and what stands under them. */
data class DayRewardCard(val points: Int, val said: List<RewardSaid>)

/**
 * The reward for done tasks (card 5 5.64, cover 4477wy) — the web's
 * `task-rewards.ts` as `DayView.tsx` uses it. The points are what is left to redeem,
 * as on the page „Punkte · Privat" ([OwnPoints]); what a week that is over was
 * worth is written down once (`rwSettleWeeks`) and only grows. Every rule is
 * the core's (`rewards.rs`); a write is noted for the own devices by
 * [TaskStore] (`rewardChanged`).
 */
class DayReward internal constructor(private val core: AppCore, private val store: TaskStore, private val points: OwnPoints) {

    /** The card on [date]; null on any other day than [today] (what is left is no day's value) and while it is switched off. */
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
            points.left() ?: return null,
            (0 until said.length()).mapNotNull { said.optJSONObject(it) }.map { RewardSaid(it.optString("say"), it.optInt("count"), it.optInt("active"), it.optInt("goal")) },
        )
    }
}
