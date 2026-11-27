package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.net.Uri
import androidx.core.content.FileProvider
import java.io.File
import java.io.IOException

/**
 * 5364: the provider the camera app writes a capture input's photo or video
 * through. A subclass of its own so that its manifest entry (the plugin's
 * AndroidManifest.xml) never meets another FileProvider entry in the merge —
 * the Tauri app and the Kotlin shell both take it from here.
 */
class CaptureFileProvider : FileProvider()

/**
 * 5364: where a capture lies — one file under the app's cache (`capture/`,
 * res/xml/aregoland_capture_paths.xml), reached from outside only through the
 * Uri granted to the camera app. Nothing leaves the device here: the page
 * decides what it does with the File, through its own paths.
 */
object CaptureFiles {
    const val DIR = "capture"

    fun authority(context: Context): String = context.packageName + ".capture"

    /** A new empty file ending in [suffix] (`.jpg`, `.mp4`), or null when the cache cannot take it. */
    fun newFile(context: Context, suffix: String): File? = try {
        File.createTempFile("capture-", suffix, File(context.cacheDir, DIR).apply { mkdirs() })
    } catch (e: IOException) {
        null
    }

    fun uriFor(context: Context, file: File): Uri = FileProvider.getUriForFile(context, authority(context), file)

    /**
     * The page reads a picked File lazily (when it reads its bytes), so a file
     * cannot go at hand-back. It goes once no page can hold it any more: every
     * file at a fresh page, else only those older than [olderThanMs]. [keep]
     * is the file the camera is writing into right now.
     */
    fun sweep(context: Context, keep: File? = null, olderThanMs: Long = 0) {
        val now = System.currentTimeMillis()
        File(context.cacheDir, DIR).listFiles()?.forEach {
            if (it != keep && now - it.lastModified() >= olderThanMs) it.delete()
        }
    }
}
