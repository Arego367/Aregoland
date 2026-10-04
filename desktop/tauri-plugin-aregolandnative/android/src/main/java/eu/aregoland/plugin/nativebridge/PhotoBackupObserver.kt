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
 *
 * TEIL-ZUGRIFF (Android 14+, „Ausgewählte Fotos zulassen"): dann ist nicht
 * READ_MEDIA_IMAGES/VIDEO erteilt, sondern READ_MEDIA_VISUAL_USER_SELECTED, und
 * der MediaStore zeigt NUR die vom Nutzer freigegebenen Elemente. Zwei Folgen:
 *   1. Die Berechtigungs-Prüfung muss diese Stufe kennen, sonst fällt die
 *      Foto-Sicherung mit „keine Berechtigung" aus, obwohl der Nutzer welche
 *      erteilt hat.
 *   2. Der „nur neuere IDs"-Scan greift dort ins Leere: freigegeben werden
 *      BESTEHENDE Aufnahmen, deren IDs unter der Baseline liegen. Darum scannt
 *      der Teil-Zugriff ohne ID-Filter die komplette sichtbare Auswahl und
 *      merkt sich stattdessen die bereits gemeldeten IDs (`seen_ids_<Familie>`
 *      in denselben SharedPreferences).
 * Frisch aufgenommene Fotos sieht die App bei Teil-Zugriff systembedingt NICHT,
 * bis der Nutzer sie zusätzlich freigibt — das ist Androids Regel, nicht unsere.
 * Jede Familie hat ihre eigene Zugriffs-Stufe: wer nur Bilder erlaubt, bekommt
 * die Bilder-Sicherung (früher fiel mit Videos auch alles andere aus).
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

    /**
     * Reicht das erteilte Recht für IRGENDEINE Familie? ODER-verknüpft, nicht mehr
     * UND: wer nur Bilder erlaubt (oder nur den Teil-Zugriff), soll wenigstens die
     * Bilder gesichert bekommen statt gar nichts.
     */
    fun hasPermissions(): Boolean =
        accessFor(IMAGE_FAMILY) != Access.NONE || accessFor(VIDEO_FAMILY) != Access.NONE

    /**
     * Voller Galerie-Zugriff für BEIDE Familien? Nur dann lohnt es sich, den
     * Berechtigungs-Dialog gar nicht erst zu zeigen — bei Teil-Zugriff (oder nur
     * einer Familie) muss der Dialog erneut aufgehen, damit der Nutzer die Auswahl
     * erweitern kann (Androids Muster für „mehr Fotos freigeben").
     */
    fun hasFullPermissions(): Boolean =
        accessFor(IMAGE_FAMILY) == Access.FULL && accessFor(VIDEO_FAMILY) == Access.FULL

    /** Aktuelle Zugriffs-Stufe fürs Frontend/Log: "none" | "partial" | "full". */
    fun accessModeName(): String {
        val image = accessFor(IMAGE_FAMILY)
        val video = accessFor(VIDEO_FAMILY)
        return when {
            image == Access.NONE && video == Access.NONE -> "none"
            image == Access.PARTIAL || video == Access.PARTIAL -> "partial"
            else -> "full"
        }
    }

    /**
     * Beobachter starten. Erster Enable-Aufruf setzt die Baseline (höchste ID pro
     * Familie), die Galerie wird also NICHT rückwirkend hochgeladen; wer auch den
     * Bestand will, ruft mit includeExisting=true. Wirft, wenn KEINE Familie
     * lesbar ist.
     *
     * Idempotent: nochmaliges Aufrufen registriert nur fehlende Beobachter nach
     * (z.B. nachdem der Nutzer die Videos nachträglich erlaubt hat) und sieht
     * einmal nach.
     */
    fun enable(includeExisting: Boolean) {
        val imageAccess = accessFor(IMAGE_FAMILY)
        val videoAccess = accessFor(VIDEO_FAMILY)
        if (imageAccess == Access.NONE && videoAccess == Access.NONE) {
            throw IllegalStateException("no_media_permission")
        }
        prepareFamily(IMAGE_FAMILY, imageAccess, includeExisting)
        prepareFamily(VIDEO_FAMILY, videoAccess, includeExisting)
        startObservers(imageAccess, videoAccess)
        // Direkt einmal nachsehen — falls zwischen Enable und Observer-Registrierung
        // etwas reingekommen ist.
        if (imageAccess != Access.NONE) scanFamily(IMAGE_FAMILY)
        if (videoAccess != Access.NONE) scanFamily(VIDEO_FAMILY)
    }

    fun disable() {
        stopObservers()
    }

    /**
     * Den laufenden Beobachter an die aktuelle Zugriffs-Stufe ziehen und sofort
     * nachsehen. Zwei Anlässe: das Ergebnis des Berechtigungs-Dialogs und die
     * Rückkehr in die App. Wichtig beim Teil-Zugriff — erweitert der Nutzer seine
     * Foto-Freigabe (im Dialog oder in den Android-Einstellungen), meldet der
     * MediaStore das nicht als Inhalts-Änderung; ohne diesen Anstoß bliebe die
     * frische Auswahl liegen. No-Op, wenn gerade nicht beobachtet wird.
     */
    fun refreshAccess() {
        if (!isRunning()) return
        if (!hasPermissions()) { disable(); return }
        try {
            enable(false)
        } catch (t: Throwable) {
            Log.w(TAG, "refreshAccess failed", t)
        }
    }

    /**
     * Baseline pro Familie setzen — NUR bei vollem Zugriff. Beim Teil-Zugriff ist
     * eine ID-Baseline sinnlos (die Auswahl besteht aus bestehenden, also älteren
     * IDs); dort führt der Topf der schon gemeldeten IDs Buch (saveSeenIds).
     * Wichtig ist auch das Auslassen bei Access.NONE: sonst schriebe ein
     * fehlgeschlagenes currentMaxId eine 0 als Baseline und die ganze Galerie
     * liefe später rückwirkend hoch.
     */
    private fun prepareFamily(family: String, access: Access, includeExisting: Boolean) {
        if (access == Access.PARTIAL && includeExisting) {
            // „Auch den Bestand" heißt beim Teil-Zugriff: die freigegebene Auswahl
            // erneut komplett melden.
            prefs.edit().remove(seenKey(family)).remove(seenFloorKey(family)).apply()
            return
        }
        if (access != Access.FULL) return
        val prefKey = if (family == IMAGE_FAMILY) KEY_LAST_IMAGE_ID else KEY_LAST_VIDEO_ID
        if (prefs.contains(prefKey) && !includeExisting) return
        val uri = if (family == IMAGE_FAMILY) {
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        } else {
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI
        }
        val initial = if (includeExisting) 0L else currentMaxId(uri)
        prefs.edit().putLong(prefKey, initial).apply()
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

    /**
     * Einen Ausschnitt `[offset, offset+length)` eines MediaStore-Items lesen
     * (2916c): { base64, size } — `size` = Gesamtgröße. So holt das Web-Front
     * auch ein 10-GB-Video Stück für Stück, statt es als EIN Base64 über die
     * Brücke zu ziehen (das sprengte den Speicher). Wirft bei Fehler.
     */
    fun readRangeBase64(uriString: String, offset: Long, length: Long): Pair<String, Long> {
        if (uriString.isEmpty()) throw IllegalArgumentException("invalid_uri")
        val uri = Uri.parse(uriString)
        if (uri.authority != "media") throw IllegalArgumentException("uri_not_media")
        if (offset < 0 || length <= 0 || length > MAX_RANGE_BYTES) throw IllegalArgumentException("bad_range")
        val pfd = resolver.openFileDescriptor(uri, "r") ?: throw IllegalStateException("stream_null")
        return pfd.use { fd ->
            java.io.FileInputStream(fd.fileDescriptor).use { input ->
                val channel = input.channel
                val size = channel.size()
                if (offset >= size) return@use Pair("", size)
                val want = minOf(length, size - offset).toInt()
                val buf = java.nio.ByteBuffer.allocate(want)
                channel.position(offset)
                while (buf.hasRemaining()) {
                    if (channel.read(buf) <= 0) break
                }
                Pair(Base64.encodeToString(buf.array(), 0, buf.position(), Base64.NO_WRAP), size)
            }
        }
    }

    // ── ContentObserver-Kern ───────────────────────────────────────────────

    /**
     * Beobachter genau für die lesbaren Familien registrieren. Eine Familie ohne
     * Leserecht bekommt keinen Beobachter (jeder Tick liefe sonst in eine
     * SecurityException); verliert sie es nachträglich, wird er wieder abgemeldet.
     */
    private fun startObservers(imageAccess: Access, videoAccess: Access) {
        if (imageAccess == Access.NONE) {
            imageObserver?.let { resolver.unregisterContentObserver(it) }
            imageObserver = null
        } else if (imageObserver == null) {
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
        if (videoAccess == Access.NONE) {
            videoObserver?.let { resolver.unregisterContentObserver(it) }
            videoObserver = null
        } else if (videoObserver == null) {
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
        val access = accessFor(family)
        if (access == Access.NONE) return
        val partial = access == Access.PARTIAL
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
        // Voller Zugriff: nur was seit der Baseline dazugekommen ist. Teil-Zugriff:
        // OHNE ID-Filter — die freigegebene Auswahl besteht aus bestehenden
        // Aufnahmen, deren IDs UNTER jeder Baseline liegen; ein "_ID > ?" fände sie
        // nie. Der MediaStore liefert dort ohnehin nur die freigegebenen Elemente,
        // die Abfrage ist also klein.
        val selection = if (partial) null else "${MediaStore.MediaColumns._ID} > ?"
        val args = if (partial) null else arrayOf(lastSeen.toString())
        val sort = "${MediaStore.MediaColumns._ID} ASC"
        // Teil-Zugriff: schon gemeldete IDs + Untergrenze aus einem früheren
        // Überlauf (siehe saveSeenIds) treten an die Stelle der Baseline.
        val seen = if (partial) loadSeenIds(family) else emptySet()
        val seenFloor = if (partial) prefs.getLong(seenFloorKey(family), 0L) else 0L
        val visible = if (partial) ArrayList<Long>() else null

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
                    if (partial) {
                        visible!!.add(id)
                        if (id <= seenFloor || seen.contains(id)) continue
                    }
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
                // Buch führen VOR dem Melden: bricht der Emit-Weg weg, wäre eine
                // erneute Meldung derselben Elemente eine Dopplung in der Wolke.
                // (Gleiche Regel wie beim vollen Zugriff — der Wiederholungs-Versuch
                // sitzt im Frontend, nicht hier.)
                if (partial) saveSeenIds(family, visible!!)
                if (items.length() > 0) {
                    val payload = JSObject().apply {
                        put("family", family)
                        put("items", items)
                    }
                    emit(payload)
                    if (!partial) prefs.edit().putLong(prefKey, maxId).apply()
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "scanFamily($family) failed", t)
        }
    }

    // ── Teil-Zugriff: Buch über die schon gemeldeten IDs ──────────────────────
    //
    // Beim Teil-Zugriff ist die sichtbare Menge GENAU die Freigabe des Nutzers.
    // Darum wird der Topf bei jedem Scan durch die aktuelle Sicht ERSETZT statt
    // vereinigt: er bleibt so von selbst genau so groß wie die Freigabe und wächst
    // nicht unbegrenzt. Preis: nimmt der Nutzer ein Foto aus der Freigabe und legt
    // es später wieder rein, wird es erneut gesichert (bewusste Wiederfreigabe).

    private fun loadSeenIds(family: String): Set<Long> {
        val raw = prefs.getString(seenKey(family), null) ?: return emptySet()
        if (raw.isEmpty()) return emptySet()
        val out = HashSet<Long>()
        for (part in raw.split(',')) {
            val v = part.toLongOrNull() ?: continue
            out.add(v)
        }
        return out
    }

    /**
     * Sichtbare IDs als neuen Stand ablegen. Leere Sicht ändert nichts — sonst
     * setzte ein Moment ohne Leserecht (oder eine leere Freigabe) den Topf zurück
     * und die ganze Freigabe liefe beim nächsten Scan erneut hoch.
     *
     * Überlauf: bei mehr als [MAX_SEEN_IDS] freigegebenen Elementen werden die
     * ältesten (kleinsten IDs) nicht mehr einzeln geführt, sondern durch eine
     * Untergrenze abgedeckt („alles bis hier gilt als erledigt"). Ohne diese
     * Untergrenze fielen dieselben Elemente bei jedem Scan aus dem Topf und würden
     * endlos neu gemeldet.
     */
    private fun saveSeenIds(family: String, visibleIds: List<Long>) {
        if (visibleIds.isEmpty()) return
        val sorted = visibleIds.sorted()
        val overflow = sorted.size - MAX_SEEN_IDS
        val kept = if (overflow > 0) sorted.subList(overflow, sorted.size) else sorted
        val floor = if (overflow > 0) sorted[overflow - 1] else 0L
        if (overflow > 0) {
            Log.i(TAG, "scanFamily($family): Freigabe größer als $MAX_SEEN_IDS — " +
                "$overflow älteste Elemente laufen über die Untergrenze $floor")
        }
        val encoded = kept.joinToString(",")
        // Nur schreiben, wenn sich wirklich etwas geändert hat: bei einer Foto-Serie
        // feuert der Beobachter im Sekundentakt, jeder Schreib-Vorgang wäre sonst
        // ein komplettes Neu-Schreiben der Prefs-Datei.
        if (prefs.getString(seenKey(family), null) == encoded &&
            prefs.getLong(seenFloorKey(family), 0L) == floor
        ) return
        prefs.edit()
            .putString(seenKey(family), encoded)
            .putLong(seenFloorKey(family), floor)
            .apply()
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

    // ── Zugriffs-Stufe ────────────────────────────────────────────────────────

    /**
     * Was der MediaStore dieser App für eine Familie zeigt.
     *
     * FULL    — die ganze Galerie (READ_MEDIA_IMAGES/VIDEO ab Android 13,
     *           READ_EXTERNAL_STORAGE darunter). Neue Aufnahmen tauchen von
     *           selbst auf.
     * PARTIAL — nur die vom Nutzer freigegebenen Elemente
     *           (READ_MEDIA_VISUAL_USER_SELECTED, ab Android 14). Die Freigabe
     *           gilt für Bilder UND Videos gemeinsam.
     * NONE    — nichts.
     */
    private enum class Access { NONE, PARTIAL, FULL }

    /**
     * Reihenfolge wie in Androids eigener Anleitung: ERST auf vollen Zugriff
     * prüfen, dann auf Teil-Zugriff. Sonst ordnete ein Gerät, das beides erteilt
     * hat, sich fälschlich als Teil-Zugriff ein und der Scan verlöre den
     * ID-Filter.
     */
    private fun accessFor(family: String): Access {
        val full = if (family == IMAGE_FAMILY) hasFullImageAccess() else hasFullVideoAccess()
        if (full) return Access.FULL
        if (hasPartialVisualAccess()) return Access.PARTIAL
        return Access.NONE
    }

    private fun granted(permission: String): Boolean =
        ctx.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    private fun hasFullImageAccess(): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            granted(android.Manifest.permission.READ_MEDIA_IMAGES)
        } else {
            granted(android.Manifest.permission.READ_EXTERNAL_STORAGE)
        }

    private fun hasFullVideoAccess(): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            granted(android.Manifest.permission.READ_MEDIA_VIDEO)
        } else {
            granted(android.Manifest.permission.READ_EXTERNAL_STORAGE)
        }

    /** „Ausgewählte Fotos zulassen" — gibt es erst ab Android 14 (API 34). */
    private fun hasPartialVisualAccess(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
            granted(android.Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)

    private data class Quadruple<A, B, C, D>(val a: A, val b: B, val c: C, val d: D)

    companion object {
        private const val TAG = "AregoPhotoBackup"
        /** Größter Ausschnitt je readRangeBase64-Aufruf (Base64 darüber = ×4/3). */
        private const val MAX_RANGE_BYTES = 16L * 1024 * 1024
        private const val PREFS = "aregoland_photo_backup"
        private const val KEY_LAST_IMAGE_ID = "last_image_id"
        private const val KEY_LAST_VIDEO_ID = "last_video_id"
        private const val IMAGE_FAMILY = "image"
        private const val VIDEO_FAMILY = "video"

        /**
         * Obergrenze für den Teil-Zugriff-Topf (schon gemeldete IDs). ~2000 IDs
         * sind rund 16 KB in den SharedPreferences — genug für jede realistische
         * Foto-Freigabe, und darüber greift die Untergrenze (saveSeenIds).
         */
        private const val MAX_SEEN_IDS = 2000

        private fun seenKey(family: String) = "seen_ids_$family"
        private fun seenFloorKey(family: String) = "seen_floor_$family"
    }
}
