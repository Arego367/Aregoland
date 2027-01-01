package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.account.CoGuardians
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.day.provenOn
import eu.aregoland.app.people.ContactBlock
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.backfillContactChats
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import eu.aregoland.core.ChangeListener
import eu.aregoland.core.PairNote
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * The pair rooms this device stands in (card 0 App Module.md 0.133, „The pair
 * rooms"; cover 6147, part 6147e) — the web's cold start in
 * `BackgroundPiece.tsx` (`startPersistedConnections`: one pair room per
 * persisted 1:1 chat, `connect-stagger.ts` spreading the joins) and the room
 * counts of `p2p-manager.ts` (`roomCountAfter`, `peerPresenceOf`).
 *
 * The rooms are the `roomId`s of card 4's chats that name a pair (`a:b`) —
 * the core's list, no list of our own — and those of my children's other
 * guardians, who need be no chat of mine (6838). [start] joins them spread by the
 * core's stagger (`line` `staggerPlan`: the first at once, the rest 150 ms
 * apart, all within 2.5 s); a chat that appears or goes while the rooms stand
 * is joined or left at once ([refresh], on every change of card 4). [stop]
 * leaves them all, which closes the line (Vision rule 140): the app holds the
 * line while it is in front; a message to a phone in the background comes by
 * the wake (4480a, 6147q).
 *
 * Somebody who is no contact of mine, like a fellow member of a house, has no
 * room standing (4478au). It opens when I have something for them ([reach],
 * the web's `manager.connect` before a send) and stays while the app is in
 * front; and when the server says they wait in it alone ([knock],
 * `pair-knock.ts`): then for a moment, and the line's gate judges what comes.
 *
 * What each room's notes say is kept per room ([state]): joined or not, the
 * peers in it and whether the other side stands on its line, counted by the
 * core's `roomCount` and read by its `presence`; a room the server cut by a
 * block (`Refused`, 1831) or refused (`Rejected`) is not joined again until
 * the next [start]. The peer links (6147g) read [presence] before they offer.
 */
class PairRooms(
    private val core: AppCore,
    private val line: PairLineHost,
) {
    /** What one room's notes said. */
    data class Room(
        val joined: Boolean = false,
        val peersInRoom: Double? = null,
        val otherSideOnLine: Boolean? = null,
        /** `refused` (a block) or the server's rejection reason: not joined again until the next start. */
        val shut: String? = null,
    )

    private val rooms = ConcurrentHashMap<String, Room>()
    private val timer = Executors.newSingleThreadScheduledExecutor { Thread(it, "aregoland-pairrooms").apply { isDaemon = true } }
    private val pending = mutableListOf<ScheduledFuture<*>>()
    private var running = false
    private var stopHearing: (() -> Unit)? = null
    private var watch: ULong? = null

    /** Rooms opened for a send, and those open for a knock with the timer that leaves them. */
    private val reached = HashSet<String>()
    private val knocked = HashMap<String, ScheduledFuture<*>>()
    private val block = ContactBlock(core)
    private val holdMs: Long by lazy { (deliveryAsk(JSONObject().put("q", "knockNames")) as JSONObject).getLong("holdMs") }

    /** The rooms something of mine waits for; asked off the main thread at each [start]. */
    @Volatile
    var owed: () -> List<String> = { emptyList() }

    /** `PAIR_PEER_PRESENT_EVENT`: the other side stands in this room (4477aaq); called on the reader thread. */
    @Volatile
    var onPresent: (room: String) -> Unit = {}

    /** Joins the rooms of the chats, spread by the core's stagger, and keeps them current while running. */
    @Synchronized
    fun start() {
        if (running) return
        running = true
        stopHearing = line.listen(::heard)
        watch = core.subscribe(object : ChangeListener {
            override fun changed(card: UByte) {
                // Nothing may leave a callback the core calls (4477ay); the work runs on our own thread.
                if (card == CARD_PEOPLE) runCatching { timer.execute { refresh() } }
            }
        })
        rooms.clear()
        val plan = runCatching { staggerPlan(wanted()) }.getOrElse {
            Log.w(TAG, "no room list: ${it::class.simpleName}")
            emptyList()
        }
        // 6147hf: which pair rooms this start joins (tag PairRooms), so „no channel“ reads as no room, no peer or no offer.
        Log.i(TAG, "start: ${plan.size} pair rooms")
        for ((room, delayMs) in plan) {
            rooms[room] = Room()
            pending += timer.schedule({ joinIfWanted(room) }, delayMs, TimeUnit.MILLISECONDS)
        }
        // Contacts an earlier run took without a chat; a new one is joined by the watch above.
        timer.execute { runCatching { core.backfillContactChats(NameFacts(core).contacts()) }.onFailure { Log.w(TAG, "chats not made: ${it::class.simpleName}") } }
        timer.execute { runCatching { owed().forEach(::reach) }.onFailure { Log.w(TAG, "waiting rooms not joined: ${it::class.simpleName}") } }
    }

    /** Something goes to the other side of [room]: joined when it does not stand yet. */
    @Synchronized
    fun reach(room: String) {
        if (!running || !room.contains(':')) return
        reached += room
        knocked.remove(room)?.cancel(false)
        open(room, "to send")
    }

    /** The server's `pair_knock`: [peer] waits alone in the pair room with me. What it does is the core's (`knockVerdict`). */
    fun knock(peer: String) = timer.execute {
        runCatching { answer(peer) }.onFailure { Log.w(TAG, "knock not answered: ${it::class.simpleName}") }
    }

    @Synchronized
    private fun answer(peer: String) {
        if (!running) return
        val me = core.myDeviceId() ?: return
        val room = deliveryAsk(JSONObject().put("q", "knockRoom").put("me", me).put("peer", peer)) as? String ?: return
        // Every room this device keeps by itself stands already or belongs to a chat; anybody else is unknown here.
        val kept = deliveryAsk(JSONObject().put("q", "knockKept").put("chatRoom", room in reached || room in wanted()).put("unknown", true).put("vouched", false)) == true
        val verdict = deliveryAsk(
            JSONObject().put("q", "knockVerdict").put("blocked", block.isBlocked(peer)).put("held", room in knocked)
                .put("connected", rooms[room]?.joined == true).put("kept", kept).put("open", knocked.size),
        ) as? String
        Log.i(TAG, "${room.takeLast(8)} knock: $verdict")
        when (verdict) {
            "refreshed" -> open(room, "after a knock")
            "held", "opened" -> {
                knocked.remove(room)?.cancel(false)
                knocked[room] = timer.schedule({ release(room) }, holdMs, TimeUnit.MILLISECONDS)
                open(room, "for a knock")
            }
        }
    }

    /** The knock's moment is over: the room goes, unless it became one this device keeps. */
    @Synchronized
    private fun release(room: String) {
        knocked.remove(room) ?: return
        if (!running || room in reached || runCatching { room in wanted() }.getOrDefault(true)) return
        rooms.remove(room)
        line.leave(room)
    }

    private fun open(room: String, why: String) {
        if (rooms.putIfAbsent(room, Room()) != null) return
        Log.i(TAG, "${room.takeLast(8)} join $why")
        line.join(room)
    }

    /** Leaves every room (the last one gone closes the line). */
    @Synchronized
    fun stop() {
        if (!running) return
        running = false
        pending.forEach { it.cancel(false) }
        pending.clear()
        stopHearing?.invoke()
        stopHearing = null
        watch?.let { core.unsubscribe(it) }
        watch = null
        for (room in rooms.keys) line.leave(room)
        rooms.clear()
        reached.clear()
        knocked.values.forEach { it.cancel(false) }
        knocked.clear()
    }

    /** 4478ak: a child's round was taken (card 2, which [start] does not watch): its other guardian's room, on our own thread. */
    fun refreshSoon() {
        timer.execute { refresh() }
    }

    /** The chats changed: a new pair room is joined at once, a gone one left. */
    @Synchronized
    fun refresh() {
        if (!running) return
        val want = runCatching { wanted().toSet() }.getOrElse { return }
        for (room in want - rooms.keys) {
            rooms[room] = Room()
            Log.i(TAG, "${room.takeLast(8)} new chat: join")
            line.join(room)
        }
        for (room in rooms.keys - want - reached - knocked.keys) {
            rooms.remove(room)
            line.leave(room)
        }
    }

    /** What the notes said about [room], or null when it is not one of ours. */
    fun state(room: String): Room? = rooms[room]

    /** The core's word for the other side (`unknown`, `absent`, `own-only`, `present`; `peerPresenceOf`). */
    fun presence(room: String): String {
        val r = rooms[room]
        val q = JSONObject().put("q", "presence").put("known", r?.joined == true)
            .put("peersInRoom", r?.peersInRoom ?: JSONObject.NULL)
            .put("otherSideOnLine", r?.otherSideOnLine ?: JSONObject.NULL)
        return lineAsk(q) as? String ?: "unknown"
    }

    @Synchronized
    private fun joinIfWanted(room: String) {
        if (running && rooms[room]?.shut == null) {
            Log.i(TAG, "${room.takeLast(8)} join")
            line.join(room)
        }
    }

    /** One note of the line, on its reader thread. */
    private fun heard(note: PairNote) {
        when (note) {
            is PairNote.Joined -> count(note.room, "joined", note.peers, note.otherSide, joined = true)
            is PairNote.PeerJoined -> count(note.room, "peerJoined", note.peers, note.otherSide)
            is PairNote.PeerLeft -> count(note.room, "peerLeft", note.peers, null)
            is PairNote.Refused -> {
                Log.i(TAG, "${note.room.takeLast(8)} join refused")
                rooms.computeIfPresent(note.room) { _, r -> r.copy(joined = false, shut = "refused") }
            }
            is PairNote.Rejected -> rooms.computeIfPresent(note.room) { _, r -> r.copy(joined = false, shut = note.reason) }
            // The line is gone: nobody stands in a room until it is back (the line rejoins them itself).
            is PairNote.LineDown -> rooms.replaceAll { _, r -> r.copy(joined = false, peersInRoom = null, otherSideOnLine = null) }
            is PairNote.LineOpen, is PairNote.Signal -> Unit
        }
    }

    /** `roomCountAfter`: the core counts, a member it leaves out keeps what was known (as the web's spread). */
    private fun count(room: String, event: String, peers: Double?, other: Boolean?, joined: Boolean = false) {
        val before = rooms[room] ?: return
        val q = JSONObject().put("q", "roomCount").put("event", event)
            .put("peers", peers ?: JSONObject.NULL)
            .put("gegenseite", other ?: JSONObject.NULL)
            .put("before", before.peersInRoom ?: JSONObject.NULL)
        val answer = runCatching { lineAsk(q) as JSONObject }.getOrNull() ?: return
        Log.i(TAG, "${room.takeLast(8)} $event peers=${answer.opt("peersInRoom")} otherSide=${answer.opt("otherSideOnLine")}")
        rooms.computeIfPresent(room) { _, r ->
            r.copy(
                joined = r.joined || joined,
                peersInRoom = if (answer.has("peersInRoom")) answer.getDouble("peersInRoom") else r.peersInRoom,
                otherSideOnLine = if (answer.has("otherSideOnLine")) answer.getBoolean("otherSideOnLine") else r.otherSideOnLine,
            )
        }
        if (event != "peerLeft" && runCatching { presence(room) }.getOrNull() == "present") onPresent(room)
    }

    /** The pair rooms of card 4's chats (`a:b`), in the list's order, then those of my children's other guardians (6838), each once. */
    private fun wanted(): List<String> {
        val chats = JSONArray(core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "list")) as String)
        val rooms = (0 until chats.length()).map { chats.getJSONObject(it).optString("roomId") }
        return (rooms + coGuardianRooms()).filter { it.contains(':') }.distinct()
    }

    /**
     * 6838: another guardian of my child need be neither contact nor chat, and
     * the child's family packets come over the pair line all the same. The web
     * opens it on a knock, native only stands in its rooms.
     */
    private fun coGuardianRooms(): List<String> = runCatching {
        val named = CoGuardians(core).ids().ifEmpty { return emptyList() }
        val me = core.myDeviceId() ?: return emptyList()
        val mine = core.provenOn(me)
        val block = ContactBlock(core)
        named.filter { it != me && !mine(it) && !block.isBlocked(it) }
            .mapNotNull { core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "room").put("a", me).put("b", it)) as? String }
    }.getOrElse {
        Log.w(TAG, "no guardian rooms: ${it::class.simpleName}")
        emptyList()
    }

    /** `staggerPlan`: each room with its delay, the core's numbers. */
    private fun staggerPlan(rooms: List<String>): List<Pair<String, Long>> {
        if (rooms.isEmpty()) return emptyList()
        val plan = lineAsk(JSONObject().put("q", "staggerPlan").put("rooms", JSONArray(rooms))) as JSONArray
        return (0 until plan.length()).map { plan.getJSONObject(it).let { s -> s.getString("room") to s.getDouble("delayMs").toLong() } }
    }

    /** One question to card 0's part `line`; its answer is JSON text, read once more. */
    private fun lineAsk(question: JSONObject): Any? = JSONArray("[${core.ask(CARD_APP, "line", question) as String}]").get(0)

    /** The same for card 0's part `delivery`. */
    private fun deliveryAsk(question: JSONObject): Any? = JSONArray("[${core.ask(CARD_APP, "delivery", question) as String}]").get(0)

    private companion object {
        const val TAG = "PairRooms"
    }
}
