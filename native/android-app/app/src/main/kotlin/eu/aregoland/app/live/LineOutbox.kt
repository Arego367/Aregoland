package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import eu.aregoland.core.PeerPacket
import eu.aregoland.core.PeerSent
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * The 1:1 text through the core's delivery door and its travelling queue
 * (card 0 App Module.md 0.135, „The delivery queue on the line"; cover 6147,
 * part 6147bg) — the web's `fanOutText` (`message-fanout.ts`) over
 * `deliver` (`delivery-pipeline.ts`), the text orders of `chats.ts`
 * (`savePendingMessage`, `removePendingMessages`), the reconnect flush of
 * `use-p2p-handlers.ts` (`flushPending`, the 1:1 branch) and `onDeliveryAck`.
 *
 * Every rule is card 0 part `delivery`'s: the targets (`targetsFor` with
 * card 0 `calltargets` `collect`), the door's steps (`doorStart`/`doorNext`:
 * `mint`, `park`, `note`, `send`, `unpark`), the queue (`qEnqueue`,
 * `qLoadOf`, `qRemove`, `qDeadlines`, `qMayDeliver`, `qBrakeTurn`,
 * `qAttempt`, `qFlush`), the ledger (`parked`, `reached`, `flush`), the
 * contact line's memory (`cRecord`, `cMark`, `cRecent`, `cDueIn`, `cUnmark`,
 * `cForget`), the resend spacing (`resendOpen`, `noteSend`) and the ends
 * (`tryingEndedFor`, `quietAfterFor`). The bytes go through
 * [PeerLinks.sendPacket] (`send`, the same row as the web).
 *
 * The wake goes through [LineWake] (6147bq). Not here yet: the mirror to own devices and the pots'
 * sync (4476bq), the ask before a resend (`delivery_have`, 6147bk), group
 * texts (6147bm).
 */
/**
 * A further queue of the travelling pot that resends on the same line (4477oi,
 * the web's ask sources, flush chains, receipt handlers and contact
 * rebuilders): the calendar and the shared tasks (4477rb). Every call runs on the outbox's thread.
 */
interface QueueFamily {
    /** The ask-before-resend candidates of [target]'s waiting orders: kind (its row) and receipt id. */
    fun askCandidates(room: String, target: String): List<Pair<String?, String>>
    /** The resend of [room]'s waiting orders — after the text's, once any ask has settled. */
    fun flush(room: String)
    /** A receipt (or a „have" answer) for [ids] on [room] — before the queue clears them. */
    fun acked(room: String, ids: List<String>)
    /** The delta answer's rebuilder for a history entry of [kind]: "sent", "gone" or "failed"; null = not this family's. */
    fun rebuild(room: String, kind: String, key: String): String? = null
}

/** One packet of a kind other than the 1:1 text, as the door's steps need it ([LineOutbox.deliver], 4477nv). */
interface DoorPacket {
    /** Its row of the delivery table (`calendar`, `calendar-revoke`). */
    val kind: String
    /** The device ids it is for (the door's anchors). */
    val anchors: List<String>
    /** Whether the wire notes its sends in the contact line (`note`). */
    val notes: Boolean
    /** A withdrawal (the door's `revoke`). */
    val revoke: Boolean
    /** The wake-up's kind when it is not the row's own (873h: a task's photo wakes as its task). */
    val wakeKind: String? get() = null
    /** Whether it wakes a recipient it did not reach (false: nobody did anything). */
    val wakes: Boolean get() = true
    /** The id the peer receipts it by, when it is not the door's own (a file: its message's, 7428). */
    val receipt: String? get() = null
    /** Whether [room]'s peer receipts it; asked only where the row depends on it. */
    fun acknowledges(room: String): Boolean = false
    /** Parks it for [room]'s target, with the door's receipt id [ack]. */
    fun park(room: String, ack: String?): Boolean
    /** Puts it on [room]'s line; true when it went. */
    fun send(room: String, ack: String?): Boolean
    /** The contact line's record (`queued`/`sent`). */
    fun note(room: String, phase: String) {}
}

