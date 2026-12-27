package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.day.HouseholdList
import eu.aregoland.app.day.HouseholdSend
import eu.aregoland.app.day.member
import eu.aregoland.app.day.provenOn
import eu.aregoland.app.people.ShareGate
import eu.aregoland.app.people.ShareNotices
import eu.aregoland.core.AppCore
import org.json.JSONObject

/**
 * The household's shopping list in (card 5 5.62, 4477zy) — the web's
 * `onShoppingList` (`use-p2p-handlers.ts`). The sender is proven on the line
 * and a member; into my roster come only people I know; a new household waits
 * for my „Annehmen" ([ShareGate]). The list itself is merged by the core.
 *
 * `yes` once it lies here or waits for my yes, `never` when a resend would end
 * the same way, `not-yet` while the sender is not proven — then it keeps it.
 */
class ShoppingInbox(
    private val core: AppCore,
    notices: ShareNotices,
    send: HouseholdSend,
    me: () -> String?,
) : PacketTaker {
    private val shares = ShareGate(core, me, notices::waiting)
    private val list = HouseholdList(core, send)

    override fun take(handler: String, room: String, peer: String?, packet: JSONObject): String? {
        if (handler != HANDLER) return null
        val (verdict, why) = try {
            taken(peer, packet)
        } catch (t: Exception) {
            Log.w(TAG, "${room.takeLast(8)} shopping list not taken, receipt withheld", t)
            return "not-yet"
        }
        Log.i(TAG, "${room.takeLast(8)} shopping list: $why ($verdict)")
        return verdict
    }

    private fun taken(peer: String?, p: JSONObject): Pair<String, String> {
        val sent = p.member("payload") as? JSONObject ?: return "never" to "malformed"
        val sender = p.member("senderDeviceId") as? String ?: ""
        if (!core.provenOn(peer)(sender)) return "not-yet" to "sender not proven on this line"
        val members = list.known(sent.optJSONArray("members"), peer)
        if (!list.fromMember(sender, members)) return "never" to "sender is no member"
        val payload = JSONObject(sent.toString()).put("members", members)
        val share = JSONObject().put("kind", HouseholdList.KIND).put("objectId", HouseholdList.OBJECT).put("fromDeviceId", sender)
            .put("peerId", peer).put("title", "")
        // The web's payload: a waiting list is taken later as if it came then.
        val parked = JSONObject().put("payload", payload).put("senderDeviceId", sender).put("scope", JSONObject.NULL)
        return when (shares.gate(share, parked, list.memberHere(sender), core.provenOn(peer))) {
            "apply" -> {
                list.takeDirect(payload)
                "yes" to "filed"
            }
            "held" -> "yes" to "waits for my yes"
            "full" -> "not-yet" to "too much waits for my yes already"
            else -> "never" to "declined before or not taken from this sender"
        }
    }

    private companion object {
        const val TAG = "ShoppingInbox"
        /** The packet table's handler (card 0 `packetrx`). */
        const val HANDLER = "shoppingListCb"
    }
}
