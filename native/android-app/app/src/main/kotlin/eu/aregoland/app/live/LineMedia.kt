package eu.aregoland.app.live

import android.util.Base64
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.security.SecureRandom
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * The storage border of a received medium (card 0 App Module.md 0.135,
 * „Files in"; cover 6147, part 6147dn) — the web's `externalizeMedia`
 * (`chat-media.ts`) for the native line: what a message's bytes become is the
 * core's (card 0 part `chatmediaform` `carry`), where they lie is the core's
 * media store ([AppCore.mediaPutWindow] / [AppCore.mediaSeal], card 0.133
 * „The media store"). The history then carries only the `mediaId`.
 */
class LineMedia(private val core: AppCore) {

    /** The fields a stored message takes in place of its bytes, or null when it keeps them. */
    class Placed(val fields: JSONObject)

    /**
     * Files the bytes of a message that came from a contact (`origin`
     * `direct`) under a fresh id. [msg] carries `type`, `fileData`,
     * `fileMime`; the answer is the message's media fields: `mediaId` when the
     * bytes lie in the store, else `fileData` as it came (the web's fallback
     * when the store refuses: better the bytes at the message than a pointer
     * to nothing). Null: no bytes to file.
     */
    fun externalize(msg: JSONObject): Placed? {
        // A streamed file lies in the store already (6147et).
        (msg.opt("mediaId") as? String)?.let { return Placed(JSONObject().put("mediaId", it)) }
        val data = msg.opt("fileData") as? String ?: return null
        val id = newId()
        return Placed(if (store(id, msg, data, external = true)) JSONObject().put("mediaId", id) else JSONObject().put("fileData", data))
    }

    /** Files [data], the bytes of a message an own device sent, under the id the message already names. */
    fun file(id: String, msg: JSONObject, data: String): Boolean = store(id, msg, data, external = false)

    /** [external]: the first store of a contact's medium, else the mirrored one's. */
    private fun store(id: String, msg: JSONObject, data: String, external: Boolean): Boolean {
        val way = core.ask(CARD_APP, "chatmediaform", JSONObject().put("q", "carry")
            .put("a", JSONObject().put("external", external).put("msg", carrier(msg).put("mediaId", if (external) JSONObject.NULL else id)).toString())) as? JSONObject ?: return false
        if (way.optString("do") != "put") return false
        val url = ((way.opt("head").orNull() as? String) ?: "") + data
        val comma = url.indexOf(',')
        val head = if (comma > 0) url.substring(0, comma) else ""
        val bytes = runCatching { Base64.decode(url.substring(comma + 1), Base64.DEFAULT) }.getOrNull() ?: return false
        val mime = head.removePrefix("data:").substringBefore(';').ifEmpty { "application/octet-stream" }
        val stored = runCatching {
            put(id, bytes, JSONObject().put("kind", way.optString("kind")).put("mime", mime).put("origin", "direct"))
        }.getOrDefault(false)
        if (!stored) runCatching { core.mediaDrop(id) }
        return stored
    }

    /** Writes [bytes] window by window and seals the medium with [meta] (`size`, `windows`, `storedAt` added). */
    fun put(id: String, bytes: ByteArray, meta: JSONObject): Boolean {
        val window = core.mediaWindow().toInt()
        val windows = if (bytes.isEmpty()) 0 else (bytes.size + window - 1) / window
        for (i in 0 until windows) {
            core.mediaPutWindow(id, i.toUInt(), bytes.copyOfRange(i * window, minOf(bytes.size, (i + 1) * window)))
        }
        meta.put("size", bytes.size).put("windows", windows).put("storedAt", isoOf(System.currentTimeMillis()))
        return core.mediaSeal(id, meta.toString())
    }

    /** [put] from a stream of any length, a window in memory at a time (7428). */
    fun put(id: String, from: InputStream, meta: JSONObject): Boolean {
        val window = ByteArray(core.mediaWindow().toInt())
        var windows = 0
        var size = 0L
        while (true) {
            var held = 0
            while (held < window.size) {
                val n = from.read(window, held, window.size - held)
                if (n < 0) break
                held += n
            }
            if (held == 0) break
            core.mediaPutWindow(id, windows.toUInt(), window.copyOf(held))
            windows++
            size += held
            if (held < window.size) break
        }
        meta.put("size", size).put("windows", windows).put("storedAt", isoOf(System.currentTimeMillis()))
        return core.mediaSeal(id, meta.toString())
    }

    /** A whole medium's bytes; null when it is not here, broken, or larger than [max]. Call it off the main thread. */
    fun read(id: String, max: Long): ByteArray? {
        val size = core.mediaMeta(id)?.let { JSONObject(it).optLong("size", -1) } ?: return null
        if (size < 0 || size > max) return null
        val out = ByteArrayOutputStream(size.toInt())
        var i = 0
        while (out.size() < size) {
            val w = core.mediaReadWindow(id, i.toUInt()) ?: return null
            if (w.isEmpty()) return null
            out.write(w)
            i++
        }
        return out.toByteArray().takeIf { it.size.toLong() == size }
    }

    /** `newChatMediaId`: `cm-` and 16 hex digits. */
    fun newId(): String {
        val b = ByteArray(8).also { SecureRandom().nextBytes(it) }
        return "cm-" + b.joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }

    companion object {
        /** A message at the storage border as the core asks for it (`carrierOf`): its shape, never its bytes. */
        fun carrier(msg: JSONObject): JSONObject = JSONObject()
            .put("type", msg.opt("type") ?: JSONObject.NULL)
            .put("lead", (msg.opt("fileData") as? String)?.take(5) ?: JSONObject.NULL)
            .put("blob", JSONObject.NULL)
            .put("mime", msg.opt("fileMime") ?: JSONObject.NULL)
            .put("mediaId", msg.opt("mediaId") ?: JSONObject.NULL)

        /** An ISO time in UTC (no `java.time`: minSdk 24). */
        fun isoOf(t: Long): String =
            SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(t))
    }
}
