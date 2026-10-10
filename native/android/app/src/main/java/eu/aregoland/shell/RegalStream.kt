package eu.aregoland.shell

import android.util.Base64
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import eu.aregoland.shell.core.CommandError
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

/**
 * The `regal` scheme (0.91 „The `regal` scheme") — a port of
 * desktop/src-tauri/src/regal_stream.rs, the same answers.
 *
 * The media player asks `http://regal.localhost/<token>` with a `Range` header.
 * The shell does not answer it itself: it hands the question to the page as the
 * event `regal-ask` `{id, token, range}`, waits up to 20 s for `regal_answer`,
 * and returns that. The shell knows no key and no plaintext — the page decrypts,
 * and the plaintext ends there (**S16**). Without this the page falls back to
 * one whole blob, which dies silently between about 1.7 GB and 2 GiB.
 *
 * [intercept] runs on a WebView loader thread and blocks it while it waits —
 * that thread exists to wait for a response.
 */
class RegalStream(private val events: ShellEvents) {

    private class Pending {
        val done = CountDownLatch(1)
        @Volatile var response: WebResourceResponse? = null
    }

    private val pending = ConcurrentHashMap<Long, Pending>()
    private val nextId = AtomicLong(1)

    fun intercept(request: WebResourceRequest): WebResourceResponse {
        // The page fetches the text with `Range`, so the WebView asks first (CORS).
        if (request.method.equals("OPTIONS", ignoreCase = true)) {
            return respond(
                204,
                null,
                mapOf(
                    "Access-Control-Allow-Origin" to "*",
                    "Access-Control-Allow-Methods" to "GET, HEAD, OPTIONS",
                    "Access-Control-Allow-Headers" to "range",
                    "Cache-Control" to "no-store",
                ),
                ByteArray(0),
            )
        }
        // The token is the path and nothing else — no house, no entry, no file name.
        val token = (request.url.path ?: "").trim('/')
        if (token.isEmpty() || !token.all { it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' }) return plain(404)
        if (!events.hasListener(ASK_EVENT)) return plain(503)

        val id = nextId.getAndIncrement()
        val entry = Pending()
        pending[id] = entry
        val range = request.requestHeaders.entries.firstOrNull { it.key.equals("Range", ignoreCase = true) }?.value
        events.emit(ASK_EVENT, JSONObject().put("id", id).put("token", token).put("range", range ?: JSONObject.NULL))
        val answered = entry.done.await(ANSWER_TIMEOUT_S, TimeUnit.SECONDS)
        pending.remove(id)
        return if (answered) entry.response ?: plain(500) else plain(503)
    }

    /**
     * `regal_answer` — the page's bytes for one open question. An answer to an expired id is harmless.
     * Whatever the answer lacks, the loader thread is released at once: a missing field
     * rejects the page's call and answers the loader 500, instead of leaving it to wait
     * out [ANSWER_TIMEOUT_S] (audit P2-4).
     */
    fun answer(call: Call) {
        val id = call.long("id")
        val entry = pending[id] ?: return
        try {
            entry.response = response(call)
        } catch (t: Throwable) {
            entry.response = plain(500)
            throw t
        } finally {
            entry.done.countDown()
        }
    }

    private fun response(call: Call): WebResourceResponse {
        val status = call.int("status")
        if (!call.bool("ok")) return plain(if (status in 100..599 && status !in 300..399) status else 404)
        val bytes = try {
            Base64.decode(call.str("dataB64"), Base64.DEFAULT)
        } catch (e: IllegalArgumentException) {
            throw CommandError("bad_base64: ${e.message}")
        }
        val code = if (status in 200..299) status else 200
        val headers = mutableMapOf(
            "Accept-Ranges" to "bytes",
            // The content belongs to the account and lives only while the page is
            // open — it has no business in any cache (S16).
            "Cache-Control" to "no-store",
            "Access-Control-Allow-Origin" to "*",
            "Access-Control-Expose-Headers" to "content-range, content-length",
        )
        if (code == 206) {
            headers["Content-Range"] = "bytes ${call.long("rangeStart")}-${call.long("rangeEnd")}/${call.long("sizeBytes")}"
        }
        val mime = call.optStr("mimeType").orEmpty().ifEmpty { "application/octet-stream" }
        return respond(code, mime, headers, bytes)
    }

    private fun plain(status: Int): WebResourceResponse =
        respond(status, null, mapOf("Cache-Control" to "no-store", "Access-Control-Allow-Origin" to "*"), ByteArray(0))

    private fun respond(status: Int, mime: String?, headers: Map<String, String>, body: ByteArray): WebResourceResponse =
        WebResourceResponse(mime ?: "text/plain", null, status, REASONS[status] ?: "Status", headers, ByteArrayInputStream(body))

    companion object {
        const val HOST = "regal.localhost"
        private const val ASK_EVENT = "regal-ask"
        private const val ANSWER_TIMEOUT_S = 20L
        private val REASONS = mapOf(
            200 to "OK", 204 to "No Content", 206 to "Partial Content", 404 to "Not Found",
            416 to "Range Not Satisfiable", 500 to "Internal Server Error", 503 to "Service Unavailable",
        )
    }
}
