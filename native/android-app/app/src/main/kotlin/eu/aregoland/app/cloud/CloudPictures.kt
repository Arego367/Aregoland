package eu.aregoland.app.cloud

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.ExifInterface
import android.util.Base64
import android.util.Log
import android.util.LruCache
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.ask
import eu.aregoland.app.day.TaskPhotos
import eu.aregoland.app.ui.people.decodeDataImage
import eu.aregoland.core.AppCore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest
import java.util.UUID

/** What a tile of the gallery shows: a [picture], [original] or only the small preview; or [why] none came. */
class CloudTile(val picture: ImageBitmap?, val original: Boolean, val why: CloudPress.Why? = null)

/** What the full view shows. */
sealed interface CloudLarge {
    data class Shown(val picture: ImageBitmap) : CloudLarge

    data class Failed(val why: CloudPress.Why) : CloudLarge

    /** Deleted meanwhile. */
    data object Gone : CloudLarge
}

/**
 * The pictures of the gallery (card 10 10.6; cover 7282r) — the web's
 * `CloudFolderGalleryView` with `cloud-preview-store.ts`. A tile shows the
 * small preview that lies beside its file; only a picture without one is
 * fetched in full, and only up to the size the core allows (`auto`). The full
 * view fetches the original.
 *
 * A preview stays on this device as it came, sealed, until its file is gone
 * or has other bytes. Opened pictures are kept in memory only.
 */
class CloudPictures(context: Context, private val core: AppCore, private val fetch: CloudFetch) {
    private val kept = File(context.applicationContext.noBackupFilesDir, "cloud-preview")
    private val passing = File(context.applicationContext.noBackupFilesDir, "cloud-picture")

    /** Goes up when an original was seen: its tile shows it from then on. */
    val seen: Int get() = turn

    /** What is known already, without waiting. */
    fun known(file: CloudFile): CloudTile? = tiles.get(key(file))

    suspend fun tile(file: CloudFile): CloudTile = known(file) ?: gate.withPermit {
        withContext(Dispatchers.IO) {
            sweep()
            known(file) ?: runCatching { small(file) ?: full(file) }.getOrElse {
                Log.w(TAG, "no picture: ${it.javaClass.simpleName}")
                CloudTile(null, false)
            }.also { t -> if (t.picture != null) tiles.put(key(file), t) }
        }
    }

    suspend fun large(file: CloudFile): CloudLarge = withContext(Dispatchers.IO) {
        last?.takeIf { it.first == key(file) }?.let { return@withContext CloudLarge.Shown(it.second) }
        sweep()
        runCatching {
            original(file, LARGE_EDGE) { picture ->
                last = key(file) to picture.asImageBitmap()
                tiles.put(key(file), CloudTile(scaled(picture).asImageBitmap(), true))
                turn++
                CloudLarge.Shown(picture.asImageBitmap())
            }
        }.getOrElse {
            Log.w(TAG, "no original: ${it.javaClass.simpleName}")
            CloudLarge.Failed(CloudPress.Why.NO_PLACE)
        }
    }

    /** The full view was closed: its picture leaves the memory. */
    fun closed() {
        last = null
    }

    private fun small(file: CloudFile): CloudTile? {
        // A file name holds 255 characters at most; a longer id is not ours.
        val at = File(kept, "${name(file.id)}.${digest(file.content)}").takeIf { it.name.length <= 200 } ?: return null
        opened(at)?.let { return it }
        kept.listFiles { f -> f.name.startsWith("${name(file.id)}.") }?.forEach { it.delete() }
        val coming = File(passing, "${UUID.randomUUID()}.sealed")
        if (!fetch.preview(file.id, coming)) return null
        kept.mkdirs()
        if (!coming.renameTo(at)) coming.delete()
        return opened(at)
    }

    /** The preview lying at [at]; one that does not open is dropped. */
    private fun opened(at: File): CloudTile? {
        if (!at.isFile) return null
        val picture = runCatching { decodeDataImage(String(whole(at, house = false), Charsets.UTF_8)) }.getOrNull()
        if (picture == null) at.delete()
        return picture?.let { CloudTile(it, false) }
    }

