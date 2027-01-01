package eu.aregoland.app.account

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.DayTasks
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The stored family rounds of my children (card 2 `familyRound`, the web's
 * `family-round.ts`): one from the child over the line
 * ([eu.aregoland.app.live.FamilyRoundInbox]), or one an own device already
 * holds (pot [POT], 4476bs). Shape and newest-wins are the core's.
 */
internal class FamilyRounds(private val core: AppCore) {
    fun list(): List<JSONObject> {
        val all = JSONArray(core.ask(CARD_ACCOUNT, "familyRound", JSONObject().put("q", "all")) as String)
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }
    }

    /** `applyIncomingFamilyRound`: whether the round was newer and lies here now. */
    fun incoming(round: JSONObject): Boolean = apply("incoming", round)

    /** The pot's `applyUpsert`: an own device's round, the same rule. */
    fun fromOwnDevice(round: JSONObject): Boolean = apply("potUpsert", round)

    /** Whether exactly this round is what the store holds (`getFamilyRoundExact`). */
    fun holds(round: JSONObject): Boolean {
        val q = JSONObject().put("q", "exact").put("child", round.optString("childId"))
        val text = core.ask(CARD_ACCOUNT, "familyRound", q).orNull() as? String ?: return false
        return JSONObject(text).optString("updatedAt") == round.optString("updatedAt")
    }

    /** The core asks `Date.parse` of a stamp it does not read. */
    private fun apply(op: String, round: JSONObject): Boolean {
        val answers = JSONObject()
        repeat(MAX_ROUNDS) {
            val action = JSONObject().put("op", op).put("round", round.toString()).put("answers", answers)
            val out = JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("familyRound", action).toString())).nextValue() as? JSONObject
                ?: throw IllegalStateException("family round: no answer")
            val need = out.optJSONArray("need") ?: return out.optBoolean("taken")
            for (i in 0 until need.length()) {
                val n = need.getJSONObject(i)
                val stamp = (n.optJSONArray("args")?.opt(0) as? String)?.let { JSONTokener(it).nextValue() as? String }
                answers.put(n.getString("key"), stamp?.let { DayTasks.stampMs(it) } ?: JSONObject.NULL)
            }
        }
        throw IllegalStateException("family round: the core keeps asking")
    }

    companion object {
        const val POT = "family_round"
        private const val MAX_ROUNDS = 4
    }
}
