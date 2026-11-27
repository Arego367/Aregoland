package eu.aregoland.shell.core

/**
 * 3346 (Tages-Review 3344, 3338b without a test): which picker the WebView file
 * chooser opens — checked against the REAL [MediaPickerChoice.of], the same
 * function MainActivity builds its intent from.
 *
 * WITHOUT a test framework, as [NativeHttpGuardCheck]: a `main` counts what
 * went wrong and exits non-zero — the shell build turns red.
 *
 * Holds:
 *  - only image types → the photo picker for images; only video types → for
 *    videos; both → the photo picker without a type (it offers both).
 *  - an empty accept list, or any type that is not image/ or video/ (a PDF,
 *    `*` / `*`, an extension like `.png`), keeps the document picker.
 *  - comma lists inside one entry, blanks, case and empty entries are read
 *    the way the page sends them.
 *  - 5364: with `capture`, only images open the photo camera and only videos
 *    the video camera; a mixed or document list, or no `capture`, keeps the picker.
 *
 * Run: `gradle -p native/android :app:checkMediaPickerChoice`
 * (native/android/build-shell.sh runs it before `assembleDebug`).
 */
object MediaPickerChoiceCheck {

    private var failures = 0

    private fun check(what: String, accept: Array<String>, expected: MediaPickerChoice) {
        val actual = MediaPickerChoice.of(accept)
        if (actual == expected) {
            println("OK $what")
        } else {
            System.err.println("X $what\n  expected: $expected\n  got:      $actual")
            failures++
        }
    }

    private fun checkCapture(what: String, accept: Array<String>, captureEnabled: Boolean, expected: CaptureKind?) {
        val actual = MediaPickerChoice.of(accept).captureFor(captureEnabled)
        if (actual == expected) {
            println("OK $what")
        } else {
            System.err.println("X $what\n  expected: $expected\n  got:      $actual")
            failures++
        }
    }

    @JvmStatic
    fun main(args: Array<String>) {
        check("image/* opens the photo picker for images", arrayOf("image/*"), MediaPickerChoice.IMAGES)
        check("several image types stay images", arrayOf("image/png", "image/jpeg"), MediaPickerChoice.IMAGES)
        check("video/* opens the photo picker for videos", arrayOf("video/*"), MediaPickerChoice.VIDEOS)
        check("images and videos open the photo picker for both", arrayOf("image/*", "video/*"), MediaPickerChoice.IMAGES_AND_VIDEOS)
        check("one entry with a comma list is split", arrayOf("image/*,video/mp4"), MediaPickerChoice.IMAGES_AND_VIDEOS)
        check("blanks and case are read through", arrayOf(" IMAGE/PNG , Image/Jpeg "), MediaPickerChoice.IMAGES)
        check("empty entries are skipped", arrayOf("", "image/*", " "), MediaPickerChoice.IMAGES)

        check("no accept list keeps the document picker", arrayOf(), MediaPickerChoice.DOCUMENTS)
        check("an accept list of only blanks keeps the document picker", arrayOf("", " , "), MediaPickerChoice.DOCUMENTS)
        check("a PDF keeps the document picker", arrayOf("application/pdf"), MediaPickerChoice.DOCUMENTS)
        check("an image beside a PDF keeps the document picker", arrayOf("image/*", "application/pdf"), MediaPickerChoice.DOCUMENTS)
        check("*/* keeps the document picker", arrayOf("*/*"), MediaPickerChoice.DOCUMENTS)
        check("an extension keeps the document picker", arrayOf(".png"), MediaPickerChoice.DOCUMENTS)

        if (MediaPickerChoice.IMAGES.mimeType != "image/*" || MediaPickerChoice.VIDEOS.mimeType != "video/*"
            || MediaPickerChoice.IMAGES_AND_VIDEOS.mimeType != null
        ) {
            System.err.println("X the photo picker types are image/*, video/* and none for both")
            failures++
        } else {
            println("OK the photo picker types are image/*, video/* and none for both")
        }

        // 5364: an input with `capture` opens the camera.
        checkCapture("capture with image/* opens the photo camera", arrayOf("image/*"), true, CaptureKind.PHOTO)
        checkCapture("capture with video/* opens the video camera", arrayOf("video/*"), true, CaptureKind.VIDEO)
        checkCapture("capture with image types opens the photo camera", arrayOf("image/png, image/jpeg"), true, CaptureKind.PHOTO)
        checkCapture("without capture image/* keeps the picker", arrayOf("image/*"), false, null)
        checkCapture("without capture video/* keeps the picker", arrayOf("video/*"), false, null)
        checkCapture("capture with images and videos keeps the picker", arrayOf("image/*", "video/*"), true, null)
        checkCapture("capture with a PDF keeps the document picker", arrayOf("application/pdf"), true, null)
        checkCapture("capture without an accept list keeps the document picker", arrayOf(), true, null)

        if (failures > 0) {
            System.err.println("$failures check(s) failed")
            kotlin.system.exitProcess(1)
        }
        println("MediaPickerChoiceCheck: all green")
    }
}
