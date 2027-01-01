package eu.aregoland.app.house

import android.util.Base64
import android.util.Log
import eu.aregoland.app.live.LineSelf
import eu.aregoland.core.AppCore
import eu.aregoland.core.PeerOlmMessage
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.Executors

/**
 * What a house sends me (card 6 6.23, covers 4478cw, 4478cx, 4478cy) — the
 * web's `space_sync_enc` and `space_sync_request` (`use-inbox-listener.ts`).
 *
 * An envelope is sealed for this device in the 1:1 session and comes over the
 * line to the house's own node ([HouseNodes]), from nowhere else: what our server
 * still hands on of a house is not taken (4478gs). The order is the web's: open (card 6 `line`
 * `spaceSyncEnvelopeSender`, `spaceSyncOpened`), the sender counts as awake,
 * then the core says what the message is ([AppCore.houseMessage]): a closing
 * and its receipt, a removal, a leave and its answer, a member's name, AL-ID
 * or wake wish — or a state. A state changes what `sync` `applyHouseSync`
 * says, and so does what other cards keep of it ([AppCore.houseFollow]): the
 * read mark of a channel that arrived for the first time, the sender's AL-ID,
 * the timetable, the holidays, the children's times.
 *
 * The sender is always the id the envelope's session proves, never a field of
 * the message. All of it runs one after the other; what has to be sent goes
 * to [HouseLine].
 *
 * The house's node speaks too (4478eb, the web's `node-member-line.ts`): its
 * `node_olm_from` is opened by the core only for a node the house's grant
 * names. A state it sends (`house_sync`) goes the way of a member's, with the
 * node as its proven sender; the tasks it kept (`room_tasks`) are the core's to
 * judge ([AppCore.houseTasksFromNode], 4478au), and so are the points
 * (`house_points`, [HousePoints]) and the channel keys it hands on
 * (`sender_key_from_node`).
 *
 * A member's channel key (`space_sender_key_share`, 4478ax) comes there too; the
 * core opens and keeps it ([AppCore.houseKeyTaken]).
 *
 * A state from an own device comes by the pot `own_house` ([OwnHousePot],
 * 4478dc), that device as its sender, and is judged like any other.
 */
