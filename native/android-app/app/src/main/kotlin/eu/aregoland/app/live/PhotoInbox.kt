package eu.aregoland.app.live

import android.util.Base64
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.day.TaskPhotos
import eu.aregoland.app.day.TaskStore
import eu.aregoland.app.day.sameAccountAnswer
import eu.aregoland.app.house.PlainSide
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The photos of a shared task in (4477vh; card 5 5.39, card 11 11.20) — the
 * web's `registerStartBuffer`, `absorbAttachmentChunk` and `onAttachment`.
 * What a head and a piece may do is the core's (card 0 part `attachrx`), and
 * so is whose photo a task takes (card 11 `attachmentHead` `admit`, asked at
 * the head and again once the picture is whole): the line's peer, as a member
 * or the creator of a task that lies here, as one who may make tasks in the
 * house whose task it is (4478fg), or of one that still waits for
 * „Annehmen" and names this very photo (7128). Native has no groups yet, so a
 * group's attachment finds no member list and gets no buffer; its sender
 * keeps it.
 *
 * A picture is stored once under its id and never over one that lies there
 * (2944e). It is acknowledged only when it lies in the media store.
 */
internal class PhotoInbox(
    private val core: AppCore,
    private val log: (room: String, text: String) -> Unit,
    /** The receipt for a head's `_ob`, by the verdict (`yes`, `not-yet`, `never`). */
    private val receipt: (room: String, ob: String, filed: String) -> Unit,
) {
    private class Buf(val head: JSONObject, val pieces: Array<String?>) {
        var received = 0
        var lastAt = System.currentTimeMillis()
    }

    private val media = LineMedia(core)
    private val buffers = HashMap<String, Buf>()

    /** The head `attachment_start`: a buffer for its pieces, when the core lets it in. */
    @Synchronized
    fun start(room: String, peer: String?, text: String) {
        val a = JSONObject().put("t", "attachment_start").put("text", text).put("room", room)
        val read = rx("start", a) as? JSONObject ?: return
        if (!read.has("need")) return log(room, "photo head not readable")
        val head = JSONObject(read.getString("head"))
        val key = JSONTokener(read.getString("key")).nextValue() as? String ?: return
        val now = System.currentTimeMillis()
        buffers.values.removeAll { rx("idle", JSONObject().put("now", now).put("lastAt", it.lastAt)) == true }
        val facts = JSONObject().put("perRoom", buffers.keys.count { it.startsWith("$room|") }).put("hasKey", key in buffers).put("admitted", admitted(head, peer))
        if ((rx("start", a.put("f", facts)) as? JSONObject)?.optString("v") != "open") return log(room, "photo not taken: no such task from this sender yet")
        buffers[key] = Buf(head, arrayOfNulls(head.getInt("totalChunks")))
    }

    /** A piece `attachment_chunk`; with the last one the picture is filed. */
    @Synchronized
    fun piece(room: String, peer: String?, text: String) {
        val shape = rx("chunk", JSONObject().put("text", text).put("room", room)) as? JSONObject ?: return
        if (shape.optString("v") != "chunk") return
        val key = JSONTokener(shape.getString("key")).nextValue() as? String ?: return
        val buf = buffers[key] ?: return
        val p = JSONObject(text)
        val idx = (p.opt("idx") as? Number)?.toDouble()
        val slot = idx?.toInt()?.takeIf { it.toDouble() == idx && it in buf.pieces.indices }
        val add = rx("chunkAdd", JSONObject().put("idx", idx ?: JSONObject.NULL).put("totalChunks", buf.pieces.size)
            .put("empty", slot != null && buf.pieces[slot] == null).put("received", buf.received)) as? JSONObject ?: return
        if (!add.optBoolean("add") || slot == null) return
        buf.pieces[slot] = p.getString("data")
        buf.received = add.getInt("received")
        buf.lastAt = System.currentTimeMillis()
        if (!add.optBoolean("complete")) return
        buffers.remove(key)
        val filed = file(buf.head, peer, buf.pieces.joinToString(""))
        log(room, "photo ${buf.head.optString("attachmentId").takeLast(6)}: $filed")
        (buf.head.opt("ob") as? String)?.let { receipt(room, it, filed) }
    }

    private fun file(head: JSONObject, peer: String?, url: String): String {
        // The task may have gone, or the sender left it, while it travelled.
        if (!admitted(head, peer)) return "not-yet"
        val id = head.getString("attachmentId")
        if (core.mediaMeta(id) != null) return "yes"
        val comma = url.indexOf(',')
        if (!url.startsWith("data:") || comma < 0 || !url.substring(0, comma).endsWith(";base64")) return "never"
        val bytes = runCatching { Base64.decode(url.substring(comma + 1), Base64.DEFAULT) }.getOrNull()?.takeIf { it.isNotEmpty() } ?: return "never"
        if (!runCatching { media.put(id, bytes, TaskPhotos.meta(head.getString("mime"), head.optString("groupId"))) }.getOrDefault(false)) {
            runCatching { core.mediaDrop(id) }
            return "not-yet"
        }
        TaskPhotos.came()
        return "yes"
    }

    /** `isAttachmentSenderAdmitted`, with the answers the core asks for on the way. */
    private fun admitted(head: JSONObject, peer: String?): Boolean {
        val answers = JSONObject()
        val same by lazy { core.sameAccountAnswer() }
        repeat(MAX_ROUNDS) {
            val said = core.ask(CARD_CIRCLE, "attachmentHead", JSONObject().put("q", "admit").put("info", head.toString()).put("peer", peer ?: JSONObject.NULL).put("answers", answers))
            val need = (said as? JSONObject)?.optJSONArray("need") ?: return said == true
            for (i in 0 until need.length()) {
                val n = need.getJSONObject(i)
                val args = n.getJSONArray("args")
                val arg = { j: Int -> (args.opt(j) as? String)?.let { JSONTokener(it).nextValue() as? String }.orEmpty() }
                answers.put(n.getString("key"), when (n.getString("fn")) {
                    "accountProven" -> same(JSONObject().put("k", "same").put("t", JSONArray().put(arg(0)).put(arg(1))))
                    // A house's task names its container `room~<house>~<task>` (4894).
                    "taskAllowed" -> runCatching { core.housePhotoSenders(arg(0), PlainSide) }.getOrDefault("null")?.let { JSONTokener(it).nextValue() }
                        ?: TaskStore(core).ask("photoSenders", JSONObject().put("id", arg(0))) ?: JSONObject.NULL
                    else -> JSONObject.NULL
                })
            }
        }
        return false
    }

    private fun rx(q: String, a: JSONObject): Any? = core.ask(CARD_APP, "attachrx", JSONObject().put("q", q).put("a", a.toString()))

    private companion object {
        const val MAX_ROUNDS = 6
    }
}
