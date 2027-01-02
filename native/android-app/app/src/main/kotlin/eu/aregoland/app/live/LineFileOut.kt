package eu.aregoland.app.live

import android.util.Base64
import android.util.Log
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import eu.aregoland.core.PeerPacket
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * A 1:1 file going out on the native line (card 0 App Module.md 0.135,
 * „Files out"; cover 6147, part 6147fa) — the web's `sendFile` with
 * `awaitResumePoint` and `streamFileChunks` (`p2p-manager.ts`). The bytes
 * come from the media store (`mediaReadWindow`; a window holds 400 whole wire
 * chunks). The head (`file_start` with `size`) goes only over the proven
 * line; a large file then waits up to 5 s for the receiver's resume point
 * (`file_resume`; a refusal stops it for good), the chunks follow sealed
 * under the row's tag ([PeerLinks.sendMore]) with the channel's
 * backpressure, and the receipt timer is armed as the row says
 * ([PeerLinks.armFile]).
 *
 * What waits is [FileOutbox]'s queue (7428): without a line nothing is held
 * here, the file goes to the recipient's Nest ([offer]) and lies in the
 * queue. Only a send whose receipt was late comes back out of the send box
 * ([PeerLinks.Note.Head]). One send of a message on a line at a time.
 */
class LineFileOut(
    private val core: AppCore,
    private val links: PeerLinks,
) {
    /** One file of one message to one room; [again]: not its first send. */
    class Job(val room: String, val msgId: String, val mediaId: String, val name: String, val mime: String, val sentAt: Long?, val again: Boolean = false)

    /** What became of one try: on its way, on its way already, or no proven line took it. */
    enum class Said { ON, BUSY, HELD }

    /** A few at once, as the web sends them: a long video holds no picture up. */
    private val worker = Executors.newFixedThreadPool(FILES_AT_ONCE) { Thread(it, "aregoland-files-out").apply { isDaemon = true } }
    /** 4477vh: a task's photos on a thread of their own, so a large file never holds them up. */
    private val pieceWorker = Executors.newSingleThreadExecutor { Thread(it, "aregoland-photos-out").apply { isDaemon = true } }
    private val jobs = ConcurrentHashMap<String, Job>()
    /** The sends streaming right now ([key]). */
    private val going: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val resume = ConcurrentHashMap<String, Pair<CountDownLatch, IntArray>>()
    private var stopHearing: (() -> Unit)? = null

    /**
     * Hands a packet of a room to the peer's Nest (`nest:frames` 6147fb,
     * `nest:body` 6147fj) with what its receipt clears; set by the outbox.
     */
    var toNest: ((room: String, tag: String, payload: String, receipt: JSONObject, body: LineTransfers.Body?) -> Unit)? = null

    /** Hears when a stream ended: true when every piece went. Set by [FileOutbox]. */
    var onStreamed: ((Job, Boolean) -> Unit)? = null

    /** Hears that the receiver refused a file for good (2943). Set by [FileOutbox]. */
    var onRefused: ((room: String, msgId: String) -> Unit)? = null

    fun start() {
        if (stopHearing != null) return
        stopHearing = links.listen { note ->
            if (note is PeerLinks.Note.Head && note.way == WAY) jobs[key(note.room, note.msgId)]?.let { j ->
                if (going.add(key(j.room, j.msgId))) run(Job(j.room, j.msgId, j.mediaId, j.name, j.mime, j.sentAt, again = true))
            }
        }
    }

    fun stop() {
        stopHearing?.invoke()
        stopHearing = null
    }

    /** Sends [job] on its room's proven line: the head now, the pieces on a thread of their own ([onStreamed]). */
    fun send(job: Job): Said {
        val k = key(job.room, job.msgId)
        if (k in going) return Said.BUSY
        if (!links.isProven(job.room)) return Said.HELD
        val head = head(job) ?: return Said.HELD
        if (!going.add(k)) return Said.BUSY
        jobs[k] = job
        if (!links.sendHead(job.room, PeerPacket(WAY, job.msgId, head, null))) {
            going.remove(k)
            return Said.HELD
        }
        run(job)
        return Said.ON
    }

    /** 4220bo: no line — the same frames to the recipient's Nest. */
    fun offer(job: Job) = worker.execute {
        runCatching { offerFrames(job) }.onFailure { log(job.room, "Nest frames failed: ${it::class.simpleName}") }
    }

    private fun run(job: Job) = worker.execute {
        val ok = runCatching { stream(job) }.onFailure { log(job.room, "stream failed: ${it::class.simpleName}") }.getOrDefault(false)
        going.remove(key(job.room, job.msgId))
        onStreamed?.invoke(job, ok)
    }

    /** The peer's receipt: the send is done. */
    fun acked(room: String, ids: List<String>) {
        for (id in ids) jobs.remove(key(room, id))
    }

    /** The receiver's resume point for my head (`filerx` `frame` `resume`). */
    fun resumed(key: String, fromIdx: Int) {
        resume[key]?.let { (latch, box) ->
            box[0] = fromIdx
            latch.countDown()
        }
    }

    /** 2943 (I MED 4): the receiver refused the file for good (`frame` `refused`). */
    fun refused(room: String, msgId: String, reason: String?) {
        log(room, "file ${msgId.takeLast(6)} refused by the receiver (${reason ?: "?"})")
        jobs.remove(key(room, msgId))
        links.refuseSend(room, msgId)
        onRefused?.invoke(room, msgId)
        resumed(key(room, msgId), -1)
    }

    // ── a medium in pieces whose sender keeps its own queue (4477vh) ───────

    /** One medium as the line carries it: its [head], [count] further pieces, and its [size] in bytes. */
    class Pieces(val head: String, val count: Int, val size: Long, val at: (Int) -> String)

    /**
     * Sends what [load] gives on [room]'s line: the head, then its pieces with
     * the channel's backpressure; [done] hears whether all of it went. False
     * when no proven line stands — nothing is held then.
     */
    fun pieces(room: String, way: String, load: () -> Pieces?, done: (Boolean) -> Unit): Boolean {
        if (!links.isProven(room)) return false
        pieceWorker.execute { done(runCatching { load()?.let { sendPieces(room, way, it) } == true }.getOrDefault(false)) }
        return true
    }

    private fun sendPieces(room: String, way: String, p: Pieces): Boolean {
        if (!links.sendHead(room, PeerPacket(way, null, p.head, p.count.toUInt()))) return false
        for (i in 0 until p.count) if (!links.sendMore(room, way, p.at(i)) || !drain(room)) return false
        return true
    }

    /**
     * `offerNestFrames` for such a medium: head and pieces as one
     * `nest:frames` packet to the peer's Nest, when the core's steps name
     * „their frames"; a larger one waits for the line.
     */
    fun offerPieces(room: String, way: String, pieceTag: String, receipt: JSONObject, load: () -> Pieces?) = pieceWorker.execute {
        runCatching {
            val hand = toNest ?: return@runCatching
            val p = load() ?: return@runCatching
            if ("theirFrames" !in nestSteps(p.size)) return@runCatching
            val row = core.ask(CARD_APP, "sendtable", JSONObject().put("q", "row").put("way", way)) as? JSONObject ?: return@runCatching
            val frames = JSONArray().put(JSONObject().put("tag", row.getString("tag")).put("payload", p.head))
            for (i in 0 until p.count) frames.put(JSONObject().put("tag", pieceTag).put("payload", p.at(i)))
            hand(room, NEST_FRAMES_TAG, frames.toString(), receipt, null)
        }.onFailure { log(room, "Nest frames failed: ${it::class.simpleName}") }
    }

    /** What the core lets the peer's Nest take of a medium of [size] bytes (`nestFits`, `nestSteps`). */
    private fun nestSteps(size: Long): List<String> {
        val fits = core.ask(CARD_APP, "sendtable", JSONObject().put("q", "nestFits").put("bytes", size)) == true
        val steps = core.ask(CARD_APP, "sendtable", JSONObject().put("q", "nestSteps").put("theirNest", true).put("myNest", false)
            .put("framesFit", fits).put("bodyForm", true).put("theirLine", true)) as? JSONArray ?: return emptyList()
        return (0 until steps.length()).map { steps.optString(it) }
    }

    // ── the stream ─────────────────────────────────────────────────────────

    /** True when every piece went (or the receiver had them). */
    private fun stream(job: Job): Boolean {
        val size = size(job) ?: return false
        val total = count(size)
        val k = key(job.room, job.msgId)
        val from = if (size < RESUME_MIN_BYTES) 0 else {
            val latch = CountDownLatch(1)
            val box = intArrayOf(0)
            resume[k] = latch to box
            latch.await(FILE_RESUME_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            resume.remove(k)
            box[0]
        }
        if (from < 0) return false
        val window = core.mediaWindow().toInt()
        val per = window / WIRE_CHUNK_RAW
        var held: Pair<Int, ByteArray>? = null
        for (i in from until total) {
            // Its receipt came meanwhile.
            if (!jobs.containsKey(k)) return true
            val w = i / per
            if (held?.first != w) held = w to (core.mediaReadWindow(job.mediaId, w.toUInt()) ?: return stopped(job, "window $w missing"))
            val bytes = held!!.second
            val at = (i % per) * WIRE_CHUNK_RAW
            if (at >= bytes.size) return stopped(job, "window $w short")
            val piece = bytes.copyOfRange(at, minOf(bytes.size, at + WIRE_CHUNK_RAW))
            val frame = JSONObject().put("_t", "file_chunk").put("chunkId", job.msgId).put("idx", i)
                .put("data", Base64.encodeToString(piece, Base64.NO_WRAP)).toString()
            if (!links.sendMore(job.room, WAY, frame)) return stopped(job, "chunk $i did not go")
            if (!drain(job.room)) return stopped(job, "send stalled")
        }
        // 879: nothing left to send (the receiver had it all) — no timer: its receipt may be here already.
        head(job)?.let { links.armFile(job.room, PeerPacket(WAY, job.msgId, it, null), from < total) }
        return true
    }

    private fun stopped(job: Job, why: String): Boolean {
        log(job.room, "file ${job.msgId.takeLast(6)}: $why")
        return false
    }

    /**
     * `offerNestFrames` with `nestFileFrames` (6147fb): the head and every
     * chunk as the line would carry them, as one `nest:frames` packet to the
     * peer's Nest — only when it fits the Nest's limit (`nestFits`) and the
     * core's steps name „their frames" (`nestSteps`). A larger file goes as
     * one `nest:body` mail over the line to their Nest (`theirBody`,
     * `offerNestBody`, 6147fj): head, how the body cuts into chunks, and the
     * body's size and hash. My own Nest's carry (4478e) is not on native
     * yet: without their line it waits for the peer's devices.
     */
    private fun offerFrames(job: Job) {
        val hand = toNest ?: return
        val size = size(job) ?: return
        val steps = nestSteps(size)
        val head = head(job) ?: return
        val receipt = JSONObject().put("msgIds", JSONArray().put(job.msgId)).put("packetIds", JSONArray())
        if ("theirBody" in steps) {
            val body = LineTransfers.mediaBody(core, job.mediaId) ?: return
            val payload = JSONObject().put("first", JSONObject().put("tag", TAG_FILE).put("payload", head))
                .put("chunks", JSONObject().put("tag", TAG_FILE).put("base", JSONObject().put("_t", "file_chunk").put("chunkId", job.msgId))
                    .put("cut", "b64").put("unit", WIRE_CHUNK_RAW))
                .put("body", JSONObject().put("size", body.size).put("sha", body.sha))
            hand(job.room, NEST_BODY_TAG, payload.toString(), receipt, body)
            return
        }
        if ("theirFrames" !in steps) return
        val frames = JSONArray().put(JSONObject().put("tag", TAG_FILE).put("payload", head))
        val window = core.mediaWindow().toInt()
        val per = window / WIRE_CHUNK_RAW
        val total = count(size)
        var held: Pair<Int, ByteArray>? = null
        for (i in 0 until total) {
            val w = i / per
            if (held?.first != w) held = w to (core.mediaReadWindow(job.mediaId, w.toUInt()) ?: return)
            val bytes = held!!.second
            val at = (i % per) * WIRE_CHUNK_RAW
            if (at >= bytes.size) return
            val piece = bytes.copyOfRange(at, minOf(bytes.size, at + WIRE_CHUNK_RAW))
            frames.put(JSONObject().put("tag", TAG_FILE).put("payload", JSONObject().put("_t", "file_chunk").put("chunkId", job.msgId).put("idx", i)
                .put("data", Base64.encodeToString(piece, Base64.NO_WRAP)).toString()))
        }
        hand(job.room, NEST_FRAMES_TAG, frames.toString(), receipt, null)
    }

    /** `awaitSendDrain`: above 64 kB wait until below 16 kB; no progress for 30 s is a stall. */
    private fun drain(room: String): Boolean {
        var buffered = links.buffered(room) ?: return false
        if (buffered <= DRAIN_HIGH) return true
        var low = buffered
        var movedAt = System.currentTimeMillis()
        while (buffered >= DRAIN_LOW) {
            Thread.sleep(DRAIN_POLL_MS)
            buffered = links.buffered(room) ?: return false
            if (buffered < low) {
                low = buffered
                movedAt = System.currentTimeMillis()
            }
            if (System.currentTimeMillis() - movedAt >= DRAIN_STALL_MS) return false
        }
        return true
    }

    /** The head (`metaOf`): `size` says „I can resume"; `at` the first send time. */
    private fun head(job: Job): String? {
        val size = size(job) ?: return null
        val h = JSONObject().put("_t", "file_start").put("chunkId", job.msgId).put("fileName", job.name).put("fileMime", job.mime)
            .put("totalChunks", count(size)).put("size", size)
        job.sentAt?.let { h.put("at", it) }
        return h.toString()
    }

    private fun size(job: Job): Long? =
        core.mediaMeta(job.mediaId)?.let { runCatching { JSONObject(it).getLong("size") }.getOrNull() }

    /** `chunkCountForSize` (card 0 `chunkstore` `count`). */
    private fun count(size: Long): Int =
        (core.ask(CARD_APP, "chunkstore", JSONObject().put("q", "count").put("a", JSONObject().put("size", size).toString())) as? Number)?.toInt()
            ?: ((size + WIRE_CHUNK_RAW - 1) / WIRE_CHUNK_RAW).toInt()

    private fun log(room: String, text: String) {
        Log.i(TAG, "${room.takeLast(8)} $text")
    }

    companion object {
        private const val TAG = "LineFileOut"
        private const val FILES_AT_ONCE = 3
        const val WAY = "sendFile"
        /** The row tag of `sendFile`, and the Nest packet of several frames (`NEST_FRAMES_TAG`). */
        private const val TAG_FILE = "file"
        const val NEST_FRAMES_TAG = "nest:frames"
        /** A mail with a body, over the line only (`NEST_BODY_TAG`). */
        const val NEST_BODY_TAG = "nest:body"

        /** The `filerx` key of one send: line and message id. */
        fun key(room: String, msgId: String) = "$room|$msgId"

        /** `WIRE_CHUNK_RAW` (card 0 `chunkstore`). */
        private const val WIRE_CHUNK_RAW = 10_500
        /** `RESUME_MIN_BYTES`: one part — below it the resume point is not waited for. */
        private const val RESUME_MIN_BYTES = 10_500L * 400
        private const val FILE_RESUME_TIMEOUT_MS = 5_000L
        private const val DRAIN_HIGH = 64_000L
        private const val DRAIN_LOW = 16_000L
        private const val DRAIN_POLL_MS = 10L
        private const val DRAIN_STALL_MS = 30_000L
    }
}
