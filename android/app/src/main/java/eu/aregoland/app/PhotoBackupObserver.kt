package eu.aregoland.app

import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.webkit.JavascriptInterface
import androidx.localbroadcastmanager.content.LocalBroadcastManager
import android.content.Intent
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/**
 * Foto-Backup-Beobachter (Aufgabe 1228b, Card 10.14).
 *
 * Hängt einen ContentObserver an MediaStore (Bilder + Videos) und meldet jedes
 * neu hinzugekommene Item ans WebView. Der eigentliche Upload-/Verschlüsselungs-
 * Pfad lebt im JS-Code (cloud-api.ts) — die Bruecke liefert nur Bytes und
 * Metadaten ab. So bleibt die E2E-Kette (Master-Key, encryptForUpload, Provider-
 * Chain des "Aufnahmen"-Ordners) ungebrochen.
 *
 * Wie der ContentObserver auf einem ruhigen Geraet anschlaegt:
 *  - Foto/Video wird mit der Kamera-App oder einer beliebigen anderen App in
 *    den MediaStore eingetragen.
 *  - System ruft onChange am Observer, dieser fragt MediaStore nach allen
 *    Items mit _id > lastSeenId (pro MIME-Familie getrennt).
 *  - Pro neues Item wird ein 'aregolandnative:photo-backup-item'-CustomEvent
 *    ans WebView gepostet. JS liest die Bytes ueber readMediaItemBytes nach.
 *
 * lastSeenId pro Familie wird in SharedPreferences gespeichert — der erste
 * Enable-Aufruf snapshotet die aktuelle ID, damit nicht die gesamte Galerie
 * rueckwirkend hochgeladen wird (Default: nur Neues).
 */
