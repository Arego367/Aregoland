package eu.aregoland.app.live

import android.util.Base64
import android.util.Log
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import org.json.JSONObject
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * The transfers over the line to a contact's Nest (card 0 App Module.md
 * 0.135, „Transfers to a contact's Nest"; cover 6147, part 6147fi) — the
 * sender of the web's `createLineTransfers` (`nest-contact-line.ts`, 4353d),
 * the same protocol the Nest speaks: an `offer` (id, size, sha, head), the
 * Nest's `need` (from where), the body in `piece`s of 192 KiB with at most 8
 * unacknowledged ([WINDOW]), its `ack`s, and its `done` with a receipt the
 * Nest signs under its card's key ([verify]: card 10 `nestLine`
 * `receiptHolds`) — or a `refuse`. Every frame is sealed and opened by the
 * core (`nestLine` `sealFrame` / `openFrame`, the line key's seal key, AAD
 * sender → receiver). An offer FROM a Nest is refused (`handler`): no reader
 * on native takes one yet. Blocking: call [send] off the main thread.
 */
class LineTransfers(
    private val core: AppCore,
    private val line: NestLine,
    private val self: LineSelf,
) {
    /** A body read by window, never whole: its size, its sha-256 (hex) and a reader. */
    class Body(val size: Long, val sha: String, val read: (offset: Long, length: Int) -> ByteArray?)

    sealed interface Result {
        data class Done(val at: String, val sig: String, val extra: Any?) : Result
        data class Failed(val why: String) : Result
    }

    private val cards = ConcurrentHashMap<String, JSONObject>()
    private val outgoing = ConcurrentHashMap<String, LinkedBlockingQueue<JSONObject>>()

    fun start() {
        line.onFrame = { nestId, raw -> runCatching { take(nestId, raw) } }
    }

    fun stop() {
        line.onFrame = { _, _ -> }
    }

    /**
     * One transfer to the Nest of [nest] (a contact Nest card): [head] and,
     * when one goes, [body]. The line must stand ([NestLine.open]).
     */
    fun send(nest: JSONObject, id: String, head: String, body: Body?): Result {
        val me = self.me() ?: return Result.Failed("no-self")
        val nestId = nest.optString("nestId").ifEmpty { return Result.Failed("no-nest") }
        cards[nestId] = nest
        val key = "$nestId|$id"
        val box = LinkedBlockingQueue<JSONObject>()
        if (outgoing.putIfAbsent(key, box) != null) return Result.Failed("busy")
        try {
            val headSha = sha256Hex(head.toByteArray(Charsets.UTF_8))
            val size = body?.size ?: 0L
            val sha = body?.sha ?: sha256Hex(ByteArray(0))
            if (!out(nest, me, JSONObject().put("t", "offer").put("id", id).put("size", size).put("sha", sha).put("head", head))) return Result.Failed("no-line")
            var m: JSONObject? = box.poll(REPLY_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            var acked = 0L
            var offset = 0L
            // Pieces only after THIS offer's answer: a late ack of an earlier try says nothing yet.
            var started = false
            while (true) {
                if (m == null) return Result.Failed("timeout")
                when (m.optString("t")) {
                    "refuse" -> return Result.Failed(m.optString("why", "refused"))
                    "done" -> {
                        val r = m.optJSONObject("receipt") ?: return Result.Failed("receipt")
                        val at = r.optString("at")
                        val sig = r.optString("sig")
                        if (!verify(nest, id, sha, size, headSha, me, nestId, at, sig)) return Result.Failed("receipt")
                        return Result.Done(at, sig, m.opt("extra"))
                    }
                    "need" -> (m.opt("from") as? Number)?.toLong()?.takeIf { it in 0..size }?.let {
                        offset = it
                        acked = it
                        started = true
                    }
                    "ack" -> (m.opt("upto") as? Number)?.toLong()?.let { if (started && it > acked) acked = it }
                }
                while (started && body != null && offset < size && offset - acked < WINDOW * PIECE_BYTES) {
                    val len = minOf(PIECE_BYTES.toLong(), size - offset).toInt()
                    val bytes = body.read(offset, len)
                    if (bytes == null || bytes.size != len) return Result.Failed("read")
                    val piece = JSONObject().put("t", "piece").put("id", id).put("at", offset).put("d", Base64.encodeToString(bytes, Base64.NO_WRAP))
                    if (!out(nest, me, piece)) return Result.Failed("no-line")
                    offset += len
                }
                m = box.poll(if (offset >= size && acked >= size) DONE_TIMEOUT_MS else IDLE_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            }
        } finally {
            outgoing.remove(key)
        }
    }

    /** A frame from a Nest's line: an answer to a send of mine, or an offer (refused). */
    private fun take(nestId: String, raw: String) {
        val nest = cards[nestId] ?: return
        val me = self.me() ?: return
        val text = core.ask(CARD_CLOUD, "nestLine", JSONObject().put("q", "openFrame").put("lineKey", lineKey(nest))
            .put("sender", nestId).put("receiver", me).put("raw", raw)) as? String ?: return
        val m = JSONObject(text)
        val id = m.opt("id") as? String ?: return
        when (m.optString("t")) {
            "offer" -> out(nest, me, JSONObject().put("t", "refuse").put("id", id.take(80)).put("why", "handler"))
            "piece" -> Unit
            else -> outgoing["$nestId|$id"]?.offer(m)
        }
    }

    private fun out(nest: JSONObject, me: String, obj: JSONObject): Boolean {
        val sealed = runCatching {
            core.act(CARD_CLOUD, JSONObject().put("nestLine", JSONObject().put("op", "sealFrame").put("lineKey", lineKey(nest))
                .put("sender", me).put("receiver", nest.optString("nestId")).put("obj", obj.toString())).toString())
        }.getOrNull() ?: return false
        val raw = runCatching { org.json.JSONTokener(sealed).nextValue() as? String }.getOrNull() ?: return false
        return line.send(nest, raw)
    }

    /** The Nest's receipt, signed under its card's key (`receiptSignedData`). */
    private fun verify(nest: JSONObject, id: String, sha: String, size: Long, headSha: String, me: String, nestId: String, at: String, sig: String): Boolean {
        if (at.isEmpty() || sig.isEmpty()) return false
        val jwk = nest.opt("jwk")?.toString() ?: return false
        return core.ask(CARD_CLOUD, "nestLine", JSONObject().put("q", "receiptHolds").put("id", id).put("sha", sha).put("size", size)
            .put("headSha", headSha).put("sender", me).put("receiver", nestId).put("at", at).put("sig", sig).put("jwk", jwk)) == true
    }

    private fun lineKey(nest: JSONObject) = nest.optJSONObject("line")?.optString("key").orEmpty()

    companion object {
        private const val TAG = "LineTransfers"
        const val PIECE_BYTES = 192 * 1024
        const val WINDOW = 8
        private const val REPLY_TIMEOUT_MS = 20_000L
        private const val IDLE_TIMEOUT_MS = 30_000L
        private const val DONE_TIMEOUT_MS = 5 * 60_000L

        fun sha256Hex(bytes: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it.toInt() and 0xff) }

        /** A medium of the media store as a body: its sha over every window, pieces read across windows. */
        fun mediaBody(core: AppCore, mediaId: String): Body? {
            val size = core.mediaMeta(mediaId)?.let { runCatching { JSONObject(it).getLong("size") }.getOrNull() } ?: return null
            val window = core.mediaWindow().toLong()
            val d = MessageDigest.getInstance("SHA-256")
            var i = 0
            var total = 0L
            while (total < size) {
                val w = core.mediaReadWindow(mediaId, i.toUInt()) ?: return null
                d.update(w)
                total += w.size
                i++
            }
            val sha = d.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
            return Body(size, sha) { offset, length ->
                val out = java.io.ByteArrayOutputStream(length)
                var at = offset
                while (out.size() < length) {
                    val w = core.mediaReadWindow(mediaId, (at / window).toInt().toUInt()) ?: return@Body null
                    val from = (at % window).toInt()
                    if (from >= w.size) return@Body null
                    val n = minOf(w.size - from, length - out.size())
                    out.write(w, from, n)
                    at += n
                }
                out.toByteArray()
            }.also { Log.i(TAG, "body ${mediaId.takeLast(6)} ready") }
        }
    }
}
