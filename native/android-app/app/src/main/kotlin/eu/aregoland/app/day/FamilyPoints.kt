package eu.aregoland.app.day

import eu.aregoland.app.account.GuardianFacts
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The family points (card 11 11.24, cover 4477xd) — the web's
 * `family-rewards.ts`: a guardian who confirms a done of the own child mints
 * one point, and one comes in from another guardian. What counts, whose point
 * it is, whom it goes to and who may send one is the core's (card 11 part
 * `rewards`); here stand the facts it asks with and the note for the own
 * devices (pot `family_reward`).
 *
 * Blocking (core store): off the main thread.
 */
internal class FamilyPoints(private val core: AppCore, private val store: TaskStore) {
    private val guardians = GuardianFacts(core)

    /**
     * `mintFamilyRewardOnConfirm`: the point for [child]'s done of [task], on
     * a series one per [day]. The award to send, also when it stood here
     * before; null for somebody who is no child of mine.
     */
    fun mint(child: String, task: JSONObject, day: String?): JSONObject? {
        val me = core.myDeviceId() ?: return null
        val mine = rewards(JSONObject().put("q", "mine").put("me", me).put("child", child).put("myChild", linked(child))) == true
        val done = act(
            JSONObject().put("op", "mint").put("child", child).put("task", task.toString()).put("today", day ?: DayView.today())
                .put("occ", day ?: JSONObject.NULL).put("me", me).put("mine", mine),
        ) ?: return null
        val award = json(done.member("award")) as? JSONObject ?: return null
        if (done.optBoolean("told")) stored(award.optString("id"))?.let(::noted)
        return award
    }

    /** `familyRewardTargets`: the child and its other guardians, without my own devices. */
    fun targets(child: String): List<String> {
        val round = round(child)
        val q = JSONObject().put("q", "targets").put("child", child).put("isChild", round == null && childAccount())
            .put("guardians", JSONArray(if (round == null) guardians.guardians() else emptyList<String>()))
        if (round != null) q.put("round", JSONArray(round))
        val own = store.ownIds(core.myDeviceId())
        return texts(rewards(q) as? JSONArray).filter { it.isNotEmpty() && it !in own }.distinct()
    }

    /**
     * `onFamilyReward`: the award in [msg] from the device [line] — `yes` once
     * it lies here, `not-yet` while its sender is not placed as a guardian of
     * the child (the round, a link or the device list can still arrive),
     * `never` for one that has not the shape. [said] hears the reason.
     */
    fun take(msg: JSONObject, line: String?, said: (String) -> Unit): String {
        val award = msg.member("award") as? JSONObject ?: return "never".also { said("malformed") }
        val sender = msg.member("senderDeviceId") as? String ?: ""
        val placed = role(line, sender, award.member("childDeviceId") as? String ?: "")
        if (placed?.member("role") != "guardian") return "not-yet".also { said("sender is no guardian of the child here (${placed?.member("why") ?: placed?.member("role")})") }
        val by = award.member("awardedBy") as? String ?: ""
        if (by != sender && !core.provenOn(sender)(by)) return "not-yet".also { said("not awarded by its sender") }
        val done = act(JSONObject().put("op", "upsert").put("raw", award.toString()))
        val here = stored(award.member("id") as? String ?: "") ?: return "never".also { said("malformed") }
        if (done?.optBoolean("ok") == true) noted(here)
        return "yes"
    }

    /** `pocketMoneySenderRole` (`sender`): `role`, or null with `why`. */
    private fun role(line: String?, sender: String, child: String): JSONObject? {
        val me = core.myDeviceId() ?: return null
        val aliases = texts(core.ask(CARD_ACCOUNT, "childAliases", JSONObject().put("q", "aliases").put("child", child)) as? JSONArray)
        val mine = guardians.guardians()
        val round = round(child)
        val proven = core.provenOn(sender)
        val q = JSONObject().put("q", "sender").put("line", core.provenOn(line)(sender)).put("me", me).put("child", child).put("sender", sender)
            .put("isChild", childAccount()).put("aliases", JSONArray(aliases)).put("linked", JSONArray(aliases.filter(::linked)))
            .put("guardians", JSONArray(mine)).put("proven", JSONArray((listOf(child) + mine + round.orEmpty()).distinct().filter(proven)))
        if (round != null) q.put("round", JSONArray(round))
        return rewards(q) as? JSONObject
    }

    /** `isMyChild`. */
    private fun linked(id: String): Boolean = id.isNotEmpty() && core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "isMine").put("id", id)) == true

    private fun childAccount(): Boolean = OwnFacts(core).childAccount()

    /** `getFamilyRound(child)?.guardianIds`. */
    private fun round(child: String): List<String>? {
        if (child.isEmpty()) return null
        val r = json(core.ask(CARD_ACCOUNT, "familyRound", JSONObject().put("q", "round").put("child", child))) as? JSONObject ?: return null
        return texts(r.optJSONArray("guardianIds"))
    }

    private fun stored(id: String): JSONObject? {
        val all = json(rewards(JSONObject().put("q", "load"))) as? JSONArray ?: return null
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }.firstOrNull { it.optString("id") == id }
    }

    private fun noted(award: JSONObject) = store.noteChanged(POT, award)

    private fun rewards(q: JSONObject): Any? = core.ask(CARD_CIRCLE, "rewards", q).orNull()

    private fun act(a: JSONObject): JSONObject? =
        JSONTokener(core.act(CARD_CIRCLE, JSONObject().put("rewards", a).toString())).nextValue().orNull() as? JSONObject

    /** An answer that is JSON text. */
    private fun json(text: Any?): Any? = (text as? String)?.let { JSONTokener(it).nextValue().orNull() }

    private fun texts(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { a?.opt(it) as? String }

    private companion object {
        /** The ledger's pot (`family-rewards.ts`). */
        const val POT = "family_reward"
    }
}
