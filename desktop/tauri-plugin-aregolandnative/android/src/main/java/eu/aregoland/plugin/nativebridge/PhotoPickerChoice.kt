package eu.aregoland.plugin.nativebridge

/**
 * Which picker a file chooser of the web page opens (cover sheet 4317, the
 * shell's MediaPickerChoice of 3338b carried into the app): an accept list of
 * only image and video types goes to the system photo picker
 * (MediaStore.ACTION_PICK_IMAGES), everything else keeps the document picker.
 * On a child phone under Google Family Link the document picker is the foreign
 * app „Dateien" (DocumentsUI), which falls under an expired screen-time limit
 * („Die Zeit ist um") while Aregoland itself is always allowed.
 *
 * Pure — no Android class — so [PhotoPickerChoiceCheck] runs it on the plain JVM.
 */
enum class PhotoPickerChoice(val mimeType: String?) {
    /** The document picker: the call goes on to wry's own chrome client. */
    DOCUMENTS(null),
    IMAGES("image/*"),
    VIDEOS("video/*"),
    /** The photo picker without a type: it then offers both. */
    IMAGES_AND_VIDEOS(null);

    companion object {
        /**
         * An accept entry may carry several types (`"image/png, image/jpeg"`).
         * A camera capture (`capture` on the input) stays with wry: it starts
         * the camera, not a picker.
         */
        fun of(acceptTypes: Array<String>, capture: Boolean): PhotoPickerChoice {
            if (capture) return DOCUMENTS
            val types = acceptTypes.flatMap { it.split(',') }.map { it.trim().lowercase() }.filter { it.isNotEmpty() }
            if (types.isEmpty()) return DOCUMENTS
            if (!types.all { it.startsWith("image/") || it.startsWith("video/") }) return DOCUMENTS
            return when {
                types.all { it.startsWith("image/") } -> IMAGES
                types.all { it.startsWith("video/") } -> VIDEOS
                else -> IMAGES_AND_VIDEOS
            }
        }

        /**
         * 5364: what an input with `capture` opens — the camera for a photo
         * (accept only images) or for a video (accept only videos); null when
         * there is no `capture` or no one camera mode (a mixed or document list).
         */
        fun captureKind(acceptTypes: Array<String>, capture: Boolean): CaptureKind? {
            if (!capture) return null
            return when (of(acceptTypes, false)) {
                IMAGES -> CaptureKind.PHOTO
                VIDEOS -> CaptureKind.VIDEO
                else -> null
            }
        }
    }
}

/** 5364: the camera mode of a capture input (MediaStore.ACTION_IMAGE_CAPTURE / ACTION_VIDEO_CAPTURE). */
enum class CaptureKind(val fileSuffix: String) {
    PHOTO(".jpg"),
    VIDEO(".mp4"),
}
