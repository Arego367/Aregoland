package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.DayTasks
import eu.aregoland.app.day.Shared
import eu.aregoland.app.day.TaskSend
import eu.aregoland.app.day.TaskSending
import eu.aregoland.app.day.askDay
import eu.aregoland.app.day.onWire
import eu.aregoland.app.day.sameAccountAnswer
import eu.aregoland.app.people.ChatView
import eu.aregoland.app.people.NameFacts
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * The packets of shared tasks and lists out (4477rb; card 0 App Module.md
 * 0.135, card 5 5.41) — the web's `onSendTask*` (`use-calendar-sync-outbox.ts`)
 * over the delivery door ([LineOutbox.deliver]), each under its own row, and
 * `task-invitations.ts`' queue on the pot's `task` family ([QueuePot]).
 *
 * The rules are card 5's part `taskinvites`: invitees and viewers get their
 * own packet (`groups`), a viewer's own state or leave never goes out
 * (`silent`), what parking drops and stores (`park`), what a receipt clears
 * (`acked`, `reached`), the flush per entry (`step`, `after`, `capped`) and
 * the packet rebuilt from the store as it stands now (`rebuild`). My name
 * goes along only where it may (card 4 `ownName`, [LineSelf]).
 *
 * A withdrawal takes the invitation still waiting for that person out of the
 * queue, a leave my waiting state — either would arrive after it.
 *
 * A state (6659l), a report and a decision (5.60, 4477rc) are parked per day of a series
 * (card 5 `key`); a family point (11.24, 4477xd) waits in this queue too, as
 * on the web. What stays parked goes again on the same line for all ten sorts.
 */
