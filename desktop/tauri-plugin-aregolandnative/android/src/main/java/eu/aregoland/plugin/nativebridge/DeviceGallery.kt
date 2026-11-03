package eu.aregoland.plugin.nativebridge

import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Base64
import android.util.Size
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/**
 * The phone's own photos and videos, read by the app itself (cover sheet 4317).
 *
 * On a child phone under Family Link every foreign picker can fall under an
 * expired screen-time limit — the app „Dateien" (DocumentsUI) does for sure.
 * The phone gallery in the Wolke and the chat's „Fotos & Videos" read the
 * MediaStore here instead, with the media permission the photo backup already
 * asks for (READ_MEDIA_IMAGES/VIDEO; with Android 14's partial access the
 * MediaStore shows only the items the person released — nothing to filter here).
 *
 * The bytes of an item come through the photo backup's `readRangeBase64`
 * (same `content://media/...` URIs), so this class only lists and previews.
 */
class DeviceGallery(ctx: Context) {

    private val resolver: ContentResolver = ctx.contentResolver

    /**
     * One page, newest first: { items: [...], next }. Ordered by the time an
     * item came onto the phone (DATE_ADDED, then kind and id), so a picture
     * received yesterday stands at the top even if it was taken years ago —
     * as in a messenger's picker. Pictures and videos are two MediaStore
     * collections (the partial access of Android 14 is granted on them); each
     * is read up to `limit` items past the cursor and the two are merged.
     * `before` is the `next` of the previous page ("" or null = from the top);
     * `next` is "" when nothing follows. A cursor, not an offset: a photo taken
     * while the person scrolls does not shift the pages.
     */
    fun list(before: String?, limit: Int): JSONObject {
        val safeLimit = limit.coerceIn(1, MAX_PAGE)
        val cursor = GalleryCursor.parse(before)
        val rows = ArrayList<GalleryRow>()
        rows += query(false, cursor, safeLimit + 1)
        rows += query(true, cursor, safeLimit + 1)
        rows.sortWith(GalleryRow.NEWEST_FIRST)
        val page = rows.take(safeLimit)
        val next = if (rows.size > safeLimit && page.isNotEmpty()) page.last().cursor().encode() else ""
        val items = JSONArray()
        for (r in page) items.put(r.toJson())
        return JSONObject().put("items", items).put("next", next)
    }

    private fun query(video: Boolean, cursor: GalleryCursor?, limit: Int): List<GalleryRow> {
        val base = if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        val projection = buildList {
            add(MediaStore.MediaColumns._ID)
            add(MediaStore.MediaColumns.DISPLAY_NAME)
            add(MediaStore.MediaColumns.MIME_TYPE)
            add(MediaStore.MediaColumns.SIZE)
            add(MediaStore.MediaColumns.DATE_ADDED)
            add(MediaStore.MediaColumns.WIDTH)
            add(MediaStore.MediaColumns.HEIGHT)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                add(MediaStore.MediaColumns.DATE_TAKEN)
                add(MediaStore.MediaColumns.DURATION)
            }
        }.toTypedArray()
        val (selection, args) = cursor?.selectionFor(video) ?: Pair(null, null)
        val sort = "${MediaStore.MediaColumns.DATE_ADDED} DESC, ${MediaStore.MediaColumns._ID} DESC"
        val out = ArrayList<GalleryRow>()
        resolver.query(base, projection, selection, args, sort)?.use { c ->
            val idIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
            val nameIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME)
            val mimeIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.MIME_TYPE)
            val sizeIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
            val addedIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_ADDED)
            val widthIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.WIDTH)
            val heightIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.HEIGHT)
            val takenIdx = c.getColumnIndex("datetaken")
            val durationIdx = c.getColumnIndex("duration")
            while (out.size < limit && c.moveToNext()) {
                val id = c.getLong(idIdx)
                val addedSec = c.getLong(addedIdx)
                val taken = if (takenIdx >= 0 && !c.isNull(takenIdx)) c.getLong(takenIdx) else 0L
                out += GalleryRow(
                    video = video,
                    id = id,
                    addedSec = addedSec,
                    uri = ContentUris.withAppendedId(base, id).toString(),
                    name = c.getString(nameIdx) ?: "",
                    mime = c.getString(mimeIdx) ?: (if (video) "video/*" else "image/*"),
                    size = c.getLong(sizeIdx),
                    takenAt = if (taken > 0) taken else addedSec * 1000L,
                    width = c.getInt(widthIdx),
                    height = c.getInt(heightIdx),
                    durationMs = if (video && durationIdx >= 0 && !c.isNull(durationIdx)) c.getLong(durationIdx) else 0L,
                )
            }
        }
        return out
    }

    private fun GalleryRow.toJson(): JSONObject = JSONObject()
        .put("id", (if (video) "v" else "i") + id)
        .put("uri", uri)
        .put("kind", if (video) "video" else "image")
        .put("name", name)
        .put("mime", mime)
        .put("size", size)
        .put("addedAt", addedSec * 1000L)
        .put("takenAt", takenAt)
        .put("width", width)
        .put("height", height)
        .put("durationMs", durationMs)

    /**
     * A small JPEG preview (longest side `size` px) as Base64. From Android 10
     * the MediaStore's own thumbnail (pictures and videos); below it a picture
     * is decoded down here, a video gets none (empty string — the tile shows
     * its play mark). Throws when the item cannot be read.
     */
    fun thumbnail(uriString: String, size: Int): String {
        val uri = Uri.parse(uriString)
        if (uri.authority != "media") throw IllegalArgumentException("uri_not_media")
        val edge = size.coerceIn(64, MAX_THUMB)
        val bitmap: Bitmap? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            resolver.loadThumbnail(uri, Size(edge, edge), null)
        } else if (uriString.contains("/video/")) {
            null
        } else {
            decodeSampled(uri, edge)
        }
        if (bitmap == null) return ""
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, 80, out)
        bitmap.recycle()
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    private fun decodeSampled(uri: Uri, edge: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= edge && bounds.outHeight / (sample * 2) >= edge) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        return resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
    }

    companion object {
        const val MAX_PAGE = 200
        const val MAX_THUMB = 512
    }
}
