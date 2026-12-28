package eu.aregoland.plugin.nativebridge

import android.app.DownloadManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import java.util.UUID

/**
 * 7169: a file the page saves (a recorded call, a file from the cloud, a data
 * export) into the phone's own download folder.
 *
 * Android's WebView drops every save of a page without a word unless the app
 * takes it, and its listener is told neither the file's name nor its bytes. So
 * the page hands both over in pieces (src/app/lib/native/saves.ts):
 *
 *   begin  — a new file under this name; the answer names the save
 *   chunk  — the next piece (base64)
 *   done   — the file is whole; the answer is its folder's name
 *   drop   — the file goes again
 *
 * Until `done` the file is „pending": no other app sees half a file. The page
 * never names or learns a path; it can only add a file, never read, replace or
 * remove one it did not just begin.
 *
 * No Tauri types here: the Tauri plugin and the Kotlin shell (native/android)
 * both answer through this one class.
 */
class PhoneSaves(private val ctx: Context) {

    private class Save(val out: OutputStream, val uri: Uri?, val file: File?)

    private val open = HashMap<String, Save>()

    @Synchronized
    fun begin(name: String, mime: String): String {
        val clean = cleanName(name)
        val save = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) beginInStore(clean, mime) else beginInFolder(clean)
        val id = UUID.randomUUID().toString()
        open[id] = save
        return id
    }

    @Synchronized
    fun chunk(id: String, dataB64: String) {
        val save = open[id] ?: throw IllegalStateException("no_such_save")
        try {
            save.out.write(Base64.decode(dataB64, Base64.DEFAULT))
        } catch (t: Throwable) {
            drop(id)
            throw t
        }
    }

    @Synchronized
    fun done(id: String): String {
        val save = open[id] ?: throw IllegalStateException("no_such_save")
        try {
            save.out.close()
            if (save.uri != null) {
                val whole = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
                check(ctx.contentResolver.update(save.uri, whole, null, null) == 1) { "save_gone" }
            } else if (save.file != null) {
                MediaScannerConnection.scanFile(ctx, arrayOf(save.file.path), null, null)
            }
        } catch (t: Throwable) {
            drop(id)
            throw t
        }
        open.remove(id)
        return FOLDER_NAME
    }

    @Synchronized
    fun drop(id: String) {
        val save = open.remove(id) ?: return
        try { save.out.close() } catch (_: Throwable) {}
        try {
            if (save.uri != null) ctx.contentResolver.delete(save.uri, null, null) else save.file?.delete()
        } catch (_: Throwable) {}
    }

    /** A new page knows nothing of the old one's saves. */
    @Synchronized
    fun dropAll() = open.keys.toList().forEach { drop(it) }

    private fun beginInStore(name: String, mime: String): Save {
        val resolver = ctx.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            if (mime.isNotEmpty()) put(MediaStore.MediaColumns.MIME_TYPE, mime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        // A name already taken gets a number from the system.
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IllegalStateException("no_place")
        try {
            return Save(resolver.openOutputStream(uri, "w") ?: throw IllegalStateException("no_place"), uri, null)
        } catch (t: Throwable) {
            resolver.delete(uri, null, null)
            throw t
        }
    }

    /** Before Android 10 the folder is written directly, with WRITE_EXTERNAL_STORAGE. */
    @Suppress("DEPRECATION")
    private fun beginInFolder(name: String): Save {
        val folder = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        folder.mkdirs()
        val dot = name.lastIndexOf('.').takeIf { it > 0 } ?: name.length
        var file = File(folder, name)
        var n = 1
        while (!file.createNewFile()) file = File(folder, "${name.substring(0, dot)} (${n++})${name.substring(dot)}")
        return Save(FileOutputStream(file), null, file)
    }

    companion object {
        /** What the list [folderIntent] opens is called; on disk the folder is `Download`. */
        private const val FOLDER_NAME = "Downloads"

        /** The phone's own list of downloads. */
        fun folderIntent(): Intent = Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        /** Only Android before 10 asks for a permission to save. */
        fun needsPermission(): Boolean = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q

        /** One file name, never a path. */
        private fun cleanName(name: String): String =
            name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").trim().trimStart('.').takeLast(120).ifEmpty { "Aregoland" }
    }
}
