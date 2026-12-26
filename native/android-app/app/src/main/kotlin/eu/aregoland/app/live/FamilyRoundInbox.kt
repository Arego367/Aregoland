package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.account.noteForOwnDevices
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.day.DayTasks
import eu.aregoland.app.day.member
import eu.aregoland.app.day.provenOn
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener

/**
 * A child's family round in (card 11 11.75, cover 4478ak) — the web's
 * `onFamilyRound` (`use-p2p-handlers.ts`) with `applyIncomingFamilyRound`
 * (`family-round.ts`). The CHILD alone knows who its guardians are and names
 * them in its round; it is what tells me the other guardian
 * ([eu.aregoland.app.account.CoGuardians]).
 *
 * Taken only from the child itself (the sender proven on the line AND the
 * child or a proven device of it), and only for a child of mine: a round a
 * guardian sends has no authority. Shape and newest-wins are the core's
 * (card 2 `familyRound` `incoming`).
 *
 * `yes` once it is judged — an older round than the one here is judged too;
 * `not-yet` while the sender or the child is not placed (the children's list
 * or the device list can still arrive), then the child keeps it; `never`
 * without a round in it.
 */
class FamilyRoundInbox(
    private val core: AppCore,
    /** A round was taken: the other guardian's pair room may be wanted now. */
    private val taken: () -> Unit,
) : PacketTaker {
    override fun take(handler: String, room: String, peer: String?, packet: JSONObject): String? {
        if (handler != HANDLER) return null
        val (verdict, why) = try {
            judged(peer, packet)
        } catch (t: Exception) {
            Log.w(TAG, "${room.takeLast(8)} family round not taken, receipt withheld", t)
            return "not-yet"
        }
        Log.i(TAG, "${room.takeLast(8)} family round: $why ($verdict)")
        return verdict
    }

    private fun judged(peer: String?, p: JSONObject): Pair<String, String> {
        val round = p.member("round") as? JSONObject ?: return "never" to "malformed"
        val sender = p.member("senderDeviceId") as? String ?: ""
        if (!core.provenOn(peer)(sender)) return "not-yet" to "sender not proven on this line"
        val child = round.member("childId") as? String ?: ""
        if (sender != child && !core.provenOn(sender)(child)) return "not-yet" to "not sent by the child"
        if (child.isEmpty() || core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "isMine").put("id", child)) != true) return "not-yet" to "no child of mine here"
        if (!store(round)) return "yes" to "nothing newer in it"
        core.noteForOwnDevices(POT, child, round.member("updatedAt") as? String ?: "")
        taken()
        return "yes" to "filed"
    }

    /** `applyIncomingFamilyRound`: whether the round was newer and lies here now; the core asks `Date.parse` of a stamp it does not read. */
    private fun store(round: JSONObject): Boolean {
        val answers = JSONObject()
        repeat(MAX_ROUNDS) {
            val action = JSONObject().put("op", "incoming").put("round", round.toString()).put("answers", answers)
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

    private companion object {
        const val TAG = "FamilyRoundInbox"

        /** The packet table's handler (card 0 `packetrx`). */
        const val HANDLER = "familyRoundCb"

        /** The round's pot (`family-round.ts`). */
        const val POT = "family_round"
        const val MAX_ROUNDS = 4
    }
}
