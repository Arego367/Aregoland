package eu.aregoland.app.cloud

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.io.File
import java.io.IOException
import java.io.OutputStream

/** Where the pressed file of the Wolke stands. */
sealed interface CloudPress {
    val file: String

    data class Working(override val file: String) : CloudPress

    /** Lies sealed at [at] on this device, is known to open and waits for its place. */
    data class Ready(override val file: String, val at: File, val house: Boolean, val name: String, val mime: String) : CloudPress

    data class Link(override val file: String, val url: String) : CloudPress

    data class Failed(override val file: String, val why: Why) : CloudPress

    enum class Why { NO_PLACE, NO_PLACE_HOUSE, BAD_LINK, PC_OFF, PC_FAILED }
}

/**
 * Fetching and opening a file of the own Wolke (card 10 10.2, 10.37; cover
 * 7282c) — the press on a file. [CloudFetch] brings its sealed bytes into a
 * file of the app's own folder. Opened bytes are written to one place only,
 * the one the person chose; the sealed file goes once that is done, the choice
 * was cancelled or the app starts anew.
 *
 * One file at a time. What runs outlives the page, a turned phone included.
 */
class CloudFiles(
    context: Context,
    private val fetch: CloudFetch,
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
            clear()
            state = fetch.file(file, dir, check = true)
        }
    }

    /**
     * Opens the file into the place the person chose; null = none chosen.
     * [file] is the one the place was asked for: when the app ended meanwhile
     * nothing of it waits here any more, and it is fetched once more.
     */
    fun place(to: Uri?, file: String?) {
        if (to == null) return drop()
        val waiting = state as? CloudPress.Ready
        val of = waiting?.file ?: file ?: return
        if (state is CloudPress.Working) return
        state = CloudPress.Working(of)
        scope.launch {
            val ready = waiting ?: fetch.file(of, dir, check = true)
            var begun = false
            val done = runCatching {
                if (ready !is CloudPress.Ready) throw IOException("nothing to write")
                fetch.reader(ready.at, ready.house).use { from ->
                    stream(to).use { out ->
                        begun = true
                        for (i in 0uL until from.pieces()) out.write(from.piece(i))
                    }
                }
            }
            (ready as? CloudPress.Ready)?.at?.delete()
            // An empty or half file is none. What the person wrote there before stays.
            if (done.isFailure && (begun || empty(to))) runCatching { DocumentsContract.deleteDocument(app.contentResolver, to) }
            state = when {
                done.isSuccess -> null
                ready is CloudPress.Failed -> ready
                else -> CloudPress.Failed(of, CloudPress.Why.NO_PLACE).also { Log.w(TAG, "a file was not written: ${done.exceptionOrNull()?.javaClass?.simpleName}") }
            }
        }
    }

    /** Over an older file nothing of it may stay behind the new bytes; not every place knows that mode. */
    private fun stream(to: Uri): OutputStream =
        runCatching { app.contentResolver.openOutputStream(to, "wt") }.getOrNull() ?: app.contentResolver.openOutputStream(to) ?: throw IOException("no stream")

    private fun empty(at: Uri): Boolean =
        runCatching { app.contentResolver.openInputStream(at)?.use { it.read() < 0 } }.getOrNull() == true

    /** What was said or opened is done with. */
    fun drop() {
        (state as? CloudPress.Ready)?.at?.delete()
        if (state !is CloudPress.Working) state = null
    }

    private fun clear() {
        dir.listFiles()?.forEach { it.delete() }
    }

    private companion object {
        const val TAG = "CloudFiles"
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        var state by mutableStateOf<CloudPress?>(null)
    }
}
