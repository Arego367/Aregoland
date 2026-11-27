package eu.aregoland.plugin.nativebridge

/**
 * The checker of the picker choice (4317) — against the REAL [PhotoPickerChoice],
 * without a test framework, for the reasons in [ReminderDueLogicCheck]. Exits
 * non-zero on any miss; the release build runs it.
 *
 * Run: `./gradlew :tauri-plugin-aregolandnative:pruefeFotoAuswahl`
 */
object PhotoPickerChoiceCheck {

    private var fehler = 0

    private fun pruefe(was: String, ist: Any?, soll: Any?) {
        if (ist == soll) {
            println("OK $was")
        } else {
            System.err.println("X $was\n  erwartet: $soll\n  bekommen: $ist")
            fehler++
        }
    }

    private fun wahl(vararg accept: String, capture: Boolean = false) =
        PhotoPickerChoice.of(arrayOf(*accept), capture)

    @JvmStatic
    fun main(args: Array<String>) {
        pruefe("Bilder", wahl("image/*"), PhotoPickerChoice.IMAGES)
        pruefe("Bilder, Typen in einem Eintrag", wahl("image/png, image/webp"), PhotoPickerChoice.IMAGES)
        pruefe("Videos", wahl("video/*"), PhotoPickerChoice.VIDEOS)
        pruefe("Fotos im Chat (Bilder und Videos)", wahl("image/*,video/*"), PhotoPickerChoice.IMAGES_AND_VIDEOS)
        pruefe("Bilder und Videos, zwei Einträge", wahl("image/*", "video/*"), PhotoPickerChoice.IMAGES_AND_VIDEOS)
        pruefe("Großschreibung", wahl("IMAGE/JPEG"), PhotoPickerChoice.IMAGES)
        pruefe("Dokument im Chat (gemischt)", wahl("image/*,video/*,application/pdf,.doc"), PhotoPickerChoice.DOCUMENTS)
        pruefe("Bild und PDF", wahl("image/jpeg", "application/pdf"), PhotoPickerChoice.DOCUMENTS)
        pruefe("Endung statt Typ", wahl(".jpg"), PhotoPickerChoice.DOCUMENTS)
        pruefe("ohne Angabe", wahl(""), PhotoPickerChoice.DOCUMENTS)
        pruefe("leere Liste", wahl(), PhotoPickerChoice.DOCUMENTS)
        pruefe("alles", wahl("*/*"), PhotoPickerChoice.DOCUMENTS)
        pruefe("Kamera-Aufnahme bleibt bei der Kamera", wahl("image/*", capture = true), PhotoPickerChoice.DOCUMENTS)
        // 5364: capture opens the camera — photo for images, video for videos.
        pruefe("Kamera Foto", PhotoPickerChoice.captureKind(arrayOf("image/*"), true), CaptureKind.PHOTO)
        pruefe("Kamera Foto, mehrere Bildtypen", PhotoPickerChoice.captureKind(arrayOf("image/png, image/jpeg"), true), CaptureKind.PHOTO)
        pruefe("Kamera Video", PhotoPickerChoice.captureKind(arrayOf("video/*"), true), CaptureKind.VIDEO)
        pruefe("ohne capture keine Kamera", PhotoPickerChoice.captureKind(arrayOf("image/*"), false), null)
        pruefe("Bilder und Videos: keine Kamera", PhotoPickerChoice.captureKind(arrayOf("image/*", "video/*"), true), null)
        pruefe("PDF: keine Kamera", PhotoPickerChoice.captureKind(arrayOf("application/pdf"), true), null)
        pruefe("leere Liste: keine Kamera", PhotoPickerChoice.captureKind(arrayOf(), true), null)
        pruefe("Bilder-Typ", PhotoPickerChoice.IMAGES.mimeType, "image/*")
        pruefe("beide ohne Typ", PhotoPickerChoice.IMAGES_AND_VIDEOS.mimeType, null)
        if (fehler > 0) {
            System.err.println("$fehler Fehler")
            kotlin.system.exitProcess(1)
        }
        println("Foto-Auswahl: alles gruen")
    }
}