class LineOutbox(
    private val core: AppCore,
    private val self: LineSelf,
    private val links: PeerLinks,
    /** The delivery wake (6147bq); null = the door sends no wake-up. */
    private val waker: LineWake? = null,
    /** The hand-over to the recipient's Nest (6147df); null = none. */
    private val nest: NestMailRoute? = null,
) {
    private val timer = Executors.newSingleThreadScheduledExecutor { Thread(it, "aregoland-outbox").apply { isDaemon = true } }
    private var queueSave: ScheduledFuture<*>? = null
    private var ledgerSave: ScheduledFuture<*>? = null
    private val recheck = HashMap<String, ScheduledFuture<*>>()
    private var stopHearing: (() -> Unit)? = null
    private val families = java.util.concurrent.CopyOnWriteArrayList<QueueFamily>()

    /** A further queue that resends on this line (4477oi). */
    fun add(family: QueueFamily) {
        families.add(family)
    }

    /** `peerSupportsPlanAck`: whether [room]'s peer acknowledges plan packets (`planAckCapable`). */
    internal fun planAck(room: String): Boolean = links.planAck(room)

    /** `peerSupportsAttachmentAck`: the same for a photo (2950q). */
    internal fun photoAck(room: String): Boolean = links.photoAck(room)

    /** `peerMayAcknowledgeFile`: the same for a 1:1 file (7428). */
    internal fun fileAck(room: String): Boolean = links.fileAck(room)

    /** `peerSupportsShoppingAck`: the same for the household's shopping list (4350c). */
    internal fun shoppingAck(room: String): Boolean = links.shoppingAck(room)

    /** `peerSupportsRoomTaskAck`: the same for a house's task (4350b). */
    internal fun roomTaskAck(room: String): Boolean = links.roomTaskAck(room)

    /** Whether [room]'s line takes content that waits for the proven line. */
    internal fun lineProven(room: String): Boolean = links.isProven(room)

    /** Whether the line to [device] is open (another own device beside this one, 6791bd). */
    internal fun openTo(device: String): Boolean {
        val me = self.me() ?: return false
        return (ask(JSONObject().put("q", "roomOfTarget").put("me", me).put("target", device)) as? String)?.let(links::isOpen) == true
    }

    /** Runs [work] on the outbox's thread, where the queues are written. */
    internal fun onThread(room: String, work: () -> Unit) = timer.execute {
        runCatching(work).onFailure { log(room, "queue work failed: ${it::class.simpleName}") }
    }

    /** Runs [work] on the outbox's thread after [delayMs]. */
    internal fun later(delayMs: Long, work: () -> Unit) {
        runCatching { timer.schedule({ runCatching(work) }, delayMs, TimeUnit.MILLISECONDS) }
    }

    /** [room]'s queues are looked at again once a resend may be due. */
    internal fun lookAgain(room: String) = later(room, null)

    /** An order to [target] was opened again („Erneut senden", `SENDING_RESEND_EVENT`): it goes on the standing line, else a wake-up of [kind] brings one. */
    internal fun sendAgain(target: String, kind: String) {
        val me = self.me() ?: return
        val room = ask(JSONObject().put("q", "roomOfTarget").put("me", me).put("target", target)) as? String ?: return
        if (links.isOpen(room)) later(room, 0) else waker?.wake(target, kind, listOf(room))
    }

    /**
     * `resendFromQueue`: the resend door's spacing (`resendOpen`) — null when
     * not due yet — then the send, noted when spaced (`noteSend`).
     */
    internal fun resend(room: String, row: String, receipt: String?, unacked: Int?, via: String, send: () -> Boolean): Boolean? {
        val plan = delivery(
            JSONObject().put("op", "resendOpen").put("kind", row).put("room", room).put("receipt", receipt ?: JSONObject.NULL)
                .put("unacked", unacked ?: JSONObject.NULL).put("via", via).put("now", now()),
        ) as? JSONObject ?: return false
        if (plan.optBoolean("notDue")) return null
        val startedAt = now()
        val ok = send()
        if (ok && plan.optBoolean("spaced")) {
            delivery(
                JSONObject().put("op", "noteSend").put("kind", row).put("room", room).put("receipt", receipt ?: JSONObject.NULL)
                    .put("startedAt", startedAt).put("unacked", plan.opt("noteUnacked") ?: 0).put("now", now()),
            )
        }
        return ok
    }

    private val sendingListeners = java.util.concurrent.CopyOnWriteArrayList<() -> Unit>()

    @Volatile
    private var tellArmed = false

    /**
     * Calls [onChange] after a write to the queue or the sending ledger (the
     * web's `DELIVERY_QUEUE_CHANGED` / `SENDING_LEDGER_CHANGED`, 4477jj); a
     * burst of writes is told once. Card 0 announces neither as a change.
     */
    internal fun listenSendings(onChange: () -> Unit): () -> Unit {
        sendingListeners.add(onChange)
        return { sendingListeners.remove(onChange) }
    }

    private fun tellSendings(done: JSONObject) {
        if (!done.optBoolean("changed") || tellArmed || sendingListeners.isEmpty()) return
        tellArmed = true
        timer.schedule({
            tellArmed = false
            for (l in sendingListeners) runCatching { l() }
        }, TELL_GAP_MS, TimeUnit.MILLISECONDS)
    }

    /** Reads on the outbox's thread, where the queue and the ledger are written; null when it failed. Never from that thread. */
    internal fun <T : Any> read(block: () -> T?): T? =
        runCatching { timer.submit(java.util.concurrent.Callable { block() }).get(DOOR_WAIT_S, TimeUnit.SECONDS) }
            .onFailure { Log.w(TAG, "sendings not read: ${it::class.simpleName}") }
            .getOrNull()

    /** The receipts of every order that waits for [target], whatever its family (6826); null when it could not be read. */
    internal fun waitingReceipts(target: String): List<String>? = read {
        (queue(JSONObject().put("op", "qLoad").put("target", target)) as? JSONArray)
            ?.let { a -> List(a.length()) { a.optJSONObject(it)?.optString("receipt").orEmpty() } }
    }

    /** A question to card 0's part `delivery`. */
    internal fun deliveryAsk(q: JSONObject): Any? = ask(q)

    /** The pair rooms the house queues still have something for (4478au). */
    internal fun houseRooms(): List<String> = read {
        (queue(JSONObject().put("op", "qRoomsOf").put("family", "house")) as? JSONArray)?.let { a -> (0 until a.length()).mapNotNull { a.opt(it) as? String } }
    }.orEmpty()

    /** Whether [room]'s line is open (a flush only sends there). */
    internal fun lineOpen(room: String): Boolean = links.isOpen(room)

    /** The 1:1 files out (6147fa): a medium of the media store to a room, streamed; what waits is [FileOutbox]'s. */
    val files = LineFileOut(core, links)

    init {
        // 4220az: the Nest's signed receipt is the normal „delivered" — the link and the queue take it like the device's own.
        nest?.onAck = { room, msgIds, packetIds ->
            val ids = msgIds + packetIds
            links.acked(room, ids)
            acked(room, ids)
        }
        nest?.onUndeliverable = { room, receipts -> undeliverable(room, receipts) }
        // 6147fb: a held file's frames to the peer's Nest.
        files.toNest = { room, tag, payload, receipt, body -> timer.execute { runCatching { targetOf(room)?.let { peer -> nest?.offer(room, peer, tag, payload, body, receipt) } } } }
    }

    /** Hears the links: an open channel or a converged line flushes the room's waiting texts. */
    fun start() {
        nest?.start()
        files.start()
        if (stopHearing != null) return
        stopHearing = links.listen { note ->
            when (note) {
                is PeerLinks.Note.Open, is PeerLinks.Note.Flush -> timer.execute {
                    // The line stands: the target's wake series ends (`clearMessageWakeupThrottle`).
                    if (note is PeerLinks.Note.Open) runCatching { targetOf(note.room)?.let { waker?.alive(it) } }
                    runCatching { flush(note.room) }.onFailure { log(note.room, "flush failed: ${it::class.simpleName}") }
                    if (note is PeerLinks.Note.Open) runCatching { askState(note.room) }.onFailure { log(note.room, "state ask failed: ${it::class.simpleName}") }
                }
                // No receipt in time: the resend wake (`RESEND_WAKE`), through the target's series.
                is PeerLinks.Note.Late -> timer.execute { runCatching { targetOf(note.room)?.let { waker?.wake(it, KIND, listOf(note.room)) } } }
                else -> Unit
            }
        }
    }

    fun stop() {
        nest?.stop()
        files.stop()
        stopHearing?.invoke()
        stopHearing = null
        waker?.stop()
        timer.execute { saveNow() }
    }

    /**
     * `fanOutText`: one text to [contact] (its device id) — parked in the
     * queue, sent on the line where it stands. Returns the door's outcome
     * (`delivered`, `pendingDeviceIds`, `parkedDeviceIds`, …) or null.
     * [task] = the task (id, title) the text speaks of (5.51, 4477wx).
     */
    fun sendText(
        contact: String, text: String, msgId: String, sentAt: Long = System.currentTimeMillis(), reply: JSONObject? = null, callback: Boolean = false,
        task: Pair<String, String>? = null,
    ): JSONObject? =
        runCatching { timer.submit<JSONObject?> { deliver(contact, Text(msgId, text, sentAt, reply, callback, task)) }.get(DOOR_WAIT_S, TimeUnit.SECONDS) }
            .onFailure { Log.w(TAG, "text not delivered: ${it::class.simpleName}") }
            .getOrNull()

    /**
     * One packet of another kind through the same door (4477nv, the web's
     * `deliver(kind, …)` with its wire): the targets of [DoorPacket.anchors]
     * as card 0 names them, then the door's steps — `mint`, `park`, `note`,
     * `send`, `wake` — answered by the packet. Runs on the outbox's thread;
     * the outcome is only logged.
     */
    fun deliver(p: DoorPacket) = timer.execute {
        runCatching { door(p) }.onFailure { Log.w(TAG, "${p.kind} not delivered: ${it::class.simpleName}") }
    }

    /** The queue's, the ledger's and the contact line's actions for a [DoorPacket] (on the outbox's thread). */
    internal fun queueAct(a: JSONObject): Any? = queue(a)
    internal fun ledgerAct(a: JSONObject): Any? = ledger(a)
    internal fun deliveryAct(a: JSONObject): Any? = delivery(a)

    /** The line's half of a send: the packet under its send-box row on [room]; true when it went. */
    internal fun sendOn(room: String, way: String, body: String): Boolean = links.sendPacket(room, PeerPacket(way, null, body, null)) is PeerSent.Went

    /** [sendOn]; with no ready line [handed] — the packet under the receipt id it waits under — goes to the recipient's Nest (4220az). */
    internal fun sendOrHand(room: String, way: String, body: String, handed: String): Boolean {
        val sent = links.sendPacket(room, PeerPacket(way, null, body, null))
        if (sent is PeerSent.Held && sent.why == "nest") offerNest(room, handed, way)
        return sent is PeerSent.Went
    }

    /** The pair room's target device (card 0 `targetOfRoom`). */
    internal fun targetOfRoom(room: String): String? = targetOf(room)

    /** [deliver] with its outcome (`delivered`, …), null when it could not be tried. Blocks; never from the outbox's thread. */
    internal fun deliverNow(p: DoorPacket): JSONObject? =
        runCatching { timer.submit<JSONObject?> { door(p) }.get(DOOR_WAIT_S, TimeUnit.SECONDS) }
            .onFailure { Log.w(TAG, "${p.kind} not delivered: ${it::class.simpleName}") }
            .getOrNull()

    private fun door(p: DoorPacket): JSONObject? {
        val me = self.me() ?: return null
        val targets = targets(me, p.anchors, p.kind)
        if (targets.length() == 0) return null
        val list = JSONArray()
        val acks = JSONArray()
        for (i in 0 until targets.length()) {
            val x = targets.getJSONObject(i)
            if (p.acknowledges(x.optString("roomId"))) acks.put(x.get("deviceId"))
            list.put(JSONObject().put("deviceId", x.get("deviceId")).put("roomId", x.get("roomId")).put("isMain", x.optBoolean("isMain")).put("isAnchor", x.optBoolean("isAnchor")))
        }
        val has = JSONObject().put("ensure", true).put("park", true).put("unpark", false).put("awaitSpread", false)
            .put("note", p.notes).put("wake", waker != null && p.wakes).put("mirror", false).put("parkMany", false)
        var r = delivery(JSONObject().put("op", "doorStart").put("kind", p.kind).put("targets", list).put("same", JSONArray())
            .put("acknowledges", acks).put("receiptId", p.receipt ?: JSONObject.NULL).put("revoke", p.revoke).put("has", has).put("now", now())) as JSONObject
        val id = r.get("door")
        var finished = false
        try {
            while (true) {
                val s = r.getJSONObject("step")
                val target = s.optJSONObject("target")
                val room = target?.optString("roomId").orEmpty()
                val ack = s.opt("ack").orNull() as? String
                var answer: Any = JSONObject.NULL
                when (s.getString("do")) {
                    "mint" -> answer = "ob-${now().toString(36)}-${(Math.random() * 2_176_782_336.0).toLong().toString(36)}"
                    // 4478au: a fellow member of a house is mostly no contact, so no room stands yet.
                    "ensure" -> links.reach(room)
                    "park" -> answer = p.park(room, ack)
                    "note" -> p.note(room, s.getString("phase"))
                    "send" -> answer = p.send(room, ack)
                    "wake" -> answer = wake(target, s.optJSONObject("how"), p.wakeKind)
                    "sent" -> log(room, "${p.kind} ${if (s.optBoolean("ok")) "sent" else "parked"}")
                    "finished" -> {
                        finished = true
                        return r.optJSONObject("outcome")
                    }
                    else -> throw IllegalStateException("the door cannot ${s.getString("do")} for ${p.kind}")
                }
                r = delivery(JSONObject().put("op", "doorNext").put("door", id).put("answer", answer).put("now", now())) as JSONObject
            }
        } finally {
            if (!finished) delivery(JSONObject().put("op", "doorDrop").put("door", id))
        }
    }

    /**
     * 4477fy, the web's `readChatSendingStates` for texts (card 0 0.89, 6290):
     * the state and sign of my own messages [sent] (msgId → sent at) in
     * [room]. Brings the core what it folds — the room target's waiting text
     * orders naming them, their ledger records (`chat:<msgId>`), the mails a
     * Nest holds for them (`aregoland_nest_mail_held`) and when each was sent —
     * and returns its `srState` answer (`states`, `signs`, `nextChangeAt`).
     * Not yet: the held deadline of an absent recipient and the devices of
     * one person (both card 4's answers on the web).
     */
    fun chatSigns(room: String, sent: Map<String, Long>): JSONObject? =
        if (sent.isEmpty()) null
        else runCatching { timer.submit<JSONObject?> { signsOf(room, sent) }.get(DOOR_WAIT_S, TimeUnit.SECONDS) }
            .onFailure { Log.w(TAG, "send states not read: ${it::class.simpleName}") }
            .getOrNull()

    private fun signsOf(room: String, sent: Map<String, Long>): JSONObject? {
        val target = targetOf(room)
        val text = JSONArray()
        if (target != null) {
            val orders = queue(JSONObject().put("op", "qLoadOf").put("target", target).put("family", "text")) as? JSONArray
            for (i in 0 until (orders?.length() ?: 0)) {
                val o = orders!!.optJSONObject(i) ?: continue
                val receipt = o.optString("receipt")
                if (receipt !in sent) continue
                val out = JSONObject().put("target", o.optString("target", target)).put("receipt", receipt)
                o.opt("triesUntil").orNull()?.let { out.put("triesUntil", it) }
                o.optJSONObject("order")?.optString("kind")?.ifEmpty { null }?.let { out.put("kind", it) }
                text.put(out)
            }
        }
        val records = JSONObject()
        for (m in sent.keys) {
            val r = ledger(JSONObject().put("op", "ledgerGet").put("id", "chat:$m"))
            records.put(m, if (r is JSONObject) r.toString() else JSONObject.NULL)
        }
        val held = JSONArray()
        if (target != null) {
            val list = core.local(NEST_HELD_KEY)?.let { runCatching { JSONArray(it) }.getOrNull() }
            for (i in 0 until (list?.length() ?: 0)) {
                val h = list!!.optJSONObject(i) ?: continue
                if (h.optString("roomId") != room) continue
                val ids = h.optJSONArray("msgIds") ?: continue
                for (j in 0 until ids.length()) ids.optString(j).takeIf { it in sent }?.let { held.put(JSONArray().put(it).put(target)) }
            }
        }
        val times = JSONArray()
        for ((m, at) in sent) times.put(JSONArray().put(m).put(at))
        return ask(
            JSONObject().put("q", "srState").put("kind", "chat").put("msgs", JSONArray(sent.keys.toList())).put("records", records)
                .put("text", text).put("files", filesOf(target, sent.keys)).put("held", held).put("sent", times).put("same", JSONArray()).put("now", now()),
        ) as? JSONObject
    }

    /** The waiting 1:1 files among [ids] as `srState` folds them (7428). */
    private fun filesOf(target: String?, ids: Set<String>): JSONArray {
        val out = JSONArray()
        val orders = target?.let { queue(JSONObject().put("op", "qLoadOf").put("target", it).put("family", "file")) as? JSONArray } ?: return out
        for (i in 0 until orders.length()) {
            val o = orders.optJSONObject(i) ?: continue
            val receipt = o.optString("receipt")
            if (receipt !in ids) continue
            val f = JSONObject().put("msgId", receipt).put("target", target).put("ended", fileEnded(target, o, attemptsOf(o)))
            o.opt("triesUntil").orNull()?.let { f.put("held", it) }
            out.put(f)
        }
        return out
    }

    /** `tryingEndedFor` of a waiting 1:1 file. */
    internal fun fileEnded(target: String, o: JSONObject, attempts: Int): Boolean =
        ask(JSONObject().put("q", "tryingEndedFor").put("kind", "file").put("target", target).put("triesUntil", o.opt("triesUntil").takeIf { it is Number } ?: JSONObject.NULL)
            .put("attempts", attempts).put("now", now()).put("hold", JSONObject.NULL)) == true

    /**
     * `clearPendingMessages` for a chat cleared on both ends (6147bk): its
     * waiting texts leave the queue and the contact line forgets them; [only] = of these messages alone.
     */
    fun forgetMessages(room: String, only: List<String>?) = timer.execute {
        runCatching {
            val target = targetOf(room) ?: return@runCatching
            val orders = queue(JSONObject().put("op", "qLoadOf").put("target", target).put("family", "text")) as? JSONArray ?: return@runCatching
            val ids = JSONArray()
            for (i in 0 until orders.length()) {
                val o = orders.getJSONObject(i)
                if (o.optString("kind") == KIND && (only == null || o.getString("receipt") in only)) ids.put(o.getString("receipt"))
            }
            if (ids.length() > 0) queue(JSONObject().put("op", "qRemove").put("target", target).put("receipts", ids))
            for (i in 0 until ids.length()) delivery(JSONObject().put("op", "cForget").put("room", room).put("kind", "msg").put("key", ids.getString(i)))
            // `clearDirectPendingFiles`: its files as well; a circle's file to the same device stays (1875).
            val files = queue(JSONObject().put("op", "qLoadOf").put("target", target).put("family", "file")) as? JSONArray ?: return@runCatching
            val gone = (0 until files.length()).mapNotNull { files.optJSONObject(it) }.filter { it.optString("kind") == "file" }.map { it.optString("receipt") }
            if (gone.isEmpty()) return@runCatching
            queue(JSONObject().put("op", "qRemove").put("target", target).put("receipts", JSONArray(gone)))
            this.files.acked(room, gone)
            for (id in gone) delivery(JSONObject().put("op", "cForget").put("room", room).put("kind", "file").put("key", id))
        }.onFailure { log(room, "clear not taken: ${it::class.simpleName}") }
    }

    /**
     * `nestUndeliverable` → `endTryingForReceipts` (5975): the contact's Nest
     * deleted these untaken after 7 days — their orders' trying ends now.
     */
    fun undeliverable(room: String, receipts: List<String>) = timer.execute {
        runCatching {
            val target = targetOf(room) ?: return@runCatching
            for (r in receipts) if (r.isNotEmpty()) queue(JSONObject().put("op", "qDeadlines").put("now", now()).put("target", target).put("until", now()).put("receipt", r))
        }.onFailure { log(room, "end of trying not taken: ${it::class.simpleName}") }
    }

    /** `offerNest`: the peer behind [room] and the row's tag; the route does the rest on its own thread. */
    private fun offerNest(room: String, payload: String, way: String = "send") {
        val route = nest ?: return
        val peer = targetOf(room) ?: return
        val row = core.ask(CARD_APP, "sendtable", JSONObject().put("q", "row").put("way", way))
        val tag = (if (row is String) runCatching { JSONObject(row) }.getOrNull() else row as? JSONObject)?.optString("tag").orEmpty()
        if (tag.isNotEmpty()) route.offer(room, peer, tag, payload)
    }

    /** `onDeliveryAck` (the queue's half): what the receipt clears on [room]. */
    fun acked(room: String, ids: List<String>) = timer.execute {
        files.acked(room, ids)
        runCatching { cleared(room, ids) }.onFailure { log(room, "receipt not taken: ${it::class.simpleName}") }
    }

    // ── the door ───────────────────────────────────────────────────────────

    private data class Text(val msgId: String, val text: String, val sentAt: Long, val reply: JSONObject?, val callback: Boolean, val task: Pair<String, String>?)

    private fun deliver(contact: String, t: Text): JSONObject? {
        val me = self.me() ?: return null
        val targets = targets(me, contact)
        if (targets.length() == 0) return null
        val door = JSONArray()
        for (i in 0 until targets.length()) {
            val x = targets.getJSONObject(i)
            door.put(JSONObject().put("deviceId", x.get("deviceId")).put("roomId", x.get("roomId")).put("isMain", x.optBoolean("isMain")).put("isAnchor", x.optBoolean("isAnchor")))
        }
        val has = JSONObject().put("ensure", false).put("park", true).put("unpark", true).put("awaitSpread", false)
            .put("note", true).put("wake", waker != null).put("mirror", false).put("parkMany", false)
        var r = delivery(JSONObject().put("op", "doorStart").put("kind", KIND).put("targets", door).put("same", JSONArray())
            .put("acknowledges", JSONArray()).put("receiptId", t.msgId).put("revoke", false).put("has", has).put("now", now())) as JSONObject
        val id = r.get("door")
        var finished = false
        try {
            while (true) {
                val s = r.getJSONObject("step")
                val target = s.optJSONObject("target")
                val room = target?.optString("roomId").orEmpty()
                var answer: Any = JSONObject.NULL
                when (s.getString("do")) {
                    "mint" -> answer = "ob-${now().toString(36)}-${(Math.random() * 2_176_782_336.0).toLong().toString(36)}"
                    "park" -> answer = park(room, t)
                    "unpark" -> {
                        unpark(room, t.msgId)
                        answer = true
                    }
                    "note" -> note(room, t.msgId, s.getString("phase"))
                    "send" -> answer = send(room, t, null)
                    "wake" -> answer = wake(target, s.optJSONObject("how"))
                    "sent" -> log(room, "text ${if (s.optBoolean("ok")) "sent" else "parked"}")
                    "finished" -> {
                        finished = true
                        return r.optJSONObject("outcome")
                    }
                    else -> throw IllegalStateException("the door cannot ${s.getString("do")} here")
                }
                r = delivery(JSONObject().put("op", "doorNext").put("door", id).put("answer", answer).put("now", now())) as JSONObject
            }
        } finally {
            if (!finished) delivery(JSONObject().put("op", "doorDrop").put("door", id))
        }
    }

    /** `sendDeliveryWake`: a wake-up to the target, tagged with its chat; no call push for texts. */
    private fun wake(target: JSONObject?, how: JSONObject?, kind: String? = null): Boolean {
        val w = waker ?: return false
        val device = target?.optString("deviceId").orEmpty()
        if (device.isEmpty() || how == null || !how.optString("via").endsWith("wakeup")) return false
        val room = target?.optString("roomId").orEmpty()
        return w.wake(device, kind ?: how.optString("kind", KIND), room.takeIf { it.isNotEmpty() }?.let { listOf(it) })
    }

    /** `deliveryTargetsFor(kind)`: each anchor's devices as card 0 `calltargets` names them. */
    private fun targets(me: String, contact: String): JSONArray = targets(me, listOf(contact), KIND)

    private fun targets(me: String, anchors: List<String>, kind: String): JSONArray {
        // No attested lists, person index or guardian targets on native yet (4476bq): each anchor's own device.
        val book = JSONObject()
        for (contact in anchors.distinct()) {
            val a = JSONObject().put("me", me).put("contact", contact).put("wide", false)
                .put("listed", JSONArray()).put("person", JSONArray()).put("guardians", JSONArray())
            val calls = JSONArray(core.ask(CARD_APP, "calltargets", JSONObject().put("q", "collect").put("a", a.toString())) as String)
            book.put(contact, JSONObject().put("calls", calls))
        }
        return ask(JSONObject().put("q", "targetsFor").put("kind", kind).put("from", me).put("anchors", JSONArray(anchors.distinct())).put("book", book)) as? JSONArray ?: JSONArray()
    }

    /** `savePendingMessage`: the text order and the ledger's „parked". */
    private fun park(room: String, t: Text): Boolean {
        val target = targetOf(room) ?: return false
        val entry = JSONObject().put("msgId", t.msgId).put("text", t.text).put("sentAt", t.sentAt)
        t.reply?.let { entry.put("reply", it) }
        if (t.callback) entry.put("callback", true)
        t.task?.let { (id, title) -> entry.put("relatedTaskId", id).put("relatedTaskTitle", title) }
        ledger(JSONObject().put("op", "parked").put("id", "chat:${t.msgId}").put("target", target).put("receipt", t.msgId).put("now", now()))
        return queue(JSONObject().put("op", "qEnqueue").put("now", now()).put("family", "text").put("kind", KIND)
            .put("target", target).put("receipt", t.msgId).put("order", entry.toString()).put("tried", 0)) == true
    }

    private fun unpark(room: String, msgId: String) {
        targetOf(room)?.let { queue(JSONObject().put("op", "qRemove").put("target", it).put("receipts", JSONArray().put(msgId))) }
        delivery(JSONObject().put("op", "cForget").put("room", room).put("kind", "msg").put("key", msgId))
    }

    private fun note(room: String, msgId: String, phase: String) {
        if (phase == "queued") delivery(JSONObject().put("op", "cRecord").put("room", room).put("kind", "msg").put("key", msgId).put("now", now()))
        else delivery(JSONObject().put("op", "cMark").put("key", packetKey(room, msgId)).put("unacked", 0).put("now", now()))
    }

    /**
     * The text on the line (`P2PManager.send`): `{_t:"msg", id, text, at, re?, cb?}` through the send box's `send` row;
     * one about a task names it and goes under `sendTaskDiscussion`.
     */
    private fun send(room: String, t: Text, attempts: Int?): Boolean {
        val payload = JSONObject().put("_t", "msg").put("id", t.msgId).put("text", t.text).put("at", t.sentAt)
        t.reply?.let { payload.put("re", it) }
        if (t.callback) payload.put("cb", 1)
        t.task?.let { (id, title) -> payload.put("relatedTaskId", id).put("relatedTaskTitle", title) }
        val sent = links.sendPacket(room, PeerPacket(if (t.task == null) "send" else "sendTaskDiscussion", t.msgId, payload.toString(), null))
        // No ready line and the row says `nest` (4220az): the same packet to the recipient's Nest as well; the door still parks.
        if (sent is PeerSent.Held && sent.why == "nest") offerNest(room, payload.toString())
        if (sent !is PeerSent.Went) log(room, "text ${t.msgId.takeLast(6)} waits${attempts?.let { " (attempt $it)" }.orEmpty()}")
        return sent is PeerSent.Went
    }

    // ── the ask before a resend (1816, card 0.69; 6147ca) ─────────────────

    private class OpenAsk(val pid: String, val timer: ScheduledFuture<*>)
    /** Per room at most one open ask (`openAsks`). */
    private val asking = HashMap<String, OpenAsk>()
    /** Rooms whose ask just settled: their next flush sends without asking again. */
    private val askedNow = HashSet<String>()

    /**
     * `askBeforeResend`: the waiting texts of [room] whose row asks and that
     * were not asked about just now (`askItems`, at most ASK_MAX_ITEMS) go out
     * as one `delivery_have_request`; true while the answer is awaited. Not
     * asked (nothing to ask, or the peer does not understand it — SendBox
     * drops the haveAsk row then): everything goes as before.
     */
    private fun askBeforeResend(room: String, target: String): Boolean {
        val orders = queue(JSONObject().put("op", "qLoadOf").put("target", target).put("family", "text")) as? JSONArray ?: JSONArray()
        val candidates = JSONArray()
        fun candidate(kind: String?, id: String) {
            candidates.put(JSONObject().put("kind", kind ?: JSONObject.NULL).put("id", id).put("recent", delivery(JSONObject().put("op", "cAsked").put("room", room).put("id", id).put("now", now())) == true))
        }
        for (i in 0 until orders.length()) {
            val o = orders.getJSONObject(i)
            if (o.optString("kind") != KIND) continue
            candidate(KIND, o.getString("receipt"))
        }
        // The further queues are sources of the same ask (`registerAskSource`), each with its own kind.
        for (f in families) runCatching { f.askCandidates(room, target) }.getOrDefault(emptyList()).forEach { (k, id) -> candidate(k, id) }
        if (candidates.length() == 0) return false
        val items = ask(JSONObject().put("q", "askItems").put("candidates", candidates)) as? JSONArray ?: return false
        if (items.length() == 0) return false
        val mint = "ask-${now().toString(36)}-${(Math.random() * 2_176_782_336.0).toLong().toString(36)}"
        val begun = delivery(JSONObject().put("op", "cBegin").put("room", room).put("items", items).put("pid", mint).put("now", now())) as? JSONObject ?: return false
        val pid = begun.getString("pid")
        val body = JSONObject().put("_t", "delivery_have_request").put("pid", pid).put("items", items).toString()
        val sent = links.sendPacket(room, PeerPacket("sendDeliveryHaveRequest", null, body, items.length().toUInt()))
        if (sent !is PeerSent.Went) {
            // Not out: its ids are free to be asked again (`not-sent`).
            delivery(JSONObject().put("op", "cSettle").put("room", room).put("pid", pid).put("notSent", true))
            return false
        }
        log(room, "asked about ${items.length()} before resending")
        asking[room] = OpenAsk(pid, timer.schedule({ settle(room, pid) }, ASK_TIMEOUT_MS, TimeUnit.MILLISECONDS))
        return true
    }

    /**
     * `applyHaveAnswer`: the peer's answer to my ask on [room] — only what was
     * asked counts (S17). The messages it names clear like a receipt
     * ([onMessages]: the line's and the history's half; the queue's here),
     * then the flush goes on.
     */
    fun haveAnswered(room: String, pid: String?, have: Any?, onMessages: (List<String>) -> Unit) = timer.execute {
        runCatching {
            val open = asking[room] ?: return@runCatching
            if (pid == null || open.pid != pid) return@runCatching
            val split = delivery(JSONObject().put("op", "cApply").put("room", room).put("pid", pid).put("have", have ?: JSONObject.NULL).put("now", now())) as? JSONObject ?: return@runCatching
            val ids = JSONArray(split.optJSONArray("messageIds")?.toString() ?: "[]")
            val list = (0 until ids.length()).map { ids.getString(it) }
            if (list.isNotEmpty()) {
                onMessages(list)
                cleared(room, list)
            }
            log(room, "the peer has ${list.size} of what was asked")
            settle(room, pid)
        }.onFailure { log(room, "have answer not taken: ${it::class.simpleName}") }
    }

    /** `settleHaveAsk` (answered or timed out): the ask closes and the flush goes on. */
    private fun settle(room: String, pid: String) = timer.execute {
        val open = asking[room] ?: return@execute
        if (open.pid != pid) return@execute
        open.timer.cancel(false)
        asking.remove(room)
        runCatching { delivery(JSONObject().put("op", "cSettle").put("room", room).put("pid", pid).put("notSent", false)) }
        askedNow.add(room)
        runCatching { flush(room) }.onFailure { log(room, "flush failed: ${it::class.simpleName}") }
        if (stateWaits.containsKey(room)) {
            val since = stateWaits.remove(room)
            runCatching { delta(room, since) }.onFailure { log(room, "state answer failed: ${it::class.simpleName}") }
        }
    }

    // ── the delivery state (802, card 4.77; 6147bz) ───────────────────────

    /** Rooms whose state answer waits for the ask before resending (`askBeforeResend`). */
    private val stateWaits = HashMap<String, Double?>()

    /** „What came since X?" — the pull to the flush's push, on a new line, throttled per room (`cAskState`). */
    private fun askState(room: String) {
        if (!room.contains(':')) return
        if (delivery(JSONObject().put("op", "cAskState").put("room", room).put("now", now())) != true) return
        val since = delivery(JSONObject().put("op", "cPeerSeq").put("room", room))
        val body = JSONObject().put("since", since ?: JSONObject.NULL).toString()
        links.sendPacket(room, PeerPacket("sendDeliveryStateRequest", null, body, null))
    }

    /** `delivery_state`: the peer's cursor of mine moves on (only upwards, `cSavePeer`). */
    fun stateAnswered(room: String, maxSeq: Double) = timer.execute {
        runCatching { delivery(JSONObject().put("op", "cSavePeer").put("room", room).put("seq", maxSeq)) }
    }

    /**
     * `delivery_state_request`: what I sent the peer since [since] goes again
     * (`cDelta`), each entry by its rebuilder — on native the 1:1 texts from
     * the history; an entry without one counts as covered by its queue — and
     * the answer names how far it really went. It asks first what the peer
     * already has (1816), so that is left out.
     */
    fun stateRequested(room: String, since: Double?) = timer.execute {
        runCatching {
            if (delivery(JSONObject().put("op", "cAnswerState").put("room", room).put("now", now())) != true) return@runCatching
            val target = targetOf(room) ?: return@runCatching
            if (asking.containsKey(room) || askBeforeResend(room, target)) {
                stateWaits[room] = since
                return@runCatching
            }
            delta(room, since)
        }.onFailure { log(room, "state answer failed: ${it::class.simpleName}") }
    }

    private fun delta(room: String, since: Double?) {
        val d = delivery(JSONObject().put("op", "cDelta").put("room", room).put("since", since ?: JSONObject.NULL).put("now", now())) as? JSONObject ?: return
        val entries = d.optJSONArray("entries") ?: JSONArray()
        var lastOk = since ?: 0.0
        for (i in 0 until entries.length()) {
            val e = entries.getJSONObject(i)
            val seq = e.optDouble("seq")
            val kind = e.optString("kind")
            val r = if (kind == "msg") rebuildText(room, e.optString("domKey"))
            else families.firstNotNullOfOrNull { f -> runCatching { f.rebuild(room, kind, e.optString("domKey")) }.getOrElse { "failed" } } ?: "gone"
            if (r == "failed") break
            lastOk = seq
        }
        val lastEntry = if (entries.length() > 0) entries.getJSONObject(entries.length() - 1).optDouble("seq") else 0.0
        val maxSeq = d.optDouble("maxSeq")
        val reported = if (entries.length() == 0) maxSeq else if (lastOk >= lastEntry) maxSeq else lastOk
        links.sendPacket(room, PeerPacket("sendDeliveryState", null, JSONObject().put("maxSeq", reported).toString(), null))
    }

    /** The `msg` rebuilder: my text from the history, sent again with its original moment. */
    private fun rebuildText(room: String, msgId: String): String {
        val history = JSONArray(core.ask(CARD_PEOPLE, "history", JSONObject().put("q", "load").put("room", room)).orNull() as? String ?: "[]")
        val m = (0 until history.length()).map { history.optJSONObject(it) }.firstOrNull { it?.optString("id") == msgId && it.optString("sender") == "me" } ?: return "gone"
        val target = targetOf(room)
        val order = target?.let { queue(JSONObject().put("op", "qLoadOf").put("target", it).put("family", "text")) as? JSONArray }
            ?.let { o -> (0 until o.length()).map { o.getJSONObject(it) }.firstOrNull { it.optString("receipt") == msgId } }
        val unacked = order?.let { attemptsOf(it) } ?: 0
        val key = packetKey(room, msgId)
        if (delivery(JSONObject().put("op", "cRecent").put("key", key).put("unacked", unacked).put("now", now())) == true) return "sent"
        delivery(JSONObject().put("op", "cMark").put("key", key).put("unacked", unacked).put("now", now()))
        val p = order?.optJSONObject("order")
        val sentAt = (m.opt("at") as? Number)?.toLong() ?: p?.optLong("sentAt") ?: now()
        val ok = send(room, Text(msgId, m.optString("text"), sentAt, p?.optJSONObject("reply"), p?.optBoolean("callback") ?: m.optBoolean("callbackRequest"), taskOf(m)), unacked)
        if (!ok) delivery(JSONObject().put("op", "cUnmark").put("key", key))
        return if (ok) "sent" else "failed"
    }

    // ── the flush (flushPending, 1:1) ──────────────────────────────────────

    private fun flush(room: String) {
        val target = targetOf(room) ?: return
        // 1816: ask first what the peer already has; the flush goes on once it answered or the time ran out.
        if (asking.containsKey(room)) return
        if (!askedNow.remove(room) && askBeforeResend(room, target)) return
        queue(JSONObject().put("op", "qDeadlines").put("now", now()).put("target", target).put("until", JSONObject.NULL).put("receipt", JSONObject.NULL))
        val orders = queue(JSONObject().put("op", "qLoadOf").put("target", target).put("family", "text")) as? JSONArray ?: return
        var sent = 0
        for (i in 0 until orders.length()) {
            val o = orders.getJSONObject(i)
            if (o.optString("kind") != KIND) continue
            val msgId = o.getString("receipt")
            val attempts = attemptsOf(o)
            val triesUntil = o.opt("triesUntil").takeIf { it is Number }
            val ended = ask(JSONObject().put("q", "tryingEndedFor").put("kind", KIND).put("target", target)
                .put("triesUntil", triesUntil ?: JSONObject.NULL).put("attempts", attempts).put("now", now()).put("hold", JSONObject.NULL))
            if (ended == true) {
                delivery(JSONObject().put("op", "cForget").put("room", room).put("kind", "msg").put("key", msgId))
                continue
            }
            if (queue(JSONObject().put("op", "qMayDeliver").put("order", o.toString()).put("acknowledges", false).put("senderIsMine", false)) != true) continue
            if (!brakeTurn(room, o)) continue
            val key = packetKey(room, msgId)
            if (delivery(JSONObject().put("op", "cRecent").put("key", key).put("unacked", attempts).put("now", now())) == true) {
                later(room, (delivery(JSONObject().put("op", "cDueIn").put("key", key).put("unacked", attempts).put("now", now())) as? Number)?.toLong())
                continue
            }
            delivery(JSONObject().put("op", "cMark").put("key", key).put("unacked", attempts).put("now", now()))
            val plan = delivery(JSONObject().put("op", "resendOpen").put("kind", KIND).put("room", room).put("receipt", msgId)
                .put("unacked", attempts).put("via", "queue").put("now", now())) as JSONObject
            if (plan.optBoolean("notDue")) {
                delivery(JSONObject().put("op", "cUnmark").put("key", key))
                later(room, RECHECK_MS)
                continue
            }
            val startedAt = now()
            val order = o.optJSONObject("order") ?: JSONObject()
            val sentAt = (order.opt("sentAt") as? Number)?.toLong() ?: startedAt
            val text = Text(msgId, order.optString("text"), sentAt, order.optJSONObject("reply"), order.optBoolean("callback"), taskOf(order))
            if (!send(room, text, attempts)) {
                delivery(JSONObject().put("op", "cUnmark").put("key", key))
                break
            }
            sent++
            if (plan.optBoolean("spaced")) {
                delivery(JSONObject().put("op", "noteSend").put("kind", KIND).put("room", room).put("receipt", msgId)
                    .put("startedAt", startedAt).put("unacked", plan.opt("noteUnacked") ?: 0).put("now", now()))
            }
            val n = (queue(JSONObject().put("op", "qAttempt").put("now", now()).put("target", target).put("receipt", msgId)) as? Number)?.toInt() ?: 0
            val cap = (ask(JSONObject().put("q", "quietAfterFor").put("kind", KIND)) as? Number)?.toInt()
            if (cap != null && n >= cap) {
                queue(JSONObject().put("op", "qDeadlines").put("now", now()).put("target", target).put("until", now()).put("receipt", msgId))
                delivery(JSONObject().put("op", "cForget").put("room", room).put("kind", "msg").put("key", msgId))
            }
        }
        if (sent > 0) log(room, "pending resent (text) n=$sent")
        // The further queues after the text, as the web's flush chains run per room.
        for (f in families) runCatching { f.flush(room) }.onFailure { log(room, "queue flush failed: ${it::class.simpleName}") }
    }

    /**
     * The brake (`qBrakeTurn`): may this device take its turn on [order]? 6863: a
     * held order is looked at again when the brake ends — on a line that stays
     * up nothing else runs the flush.
     */
    internal fun brakeTurn(room: String, order: JSONObject): Boolean {
        val text = order.toString()
        if (queue(JSONObject().put("op", "qBrakeTurn").put("now", now()).put("order", text)) == true) return true
        later(room, (queue(JSONObject().put("op", "qBrakeDue").put("now", now()).put("order", text)) as? Number)?.toLong())
        return false
    }

    /** 4126: a skipped entry comes back when its spacing lets it go; the earliest of several wins (6863). */
    private fun later(room: String, inMs: Long?) {
        val wait = (inMs ?: RECHECK_MS).coerceIn(1_000L, MAX_RECHECK_MS)
        recheck[room]?.let { if (!it.isDone && it.getDelay(TimeUnit.MILLISECONDS) <= wait) return }
        recheck.remove(room)?.cancel(false)
        recheck[room] = timer.schedule({
            recheck.remove(room)
            if (links.isOpen(room)) runCatching { flush(room) }
        }, wait, TimeUnit.MILLISECONDS)
    }

    /** `removePendingMessages` + the ledger's „reached" + the contact line forgets them. */
    private fun cleared(room: String, ids: List<String>) {
        // The further queues read their orders before they leave the queue (the ledger's „reached").
        for (f in families) runCatching { f.acked(room, ids) }.onFailure { log(room, "queue receipt failed: ${it::class.simpleName}") }
        val target = targetOf(room) ?: return
        val all = queue(JSONObject().put("op", "qLoad").put("target", target)) as? JSONArray ?: JSONArray()
        val mine = JSONArray()
        for (i in 0 until all.length()) {
            val o = all.getJSONObject(i)
            if (o.optString("receipt") in ids && o.optString("family") != "file") mine.put(o.getString("receipt"))
        }
        if (mine.length() > 0) {
            val gone = queue(JSONObject().put("op", "qRemove").put("target", target).put("receipts", mine)) as? JSONArray ?: JSONArray()
            for (i in 0 until gone.length()) {
                val o = gone.getJSONObject(i)
                if (o.optString("kind") != KIND) continue
                val r = o.getString("receipt")
                ledger(JSONObject().put("op", "reached").put("id", "chat:$r").put("target", target).put("receipt", r).put("now", now()))
            }
        }
        for (id in ids) {
            delivery(JSONObject().put("op", "cForget").put("room", room).put("kind", "msg").put("key", id))
            delivery(JSONObject().put("op", "cForget").put("room", room).put("kind", "file").put("key", id))
        }
    }

    // ── card 0 part `delivery` ─────────────────────────────────────────────

    private fun targetOf(room: String): String? =
        ask(JSONObject().put("q", "targetOfRoom").put("me", self.me()).put("room", room).put("identity", JSONObject.NULL)) as? String

    internal fun attemptsOf(o: JSONObject): Int {
        val by = o.optJSONObject("attemptsBy") ?: return 0
        return by.keys().asSequence().sumOf { (by.opt(it) as? Number)?.toInt() ?: 0 }
    }

    /** The task a stored or waiting text speaks of (id, title); null for a plain one. */
    private fun taskOf(o: JSONObject): Pair<String, String>? =
        (o.opt("relatedTaskId").orNull() as? String)?.ifEmpty { null }?.let { it to (o.opt("relatedTaskTitle").orNull() as? String).orEmpty() }

    private fun packetKey(room: String, msgId: String) = "$room|msg|$msgId"

    /** A question; the part answers JSON text. */
    private fun ask(q: JSONObject): Any? = text(core.ask(CARD_APP, "delivery", q))

    /** An action; the part answers JSON text. */
    private fun delivery(a: JSONObject): Any? = text(JSONTokener(core.act(CARD_APP, JSONObject().put("delivery", a).toString())).nextValue())

    /** A queue action (`queueAct`): with the device, its write-behind armed when the core asks for it. */
    private fun queue(a: JSONObject): Any? {
        val done = delivery(a.put("me", self.me())) as? JSONObject ?: return null
        tellSendings(done)
        if (done.optBoolean("schedule") && queueSave == null) {
            queueSave = timer.schedule({ queueSave = null; runCatching { delivery(JSONObject().put("op", "qFlush").put("me", self.me())) } }, SAVE_DELAY_MS, TimeUnit.MILLISECONDS)
        }
        return done.opt("ret").orNull()
    }

    /** A ledger action (`ledgerAct`): its write-behind likewise. */
    private fun ledger(a: JSONObject): Any? {
        val done = delivery(a) as? JSONObject ?: return null
        tellSendings(done)
        if (done.optBoolean("dropped")) {
            ledgerSave?.cancel(false)
            ledgerSave = null
        }
        if (done.optBoolean("schedule") && ledgerSave == null) {
            ledgerSave = timer.schedule({ ledgerSave = null; runCatching { delivery(JSONObject().put("op", "flush")) } }, SAVE_DELAY_MS, TimeUnit.MILLISECONDS)
        }
        return done.opt("ret").orNull()
    }

    /** The app is going: what waits to be written is written now (`pagehide`). */
    private fun saveNow() {
        queueSave?.cancel(false)
        queueSave = null
        ledgerSave?.cancel(false)
        ledgerSave = null
        runCatching { delivery(JSONObject().put("op", "qFlush").put("me", self.me())) }
        runCatching { delivery(JSONObject().put("op", "flush")) }
    }

    private fun text(v: Any?): Any? = if (v is String) runCatching { JSONTokener(v).nextValue().orNull() }.getOrNull() else v.orNull()

    private fun now(): Long = System.currentTimeMillis()

    private fun log(room: String, text: String) = Log.i(TAG, "${room.takeLast(8)} $text")

    private companion object {
        const val TAG = "LineOutbox"
        const val KIND = "message"
        /** NestMailRoute's held mails (`heldSave`), the web's `aregoland_nest_mail_held`. */
        const val NEST_HELD_KEY = "aregoland_nest_mail_held"
        const val DOOR_WAIT_S = 10L
        /** A burst of queue and ledger writes is told once (`SENDING_REREAD_GAP_MS`). */
        const val TELL_GAP_MS = 250L
        const val SAVE_DELAY_MS = 2_000L
        const val RECHECK_MS = 15_000L
        const val MAX_RECHECK_MS = 5 * 60_000L
        /** `ASK_TIMEOUT_MS`: without an answer the texts go again. */
        const val ASK_TIMEOUT_MS = 5_000L
    }
}
