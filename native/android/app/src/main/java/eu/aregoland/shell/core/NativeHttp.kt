package eu.aregoland.shell.core

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * `native_http_request` (contract 0.91, card 0.14): how the embedded page
 * reaches the backend at all — from the local origin every backend call is
 * cross-origin, and the page's fetch wrapper sends it through here instead. Also
 * the path of the S3 backup transfer.
 *
 * Through the PLATFORM stack (HttpURLConnection), not a client of its own: the
 * pin set in network_security_config.xml applies to it. In Tauri it does not —
 * reqwest brings its own root store (2178).
 *
 * Same answers as the Rust command: an HTTP error status resolves normally
 * with its body; only a transport failure is a refusal (`request_failed: …`).
 * Pure JVM, no Android import.
 */
class NativeHttp {

    class Response(val status: Int, val headers: Map<String, String>, val body: ByteArray)

    fun request(method: String, url: String, headers: Map<String, String>, body: ByteArray?): Response {
        val parsed = try {
            URL(url)
        } catch (e: Exception) {
            throw CommandError("bad_url: ${e.message}")
        }
        if (parsed.protocol != "https" && parsed.protocol != "http") throw CommandError("bad_url: scheme ${parsed.protocol}")

        val conn = try {
            parsed.openConnection() as HttpURLConnection
        } catch (e: Exception) {
            throw CommandError("request_failed: ${e.message}")
        }
        try {
            conn.requestMethod = method.uppercase()
            conn.connectTimeout = CONNECT_TIMEOUT_MS
            conn.readTimeout = READ_TIMEOUT_MS
            conn.useCaches = false
            for ((name, value) in headers) {
                // The length is the body's; setting it by hand conflicts with the
                // streaming mode below.
                if (name.equals("content-length", ignoreCase = true)) continue
                conn.setRequestProperty(name, value)
            }
            if (body != null && body.isNotEmpty()) {
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(body.size)
                conn.outputStream.use { it.write(body) }
            }

            val status = conn.responseCode
            val responseHeaders = HashMap<String, String>()
            for ((name, values) in conn.headerFields) {
                if (name == null || values.isNullOrEmpty()) continue
                responseHeaders[name.lowercase()] = values.joinToString(", ")
            }
            val stream: InputStream? = if (status >= 400) conn.errorStream else conn.inputStream
            val bytes = stream?.use { readAll(it) } ?: ByteArray(0)
            return Response(status, responseHeaders, bytes)
        } catch (e: CommandError) {
            throw e
        } catch (e: Exception) {
            throw CommandError("request_failed: ${e.javaClass.simpleName}: ${e.message}")
        } finally {
            conn.disconnect()
        }
    }

    private fun readAll(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(64 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    companion object {
        private const val CONNECT_TIMEOUT_MS = 30_000
        // A backup upload of a large package can take minutes; a dead peer must
        // not hold a worker thread forever.
        private const val READ_TIMEOUT_MS = 300_000
    }
}
