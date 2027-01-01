package eu.aregoland.app.cloud

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import eu.aregoland.core.CloudFileReader
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

/** Where the pressed file of the Wolke stands. */
sealed interface CloudPress {
    val file: String

    data class Working(override val file: String) : CloudPress

    /** Lies sealed at [at] on this device, is known to open and waits for its place. */
    data class Ready(override val file: String, val at: File, val house: Boolean, val name: String, val mime: String) : CloudPress

    data class Link(override val file: String, val url: String) : CloudPress

    data class Failed(override val file: String, val why: Why) : CloudPress

    enum class Why { NO_PLACE, NO_PLACE_HOUSE, BAD_LINK }
}

/**
 * Fetching and opening a file of the own Wolke (card 10 10.2, 10.37; cover
 * 7282c) — the web's `loadCloudFileBlob` and the press on a file. Which place
 * has it, and the signed request, are the core's (`indexRules` `fetch`), so is
 * the opening ([AppCore.cloudFileReader]). The sealed bytes run from the storage
 * straight into a file of the app's own folder and never through a server of
 * ours. Opened bytes are written to one place only, the one the person chose;
 * the sealed file goes once that is done, the choice was cancelled or the app
 * starts anew.
 *
 * One file at a time. What runs outlives the page, a turned phone included.
 */
class CloudFiles(
    context: Context,
    private val core: AppCore,
    private val me: () -> String?,
    /** The private seal JWK's text that opens what is sealed to this device. */
    private val openingKey: () -> String?,
) {
    private val app = context.applicationContext
    private val dir = File(app.noBackupFilesDir, "cloud-open")

    val press: CloudPress? get() = state

    init {
        // What an app that ended in between left behind.
        if (state == null) clear()
    }

    fun open(file: String) {
        if (state is CloudPress.Working) return
        drop()
        state = CloudPress.Working(file)
        scope.launch {
            val done = runCatching { fetched(file) }.getOrElse {
                Log.w(TAG, "a file did not open: ${it.javaClass.simpleName} ${it.message?.take(120)}")
                CloudPress.Failed(file, CloudPress.Why.NO_PLACE)
            }
            state = done
        }
    }

    /** Opens the file into the place the person chose; null = none chosen. */
    fun place(to: Uri?) {
        val ready = state as? CloudPress.Ready ?: return
        if (to == null) return drop()
        state = CloudPress.Working(ready.file)
        scope.launch {
            val done = runCatching {
                reader(ready.at, ready.house).use { from ->
                    (app.contentResolver.openOutputStream(to) ?: throw IOException("no stream")).use { out ->
                        for (i in 0uL until from.pieces()) out.write(from.piece(i))
                    }
                }
            }
            ready.at.delete()
            // An empty or half file is none.
            if (done.isFailure) runCatching { DocumentsContract.deleteDocument(app.contentResolver, to) }
            state = if (done.isSuccess) null else CloudPress.Failed(ready.file, CloudPress.Why.NO_PLACE).also { Log.w(TAG, "a file was not written: ${done.exceptionOrNull()?.javaClass?.simpleName}") }
        }
    }

    /** What was said or opened is done with. */
    fun drop() {
        (state as? CloudPress.Ready)?.at?.delete()
        if (state !is CloudPress.Working) state = null
    }

    private fun fetched(file: String): CloudPress? {
        clear()
        var way = way(file)
        when (way.optString("way")) {
            "get" -> Unit
            "link" -> return CloudPress.Link(file, way.getString("url"))
            "badLink" -> return CloudPress.Failed(file, CloudPress.Why.BAD_LINK)
            // Deleted meanwhile: the list shows it in the same moment.
            "gone" -> return null
            else -> return CloudPress.Failed(file, if (way.optBoolean("house")) CloudPress.Why.NO_PLACE_HOUSE else CloudPress.Why.NO_PLACE)
        }
        dir.mkdirs()
        val sealed = File(dir, "${UUID.randomUUID()}.sealed")
        try {
            var tries = 0
            while (true) {
                try {
                    get(way, sealed)
                    break
                } catch (e: IOException) {
                    // A broken line goes on where it stopped; a refusal stays one.
                    if (e is Refused || ++tries >= TRIES) throw e
                    way = way(file).takeIf { it.optString("way") == "get" } ?: throw e
                }
            }
            val house = way.optBoolean("house")
            // Before a place is asked for: does it open, to its end?
            reader(sealed, house).use { it.check() }
            return CloudPress.Ready(file, sealed, house, way.optString("name"), way.optString("mime"))
        } catch (e: Throwable) {
            sealed.delete()
            if (!way.optBoolean("house")) throw e
            // A copy out of a house has no other way than this device's own access to its place.
            Log.w(TAG, "a house file did not open: ${e.javaClass.simpleName} ${e.message?.take(120)}")
            return CloudPress.Failed(file, CloudPress.Why.NO_PLACE_HOUSE)
        }
    }

    private fun clear() {
        dir.listFiles()?.forEach { it.delete() }
    }

    private fun reader(at: File, house: Boolean): CloudFileReader =
        if (house) core.cloudCopyReader(at.path, me() ?: throw IOException("no device id"), openingKey() ?: throw IOException("no opening key"))
        else core.cloudFileReader(at.path)

    private fun way(file: String): JSONObject = core.ask(CARD_CLOUD, "indexRules", JSONObject().put("q", "fetch").put("file", file)) as JSONObject

    private class Refused(status: Int) : IOException("the storage answered $status")

    /** One GET into [into], behind what already lies there. */
    private fun get(way: JSONObject, into: File) {
        val have = into.length()
        val http = URL(way.getString("url")).openConnection() as HttpURLConnection
        try {
            http.connectTimeout = 20_000
            http.readTimeout = 30_000
            http.useCaches = false
            // The request carries the account's proof: it goes to this storage and nowhere else.
            http.instanceFollowRedirects = false
            http.setRequestProperty("Accept-Encoding", "identity")
            val headers = way.getJSONObject("headers")
            headers.keys().forEach { http.setRequestProperty(it, headers.getString(it)) }
            if (have > 0) http.setRequestProperty("Range", "bytes=$have-")
            val status = http.responseCode
            // 416: everything lay here already.
            if (have > 0 && status == 416) return
            if (status != 200 && status != 206) throw Refused(status)
            val want = http.getHeaderField("Content-Length")?.toLongOrNull()
            var got = 0L
            http.inputStream.use { from ->
                FileOutputStream(into, status == 206 && have > 0).use { got = poured(from, it) }
            }
            if (want != null && got < want) throw IOException("the line broke off")
        } finally {
            http.disconnect()
        }
    }

    /** All of [from], no faster than the person's own limit for downloads (0 = none). */
    private fun poured(from: InputStream, to: OutputStream): Long {
        val most = (core.ask(CARD_CLOUD, "indexRules", JSONObject().put("q", "rate").put("member", "downloadRateLimitBps")) as? Number)?.toDouble() ?: 0.0
        val start = System.nanoTime()
        val piece = ByteArray(64 * 1024)
        var got = 0L
        while (true) {
            val n = from.read(piece)
            if (n < 0) return got
            to.write(piece, 0, n)
            got += n
            if (most > 0) {
                val early = (got / most * 1000).toLong() - (System.nanoTime() - start) / 1_000_000
                if (early > 0) Thread.sleep(early)
            }
        }
    }

    private companion object {
        const val TAG = "CloudFiles"
        const val TRIES = 3
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        var state by mutableStateOf<CloudPress?>(null)
    }
}
