package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.account.FamilyRounds
import eu.aregoland.app.account.noteForOwnDevices
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.day.member
import eu.aregoland.app.day.provenOn
import eu.aregoland.core.AppCore
import org.json.JSONObject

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
    private val rounds = FamilyRounds(core)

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
        if (!rounds.incoming(round)) return "yes" to "nothing newer in it"
        core.noteForOwnDevices(FamilyRounds.POT, child, round.member("updatedAt") as? String ?: "")
        taken()
        return "yes" to "filed"
    }

    private companion object {
        const val TAG = "FamilyRoundInbox"

        /** The packet table's handler (card 0 `packetrx`). */
        const val HANDLER = "familyRoundCb"
    }
}
