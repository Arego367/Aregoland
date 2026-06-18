package eu.aregoland.plugin.nativebridge

import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import app.tauri.plugin.JSObject
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/**
 * Foto-Backup-Beobachter (Aufgabe 497ap, Deckblatt 497) — Tauri-Plugin-Portierung
 * der alten Kotlin-Hülle (android/.../PhotoBackupObserver.kt, Aufgabe 1228b).
 *
 * Hängt einen ContentObserver an MediaStore (Bilder + Videos) und meldet jedes
 * neu hinzugekommene Item ans Frontend. Der eigentliche Upload-/Verschlüsselungs-
 * Pfad lebt im JS-Code (photo-backup-manager.ts) — die Brücke liefert nur Bytes
 * und Metadaten. So bleibt die E2E-Kette (Master-Key, encryptForUpload, Provider-
 * Chain des "Aufnahmen"-Ordners) ungebrochen. EISERNE REGEL: nichts läuft über
 * den Server — der Upload geht direkt in die eigene Wolke des Nutzers.
 *
 * Unterschied zur alten Hülle: statt window-CustomEvents über ein JS-Interface
 * feuert der `emit`-Callback ein Tauri-Plugin-Event (`photoBackupBatch`), das die
 * Brücke (bridge.ts) auf das gewohnte window-Event `aregolandnative:photo-backup-
 * batch` spiegelt — gleicher Vertrag, JS-Hörer unverändert. Die Permission-Anfrage
 * macht der Tauri-Plugin-Mechanismus (requestPermissionForAlias) in
 * [AregolandNativePlugin], nicht mehr ein Activity-LocalBroadcast.
 *
 * lastSeenId pro Familie liegt in SharedPreferences — der erste Enable-Aufruf
 * snapshotet die aktuelle ID, damit nicht die gesamte Galerie rückwirkend
 * hochgeladen wird (Default: nur Neues).
 */
class PhotoBackupObserver(
    private val ctx: Context,
    /** Feuert ein `photoBackupBatch`-Plugin-Event mit dem Batch-Payload {family,items}. */
    private val emit: (JSObject) -> Unit,
) {

    private val resolver: ContentResolver = ctx.contentResolver
    private val handler = Handler(Looper.getMainLooper())
    private val prefs: SharedPreferences = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private var imageObserver: ContentObserver? = null
    private var videoObserver: ContentObserver? = null

    fun isAvailable(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N

    fun isRunning(): Boolean = imageObserver != null || videoObserver != null

    fun hasPermissions(): Boolean =
        checkReadMediaImagesGranted() && checkReadMediaVideoGranted()

    /**
     * Beobachter starten. Erster Enable-Aufruf setzt die Baseline (höchste ID pro
     * Familie), die Galerie wird also NICHT rückwirkend hochgeladen; wer auch den
     * Bestand will, ruft mit includeExisting=true. Wirft bei fehlender Permission.
     */
    fun enable(includeExisting: Boolean) {
        if (!hasPermissions()) throw IllegalStateException("no_media_permission")
        if (!prefs.contains(KEY_LAST_IMAGE_ID) || includeExisting) {
            val initial = if (includeExisting) 0L else currentMaxId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI)
            prefs.edit().putLong(KEY_LAST_IMAGE_ID, initial).apply()
        }
        if (!prefs.contains(KEY_LAST_VIDEO_ID) || includeExisting) {
            val initial = if (includeExisting) 0L else currentMaxId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI)
            prefs.edit().putLong(KEY_LAST_VIDEO_ID, initial).apply()
        }
        startObservers()
        // Direkt einmal nachsehen — falls zwischen Enable und Observer-Registrierung
        // etwas reingekommen ist.
        scanFamily(IMAGE_FAMILY)
        scanFamily(VIDEO_FAMILY)
    }

    fun disable() {
        stopObservers()
    }

    /**
     * Bytes eines MediaStore-Items lesen + als Base64 zurückgeben. Der Aufrufer
     * (JS) ruft das einmalig nach Empfang eines Batch-Events; bei Erfolg
     * verschlüsselt das Web-Front den Klartext und schickt ihn an die Cloud-
     * Provider-Kette des 'Aufnahmen'-Ordners. Wirft bei Fehler (Command rejected).
     */
    fun readBytesBase64(uriString: String): String {
        if (uriString.isEmpty()) throw IllegalArgumentException("invalid_uri")
        val uri = Uri.parse(uriString)
        // Nur content://media/... — anderer Provider-Zugriff via Brücke ist nicht
        // vorgesehen.
        if (uri.authority != "media") throw IllegalArgumentException("uri_not_media")
        val bytes = resolver.openInputStream(uri)?.use { input ->
            val baos = ByteArrayOutputStream()
            val buf = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buf)
                if (read <= 0) break
                baos.write(buf, 0, read)
            }
            baos.toByteArray()
        } ?: throw IllegalStateException("stream_null")
        return Base64.encodeToString(bytes, Base64.NO_WRAP)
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
                    val payload = JSObject().apply {
                        put("family", family)
                        put("items", items)
                    }
                    emit(payload)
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

    private data class Quadruple<A, B, C, D>(val a: A, val b: B, val c: C, val d: D)

    companion object {
        private const val TAG = "AregoPhotoBackup"
        private const val PREFS = "aregoland_photo_backup"
        private const val KEY_LAST_IMAGE_ID = "last_image_id"
        private const val KEY_LAST_VIDEO_ID = "last_video_id"
        private const val IMAGE_FAMILY = "image"
        private const val VIDEO_FAMILY = "video"
    }
}
