package eu.aregoland.app.house

import android.util.Base64
import android.util.Log
import eu.aregoland.app.live.LineSelf
import eu.aregoland.core.AppCore
import eu.aregoland.core.PeerOlmMessage
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.Executors

/**
 * A house's full state in (card 6 6.23, cover 4478cw) — the web's
 * `space_sync_enc` (`use-inbox-listener.ts`): a member's change to a house,
 * sealed for this device in the 1:1 session and laid into its own inbox.
 *
 * The order is the web's: open (card 6 `line` `spaceSyncEnvelopeSender`,
 * `spaceSyncOpened`), the sender counts as awake, the marks `notice` and
 * `report` — they pass a block on the server, so no state is taken out of
 * them —, a sender whose removal is proven here is not heard, then the state.
 * What it changes is the core's alone (`sync` `applyHouseSync`), and so is
 * what other cards keep of it ([AppCore.houseFollow]): the read mark of a
 * channel that arrived for the first time, the sender's AL-ID, the timetable,
 * the holidays, the children's times.
 *
 * The sender is always the id the envelope's session proves, never a field of
 * the state. The states are applied one after the other.
 *
 * Not taken yet: the messages with a `kind` (a house closed, a member removed
 * or gone, a name, a wake wish) and the answers a state asks for.
 */
class HouseInbox(
    private val core: AppCore,
    private val self: LineSelf,
    /** Something of this sender arrived just now: it is awake. */
    private val alive: (String) -> Unit,
) {
    private val runner = Executors.newSingleThreadExecutor { r -> Thread(r, "house-inbox").apply { isDaemon = true } }

    /** The line's roomless frames. */
    fun onFrame(type: String, frame: JSONObject) {
        if (type != "space_sync_enc") return
        val house = frame.opt("space_id") as? String ?: return
        val envelope = frame.optJSONObject("enc") ?: return
        val marked = frame.opt("notice") == true || frame.opt("report") == true
        runner.execute {
            try {
                take(house, envelope, marked)
            } catch (e: Exception) {
                Log.w(TAG, "${house.takeLast(8)} not taken: ${e.javaClass.simpleName}")
            }
        }
    }

    private fun take(house: String, envelope: JSONObject, marked: Boolean) {
        val me = self.me() ?: return
        val sender = core.askHouse(
            "line", "spaceSyncEnvelopeSender",
            JSONObject().put("senderDeviceId", houseText(envelope.opt("sender_device_id"))).put("myDeviceId", houseText(me)),
        ) as? String ?: return log(house, "not opened: own or no sender")
        val text = open(house, sender, envelope) ?: return
        val state = JSONTokener(text).nextValue() as? JSONObject
        val inner = state?.opt("space_id")
        if (state == null || core.runHouse("line", "spaceSyncOpened", JSONObject().put("spaceId", houseText(inner))) != true) {
            return log(house, "not opened: no house in it")
        }
        alive(sender)
        if (state.has("kind")) return log(house, "message ${(state.opt("kind") as? String).orEmpty().take(MAX_KIND)} not taken here yet")
        if (marked) return log(house, "a state under a mark: refused")
        val who = JSONObject().put("spaceId", houseText(house)).put("deviceId", houseText(sender))
        if (core.runHouse("roles", "currentSpaceRemoval", who, act = true).let { it != null && it != "null" }) {
            return log(house, "from a removed member ${sender.takeLast(8)}: refused")
        }
        // The house is the envelope's; the text stays the sender's own unless it names another.
        apply(house, sender, me, if (inner == house) text else state.put("space_id", house).toString())
    }

    /** The 1:1 open (`openOneToOne`); null when it stays shut. */
    private fun open(house: String, sender: String, envelope: JSONObject): String? {
        val sealed = envelope.optJSONObject("olm_message") ?: return null.also { log(house, "not opened: no message") }
        val kind = (sealed.opt("type") as? Number)?.toInt() ?: return null.also { log(house, "not opened: no message") }
        val body = (sealed.opt("body") as? String)?.let { runCatching { Base64.decode(it, Base64.DEFAULT) }.getOrNull() }
            ?: return null.also { log(house, "not opened: no message") }
        val olm = self.olm ?: return null.also { log(house, "not opened: no sessions here") }
        return try {
            olm.decrypt(sender, PeerOlmMessage(kind.toUInt(), body), System.currentTimeMillis().toDouble()).plaintext.toString(Charsets.UTF_8)
        } catch (e: Exception) {
            log(house, "not opened from ${sender.takeLast(8)}: ${e.javaClass.simpleName}")
            null
        }
    }

    private fun apply(house: String, sender: String, me: String, state: String) {
        val clock = System.currentTimeMillis().toString()
        val args = JSONObject().put("msg", state).put("sender", houseText(sender)).put("me", houseText(me))
            .put("accountKey", core.ownAccountKey() ?: JSONObject.NULL).put("clock", clock)
        val out = core.runHouse("sync", "applyHouseSync", args, act = true, olm = self.olm) as? JSONObject ?: throw IllegalStateException("no answer")
        val how = out.optString("how")
        if (how == "refused") return log(house, "state from ${sender.takeLast(8)} refused: ${out.optString("why")}")
        core.housePlatform { answers -> core.houseFollow(house, sender, out.toString(), clock, answers) }
        log(house, "state from ${sender.takeLast(8)}: $how, stored ${out.opt("stored")}, answers due ${out.optJSONArray("send")?.length() ?: 0}")
    }

    private fun log(house: String, text: String) { Log.i(TAG, "${house.takeLast(8)} $text") }

    private companion object {
        const val TAG = "HouseInbox"
        const val MAX_KIND = 32
    }
}