class HouseInbox(
    private val core: AppCore,
    private val self: LineSelf,
    /** Something of this sender arrived just now: it is awake. */
    private val alive: (String) -> Unit,
    private val line: HouseLine,
    /** 4478cz: the houses' own lines — the one way in. */
    private val nodes: HouseNodes,
) {
    /** 6791bd: the points of the houses, for what a node keeps of them. */
    var points: HousePoints? = null

    private val runner = Executors.newSingleThreadExecutor { r -> Thread(r, "house-inbox").apply { isDaemon = true } }

    init {
        nodes.onFrame = { frame -> take(frame.optString("type"), frame) }
    }

    /** Our server's roomless frames: who signed in, and which houses have a node. Never what a house says. */
    fun onFrame(type: String, frame: JSONObject) {
        if (type == "auth_ok") return nodes.look()
        if (type == "space_node_registered" || type == "space_node_revoked") {
            val house = (frame.optJSONObject("node") ?: frame).opt("space_id") as? String ?: return
            nodes.listed(house)
        }
    }

    private fun take(type: String, frame: JSONObject) {
        // 4478gy: what the house's meta room says of its version names the house by its room.
        val room = frame.optString("room")
        if (room.startsWith(META_ROOM)) return line.metaFrame(room.removePrefix(META_ROOM), frame)
        // A key's envelope names its house itself.
        val house = (frame.opt("space_id") ?: frame.optJSONObject("payload")?.opt("space_id")) as? String ?: return
        log(house, "$type over the house's line")
        when (type) {
            "space_sync_enc" -> {
                val envelope = frame.optJSONObject("enc") ?: return
                val notice = frame.opt("notice") == true
                val report = frame.opt("report") == true
                run(house) { take(house, envelope, notice, report) }
            }
            "space_sync_request" -> {
                val asker = (frame.opt("requester_id") as? String)?.takeIf { it.isNotEmpty() } ?: return
                run(house) { answer(house, asker, JSONObject(core.houseAsked(house, asker, line.side))) }
            }
            "space_sender_key_share" -> {
                val envelope = frame.optJSONObject("payload") ?: return
                run(house) {
                    val me = self.me() ?: return@run
                    keyCame(house, JSONObject(core.houseKeyTaken(envelope.toString(), me, self.olm, line.side)))
                }
            }
            "node_olm_from" -> run(house) { nodeSaid(house, frame) }
        }
    }

    /** [state] as the own device [from] holds the house. */
    fun fromOwnDevice(house: String, from: String, state: String) = run(house) { self.me()?.let { apply(house, from, it, state) } }

    private fun run(house: String, job: () -> Unit) = runner.execute {
        try {
            job()
        } catch (e: Exception) {
            Log.w(TAG, "${house.takeLast(8)} not taken: ${e.javaClass.simpleName}")
        }
    }

    /** What came of a message: said, and what it asks for sent. */
    private fun answer(house: String, peer: String, came: JSONObject) {
        val send = came.optJSONArray("send")
        log(house, "${peer.takeLast(8)}: ${came.optString("how")}, answers ${send?.length() ?: 0}")
        line.send(house, send)
        if (came.optString("how") == "closed") line.owedSoon()
    }

    private fun take(house: String, envelope: JSONObject, notice: Boolean, report: Boolean) {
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
        // The house is the envelope's; the text stays the sender's own unless it names another.
        val message = if (inner == house) text else state.put("space_id", house).toString()
        val came = JSONObject(core.houseMessage(house, sender, me, notice, report, message, self.olm, line.side))
        if (came.optString("how") == "state") apply(house, sender, me, message) else answer(house, sender, came)
    }

    /** `applyIncomingNodeOlm`: what the house's node says, by its kind. */
    private fun nodeSaid(house: String, frame: JSONObject) {
        val me = self.me() ?: return
        val came = line.nodeMessage(frame) ?: return log(house, "node message not opened: no session")
        val how = came.optString("how")
        if (how != "opened") return log(house, "node message not taken: $how")
        val node = came.getString("node")
        val kind = came.optString("kind")
        if (kind == "room_tasks") {
            val done = JSONObject(core.houseTasksFromNode(house, came.getString("message"), me, line.side))
            return log(house, "node ${node.takeLast(8)}: house tasks, taken ${done.opt("taken")}, waiting ${done.opt("waiting")}")
        }
        if (kind == "house_points") {
            log(house, "node ${node.takeLast(8)}: house points")
            points?.fromNode(house, node, came.getString("message"))
            return
        }
        if (kind == "sender_key_from_node") return keyCame(house, JSONObject(core.houseKeyFromNode(house, node, came.getString("message"), me, line.side)))
        if (kind != "house_sync") return log(house, "node ${node.takeLast(8)}: $kind, nobody takes it here yet")
        val state = JSONObject(came.getString("message")).optJSONObject("state") ?: return log(house, "node ${node.takeLast(8)}: $kind without a state")
        // Only the house it names crosses to the rule, never the whole state.
        val probe = JSONObject().put("state", JSONObject().put("space_id", state.opt("space_id") ?: JSONObject.NULL))
        if (core.askHouse("roles", "houseSyncStateFor", JSONObject().put("msg", probe.toString()).put("spaceId", houseText(house))) == null) {
            return log(house, "node ${node.takeLast(8)}: a state of another house")
        }
        apply(house, node, me, state.toString())
    }

    /** What became of a channel key; never the key itself. */
    private fun keyCame(house: String, came: JSONObject) =
        log(house, "key of ${came.optString("sender").takeLast(8)} for channel ${came.optString("channel").takeLast(8)}: ${came.optString("how")}")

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
        val send = JSONArray(core.houseShown(house, out.toString()))
        log(house, "state from ${sender.takeLast(8)}: $how, stored ${out.opt("stored")}, answers ${send.length()}")
        line.send(house, send)
    }

    private fun log(house: String, text: String) { Log.i(TAG, "${house.takeLast(8)} $text") }

    private companion object {
        const val TAG = "HouseInbox"
        const val META_ROOM = "space-meta:"
    }
}
