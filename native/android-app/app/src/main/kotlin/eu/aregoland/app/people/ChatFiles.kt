package eu.aregoland.app.people

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import eu.aregoland.app.R
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.live.LineMedia
import eu.aregoland.core.AppCore
import org.json.JSONObject
import java.io.InputStream
import java.util.concurrent.Executors

/**
 * Files on their way into a 1:1 chat (card 4 4.42, 7428) — the web's
 * `sendPickedFiles`, the one door for the chat's own pickers, the Wolke and a
 * share from another app ([send]).
 *
 * Each file becomes a message of its own, in the order handed over. Its bytes
 * go window by window into the core's media store, sealed; there the core
 * takes out what the camera wrote into it — place, time, device (3405,
 * `mediaClean`). No copy in the clear is written and no size is refused
 * (879). Only then is there a message ([ChatView.sendFile]).
 *
 * It runs on a thread of the app's own: leaving the chat ends nothing.
 */
class ChatFiles(
    private val core: AppCore,
    private val chat: ChatView,
    /** Tells the person that a file could not be read (`spaces.fileReadFailed`); called off the main thread. */
    private val unread: () -> Unit,
) {
    /** One file to send: its name, the type its source names (may be empty), and its bytes. */
    class Source(val name: String, val mime: String, val open: () -> InputStream?)

    /** A file as the message names it. */
    data class Stored(val mediaId: String, val name: String, val mime: String)

    /** Sends [files] to the contact [id] (named [name] for a new chat row), one message each. Returns at once. */
    fun send(id: String, name: String, files: List<Source>) {
        for (f in files) worker.execute {
            val stored = runCatching { store(f) }.onFailure { Log.w(TAG, "picked file not stored: ${it::class.simpleName}") }.getOrNull()
            if (stored == null) return@execute unread()
            val sent = runCatching { chat.sendFile(id, name, stored, nextMoment()) }.onFailure { Log.w(TAG, "file not sent: ${it::class.simpleName}") }.getOrDefault(false)
            // No message names it: its bytes do not stay.
            if (!sent) runCatching { core.mediaDrop(stored.mediaId) }
        }
    }

    /** [send] for what a picker of Android handed over. */
    fun sendPicked(context: Context, id: String, name: String, uris: List<Uri>) {
        if (uris.isEmpty()) return
        val app = context.applicationContext
        worker.execute { send(id, name, of(app, uris)) }
    }

    /** [send] for a photo the chat's camera just took; named as the web names it. */
    fun sendPhoto(id: String, name: String, jpeg: ByteArray) =
        send(id, name, listOf(Source("foto_${System.currentTimeMillis()}.jpg", "image/jpeg") { jpeg.inputStream() }))

    /** The bytes sealed and without what the camera wrote into them; null when they cannot be read or the file is broken. */
    private fun store(f: Source): Stored? {
        val media = LineMedia(core)
        // 2067: a picker that names no type — the core reads it off the name's ending.
        val mime = core.ask(CARD_APP, "pickedfile", JSONObject().put("q", "mime").put("a", JSONObject().put("type", f.mime).put("name", f.name).toString())) as? String ?: f.mime
        val type = if (mime.startsWith("image/")) "image" else "file"
        val kind = core.ask(CARD_APP, "chatmediaform", JSONObject().put("q", "kindOf").put("a", JSONObject().put("type", type).put("mime", mime).toString())) as? String ?: "file"
        val raw = media.newId()
        val meta = JSONObject().put("kind", kind).put("mime", mime).put("origin", "direct")
        val whole = try {
            f.open()?.use { media.put(raw, it, meta) } == true
        } catch (e: Exception) {
            Log.w(TAG, "picked file not read: ${e::class.simpleName}")
            false
        }
        val kept = if (whole) runCatching { core.mediaClean(raw, media.newId()) }.getOrNull() else null
        if (kept == null) {
            runCatching { core.mediaDrop(raw) }
            return null
        }
        return Stored(kept, f.name, mime)
    }

    companion object {
        private const val TAG = "ChatFiles"
        private val worker = Executors.newSingleThreadExecutor { Thread(it, "aregoland-chat-files").apply { isDaemon = true } }

        /** The moment of the last file: the message's id is its send time, so two never share one. */
        private var lastAt = 0L

        private fun nextMoment(): Long {
            lastAt = maxOf(System.currentTimeMillis(), lastAt + 1)
            return lastAt
        }

        /** What a picker of Android handed over. Names and types are read off the main thread. */
        fun of(context: Context, uris: List<Uri>): List<Source> {
            val files = context.contentResolver
            return uris.map { uri ->
                val name = runCatching {
                    files.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
                }.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/')
                val mime = runCatching { files.getType(uri) }.getOrNull().orEmpty()
                Source(name?.let(::clean)?.ifEmpty { null } ?: context.getString(R.string.cloud__sendToChat__unnamedFile), mime) { files.openInputStream(uri) }
            }
        }

        /** A name another app gave, safe to show and to send (the web app's `SharedNames.clean`): no path, no control characters, no leading dots. */
        private fun clean(raw: String): String {
            val name = raw.substringAfterLast('/').substringAfterLast('\\').filter { it >= ' ' && it != '\u007f' }.trim().trimStart('.').trim()
            if (name.length <= MAX_NAME) return name
            val dot = name.lastIndexOf('.')
            val ending = if (dot > 0 && name.length - dot <= 16) name.substring(dot) else ""
            return name.take(MAX_NAME - ending.length).trimEnd() + ending
        }

        private const val MAX_NAME = 200
    }
}
