package eu.aregoland.plugin.nativebridge

/**
 * The order of the phone gallery (4317) and its page cursor — pure, no Android
 * class, so [GalleryCursorCheck] runs it on the plain JVM.
 *
 * Newest first by DATE_ADDED (seconds), then videos before pictures, then the
 * higher MediaStore id. The cursor is the last row of a page: the next page
 * starts strictly after it in that order.
 */
data class GalleryRow(
    val video: Boolean,
    val id: Long,
    val addedSec: Long,
    val uri: String = "",
    val name: String = "",
    val mime: String = "",
    val size: Long = 0,
    val takenAt: Long = 0,
    val width: Int = 0,
    val height: Int = 0,
    val durationMs: Long = 0,
) {
    fun cursor() = GalleryCursor(addedSec, video, id)

    companion object {
        val NEWEST_FIRST: Comparator<GalleryRow> = Comparator { a, b -> GalleryCursor.ORDER.compare(a.cursor(), b.cursor()) }
    }
}

data class GalleryCursor(val addedSec: Long, val video: Boolean, val id: Long) {

    fun encode(): String = "$addedSec:${if (video) "v" else "i"}:$id"

    /**
     * The MediaStore selection for the rows of one collection that come after
     * this cursor. For the collection of the cursor's own kind: an older date,
     * or the same date and a lower id. For pictures after a video cursor, the
     * same date counts too (videos come first within a second); for videos
     * after a picture cursor only an older date does.
     */
    fun selectionFor(video: Boolean): Pair<String, Array<String>> {
        val d = addedSec.toString()
        return when {
            video == this.video -> Pair("date_added < ? OR (date_added = ? AND _id < ?)", arrayOf(d, d, id.toString()))
            this.video -> Pair("date_added <= ?", arrayOf(d))
            else -> Pair("date_added < ?", arrayOf(d))
        }
    }

    /** Is `row` after this cursor? The same rule as [selectionFor], for the check. */
    fun isBefore(row: GalleryRow): Boolean = ORDER.compare(this, row.cursor()) < 0

    companion object {
        val ORDER: Comparator<GalleryCursor> = Comparator { a, b ->
            when {
                a.addedSec != b.addedSec -> b.addedSec.compareTo(a.addedSec)
                a.video != b.video -> if (a.video) -1 else 1
                else -> b.id.compareTo(a.id)
            }
        }

        /** "" or null = from the top; a malformed cursor also starts at the top. */
        fun parse(raw: String?): GalleryCursor? {
            if (raw.isNullOrEmpty()) return null
            val parts = raw.split(':')
            if (parts.size != 3) return null
            val added = parts[0].toLongOrNull() ?: return null
            val video = when (parts[1]) { "v" -> true; "i" -> false; else -> return null }
            val id = parts[2].toLongOrNull() ?: return null
            return GalleryCursor(added, video, id)
        }
    }
}