class PhotoBackupObserver(
    private val ctx: Context,
    private val poster: (eventName: String, detail: JSONObject) -> Unit,
) {

    private val resolver: ContentResolver = ctx.contentResolver
    private val handler = Handler(Looper.getMainLooper())
    private val prefs: SharedPreferences = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private var imageObserver: ContentObserver? = null
    private var videoObserver: ContentObserver? = null

    // ── JS-Interface ────────────────────────────────────────────────────────

    @JavascriptInterface
    fun isPhotoBackupAvailable(): Boolean {
        // Auf API < 24 gibt es bestimmte MediaStore-Spalten nicht so wie wir sie
        // verwenden — wir setzen die Hürde minSdk=24 voraus, was build.gradle
        // ohnehin garantiert.
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
    }

    @JavascriptInterface
    fun isPhotoBackupEnabled(): Boolean {
        return imageObserver != null || videoObserver != null
    }

    @JavascriptInterface
    fun hasMediaPermissions(): Boolean {
        return checkReadMediaImagesGranted() && checkReadMediaVideoGranted()
    }

    /**
     * Permission-Anfrage an die Activity weiterleiten — der eigentliche Launcher
     * lebt in MainActivity (registerForActivityResult-Pflicht). Wir senden einen
     * LocalBroadcast, die Activity nimmt ihn auf und triggert den Launcher.
     */
    @JavascriptInterface
    fun requestMediaPermissions() {
        try {
            LocalBroadcastManager.getInstance(ctx).sendBroadcast(
                Intent(ACTION_REQUEST_MEDIA_PERMISSIONS)
            )
        } catch (t: Throwable) {
            Log.w(TAG, "requestMediaPermissions broadcast failed", t)
        }
    }

    /**
     * Beobachter starten. Wenn dies der erste Enable-Aufruf ist, wird die
     * aktuelle hoechste MediaStore-ID pro Familie als Baseline gespeichert —
     * die Galerie wird also NICHT rueckwirkend hochgeladen. Wer auch alte
     * Aufnahmen sichern will, ruft enablePhotoBackup(true).
     */
    @JavascriptInterface
    fun enablePhotoBackup(includeExisting: Boolean): String {
        return try {
            if (!hasMediaPermissions()) {
                return errorJson("no_media_permission")
            }
            // Baseline nur setzen, wenn noch keine vorhanden ist und Nutzer nicht
            // ausdrücklich auch den Bestand sichern will.
            if (!prefs.contains(KEY_LAST_IMAGE_ID) || includeExisting) {
                val initial = if (includeExisting) 0L else currentMaxId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI)
                prefs.edit().putLong(KEY_LAST_IMAGE_ID, initial).apply()
            }
            if (!prefs.contains(KEY_LAST_VIDEO_ID) || includeExisting) {
                val initial = if (includeExisting) 0L else currentMaxId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI)
                prefs.edit().putLong(KEY_LAST_VIDEO_ID, initial).apply()
            }
            startObservers()
            // Direkt einmal nachsehen — falls zwischen Enable und Observer-Registrierung etwas reingekommen ist.
            scanAndDispatch()
            JSONObject().apply { put("ok", true) }.toString()
        } catch (t: Throwable) {
            Log.w(TAG, "enablePhotoBackup failed", t)
            errorJson(t.javaClass.simpleName)
        }
    }

    @JavascriptInterface
    fun disablePhotoBackup(): String {
        return try {
            stopObservers()
            JSONObject().apply { put("ok", true) }.toString()
        } catch (t: Throwable) {
            Log.w(TAG, "disablePhotoBackup failed", t)
            errorJson(t.javaClass.simpleName)
        }
    }

    /**
     * Bytes eines MediaStore-Items lesen + als Base64 zurueckgeben. Der Aufrufer
     * (JS) ruft das einmalig nach Empfang eines 'photo-backup-item'-Events; bei
     * Erfolg verschluesselt das Web-Front den Klartext und schickt ihn an die
     * Cloud-Provider-Kette des 'Aufnahmen'-Ordners.
     *
     * Wir limitieren die Bytes nicht — wer ein 500-MB-Video aufnimmt, bekommt
     * es auch hochgeladen; der JS-seitige Upload-Pfad fasst grosse Blobs schon
     * heute (1224b/1227c Chain). Java-Heap-Druck: WebView laeuft auf einem
     * eigenen Renderer-Prozess, der MediaStore-Stream wird streamend kopiert.
     */
    @JavascriptInterface
    fun readMediaItemBytes(uriString: String): String {
        if (uriString.isEmpty()) return errorJson("invalid_uri")
        return try {
            val uri = Uri.parse(uriString)
            // Wir akzeptieren ausschliesslich content://media/... — anderer
            // Provider-Zugriff via Bridge ist nicht vorgesehen.
            if (uri.authority != "media") {
                return errorJson("uri_not_media")
            }
            val bytes = resolver.openInputStream(uri)?.use { input ->
                val baos = ByteArrayOutputStream()
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    baos.write(buf, 0, read)
                }
                baos.toByteArray()
            } ?: return errorJson("stream_null")

            JSONObject().apply {
                put("ok", true)
                put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
                put("size", bytes.size)
            }.toString()
        } catch (t: Throwable) {
            Log.w(TAG, "readMediaItemBytes failed", t)
            errorJson(t.javaClass.simpleName)
        }
    }

    // ── ContentObserver-Kern ───────────────────────────────────────────────

    private fun startObservers() {
        if (imageObserver == null) {
            val obs = object : ContentObserver(handler) {
                override fun onChange(selfChange: Boolean, uri: Uri?) {
                    super.onChange(selfChange, uri)
                    scanFamily(IMAGE_FAMILY)
                }
            }
            resolver.registerContentObserver(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true, obs
            )
            imageObserver = obs
        }
        if (videoObserver == null) {
            val obs = object : ContentObserver(handler) {
                override fun onChange(selfChange: Boolean, uri: Uri?) {
                    super.onChange(selfChange, uri)
                    scanFamily(VIDEO_FAMILY)
                }
            }
            resolver.registerContentObserver(
                MediaStore.Video.Media.EXTERNAL_CONTENT_URI, true, obs
            )
            videoObserver = obs
        }
    }

    private fun stopObservers() {
        imageObserver?.let { resolver.unregisterContentObserver(it) }
        videoObserver?.let { resolver.unregisterContentObserver(it) }
        imageObserver = null
        videoObserver = null
    }

    private fun scanAndDispatch() {
        scanFamily(IMAGE_FAMILY)
        scanFamily(VIDEO_FAMILY)
    }

    private fun scanFamily(family: String) {
        val (uri, prefKey, mimeColumn, defaultMime) = when (family) {
            IMAGE_FAMILY -> Quadruple(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                KEY_LAST_IMAGE_ID,
                MediaStore.Images.Media.MIME_TYPE,
                "image/jpeg",
            )
            VIDEO_FAMILY -> Quadruple(
                MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                KEY_LAST_VIDEO_ID,
                MediaStore.Video.Media.MIME_TYPE,
                "video/mp4",
            )
            else -> return
        }
        val lastSeen = prefs.getLong(prefKey, 0L)
        val projection = arrayOf(
            MediaStore.MediaColumns._ID,
            MediaStore.MediaColumns.DISPLAY_NAME,
            mimeColumn,
            MediaStore.MediaColumns.SIZE,
            MediaStore.MediaColumns.DATE_ADDED,
        )
        val selection = "${MediaStore.MediaColumns._ID} > ?"
        val args = arrayOf(lastSeen.toString())
        val sort = "${MediaStore.MediaColumns._ID} ASC"

        try {
            resolver.query(uri, projection, selection, args, sort)?.use { c ->
                val items = JSONArray()
                var maxId = lastSeen
                val idIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
                val nameIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME)
                val mimeIdx = c.getColumnIndexOrThrow(mimeColumn)
                val sizeIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
                val dateIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_ADDED)
                while (c.moveToNext()) {
                    val id = c.getLong(idIdx)
                    val name = c.getString(nameIdx) ?: "datei-$id"
                    val mime = c.getString(mimeIdx) ?: defaultMime
                    val size = c.getLong(sizeIdx)
                    val dateAdded = c.getLong(dateIdx)
                    if (id > maxId) maxId = id

                    val itemUri = ContentUris.withAppendedId(uri, id)
                    items.put(
                        JSONObject().apply {
                            put("family", family)
                            put("mediaId", id)
                            put("uri", itemUri.toString())
                            put("name", name)
                            put("mimeType", mime)
                            put("sizeBytes", size)
                            put("dateAddedSeconds", dateAdded)
                        }
                    )
                }
                if (items.length() > 0) {
                    val payload = JSONObject().apply {
                        put("family", family)
                        put("items", items)
                    }
                    poster("aregolandnative:photo-backup-batch", payload)
                    prefs.edit().putLong(prefKey, maxId).apply()
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "scanFamily($family) failed", t)
        }
    }

    private fun currentMaxId(uri: Uri): Long {
        val projection = arrayOf(MediaStore.MediaColumns._ID)
        val sort = "${MediaStore.MediaColumns._ID} DESC"
        return try {
            resolver.query(uri, projection, null, null, sort)?.use { c ->
                if (c.moveToFirst()) c.getLong(c.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)) else 0L
            } ?: 0L
        } catch (t: Throwable) {
            Log.w(TAG, "currentMaxId failed", t); 0L
        }
    }

    private fun checkReadMediaImagesGranted(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ctx.checkSelfPermission(android.Manifest.permission.READ_MEDIA_IMAGES) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            ctx.checkSelfPermission(android.Manifest.permission.READ_EXTERNAL_STORAGE) ==
                PackageManager.PERMISSION_GRANTED
        }
    }

    private fun checkReadMediaVideoGranted(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ctx.checkSelfPermission(android.Manifest.permission.READ_MEDIA_VIDEO) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            ctx.checkSelfPermission(android.Manifest.permission.READ_EXTERNAL_STORAGE) ==
                PackageManager.PERMISSION_GRANTED
        }
    }

    private fun errorJson(code: String): String =
        JSONObject().apply { put("ok", false); put("error", code) }.toString()

    private data class Quadruple<A, B, C, D>(val a: A, val b: B, val c: C, val d: D) {
        operator fun component1() = a
        operator fun component2() = b
        operator fun component3() = c
        operator fun component4() = d
    }

    companion object {
        private const val TAG = "AregoPhotoBackup"
        private const val PREFS = "aregoland_photo_backup"
        private const val KEY_LAST_IMAGE_ID = "last_image_id"
        private const val KEY_LAST_VIDEO_ID = "last_video_id"
        private const val IMAGE_FAMILY = "image"
        private const val VIDEO_FAMILY = "video"

        /** Localer Broadcast: PhotoBackupObserver fragt die Activity, die READ_MEDIA_*-Permissions zu starten. */
        const val ACTION_REQUEST_MEDIA_PERMISSIONS = "eu.aregoland.app.PHOTO_BACKUP_REQUEST_PERMS"
    }
}
