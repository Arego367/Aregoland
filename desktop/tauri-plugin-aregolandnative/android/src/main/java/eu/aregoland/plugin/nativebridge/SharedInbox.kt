package eu.aregoland.plugin.nativebridge

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.Executors

/**
 * What another app shared with Aregoland (cover sheet 4317): „Teilen" →
 * „Aregoland" in Chrome, mail, WhatsApp, Fotos … On a child phone under Family
 * Link this replaces the document picker („Dateien"), which an expired
 * screen-time limit holds.
 *
 * Android's access to a shared file ends soon after the share, so every file is
 * copied at once into the app's private storage (`files/shared-in/<id>/`,
 * never backed up — `allowBackup=false`). The page lists what waits here, reads
 * it in pieces, lays it into the Wolke and then removes it. Nothing leaves the
 * device from here. An entry stays until the page removes it — also across a
 * restart, and while the app waits to be unlocked.
 *
 * Per entry `meta.json`: id, name (as the source app named it; may be empty),
 * mime, size, copied (bytes in so far), receivedAt, state (copying | ready | failed), error
 * (no_space | unreadable | too_many). Text shared without a file becomes an
 * entry of mime text/plain whose `text` flag is set.
 */
object SharedInbox {

    private const val TAG = "AregolandSharedInbox"
    private const val DIR = "shared-in"
    private const val DATA = "data"
    private const val META = "meta.json"
    /** One share brings at most this many files (Android allows more; a child's tap does not need more). */
    const val MAX_PER_SHARE = 100
    /** Free space kept on the phone beyond the file itself. */
    private const val SPACE_MARGIN = 50L * 1024 * 1024
    const val MAX_RANGE_BYTES = 4L * 1024 * 1024
    /** How often a running copy tells the page how far it is. */
    private const val PROGRESS_STEP = 4L * 1024 * 1024

    private val copier = Executors.newSingleThreadExecutor()

    /** Entries copying in THIS process: the background thread still has them queued. */
    private val inFlight: MutableSet<String> = java.util.Collections.synchronizedSet(HashSet<String>())

    /** Set by the plugin while the page lives: something in the inbox changed. */
    @Volatile var onChanged: (() -> Unit)? = null

    private fun root(ctx: Context) = File(ctx.filesDir, DIR).also { it.mkdirs() }

    private fun notifyChanged() {
        try { onChanged?.invoke() } catch (t: Throwable) { Log.w(TAG, "listener failed", t) }
    }

    /**
     * Take what a share brought. Creates every entry at once (state copying),
     * then copies them one by one on a background thread. `done` runs when the
     * last one is through — the receiving activity holds Android's access
     * until then.
     */
    fun receive(ctx: Context, uris: List<Uri>, text: String?, done: () -> Unit) {
        val app = ctx.applicationContext
        val resolver = app.contentResolver
        val jobs = ArrayList<Pair<File, Uri>>()
        val now = System.currentTimeMillis()
        uris.forEachIndexed { i, uri ->
            val dir = File(root(app), "${now}-${UUID.randomUUID()}")
            dir.mkdirs()
            if (i >= MAX_PER_SHARE) {
                writeMeta(dir, meta(dir.name, "", "", 0, now, "failed", "too_many", false))
                return@forEachIndexed
            }
            val (name, size) = describe(resolver, uri)
            val mime = resolver.getType(uri) ?: "application/octet-stream"
            writeMeta(dir, meta(dir.name, name, mime, size, now, "copying", null, false))
            jobs += dir to uri
        }
        if (uris.isEmpty() && !text.isNullOrEmpty()) {
            val dir = File(root(app), "${now}-${UUID.randomUUID()}")
            dir.mkdirs()
            val bytes = text.toByteArray(Charsets.UTF_8)
            File(dir, DATA).writeBytes(bytes)
            writeMeta(dir, meta(dir.name, "", "text/plain", bytes.size.toLong(), now, "ready", null, true))
        }
        inFlight.addAll(jobs.map { it.first.name })
        notifyChanged()
        copier.execute {
            for ((dir, uri) in jobs) copyOne(app, resolver, dir, uri)
            notifyChanged()
            done()
        }
    }

    private fun copyOne(ctx: Context, resolver: ContentResolver, dir: File, uri: Uri) {
        try {
            copyInto(ctx, resolver, dir, uri)
        } finally {
            inFlight.remove(dir.name)
        }
        notifyChanged()
    }

