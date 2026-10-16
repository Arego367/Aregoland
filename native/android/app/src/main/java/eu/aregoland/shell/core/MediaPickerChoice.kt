package eu.aregoland.shell.core

/**
 * Which picker a WebView file chooser opens (cover sheet 3338): an accept list
 * of only image and video types goes to the system photo picker
 * (MediaStore.ACTION_PICK_IMAGES), everything else to the document picker.
 * On a child phone under Family Link the document picker is a foreign app that
 * falls under an expired screen-time limit; the photo picker does not.
 *
 * Pure — no Android class — so `MediaPickerChoiceCheck` runs it on the plain
 * JVM; MainActivity builds the intent from the answer.
 */
enum class MediaPickerChoice(val mimeType: String?) {
    /** The document picker (ACTION_GET_CONTENT from createIntent()). */
    DOCUMENTS(null),
    IMAGES("image/*"),
    VIDEOS("video/*"),
    /** The photo picker without a type: it then offers both. */
    IMAGES_AND_VIDEOS(null);

    companion object {
        /** An accept entry may carry several types (`"image/png, image/jpeg"`). */
        fun of(acceptTypes: Array<String>): MediaPickerChoice {
            val types = acceptTypes.flatMap { it.split(',') }.map { it.trim().lowercase() }.filter { it.isNotEmpty() }
            if (types.isEmpty()) return DOCUMENTS
            if (!types.all { it.startsWith("image/") || it.startsWith("video/") }) return DOCUMENTS
            return when {
                types.all { it.startsWith("image/") } -> IMAGES
                types.all { it.startsWith("video/") } -> VIDEOS
                else -> IMAGES_AND_VIDEOS
            }
        }
    }
}