    private fun full(file: CloudFile): CloudTile {
        if (!file.auto) return CloudTile(null, false)
        return when (val l = original(file, TILE_EDGE) { CloudLarge.Shown(it.asImageBitmap()) }) {
            is CloudLarge.Shown -> CloudTile(l.picture, true)
            is CloudLarge.Failed -> CloudTile(null, false, l.why)
            CloudLarge.Gone -> CloudTile(null, false)
        }
    }

    private fun original(file: CloudFile, edge: Int, use: (Bitmap) -> CloudLarge): CloudLarge =
        when (val got = fetch.file(file.id, passing, check = false)) {
            null -> CloudLarge.Gone
            is CloudPress.Ready -> shown(got, edge, use)
            is CloudPress.Failed -> CloudLarge.Failed(got.why)
            else -> CloudLarge.Failed(CloudPress.Why.NO_PLACE)
        }

    private fun shown(got: CloudPress.Ready, edge: Int, use: (Bitmap) -> CloudLarge): CloudLarge {
        try {
            val bytes = runCatching { whole(got.at, got.house) }.onFailure { Log.w(TAG, "a picture did not open: ${it.javaClass.simpleName}") }.getOrNull()
                ?: return CloudLarge.Failed(fetch.unopened(got))
            return decoded(bytes, edge)?.let(use) ?: CloudLarge.Failed(CloudPress.Why.NO_PLACE)
        } finally {
            got.at.delete()
        }
    }

    private fun whole(at: File, house: Boolean): ByteArray = fetch.reader(at, house).use { from ->
        val out = ByteArrayOutputStream(at.length().coerceAtMost(Int.MAX_VALUE.toLong()).toInt())
        for (i in 0uL until from.pieces()) out.write(from.piece(i))
        out.toByteArray()
    }

    /** Scaled down by powers of two while the longer edge stays at least [edge] px, and the right way up. */
    private fun decoded(bytes: ByteArray, edge: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= edge) sample *= 2
        val raw = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
        val lay = runCatching { ExifInterface(ByteArrayInputStream(bytes)).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) }
            .getOrDefault(ExifInterface.ORIENTATION_NORMAL)
        val turned = TaskPhotos.upright(lay)
        return if (turned.isIdentity) raw else Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, turned, true)
    }

    private fun scaled(picture: Bitmap): Bitmap {
        val by = TILE_EDGE.toFloat() / maxOf(picture.width, picture.height)
        if (by >= 1f) return picture
        return Bitmap.createScaledBitmap(picture, (picture.width * by).toInt().coerceAtLeast(1), (picture.height * by).toInt().coerceAtLeast(1), true)
    }

    /** Once a run, before anything is fetched: previews of files that are gone, and what an ended app left in passing. */
    private fun sweep() = synchronized(tiles) {
        if (swept) return@synchronized
        swept = true
        passing.listFiles()?.forEach { it.delete() }
        val here = kept.listFiles()?.groupBy { f -> runCatching { String(Base64.decode(f.name.substringBefore('.'), NAME), Charsets.UTF_8) }.getOrNull() }.orEmpty()
        here[null]?.forEach { it.delete() }
        val gone = runCatching {
            core.ask(CARD_CLOUD, "indexRules", JSONObject().put("q", "gone").put("files", JSONArray(here.keys.filterNotNull()))) as? JSONArray
        }.getOrNull() ?: JSONArray()
        for (i in 0 until gone.length()) here[gone.optString(i)]?.forEach { it.delete() }
    }

    private fun key(file: CloudFile) = "${file.id}|${file.content}"

    private fun name(id: String) = Base64.encodeToString(id.toByteArray(), NAME)

    private fun digest(content: String) =
        MessageDigest.getInstance("SHA-256").digest(content.toByteArray()).take(12).joinToString("") { "%02x".format(it.toInt() and 0xff) }

    private companion object {
        const val TAG = "CloudPictures"
        const val NAME = Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
        /** A tile's longer edge, and the full view's, in px. */
        const val TILE_EDGE = 480
        const val LARGE_EDGE = 2048
        /** The web's `ConcurrencyGate(3)`. */
        val gate = Semaphore(3)
        val tiles = object : LruCache<String, CloudTile>(32 * 1024 * 1024) {
            override fun sizeOf(key: String, value: CloudTile) = value.picture?.let { it.width * it.height * 4 } ?: 1
        }
        @Volatile var last: Pair<String, ImageBitmap>? = null
        @Volatile var swept = false
        var turn by mutableIntStateOf(0)
    }
}