    private fun copyInto(ctx: Context, resolver: ContentResolver, dir: File, uri: Uri) {
        val m = readMeta(dir) ?: return
        val size = m.optLong("size", -1)
        val target = File(dir, DATA)
        try {
            if (size > 0 && ctx.filesDir.usableSpace < size + SPACE_MARGIN) throw NoSpace()
            val input = resolver.openInputStream(uri) ?: throw IOException("stream_null")
            var copied = 0L
            var reported = 0L
            input.use { inp ->
                target.outputStream().use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = inp.read(buf)
                        if (n <= 0) break
                        out.write(buf, 0, n)
                        copied += n
                        if (ctx.filesDir.usableSpace < SPACE_MARGIN) throw NoSpace()
                        // The page's bar: the bytes in so far, every few MB.
                        if (copied - reported >= PROGRESS_STEP) {
                            reported = copied
                            writeMeta(dir, m.put("copied", copied))
                            notifyChanged()
                        }
                    }
                }
            }
            m.put("size", copied).put("copied", copied).put("state", "ready")
            writeMeta(dir, m)
        } catch (e: NoSpace) {
            target.delete()
            writeMeta(dir, m.put("state", "failed").put("error", "no_space"))
        } catch (t: Throwable) {
            Log.w(TAG, "copy failed", t)
            target.delete()
            val full = t is IOException && (t.message ?: "").contains("ENOSPC")
            writeMeta(dir, m.put("state", "failed").put("error", if (full) "no_space" else "unreadable"))
        }
    }

    private class NoSpace : Exception()

    /** Name and size as the source app tells them; empty name and -1 when it does not. */
    private fun describe(resolver: ContentResolver, uri: Uri): Pair<String, Long> {
        var name = ""
        var size = -1L
        try {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val s = c.getColumnIndex(OpenableColumns.SIZE)
                    if (n >= 0 && !c.isNull(n)) name = c.getString(n) ?: ""
                    if (s >= 0 && !c.isNull(s)) size = c.getLong(s)
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "describe failed", t)
        }
        if (name.isEmpty() && uri.scheme == "file") name = uri.lastPathSegment ?: ""
        return SharedNames.clean(name) to size
    }

    private fun meta(id: String, name: String, mime: String, size: Long, at: Long, state: String, error: String?, text: Boolean) =
        JSONObject().put("id", id).put("name", name).put("mime", mime).put("size", size)
            .put("receivedAt", at).put("state", state).put("text", text).also { if (error != null) it.put("error", error) }

    private fun writeMeta(dir: File, m: JSONObject) {
        val tmp = File(dir, "$META.tmp")
        tmp.writeText(m.toString())
        tmp.renameTo(File(dir, META))
    }

    private fun readMeta(dir: File): JSONObject? = try {
        JSONObject(File(dir, META).readText())
    } catch (_: Throwable) { null }

    /** Every entry, oldest first. An entry left „copying" by a killed process counts as failed. */
    fun list(ctx: Context): JSONArray {
        val out = JSONArray()
        val dirs = root(ctx).listFiles()?.filter { it.isDirectory }?.sortedBy { it.name } ?: return out
        for (dir in dirs) {
            val m = readMeta(dir) ?: continue
            if (m.optString("state") == "copying" && !copying(dir)) {
                m.put("state", "failed").put("error", "unreadable")
                writeMeta(dir, m)
            }
            out.put(m)
        }
        return out
    }

    private fun copying(dir: File): Boolean = inFlight.contains(dir.name)

    /** A piece `[offset, offset+length)` of an entry: base64 and the whole size. */
    fun readRange(ctx: Context, id: String, offset: Long, length: Long): Pair<String, Long> {
        val dir = entryDir(ctx, id)
        if (offset < 0 || length <= 0 || length > MAX_RANGE_BYTES) throw IllegalArgumentException("bad_range")
        val file = File(dir, DATA)
        if (!file.isFile) throw IllegalStateException("not_ready")
        java.io.RandomAccessFile(file, "r").use { raf ->
            val size = raf.length()
            if (offset >= size) return Pair("", size)
            val want = minOf(length, size - offset).toInt()
            val buf = ByteArray(want)
            raf.seek(offset)
            raf.readFully(buf)
            return Pair(Base64.encodeToString(buf, Base64.NO_WRAP), size)
        }
    }

    /** Remove an entry (it landed in the Wolke, or the person threw it away). */
    fun remove(ctx: Context, id: String) {
        entryDir(ctx, id).deleteRecursively()
        notifyChanged()
    }

    /** The folder of an entry; an id that is not a plain folder name of ours is refused. */
    private fun entryDir(ctx: Context, id: String): File {
        if (!SharedNames.isEntryId(id)) throw IllegalArgumentException("bad_id")
        return File(root(ctx), id)
    }
}
