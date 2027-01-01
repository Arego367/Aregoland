package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.live.SyncPot
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * Points between the person's own devices (card 2 2.7.12; cover 4476, part
 * 4476hz) — the web's `initPointsSync` (`points.ts`): my own system and those
 * of groups and houses, what was earned and what was redeemed. The systems
 * first, so an entry finds its own. Which record stands is the core's (card 11
 * part `points`, `synced`).
 */
internal fun pointPots(core: AppCore): List<SyncPot> = listOf(
    PointPot(core, "system", "scope"), PointPot(core, "entry", "id"), PointPot(core, "redemption", "id"),
)

private class PointPot(private val core: AppCore, private val kind: String, private val id: String) : SyncPot("points_$kind") {
    override val late get() = true

    override fun idOf(item: JSONObject) = item.opt(id) as? String

    /** A record that came back here is new again: after `here`. */
    override fun stampOf(item: JSONObject): String {
        val own = if (kind == "redemption") item.member("decidedAt") ?: item.member("askedAt") else item.member("updatedAt")
        return maxOf(own as? String ?: "", item.member("here") as? String ?: "")
    }

    override fun read(): List<JSONObject> {
        val all = core.ask(CARD_CIRCLE, PART, JSONObject().put("q", "list").put("kind", kind)).orNull() as? JSONArray ?: return emptyList()
        return (0 until all.length()).mapNotNull { all.optJSONObject(it)?.onWire() }
    }

    override fun take(item: JSONObject) = act(JSONObject().put("op", "synced").put("kind", kind).put("item", item))

    override fun drop(id: String) = act(JSONObject().put("op", "drop").put("kind", kind).put("id", id))

    /** „known" = what stands here stands rightly: taken. Asked again with whether two ids are one person; nothing is written while the core still asks. */
    private fun act(a: JSONObject): Boolean {
        val answers = JSONObject()
        repeat(MAX_ROUNDS) {
            val done = JSONTokener(core.act(CARD_CIRCLE, JSONObject().put(PART, a.put("answers", answers)).toString())).nextValue() as? JSONObject ?: return false
            val need = done.optJSONArray("need")
            if (need == null) {
                if (done.optString("why") == "storage") throw CoreFault.Store("points not stored")
                return done.optBoolean("ok") || done.optString("why") == "known"
            }
            for (i in 0 until need.length()) {
                val n = need.getJSONObject(i)
                check(n.optString("fn") == "accountProven") { "points: the core asks for ${n.optString("fn")}" }
                val args = n.getJSONArray("args")
                val text = { k: Int -> (args.opt(k) as? String)?.let { JSONTokener(it).nextValue() as? String }.orEmpty() }
                answers.put(n.getString("key"), core.provenOn(text(1))(text(0)))
            }
        }
        error("points: the core kept asking")
    }

    private companion object {
        const val PART = "points"
        const val MAX_ROUNDS = 10
    }
}
