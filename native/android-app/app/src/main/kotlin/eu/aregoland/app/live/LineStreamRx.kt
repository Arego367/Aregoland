package eu.aregoland.app.live

import android.os.Environment
import android.util.Base64
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import eu.aregoland.core.PeerPacket
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.security.MessageDigest

/**
 * A streamed 1:1 file coming in (card 0 App Module.md 0.135, „Files in,
 * streamed"; cover 6147, part 6147et) — the web's `beginStreamingFile`,
 * `takeStreamingChunk` and `completeStreamingFile` with its chunk store
 * (`file-chunk-store.ts`). Every rule is the core's: the head's checks
 * (`filerx` `streamStart`), admission and the resume point (`chunkstore`
 * `admit`, `resume`, `room`), what one chunk is (`chunkstore` `chunk`), the
 * answer to the sender (`filerx` `resumeReply`) and the message it becomes
 * (`filed`). A part of the chunk store is one window of the media store
 * (`MEDIA_WINDOW` = 400 wire chunks), so the parts lie sealed on the disk as
 * they come and the finished file is sealed in place; the resume point
 * survives a restart as the windows already there. Runs on the links' thread.
 */
class LineStreamRx(
    private val core: AppCore,
    private val links: PeerLinks,
    /** Files the finished message (the inbox's `file`), with the receipt id. */
    private val file: (room: String, msg: JSONObject, id: String?) -> Unit,
    /** Is a message with this id already in the room's history? */
    private val has: (room: String, id: String) -> Boolean,
    private val log: (room: String, text: String) -> Unit,
) {
    private class Live(
        val room: String, val chunkId: String, val mediaId: String,
        val name: Any?, val mime: Any?, val size: Long, val total: Int, val at: Any?,
    ) {
        val waiting = HashMap<Int, ByteArray>()
        val buffer = ByteArrayOutputStream()
        var inBuffer = 0
        var parts = 0
        var next = 0
        var broken = false
    }

    private val live = HashMap<String, Live>()

    /** Does a streamed file run under this `filerx` key? (`frame`'s `streaming`.) */
    fun streaming(key: String): Boolean = live.containsKey(key)

    /** A head with `size` (`frame` `stream`). */
    fun begin(room: String, key: String, p: JSONObject) {
        val head = JSONObject().put("chunkId", p.opt("chunkId") ?: JSONObject.NULL)
            .put("size", p.opt("size") ?: JSONObject.NULL).put("totalChunks", p.opt("totalChunks") ?: JSONObject.NULL)
        var plan = rx("streamStart", head) ?: return
        if (plan.has("need")) {
            val expected = store("count", JSONObject().put("size", p.opt("size")))
            plan = rx("streamStart", head.put("f", JSONObject().put("expected", expected))) ?: return
        }
        if (plan.optString("v") != "open") return
        val chunkId = p.optString("chunkId")
        val total = plan.getInt("totalChunks")
        val size = (p.get("size") as Number).toLong()
        val name = p.opt("fileName")
        val mime = p.opt("fileMime")
        val meta = JSONObject().put("size", size).put("totalChunks", total)
            .put("fileName", name ?: "").put("fileMime", mime ?: "")
        // 2943 (I MED 4): refused for good — the sender is told and stops.
        (store("admit", JSONObject().put("size", size).put("totalChunks", total)) as? String)?.let { return refuse(room, chunkId, it) }
        val mediaId = mediaIdOf(room, chunkId, meta)
        val stored = storedParts(mediaId)
        val at = JSONObject(core.ask(CARD_APP, "chunkstore", JSONObject().put("q", "resume")
            .put("a", JSONObject().put("meta", meta).put("prev", if (stored > 0) JSONObject(meta.toString()).put("partCount", stored) else JSONObject.NULL).toString())).toString())
        val roomFor = at.optDouble("roomFor", size.toDouble())
        val free = runCatching { Environment.getDataDirectory().usableSpace }.getOrNull()
        if (store("room", JSONObject().put("size", size).put("room", free?.let { it >= roomFor } ?: JSONObject.NULL)) != true) {
            return refuse(room, chunkId, "no_storage")
        }
        val l = Live(room, chunkId, mediaId, name, mime, size, total, p.opt("at"))
        l.parts = at.optInt("partCount")
        l.next = at.optInt("nextIdx")
        live[key] = l
        reply(room, rx0("resumeReply", JSONObject().put("chunkId", chunkId).put("fromIdx", l.next)))
        val resumed = rx("streamResumed", JSONObject().put("fromIdx", l.next).put("totalChunks", total)) ?: return
        if (resumed.optBoolean("complete")) complete(key)
    }

    /** One chunk of a running stream (`frame` `streamChunk`). */
    fun chunk(key: String, p: JSONObject) {
        val l = live[key] ?: return
        val take = rx("streamChunk", JSONObject().put("dataIsText", p.opt("data") is String)
            .put("idx", p.opt("idx") ?: JSONObject.NULL).put("totalChunks", l.total)) ?: return
        if (!take.optBoolean("take")) return
        val bytes = runCatching { Base64.decode(p.getString("data"), Base64.DEFAULT) }.getOrNull()
        if (bytes == null || !append(l, p.getInt("idx"), bytes)) {
            // Broken: the parts already sealed stay — the next attempt resumes there.
            live.remove(key)
            return
        }
        if (!l.broken && l.next >= l.total) complete(key)
    }

    /** `appendIncomingChunk`: in order through a small waiting window; a full part goes to the disk. */
    private fun append(l: Live, idx: Int, bytes: ByteArray): Boolean {
        if (l.broken) return false
        val act = store("chunk", JSONObject().put("idx", idx).put("len", bytes.size).put("size", l.size)
            .put("totalChunks", l.total).put("next", l.next).put("waiting", l.waiting.size))
        when (act) {
            "broken" -> { l.broken = true; return false }
            "dup" -> return true
            "wait" -> { l.waiting[idx] = bytes; return true }
        }
        val partChunks = core.mediaWindow().toInt() / WIRE_CHUNK_RAW
        var cur: ByteArray? = bytes
        while (cur != null) {
            l.buffer.write(cur)
            l.inBuffer++
            l.next++
            if (l.inBuffer >= partChunks && !flush(l)) return false
            cur = l.waiting.remove(l.next)
        }
        if (l.next >= l.total && l.inBuffer > 0 && !flush(l)) return false
        return true
    }

    private fun flush(l: Live): Boolean = runCatching {
        core.mediaPutWindow(l.mediaId, l.parts.toUInt(), l.buffer.toByteArray())
        l.parts++
        l.buffer.reset()
        l.inBuffer = 0
        true
    }.getOrElse { l.broken = true; false }

    /** `completeStreamingFile`: seal in place, file the message, its receipt once it stands. */
    private fun complete(key: String) {
        val l = live.remove(key) ?: return
        val shape = rx("filed", JSONObject().put("fileName", l.name ?: JSONObject.NULL).put("fileMime", l.mime ?: JSONObject.NULL)
            .put("room", l.room).put("stream", true))
        if (shape == null || shape.optBoolean("throws")) return drop(l)
        val id = if (shape.optBoolean("ack")) l.chunkId.ifEmpty { null } else null
        if (id != null && has(l.room, id)) {
            // A twin: it stands already — the receipt comes from the history, the bytes go.
            drop(l)
            return file(l.room, JSONObject().put("text", "").put("mediaId", l.mediaId), id)
        }
        val mime = (l.mime as? String)?.ifEmpty { null } ?: "application/octet-stream"
        val carrier = JSONObject().put("type", shape.optString("type")).put("lead", JSONObject.NULL)
            .put("blob", JSONObject().put("size", l.size.toString()).put("type", mime)).put("mime", l.mime ?: JSONObject.NULL).put("mediaId", JSONObject.NULL)
        val way = core.ask(CARD_APP, "chatmediaform", JSONObject().put("q", "carry")
            .put("a", JSONObject().put("external", true).put("msg", carrier).toString())) as? JSONObject
        val meta = JSONObject().put("kind", way?.optString("kind")?.ifEmpty { null } ?: "file").put("mime", mime).put("origin", "direct")
            .put("size", l.size).put("windows", l.parts).put("storedAt", LineMedia.isoOf(System.currentTimeMillis()))
        val sealed = runCatching { core.mediaSeal(l.mediaId, meta.toString()) }.getOrDefault(false)
        if (!sealed) {
            // Something is missing or the size is wrong: nothing half-done is shown.
            log(l.room, "streamed file did not seal")
            return drop(l)
        }
        val name = parse(shape.optString("text")) ?: return
        val m = JSONObject().put("text", name).put("type", shape.optString("type", "file"))
            .put("mediaId", l.mediaId).put("fileName", l.name ?: JSONObject.NULL).put("fileMime", l.mime ?: JSONObject.NULL)
            .put("at", l.at ?: JSONObject.NULL)
        file(l.room, m, id)
    }

    private fun drop(l: Live) {
        runCatching { core.mediaDrop(l.mediaId) }
    }

    private fun refuse(room: String, chunkId: String, reason: String) {
        reply(room, rx0("resumeReply", JSONObject().put("chunkId", chunkId).put("refused", reason)))
    }

    private fun reply(room: String, text: Any?) {
        val body = text as? String ?: return
        runCatching { links.sendPacket(room, PeerPacket("file:resume", null, body, null)) }
    }

    /**
     * The medium a transfer fills: named by the line and the send with its
     * announced facts, so a later head of the same send finds its parts and a
     * changed one starts afresh (`resume`'s „fits").
     */
    private fun mediaIdOf(room: String, chunkId: String, meta: JSONObject): String {
        val raw = listOf(room, chunkId, meta.opt("size"), meta.opt("totalChunks"), meta.opt("fileName"), meta.opt("fileMime")).joinToString("|")
        val d = MessageDigest.getInstance("SHA-256").digest(raw.toByteArray())
        return "rx-" + d.take(16).joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }

    /** How many whole parts lie under the medium from an earlier attempt. */
    private fun storedParts(mediaId: String): Int {
        var n = 0
        while (runCatching { core.mediaReadWindow(mediaId, n.toUInt()) }.getOrNull() != null) n++
        return n
    }

    private fun rx(q: String, a: JSONObject): JSONObject? = rx0(q, a) as? JSONObject

    private fun rx0(q: String, a: JSONObject): Any? =
        runCatching { core.ask(CARD_APP, "filerx", JSONObject().put("q", q).put("a", a.toString())) }.getOrNull()

    private fun store(q: String, a: JSONObject): Any? =
        runCatching { core.ask(CARD_APP, "chunkstore", JSONObject().put("q", q).put("a", a.toString())) }.getOrNull()

    private fun parse(text: String): String? = runCatching { org.json.JSONTokener(text).nextValue() as? String }.getOrNull()

    private companion object {
        /** `WIRE_CHUNK_RAW` (card 0 `chunkstore`): the raw bytes of one wire chunk. */
        const val WIRE_CHUNK_RAW = 10_500
    }
}
