package eu.aregoland.app.live

import android.util.Base64
import android.util.Log
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.day.TaskPhotos
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The photos of a shared task out (4477vh; card 5 5.39, card 11 11.20) — the
 * web's `announceAttachment` with `onSendAttachment` and
 * `flushPendingAttachments`: the head `attachment_start` and the picture's
 * data URL in pieces, over the proven line only, or as frames to the
 * recipient's Nest while no line stands.
 *
 * What waits is card 11's queue per room (part `attachments`; only the
 * photo's id and its task, the bytes lie in the media store) with the marks
 * of part `receipts`: how it goes again, what a receipt clears and when the
 * trying ends are the core's. Towards a peer that acknowledges photos only
 * its receipt clears an entry — it comes once the picture lies there —,
 * towards any other the send does. Every call runs on the outbox's thread;
 * the pieces go on a thread of their own ([LineFileOut.pieces]).
 */
internal class PhotoOutbox(
    private val core: AppCore,
    private val self: LineSelf,
    private val outbox: LineOutbox,
) : QueueFamily {
    private val media = LineMedia(core)
    /** `room|photo` on its way now; only on the outbox's thread. */
    private val going = HashSet<String>()

    init {
        outbox.add(this)
    }

    /** The photos [ids] of [taskId] to [to] — after the task itself, so their device knows it by then. */
    fun send(taskId: String, ids: List<String>, to: List<String>) {
        val me = self.me() ?: return
        val people = to.filter { it.isNotEmpty() && it != me }.distinct()
        if (people.isEmpty()) return
        for (id in ids.distinct()) {
            outbox.deliver(object : DoorPacket {
                override val kind = ROW
                override val anchors = people
                override val notes = false
                override val revoke = false
                // 873h: it belongs to a task, so it wakes as one.
                override val wakeKind = "task"
                override fun park(room: String, ack: String?): Boolean = parked(room, id, taskId, ack ?: newAck())
                override fun send(room: String, ack: String?): Boolean = first(room, id)
            })
        }
    }

    /** `withdrawTaskAttachments` (6929): the task was withdrawn from [room]'s member — its photos still waiting there go too. */
    fun withdraw(room: String, taskId: String) {
        queue(JSONObject().put("op", "withdraw").put("room", room).put("task", taskId))
    }

    /** `addAttachmentPending`: once per photo and room; one already waiting keeps its marks. */
    private fun parked(room: String, id: String, taskId: String, ack: String): Boolean {
        if (core.mediaMeta(id) == null) return false
        val item = JSONObject().put("attachmentId", id).put("groupId", taskId).put("scope", TaskPhotos.SCOPE).toString()
        val stamped = receipts(JSONObject().put("q", "stamp").put("item", item).put("kind", ROW).put("ack", JSONObject.quote(ack)).put("now", now())) as? String ?: return false
        return (queue(JSONObject().put("op", "add").put("room", room).put("item", item).put("stamped", stamped)) as? JSONObject)?.optBoolean("ok") == true
    }

    /** The first send of a photo just parked. */
    private fun first(room: String, id: String): Boolean {
        val item = load(room).firstOrNull { it.optString("attachmentId") == id } ?: return false
        val entry = entry(item, waits(room)) ?: return false
        return go(room, entry, again = false) == Said.ON
    }

    /** What became of one try: on its way, no line took it, its bytes are gone, or it is on its way already. */
    private enum class Said { ON, HELD, GONE, BUSY }

    /** One entry as it goes: its photo, its task, and the receipt id it is cleared by (null: by its own send). */
    private class Entry(val id: String, val container: String, val ob: String?, val attempts: Int)

    /** `flushEntry`: null when its trying ended. */
    private fun entry(item: JSONObject, waits: Boolean): Entry? {
        val e = receipts(JSONObject().put("q", "flushEntry").put("waits", waits).put("item", item.toString()).put("now", now())) as? JSONObject ?: return null
        if (!e.optBoolean("go")) return null
        val wire = JSONObject(e.getString("wire"))
        val attempts = (JSONObject(e.getString("marks")).opt("attempts") as? Number)?.toInt() ?: 0
        return Entry(wire.optString("attachmentId"), wire.optString("groupId"), e.opt("ob") as? String, attempts)
    }

    /** `flushWaits`: whether the receipt clears it on [room]'s line. */
    private fun waits(room: String): Boolean =
        receipts(JSONObject().put("q", "flushWaits").put("kind", ROW).put("acknowledges", outbox.photoAck(room))) == true

    /** Sends one photo; its bytes are read only when its turn comes. */
    private fun go(room: String, e: Entry, again: Boolean): Said {
        val key = "$room|${e.id}"
        if (key in going) return Said.BUSY
        val me = self.me() ?: return Said.HELD
        if (core.mediaMeta(e.id) == null) {
            remove(room, e.id)
            return Said.GONE
        }
        going.add(key)
        val on = outbox.files.pieces(room, WAY, { cut(e, me, e.ob) }) { ok ->
            outbox.onThread(room) {
                going.remove(key)
                if (ok) went(room, e, again)
                else {
                    log(room, "photo ${e.id.takeLast(6)} did not get through")
                    outbox.lookAgain(room)
                }
            }
        }
        if (on) return Said.ON
        going.remove(key)
        // 4220bo: no line — the same frames to the recipient's Nest, once.
        val ob = waitingId(room, e.id)
        if (!again && ob != null) {
            outbox.files.offerPieces(room, WAY, PIECE, JSONObject().put("msgIds", JSONArray()).put("packetIds", JSONArray().put(ob))) { cut(e, me, ob) }
        }
        return Said.HELD
    }

    /** The photo as the line carries it: its head and the pieces of its data URL; null when it cannot be read. */
    private fun cut(e: Entry, me: String, ob: String?): LineFileOut.Pieces? {
        val bytes = media.read(e.id, TaskPhotos.MAX_BYTES)?.takeIf { it.isNotEmpty() } ?: return null
        val mime = core.mediaMeta(e.id)?.let { JSONObject(it).optString("mime") }?.ifEmpty { null } ?: TaskPhotos.JPEG
        val url = "data:$mime;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
        val unit = (core.ask(CARD_APP, "sendtable", JSONObject().put("q", "chunk").put("way", WAY)) as? Number)?.toInt() ?: return null
        val total = (url.length + unit - 1) / unit
        val head = JSONObject().put("_t", "attachment_start").put("senderDeviceId", me).put("attachmentId", e.id).put("mime", mime)
            .put("groupId", e.container).put("scope", TaskPhotos.SCOPE).put("totalChunks", total)
        if (ob != null) head.put("_ob", ob)
        return LineFileOut.Pieces(head.toString(), total, bytes.size.toLong()) { i ->
            JSONObject().put("_t", PIECE).put("attachmentId", e.id).put("idx", i).put("data", url.substring(i * unit, minOf(url.length, (i + 1) * unit))).toString()
        }
    }

    /** All pieces are out: what clears it, and when it is looked at again. */
    private fun went(room: String, e: Entry, again: Boolean) {
        log(room, "photo ${e.id.takeLast(6)} sent")
        when (receipts(JSONObject().put("q", "flushAfter").put("sent", true).put("ob", e.ob ?: JSONObject.NULL))) {
            "clear" -> remove(room, e.id)
            "bump" -> {
                if (again) counted(room, e.ob!!)
                else outbox.deliveryAct(
                    JSONObject().put("op", "noteSend").put("kind", ROW).put("room", room).put("receipt", e.ob).put("startedAt", now()).put("unacked", 0).put("now", now()),
                )
                // A task still waiting for „Annehmen" there takes no photo yet: without a receipt it goes again.
                outbox.lookAgain(room)
            }
        }
    }

    /** `bumpAttempts`; at the row's cap the trying ends, the entry stays (P16). */
    private fun counted(room: String, ob: String) {
        val up = receipts(JSONObject().put("q", "bump").put("items", list(room)).put("ackId", ob).put("kind", ROW)) as? JSONObject ?: return
        write(room, up)
        if (receipts(JSONObject().put("q", "flushEnds").put("kind", ROW).put("attempts", up.opt("attempts"))) == true) {
            (receipts(JSONObject().put("q", "end").put("items", list(room)).put("ackId", ob).put("until", now())) as? JSONObject)?.let { write(room, it) }
        }
    }

    // ── the resend ─────────────────────────────────────────────────────────

    override fun askCandidates(room: String, target: String): List<Pair<String?, String>> {
        val ids = receipts(JSONObject().put("q", "askIds").put("items", list(room))) as? JSONArray ?: return emptyList()
        return (0 until ids.length()).mapNotNull { ids.opt(it) as? String }.map { ROW to it }
    }

    /** `flushPendingAttachments`: in order; the first one the line does not take stops the run. */
    override fun flush(room: String) {
        if (load(room).isEmpty() || !outbox.lineProven(room)) return
        (receipts(JSONObject().put("q", "deadlines").put("items", list(room)).put("kind", ROW).put("now", now())) as? JSONObject)?.let { write(room, it) }
        val waits = waits(room)
        if (waits) minted(room)?.let { write(room, it) }
        for (item in load(room)) {
            val e = entry(item, waits) ?: continue
            val said = if (e.ob == null) go(room, e, again = true) else {
                var tried = Said.HELD
                val due = outbox.resend(room, ROW, e.ob, e.attempts, "queue") { go(room, e, again = true).also { tried = it } == Said.ON }
                if (due == null) Said.BUSY else tried
            }
            if (said == Said.BUSY) outbox.lookAgain(room)
            if (said == Said.HELD) break
        }
    }

    /** `ensureReceiptIds`: an entry parked without one gets its receipt id. */
    private fun minted(room: String): JSONObject? {
        val answers = JSONObject()
        repeat(2) {
            val said = receipts(JSONObject().put("q", "mint").put("items", list(room)).put("answers", answers)) as? JSONObject ?: return null
            val need = said.optJSONArray("need") ?: return said
            for (i in 0 until need.length()) need.optJSONObject(i)?.let { answers.put(it.getString("key"), newAck()) }
        }
        return null
    }

    /** `removeByAckIds`: what the receipt names is over there. */
    override fun acked(room: String, ids: List<String>) {
        if (ids.isEmpty() || load(room).isEmpty()) return
        (receipts(JSONObject().put("q", "remove").put("items", list(room)).put("ackIds", JSONArray(ids).toString())) as? JSONObject)?.let { write(room, it) }
    }

    // ── card 11's records ──────────────────────────────────────────────────

    /** The queue of [room] as JSON text. */
    private fun list(room: String): String =
        core.ask(CARD_CIRCLE, "attachments", JSONObject().put("q", "pending").put("room", room)) as? String ?: "[]"

    private fun load(room: String): List<JSONObject> = JSONArray(list(room)).let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) } }

    private fun waitingId(room: String, id: String): String? =
        load(room).firstOrNull { it.optString("attachmentId") == id }?.optJSONObject("_receipt")?.optString("ackId")?.ifEmpty { null }

    /** Writes what a receipt rule changed; it names no `items` when nothing did. */
    private fun write(room: String, said: JSONObject) {
        val items = said.opt("items") as? String ?: return
        queue(JSONObject().put("op", "write").put("room", room).put("items", items))
    }

    private fun remove(room: String, id: String) {
        queue(JSONObject().put("op", "remove").put("room", room).put("id", JSONObject.quote(id)))
    }

    private fun receipts(q: JSONObject): Any? = core.ask(CARD_CIRCLE, "receipts", q)

    private fun queue(a: JSONObject): Any? = JSONTokener(core.act(CARD_CIRCLE, JSONObject().put("attachments", a).toString())).nextValue()

    /** `makeAckId`. */
    private fun newAck(): String = "ob-${now().toString(36)}-${(Math.random() * 2_176_782_336.0).toLong().toString(36)}"

    private fun now(): Long = System.currentTimeMillis()

    private fun log(room: String, text: String) {
        Log.i(TAG, "${room.takeLast(8)} $text")
    }

    private companion object {
        const val TAG = "PhotoOutbox"
        const val ROW = "group-area"
        const val WAY = "sendAttachment"
        const val PIECE = "attachment_chunk"
    }
}
