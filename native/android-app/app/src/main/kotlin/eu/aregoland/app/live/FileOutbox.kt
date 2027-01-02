package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The pictures and files of the 1:1 chats out (7428; card 0 0.135, „Files
 * out", card 4 4.42) — the web's `fanOutFile` with the file half of
 * `flushPending`, `onDeliveryAck` and the contact line's `file` rebuilder.
 *
 * What waits is the travelling pot's family `file` (card 0 0.79, 4352b): the
 * order names the medium of the core's media store with its name, type, size
 * and hash, never the bytes. Every rule is card 0 `delivery`'s, the same as
 * the text's in [LineOutbox]: the door, the queue, the spacing, the ends. The
 * bytes go through [LineFileOut]; what a send did is counted when its stream
 * ended. A receipt clears an order; towards an older peer that receipts no
 * files the whole send does.
 *
 * Another own device's order is delivered only with its medium on this
 * device; without it the order is left alone („not here yet"). Circle files
 * (`group-file`) in the same family are not sent here. Every call runs on the
 * outbox's thread.
 */
class FileOutbox(
    private val core: AppCore,
    private val self: LineSelf,
    private val outbox: LineOutbox,
) : QueueFamily {
    /** One file of a chat as it is sent: its medium, name and type. */
    data class Outgoing(val msgId: String, val mediaId: String, val name: String, val mime: String, val sentAt: Long)

    init {
        outbox.add(this)
        outbox.files.onStreamed = { job, ok -> outbox.onThread(job.room) { streamed(job, ok) } }
        outbox.files.onRefused = { room, msgId -> outbox.onThread(room) { end(room, msgId) } }
    }

    /** `fanOutFile`: parked first, then on the line or to the recipient's Nest. The door's outcome, or null. Blocks for the door. */
    fun send(contact: String, file: Outgoing): JSONObject? = outbox.deliverNow(object : DoorPacket {
        override val kind = KIND
        override val anchors = listOf(contact)
        override val notes = true
        override val revoke = false
        override val receipt = file.msgId
        override fun acknowledges(room: String): Boolean = outbox.fileAck(room)
        override fun park(room: String, ack: String?): Boolean = parked(room, file)
        override fun send(room: String, ack: String?): Boolean = first(room, file)
        override fun note(room: String, phase: String) {
            if (!outbox.fileAck(room)) return
            if (phase == "queued") outbox.deliveryAct(JSONObject().put("op", "cRecord").put("room", room).put("kind", KIND).put("key", file.msgId).put("now", now()))
            else mark(room, file.msgId, 0)
        }
    })

    /** `savePendingFile`: the order by its medium; the ledger learns the recipient before it. */
    private fun parked(room: String, file: Outgoing): Boolean {
        val target = outbox.targetOfRoom(room) ?: return false
        outbox.ledgerAct(JSONObject().put("op", "parked").put("id", "chat:${file.msgId}").put("target", target).put("receipt", file.msgId).put("now", now()))
        if (orders(target).any { it.optString("receipt") == file.msgId }) return true
        val order = JSONObject().put("mediaId", file.mediaId).put("fileName", file.name).put("fileMime", file.mime).put("sentAt", file.sentAt)
        size(file.mediaId)?.let { order.put("size", it) }
        val ok = outbox.queueAct(
            JSONObject().put("op", "qEnqueue").put("now", now()).put("family", FAMILY).put("kind", KIND).put("target", target)
                .put("receipt", file.msgId).put("order", order.toString()).put("tried", 0),
        ) == true
        if (ok) hashLater(room, target, file)
        return ok
    }

    /** `noteFileHashLater`: what another own device checks fetched bytes against; reading a long file takes a moment. */
    private fun hashLater(room: String, target: String, file: Outgoing) = Thread({
        val body = runCatching { LineTransfers.mediaBody(core, file.mediaId) }.getOrNull() ?: return@Thread
        outbox.onThread(room) {
            val order = orders(target).firstOrNull { it.optString("receipt") == file.msgId }?.optJSONObject("order") ?: return@onThread
            order.put("hash", body.sha).put("size", body.size)
            outbox.queueAct(JSONObject().put("op", "qUpdate").put("now", now()).put("target", target).put("receipt", file.msgId).put("payload", order.toString()))
        }
    }, "aregoland-file-hash").apply { isDaemon = true }.start()

    /** The first send of a file just parked; without a line its frames go to the recipient's Nest. */
    private fun first(room: String, file: Outgoing): Boolean {
        val job = LineFileOut.Job(room, file.msgId, file.mediaId, file.name, file.mime, file.sentAt)
        val said = outbox.files.send(job)
        if (said == LineFileOut.Said.HELD) {
            // The door marked it before the send; nothing went, so the next line need not wait out that mark.
            unmark(room, file.msgId)
            outbox.files.offer(job)
        }
        log(room, "file ${file.msgId.takeLast(6)} ${said.name.lowercase()}")
        return said != LineFileOut.Said.HELD
    }

    /** A stream ended: counted, or free to go again. */
    private fun streamed(job: LineFileOut.Job, ok: Boolean) {
        val room = job.room
        if (!ok) {
            unmark(room, job.msgId)
            outbox.lookAgain(room)
            return
        }
        log(room, "file ${job.msgId.takeLast(6)} sent")
        val target = outbox.targetOfRoom(room) ?: return
        if (!outbox.fileAck(room)) {
            // An older peer receipts no files: sent is gone, or it went anew with every line.
            val gone = remove(target, listOf(job.msgId))
            forget(room, job.msgId)
            if (gone.isNotEmpty()) delivered(room, listOf(job.msgId))
            return
        }
        if (job.again) {
            val n = (outbox.queueAct(JSONObject().put("op", "qAttempt").put("now", now()).put("target", target).put("receipt", job.msgId)) as? Number)?.toInt() ?: 0
            val cap = (outbox.deliveryAsk(JSONObject().put("q", "quietAfterFor").put("kind", KIND)) as? Number)?.toInt()
            if (cap != null && n >= cap) return end(room, job.msgId)
        }
        outbox.lookAgain(room)
    }

    // ── the resend ─────────────────────────────────────────────────────────

    override fun askCandidates(room: String, target: String): List<Pair<String?, String>> =
        direct(target).map { KIND to it.optString("receipt") }

    /** The file half of `flushPending`; the first one the line does not take stops the run. */
    override fun flush(room: String) {
        val target = outbox.targetOfRoom(room) ?: return
        if (!outbox.lineProven(room)) return
        for (o in direct(target)) {
            val msgId = o.optString("receipt")
            val attempts = attemptsOf(o)
            if (ended(target, o, attempts)) {
                forget(room, msgId)
                continue
            }
            if (recent(room, msgId, attempts)) {
                outbox.lookAgain(room)
                continue
            }
            if (outbox.queueAct(JSONObject().put("op", "qMayDeliver").put("order", o.toString()).put("acknowledges", outbox.fileAck(room)).put("senderIsMine", false)) != true) continue
            val file = fileOf(o)
            if (file == null) {
                // 4352b: my own bytes are gone — nothing can deliver it; another own device's are only not here yet.
                if (o.optString("createdBy") == self.me()) end(room, msgId)
                continue
            }
            if (!outbox.brakeTurn(room, o)) continue
            mark(room, msgId, attempts)
            when (again(room, file, attempts, "queue")) {
                LineFileOut.Said.ON -> Unit
                LineFileOut.Said.BUSY -> outbox.lookAgain(room)
                null -> {
                    unmark(room, msgId)
                    outbox.lookAgain(room)
                }
                LineFileOut.Said.HELD -> {
                    unmark(room, msgId)
                    return
                }
            }
        }
    }

    /** One further send through the resend door; null when its spacing says not yet. */
    private fun again(room: String, file: Outgoing, attempts: Int?, via: String): LineFileOut.Said? {
        var said = LineFileOut.Said.HELD
        val receipt = file.msgId.takeIf { outbox.fileAck(room) }
        outbox.resend(room, KIND, receipt, attempts, via) {
            said = outbox.files.send(LineFileOut.Job(room, file.msgId, file.mediaId, file.name, file.mime, file.sentAt, again = true))
            said == LineFileOut.Said.ON
        } ?: return null
        return said
    }

    /** The contact line's `file` rebuilder: what is acknowledged left the queue and counts as covered. */
    override fun rebuild(room: String, kind: String, key: String): String? {
        if (kind != KIND) return null
        val target = outbox.targetOfRoom(room) ?: return "gone"
        val o = direct(target).firstOrNull { it.optString("receipt") == key } ?: return "gone"
        val attempts = attemptsOf(o)
        if (recent(room, key, attempts)) return "sent"
        val file = fileOf(o) ?: return if (o.optString("createdBy") == self.me()) "gone" else "failed"
        mark(room, key, attempts)
        return when (again(room, file, null, "delta")) {
            LineFileOut.Said.ON, LineFileOut.Said.BUSY -> "sent"
            else -> {
                unmark(room, key)
                "failed"
            }
        }
    }

    /** The receipt: its orders leave the queue, and the ledger learns who has it. */
    override fun acked(room: String, ids: List<String>) {
        val target = outbox.targetOfRoom(room) ?: return
        outbox.files.acked(room, ids)
        val mine = orders(target).map { it.optString("receipt") }.filter { it in ids }
        for (r in remove(target, mine)) {
            outbox.ledgerAct(JSONObject().put("op", "reached").put("id", "chat:$r").put("target", target).put("receipt", r).put("now", now()))
        }
    }

    // ── card 0 part `delivery` ─────────────────────────────────────────────

    private fun orders(target: String): List<JSONObject> =
        (outbox.queueAct(JSONObject().put("op", "qLoadOf").put("target", target).put("family", FAMILY)) as? JSONArray)
            ?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) } }.orEmpty()

    /** Those of the 1:1 chat: a circle's file lies in the same family under its own row. */
    private fun direct(target: String): List<JSONObject> = orders(target).filter { it.optString("kind") == KIND }

    /** The order as it goes; null while its medium is not on this device. */
    private fun fileOf(o: JSONObject): Outgoing? {
        val order = o.optJSONObject("order") ?: return null
        val medium = (order.opt("mediaId").orNull() as? String)?.ifEmpty { null } ?: return null
        if (size(medium) == null) return null
        val sentAt = (order.opt("sentAt") as? Number)?.toLong() ?: o.optString("receipt").toLongOrNull() ?: now()
        return Outgoing(o.optString("receipt"), medium, order.optString("fileName"), order.optString("fileMime").ifEmpty { "application/octet-stream" }, sentAt)
    }

    private fun size(mediaId: String): Long? =
        runCatching { core.mediaMeta(mediaId)?.let { JSONObject(it).getLong("size") } }.getOrNull()

    private fun ended(target: String, o: JSONObject, attempts: Int): Boolean = outbox.fileEnded(target, o, attempts)

    /** The trying ends, the order stays and the message says „nicht zugestellt". */
    private fun end(room: String, msgId: String) {
        val target = outbox.targetOfRoom(room) ?: return
        if (direct(target).none { it.optString("receipt") == msgId }) return
        outbox.queueAct(JSONObject().put("op", "qDeadlines").put("now", now()).put("target", target).put("until", now()).put("receipt", msgId))
        forget(room, msgId)
    }

    /** The orders under [receipts] leave the pot; the receipts that really went. */
    private fun remove(target: String, receipts: List<String>): List<String> {
        if (receipts.isEmpty()) return emptyList()
        val gone = outbox.queueAct(JSONObject().put("op", "qRemove").put("target", target).put("receipts", JSONArray(receipts))) as? JSONArray ?: return emptyList()
        return (0 until gone.length()).mapNotNull { gone.optJSONObject(it)?.optString("receipt")?.ifEmpty { null } }
    }

    private fun delivered(room: String, ids: List<String>) {
        val a = JSONObject().put("op", "status").put("room", room).put("ids", JSONArray(ids).toString()).put("status", "delivered")
        runCatching { synchronized(eu.aregoland.app.people.CHAT_HISTORY) { JSONTokener(core.act(CARD_PEOPLE, JSONObject().put("history", a).toString())).nextValue() } }
    }

    private fun attemptsOf(o: JSONObject): Int = outbox.attemptsOf(o)

    private fun key(room: String, msgId: String) = "$room|$KIND|$msgId"

    private fun recent(room: String, msgId: String, unacked: Int): Boolean =
        outbox.deliveryAct(JSONObject().put("op", "cRecent").put("key", key(room, msgId)).put("unacked", unacked).put("now", now())) == true

    private fun mark(room: String, msgId: String, unacked: Int) {
        outbox.deliveryAct(JSONObject().put("op", "cMark").put("key", key(room, msgId)).put("unacked", unacked).put("now", now()))
    }

    private fun unmark(room: String, msgId: String) {
        outbox.deliveryAct(JSONObject().put("op", "cUnmark").put("key", key(room, msgId)))
    }

    private fun forget(room: String, msgId: String) {
        outbox.deliveryAct(JSONObject().put("op", "cForget").put("room", room).put("kind", KIND).put("key", msgId))
    }

    private fun now(): Long = System.currentTimeMillis()

    private fun log(room: String, text: String) {
        Log.i(TAG, "${room.takeLast(8)} $text")
    }

    private companion object {
        const val TAG = "FileOutbox"
        const val FAMILY = "file"
        const val KIND = "file"
    }
}