class TaskOutbox(
    private val core: AppCore,
    private val self: LineSelf,
    private val outbox: LineOutbox,
) : TaskSend, QueueFamily {

    private val pot = QueuePot(core, outbox, FAMILY, PART)
    private val sendings = TaskSendingRead(core, outbox)

    init {
        outbox.add(this)
    }

    /** After this queue: a photo goes once its task is over there. */
    private val pictures = PhotoOutbox(core, self, outbox)

    override fun photos(taskId: String, ids: List<String>, to: List<String>) = pictures.send(taskId, ids, to)

    override fun states(things: List<Shared>): List<TaskSending> = self.me()?.let { sendings.states(things, it) } ?: emptyList()

    override fun resend(of: Shared): List<String> = sendings.resend(of)

    override fun noteEcho(echo: JSONObject) = sendings.note(echo)

    override fun echoes(): JSONObject? = sendings.echoes()

    override fun invite(msg: JSONObject, to: List<String>) = invitation(ROW_TASK, TASK, "taskId", "sendTaskInvite", msg, to, self::gatedTask)

    override fun inviteList(msg: JSONObject, to: List<String>) = invitation(ROW_LIST, LIST, "listId", "sendTaskListInvite", msg, to, self::gatedList)

    /** Invitees and viewers each their own packet, one delivery per group (4115t). */
    private fun invitation(row: String, kind: String, idKey: String, way: String, msg: JSONObject, to: List<String>, gate: (JSONObject, List<String>) -> JSONObject?) {
        val id = msg.optString(idKey)
        if (id.isEmpty() || to.isEmpty()) return
        val groups = pot.rule("groups", JSONObject().put("msg", msg).put("recipients", JSONArray(to))) as? JSONArray ?: return
        for (i in 0 until groups.length()) {
            val g = groups.optJSONObject(i) ?: continue
            val ids = strings(g.optJSONArray("recipientDeviceIds"))
            val packet = g.optJSONObject("msg")?.onWire()?.let { gate(it, ids) }
            if (packet == null) {
                Log.w(TAG, "$kind ${id.takeLast(6)} not sent: no packet")
                continue
            }
            deliver(row, way, ids, JSONObject().put("kind", kind).put(idKey, id), hist = id) { packet }
        }
    }

    override fun status(msg: JSONObject, to: List<String>) {
        val id = msg.optString("taskId")
        if (id.isEmpty() || silent(STATUS, id, null)) return
        val entry = JSONObject().put("kind", STATUS).put("taskId", id)
        deliver(ROW_STATUS, "sendTaskStatusUpdate", to, entry, hist = histKey(entry, msg)) { peer -> named(msg, peer) }
    }

    override fun itemStatus(msg: JSONObject, to: List<String>) {
        val id = msg.optString("taskId")
        val list = msg.optString("listId")
        if (id.isEmpty() || list.isEmpty() || silent(ITEM_STATUS, id, list)) return
        val entry = JSONObject().put("kind", ITEM_STATUS).put("listId", list).put("taskId", id)
        deliver(ROW_ITEM_STATUS, "sendTaskListItemStatus", to, entry, hist = histKey(entry, msg)) { peer -> named(msg, peer) }
    }

    /** A state's key in the history, the queue's own (card 5 `key`): one per day of a series (6659l). */
    private fun histKey(entry: JSONObject, msg: JSONObject): String? =
        pot.rule("key", JSONObject().put("item", JSONObject(entry.toString()).put("msg", msg))) as? String

    override fun report(msg: JSONObject, to: List<String>) {
        val id = msg.optString("taskId")
        if (id.isEmpty() || silent(REPORT, id, null)) return
        deliver(ROW_REPORT, "sendTaskApprovalReport", to, JSONObject().put("kind", REPORT).put("taskId", id)) { peer -> named(msg, peer) }
    }

    override fun decision(msg: JSONObject, to: List<String>) {
        val id = msg.optString("taskId")
        val member = msg.optString("memberDeviceId")
        if (id.isEmpty() || member.isEmpty()) return
        val packet = msg.onWire()
        deliver(ROW_DECISION, "sendTaskApprovalDecision", to, JSONObject().put("kind", "task_approval_decision").put("taskId", id).put("memberDeviceId", member)) { packet }
    }

    override fun reward(award: JSONObject, to: List<String>) {
        val me = self.me() ?: return
        if (award.optString("id").isEmpty()) return
        val packet = JSONObject().put("_t", REWARD).put("senderDeviceId", me).put("award", award)
        deliver(ROW_REWARD, "sendFamilyReward", to, JSONObject().put("kind", REWARD)) { packet }
    }

    /** A text of the chat like any other: stored there, then through the text's own queue. */
    override fun discussion(peer: String, name: String, text: String, task: Pair<String, String>): Boolean =
        ChatView(core, { self.me() }, { contact, t, msgId, at -> outbox.sendText(contact, t, msgId, at, task = task) })
            .send(peer, name, text, System.currentTimeMillis(), task)

    override fun revoke(msg: JSONObject, to: List<String>) {
        val id = msg.optString("taskId")
        if (id.isEmpty()) return
        val packet = msg.onWire()
        deliver(ROW_REVOKE, "sendTaskInviteRevoke", to, JSONObject().put("kind", "task_invite_revoke").put("taskId", id), overtaken = TASK to id, also = { pictures.withdraw(it, id) }) { packet }
    }

    override fun revokeList(msg: JSONObject, to: List<String>) {
        val id = msg.optString("listId")
        if (id.isEmpty()) return
        val packet = msg.onWire()
        deliver(ROW_LIST_REVOKE, "sendTaskListInviteRevoke", to, JSONObject().put("kind", "task_list_invite_revoke").put("listId", id), overtaken = LIST to id) { packet }
    }

    override fun leave(msg: JSONObject, to: List<String>) {
        val id = msg.optString("taskId")
        if (id.isEmpty() || silent(LEAVE, id, null)) return
        deliver(ROW_LEAVE, "sendTaskInviteDecline", to, JSONObject().put("kind", LEAVE).put("taskId", id), overtaken = STATUS to id) { peer -> named(msg, peer) }
    }

    /**
     * One packet through the door under [row]: parked as [entry] with exactly
     * what goes, before the send; [packet] is built once per target. [hist] =
     * its key in the sending history (the rows the delta answer rebuilds),
     * [overtaken] = the waiting entry (kind, key) it takes out of the queue,
     * [also] = what else goes from that room before it is parked.
     */
    private fun deliver(
        row: String, way: String, to: List<String>, entry: JSONObject,
        hist: String? = null, overtaken: Pair<String, String>? = null, also: (room: String) -> Unit = {}, packet: (peer: String) -> JSONObject,
    ) {
        val me = self.me() ?: return
        val people = to.filter { it.isNotEmpty() && it != me }.distinct()
        if (people.isEmpty()) return
        val built = HashMap<String, JSONObject>()
        val receipts = pot.Receipts(row)
        fun message(room: String, ack: String?): JSONObject? {
            val peer = outbox.targetOfRoom(room) ?: return null
            val m = built.getOrPut(peer) { packet(peer) }
            return JSONObject(m.toString()).put("_ob", receipts.of(room, ack))
        }
        outbox.deliver(object : DoorPacket {
            override val kind = row
            override val anchors = people
            override val notes = hist != null
            override val revoke = false
            override fun park(room: String, ack: String?): Boolean {
                val peer = outbox.targetOfRoom(room) ?: return false
                overtaken?.let { (kind, key) -> pot.remove(peer, pot.match(peer, kind, key)) }
                also(room)
                val m = message(room, ack) ?: return false
                return pot.park(peer, JSONObject(entry.toString()).put("msg", m).put("ackId", receipts.of(room, ack)))
            }
            override fun send(room: String, ack: String?): Boolean {
                val m = message(room, ack) ?: return false
                return receipts.send(room, way, m)
            }
            override fun note(room: String, phase: String) {
                if (hist != null) pot.note(room, entry.optString("kind"), hist, phase)
            }
        })
    }

    /** My name in [msg] for [peer] alone (`withOwnNameField`). */
    private fun named(msg: JSONObject, peer: String): JSONObject {
        val out = msg.onWire()
        return if (out.optString("name").isEmpty() || self.nameMayReach(listOf(peer))) out else out.put("name", "")
    }

    /** `ownAnswerSilenced` (4115t): a viewer's own answer never goes out — nobody asked one. */
    private fun silent(kind: String, taskId: String, listId: String?): Boolean {
        val q = JSONObject().put("kind", kind)
        stored("load", taskId)?.let { q.put("task", it) }
        listId?.let { stored("lists", it) }?.let { q.put("list", it) }
        return pot.rule("silent", q) == true
    }

    private fun stored(q: String, id: String): JSONObject? {
        val all = (core.askDay("tasks", q) as? JSONObject)?.optJSONArray("ret") ?: return null
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }.firstOrNull { it.optString("id") == id }
    }

    // ── the resend ─────────────────────────────────────────────────────────

    /** `registerAskSource("task")`. */
    override fun askCandidates(room: String, target: String): List<Pair<String?, String>> = pot.askCandidates(target)

    /** `flushTaskPendingQueue`: card 5 says per entry what to do; FIFO — the first one that does not go stops the room. */
    override fun flush(room: String) {
        if (!outbox.lineOpen(room)) return
        val target = outbox.targetOfRoom(room) ?: return
        pot.stampDeadlines(target)
        val acks = outbox.planAck(room)
        val list = pot.orders(target)
        var sent = 0
        for (i in 0 until list.length()) {
            val order = list.optJSONObject(i) ?: continue
            val item = pot.rule("item", JSONObject().put("order", order)) as? JSONObject ?: continue
            val step = pot.rule("step", JSONObject().put("item", item).put("acks", acks)) as? JSONObject ?: break
            val kind = item.optString("kind")
            val key = step.optString("key")
            when (step.optString("do")) {
                "ended" -> {
                    pot.forget(room, kind, key)
                    continue
                }
                "send" -> Unit
                // A sort this version does not know: the room's chain stops here.
                else -> break
            }
            if (!pot.turn(room, order, acks)) continue
            val ok = pot.resend(room, step.optString("row"), step.opt("receipt").orNull() as? String, (item.opt("attempts") as? Number)?.toInt() ?: 0, "queue") {
                step.opt("msg").toString().let { outbox.sendOrHand(room, step.optString("way"), it, it) }
            } ?: continue
            if (!ok) break
            sent++
            if (pot.sent(target, item, kind, key, acks) != null) pot.forget(room, kind, key)
        }
        if (sent > 0) Log.i(TAG, "${room.takeLast(8)} pending resent (tasks) n=$sent")
    }

    /** `taskReceiptsReached`: what the receipt names leaves the queue and its history, and the ledger learns „reached" for exactly those. */
    override fun acked(room: String, ids: List<String>) {
        if (ids.isEmpty()) return
        val target = outbox.targetOfRoom(room) ?: return
        val hits = pot.rule("acked", JSONObject().put("orders", pot.orders(target)).put("ackIds", JSONArray(ids))) as? JSONArray ?: return
        val receipts = JSONArray()
        for (i in 0 until hits.length()) {
            val h = hits.optJSONObject(i) ?: continue
            h.optJSONArray("forget")?.let { pot.forget(room, it.optString(0), it.optString(1)) }
            receipts.put(h.optString("receipt"))
        }
        val gone = pot.remove(target, receipts)
        for (i in 0 until gone.length()) {
            val o = gone.optJSONObject(i) ?: continue
            val item = o.optJSONObject("order") ?: continue
            (pot.rule("sending", JSONObject().put("item", item)).orNull() as? String)?.let { pot.reached(it, target, o.optString("receipt")) }
            firstReached(item, target)
        }
    }

    /** `firstTaskInvitationReachedBy` (2755): any version of the invitation reaching them means the first one arrived. */
    private fun firstReached(item: JSONObject, target: String) {
        val q = JSONObject().put("item", item).put("target", target)
        val asked = (pot.rule("reached", q) as? JSONObject)?.optJSONArray("need")?.optJSONObject(0)?.optString("t") ?: return
        val r = pot.rule("reached", q.put("record", pot.record(asked) ?: JSONObject.NULL)) as? JSONObject ?: return
        pot.reached(r.optString("sending"), target, r.optString("receipt"))
    }

    /**
     * The contact rebuilders (802): the packet from the store as it stands now,
     * without `_ob`. Gone when the task went or the peer is no longer in it. The
     * two invitations go through the resend door, a state straight on the line.
     */
    override fun rebuild(room: String, kind: String, key: String): String? {
        if (kind !in REBUILT) return null
        val me = self.me() ?: return "failed"
        val peer = outbox.targetOfRoom(room) ?: return "gone"
        val built = rebuilt(kind, key, peer, me) ?: return "gone"
        if (pot.recentlySent(room, kind, key)) return "sent"
        val ok = when (kind) {
            TASK -> again(room, ROW_TASK, "sendTaskInvite", self.gatedTask(built.put("senderName", ownName()).onWire(), listOf(peer)))
            LIST -> again(room, ROW_LIST, "sendTaskListInvite", self.gatedList(built.put("senderName", ownName()).onWire(), listOf(peer)))
            STATUS -> outbox.sendOn(room, "sendTaskStatusUpdate", named(built.put("name", ownName()), peer).toString())
            else -> outbox.sendOn(room, "sendTaskListItemStatus", named(built.put("name", ownName()), peer).toString())
        } ?: return "sent"
        if (ok) pot.mark(room, kind, key)
        return if (ok) "sent" else "failed"
    }

    private fun again(room: String, row: String, way: String, msg: JSONObject?): Boolean? {
        if (msg == null) return false
        return pot.resend(room, row, null, null, "delta") { outbox.sendOn(room, way, msg.toString()) }
    }

    /** `rebuiltPacket`: the same-person and clock facts asked as needed; null = gone. */
    private fun rebuilt(kind: String, key: String, peer: String, me: String): JSONObject? {
        val same = JSONObject()
        val parses = JSONObject()
        val sameOf = core.sameAccountAnswer()
        repeat(MAX_ROUNDS) {
            val q = JSONObject().put("kind", kind).put("domKey", key).put("peer", peer).put("me", me)
                .put("facts", JSONObject().put("same", same).put("parses", parses))
            val r = pot.rule("rebuild", q) as? JSONObject ?: return null
            r.optJSONObject("msg")?.let { return it }
            val need = r.optJSONArray("need") ?: return null
            for (i in 0 until need.length()) {
                val n = need.optJSONObject(i) ?: continue
                val t = n.optString("t")
                if (n.optString("k") == "same") same.put(t, sameOf(JSONObject().put("k", "same").put("t", JSONArray().put(t).put(peer))))
                else parses.put(t, DayTasks.stampMs(t) ?: JSONObject.NULL)
            }
        }
        return null
    }

    /** `ownShareableName()`: "" when none. */
    private fun ownName(): String = runCatching { NameFacts(core).names("ownShareable", JSONObject(), "") as? String }.getOrNull().orEmpty()

    private fun strings(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { a?.opt(it) as? String }

    private companion object {
        const val TAG = "TaskOutbox"
        const val FAMILY = "task"
        const val PART = "taskinvites"
        // The entries' kinds (`PendingTaskItem`), the sending history's too.
        const val TASK = "task_invite"
        const val LIST = "task_list_invite"
        const val STATUS = "task_status_update"
        const val ITEM_STATUS = "task_list_item_status"
        const val LEAVE = "task_invite_decline"
        const val REPORT = "task_approval_report"
        const val REWARD = "family_reward"
        /** The sorts the delta answer rebuilds; withdrawal and leave are covered by the queue. */
        val REBUILT = setOf(TASK, LIST, STATUS, ITEM_STATUS)
        // The rows of the delivery table.
        const val ROW_TASK = "task"
        const val ROW_LIST = "task-list"
        const val ROW_STATUS = "task-status"
        const val ROW_ITEM_STATUS = "task-list-item-status"
        const val ROW_REVOKE = "task-revoke"
        const val ROW_LIST_REVOKE = "task-list-revoke"
        const val ROW_LEAVE = "task-decline"
        const val ROW_REPORT = "task-approval-report"
        const val ROW_DECISION = "task-approval-decision"
        const val ROW_REWARD = "family-reward"
        const val MAX_ROUNDS = 10
    }
}
