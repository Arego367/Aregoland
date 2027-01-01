package eu.aregoland.app.day

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.house.PlainSide
import eu.aregoland.app.live.LineMedia
import eu.aregoland.app.people.HeldShares
import eu.aregoland.core.AppCore
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.ByteArrayOutputStream
import java.security.SecureRandom

/** A task's photo as the task carries it: the reference only, never the picture. */
data class TaskPhoto(val id: String, val mime: String)

/**
 * The pictures of the tasks on this device (card 5 5.39, 4477sr) — the web's
 * attachment store for them: the bytes lie sealed in the core's media store
 * (card 0.133 „The media store") under the photo's id with `scope: task`; the
 * task itself holds only [TaskPhoto]. What others get travels beside the task
 * ([TaskSend.photos]); what comes from them is stored here too and told by
 * [arrived] (4477vh).
 *
 * A picture is stored when it is picked, so it survives the page being
 * redrawn; [sweep] deletes what no task carries: at once what the page let go,
 * and what a page closed by the system left behind after the 14 days of the
 * core's orphan run (card 11 `attachments` `orphans`).
 */
class TaskPhotos internal constructor(private val core: AppCore, private val tasks: TaskStore) {
    private val media = LineMedia(core)

    /** The picture's bytes; null when it is not on this device. */
    fun bytes(id: String): ByteArray? = runCatching { media.read(id, MAX_BYTES) }.getOrNull()

    /** Shrinks the picture at [uri] and stores it; null when it cannot be read or stored. */
    fun take(context: Context, uri: Uri): TaskPhoto? = runCatching { shrink(context, uri) }.getOrNull()?.let { keep(it, JPEG) }

    /** The same pictures under ids of their own; one that is not on this device is left out. Null when one could not be stored: then none is kept. */
    fun copies(of: List<TaskPhoto>): List<TaskPhoto>? {
        val made = ArrayList<TaskPhoto>()
        for (p in of) {
            val bytes = bytes(p.id) ?: continue
            val copy = keep(bytes, p.mime)
            if (copy == null) {
                made.forEach { runCatching { core.mediaDrop(it.id) } }
                return null
            }
            made += copy
        }
        return made
    }

    private fun keep(bytes: ByteArray, mime: String): TaskPhoto? {
        // The shape of `newAttachmentId`: „att-" and 20 hex digits.
        val id = PREFIX + ByteArray(10).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it.toInt() and 0xff) }
        val stored = runCatching { media.put(id, bytes, meta(mime)) }.getOrDefault(false)
        if (!stored) runCatching { core.mediaDrop(id) }
        return if (stored) TaskPhoto(id, mime) else null
    }

    /** What the stored task [id] and its sub-tasks carry. */
    internal fun of(id: String): List<String> = texts(tasks.ask("photosOf", JSONObject().put("id", id)) as? JSONArray)

    /** Deletes those of [ids] no task carries, then what has stood without a task for 14 days. */
    fun sweep(ids: List<String>) {
        drop(loose(ids))
        val held = core.mediaIds().filter { it.startsWith(PREFIX) && scopeOf(it) == SCOPE }
        val lost = loose(held).toSet()
        val listing = JSONArray(held.map { JSONObject().put("id", it).put("live", it !in lost) })
        val run = JSONObject().put("op", "orphans").put("listing", listing.toString()).put("now", System.currentTimeMillis())
        val due = JSONTokener(core.act(CARD_CIRCLE, JSONObject().put("attachments", run).toString())).nextValue() as? String ?: return
        drop(texts(JSONArray(due)).filter { it in lost })
    }

    /** The bytes go, and with them what still waits to be sent of them (6929, the web's `dropAttachmentsFromPending`). */
    private fun drop(ids: List<String>) {
        if (ids.isEmpty()) return
        ids.forEach { runCatching { core.mediaDrop(it) } }
        val out = JSONObject().put("op", "drop").put("ids", JSONArray(ids).toString())
        runCatching { core.act(CARD_CIRCLE, JSONObject().put("attachments", out).toString()) }
    }

    /** No answer = nothing is loose: a picture is only deleted when the core said so. One a waiting share (7128) or a house's task (4478fg) names is not loose. */
    private fun loose(ids: List<String>): List<String> {
        if (ids.isEmpty()) return emptyList()
        val houses = runCatching { core.houseTaskPhotos(PlainSide) }.getOrNull() ?: return emptyList()
        return texts(tasks.ask("loosePhotos", JSONObject().put("ids", JSONArray(ids))) as? JSONArray) - HeldShares.photos(core).toSet() - houses.toSet()
    }

    private fun scopeOf(id: String): String? = core.mediaMeta(id)?.let { runCatching { JSONObject(it).member("scope") as? String }.getOrNull() }

    private fun texts(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { a?.opt(it) as? String }

    companion object {
        private const val PREFIX = "att-"
        internal const val SCOPE = "task"
        internal const val JPEG = "image/jpeg"
        internal const val MAX_BYTES = 8L * 1024 * 1024

        private val came = MutableStateFlow(0)

        /** Goes up with every picture that came from somebody else, so a place waiting for one looks again. */
        val arrived: StateFlow<Int> = came

        internal fun came() = came.update { it + 1 }

        /** What the media store keeps beside a task's picture; [container] names the task a received one came for (7128). */
        internal fun meta(mime: String, container: String? = null): JSONObject =
            JSONObject().put("kind", "photo").put("mime", mime).put("scope", SCOPE).put("container", container)

        /** `compressPhotoToDataUrl`: the longest edge and the quality, a smaller step while the picture is too large to travel. */
        private val STEPS = listOf(1280 to 80, 960 to 70, 720 to 60)
        /** The web's 350,000 characters of a data URL, as bytes. */
        private const val LARGE = 262_000

        internal fun shrink(context: Context, uri: Uri): ByteArray? {
            val files = context.contentResolver
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            files.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
            val edge = maxOf(bounds.outWidth, bounds.outHeight)
            if (minOf(bounds.outWidth, bounds.outHeight) <= 0) return null
            var sample = 1
            while (edge / (sample * 2) >= STEPS[0].first) sample *= 2
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            val raw = files.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) } ?: return null
            val turn = runCatching {
                files.openInputStream(uri)?.use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) }
            }.getOrNull() ?: ExifInterface.ORIENTATION_NORMAL
            var out = ByteArray(0)
            for ((max, quality) in STEPS) {
                val m = upright(turn)
                val scale = max.toFloat() / maxOf(raw.width, raw.height)
                if (scale < 1f) m.postScale(scale, scale)
                val shown = Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, m, true)
                out = ByteArrayOutputStream().also { shown.compress(Bitmap.CompressFormat.JPEG, quality, it) }.toByteArray()
                if (out.size <= LARGE) break
            }
            return out.takeIf { it.isNotEmpty() }
        }

        /** The camera stores the picture as the sensor lay; this turns it as it was seen. */
        internal fun upright(orientation: Int) = Matrix().apply {
            when (orientation) {
                ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> postScale(-1f, 1f)
                ExifInterface.ORIENTATION_ROTATE_180 -> postRotate(180f)
                ExifInterface.ORIENTATION_FLIP_VERTICAL -> postScale(1f, -1f)
                ExifInterface.ORIENTATION_TRANSPOSE -> { postRotate(90f); postScale(-1f, 1f) }
                ExifInterface.ORIENTATION_ROTATE_90 -> postRotate(90f)
                ExifInterface.ORIENTATION_TRANSVERSE -> { postRotate(270f); postScale(-1f, 1f) }
                ExifInterface.ORIENTATION_ROTATE_270 -> postRotate(270f)
            }
        }
    }
}
