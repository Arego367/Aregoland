package eu.aregoland.app.cloud

import android.util.Base64
import eu.aregoland.app.live.OwnDeviceLine
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.BitSet
import java.util.UUID
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * A file whose place is the folder on the own PC (card 10 10.4a, 10.48; cover
 * 7282s) — the asking side of the web's `desktop-cloud-relay.ts`, download.
 * Every own device in reach is asked; the PC that holds the folder says yes,
 * the first yes wins. The sealed bytes come in pieces over the line between
 * the own devices, no server keeps any, and the whole is checked against the
 * hash the PC names with the last piece.
 *
 * Blocks: off the main thread.
 */
class CloudPc(private val line: OwnDeviceLine) {
    /** No own device that holds the folder answered: the PC is off. */
    class Off : IOException("no PC answered")

    /** Brings the object [key] of [folder] into [into]; [piece] = the bytes of a full piece. */
    fun bring(folder: String, key: String, piece: Long, into: File) {
        val id = UUID.randomUUID().toString()
        val came = LinkedBlockingQueue<Pair<String, JSONObject>>()
        val stop = line.listen { event, from ->
            val m = event.optJSONObject("payload")
            if (event.optString("type") == TYPE && m?.optString("kind") == KIND && m.optString("requestId") == id) came.put(from to m)
        }
        try {
            val pc = holder(id, came, JSONObject().put("op", "download-request").put("folderId", folder).put("storageKey", key))
            send(pc, id, JSONObject().put("op", "download-go"))
            runCatching { take(pc, came, piece, into) }.onFailure {
                send(pc, id, cancel())
                throw it
            }
        } finally {
            stop()
        }
    }

    /** The device that said yes. A sibling that comes into reach meanwhile is asked as well. */
    private fun holder(id: String, came: LinkedBlockingQueue<Pair<String, JSONObject>>, offer: JSONObject): String {
        val asked = LinkedHashSet<String>()
        val end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(OFFER_MS)
        while (System.nanoTime() < end) {
            for (d in line.present()) if (asked.add(d)) send(d, id, offer)
            val (from, m) = came.poll(LOOK_MS, TimeUnit.MILLISECONDS) ?: continue
            if (m.optString("op") != "accept") continue
            for (d in asked) if (d != from) send(d, id, cancel())
            return from
        }
        throw Off()
    }

    private fun take(pc: String, came: LinkedBlockingQueue<Pair<String, JSONObject>>, piece: Long, into: File) {
        val here = BitSet()
        var last = -1
        var hash: String? = null
        into.parentFile?.mkdirs()
        RandomAccessFile(into, "rw").use { out ->
            while (last < 0 || here.cardinality() <= last) {
                val (from, m) = came.poll(QUIET_MS, TimeUnit.MILLISECONDS) ?: throw IOException("the PC fell silent")
                // From its yes on only the PC that won counts.
                if (from != pc) continue
                when (m.optString("op")) {
                    "download-chunk" -> {
                        val seq = m.getInt("seq")
                        val bytes = Base64.decode(m.getString("data"), Base64.DEFAULT)
                        val end = m.optBoolean("last")
                        if (seq !in 0..MOST || bytes.size > piece || (!end && bytes.size.toLong() != piece)) throw IOException("a piece of a wrong size")
                        out.seek(seq * piece)
                        out.write(bytes)
                        here.set(seq)
                        if (end) {
                            last = seq
                            hash = m.optString("sha256").ifEmpty { null }
                        }
                    }
                    "download-result" -> throw IOException("the PC could not read it")
                    "cancel" -> throw IOException("the PC broke off")
                }
            }
        }
        if (hash != null && hash != sha256(into)) throw IOException("not what the PC sent")
    }

    private fun send(to: String, id: String, m: JSONObject) {
        val payload = JSONObject(m.toString()).put("kind", KIND).put("requestId", id)
        line.sendTo(to, JSONObject().put("type", TYPE).put("payload", payload).put("ts", eu.aregoland.app.live.LineMedia.isoOf(System.currentTimeMillis())))
    }

    private fun sha256(f: File): String {
        val sum = MessageDigest.getInstance("SHA-256")
        val part = ByteArray(64 * 1024)
        f.inputStream().use { from ->
            while (true) {
                val n = from.read(part)
                if (n < 0) break
                sum.update(part, 0, n)
            }
        }
        return sum.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }

    private companion object {
        const val TYPE = "desktop_cloud_relay"
        const val KIND = "desktop-cloud-relay"
        /** `OFFER_TIMEOUT_MS`, and how often the siblings in reach are looked at meanwhile. */
        const val OFFER_MS = 8_000L
        const val LOOK_MS = 300L
        /** `INACTIVITY_TIMEOUT_MS`. */
        const val QUIET_MS = 30_000L
        const val MOST = 50_000_000
        fun cancel() = JSONObject().put("op", "cancel")
    }
}
