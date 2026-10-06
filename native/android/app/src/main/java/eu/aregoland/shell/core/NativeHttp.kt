package eu.aregoland.shell.core

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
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
        var current = try {
            URL(url)
        } catch (e: Exception) {
            throw CommandError("bad_url: ${e.message}")
        }
        var currentMethod = method.uppercase()
        var currentBody = body
        var currentHeaders = headers
        // 2941cm: redirects by hand, so every hop passes the same target check
        // (HttpURLConnection would follow them on its own, unchecked).
        for (hop in 0..MAX_REDIRECTS) {
            checkTarget(current)
            val result = once(currentMethod, current, currentHeaders, currentBody)
            val location = result.location
            if (location == null || result.status !in REDIRECT_CODES) return result.response
            if (hop == MAX_REDIRECTS) throw CommandError("request_failed: too_many_redirects")
            val next = try {
                URL(current, location)
            } catch (e: Exception) {
                throw CommandError("request_failed: bad redirect: ${e.message}")
            }
            // 2941co: credentials never follow a redirect to another origin.
            currentHeaders = headersForHop(current, next, currentHeaders)
            current = next
            // 307/308 keep method and body; the others become a GET without body
            // (HEAD stays HEAD) — the same rule reqwest follows.
            if (result.status != 307 && result.status != 308 && currentMethod != "HEAD") {
                currentMethod = "GET"
                currentBody = null
            }
        }
        throw CommandError("request_failed: too_many_redirects")
    }

    private class Hop(val status: Int, val location: String?, val response: Response)

    private fun once(method: String, url: URL, headers: Map<String, String>, body: ByteArray?): Hop {
        val conn = try {
            url.openConnection() as HttpURLConnection
        } catch (e: Exception) {
            throw CommandError("request_failed: ${e.message}")
        }
        try {
            conn.instanceFollowRedirects = false
            conn.requestMethod = method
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
            val location = if (status in REDIRECT_CODES) conn.getHeaderField("Location") else null
            if (location != null) return Hop(status, location, Response(status, responseHeaders, ByteArray(0)))
            // 2941cm: a stated length above the cap ends it before the first byte.
            if (responseTooLarge(0L, conn.contentLengthLong.coerceAtLeast(0L))) {
                throw CommandError("response_too_large: ${conn.contentLengthLong} bytes")
            }
            val stream: InputStream? = if (status >= 400) conn.errorStream else conn.inputStream
            val bytes = stream?.use { readAll(it) } ?: ByteArray(0)
            return Hop(status, null, Response(status, responseHeaders, bytes))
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
        var total = 0L
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            if (responseTooLarge(total, n.toLong())) throw CommandError("response_too_large")
            total += n
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    companion object {
        private const val CONNECT_TIMEOUT_MS = 30_000
        // A backup upload of a large package can take minutes; a dead peer must
        // not hold a worker thread forever.
        private const val READ_TIMEOUT_MS = 300_000
        private const val MAX_REDIRECTS = 10
        private val REDIRECT_CODES = setOf(301, 302, 303, 307, 308)

        /**
         * 2941cm: largest answer handed to the page — the same 256 MiB as the
         * desktop door (lib.rs `HTTP_RESPONSE_MAX_BYTES`). Large files travel in
         * chunks of at most 64 MiB.
         */
        const val RESPONSE_MAX_BYTES: Long = 256L * 1024 * 1024

        private val SENSITIVE_HEADERS = setOf("authorization", "cookie", "proxy-authorization")

        private fun effectivePort(url: URL): Int = if (url.port >= 0) url.port else url.defaultPort

        /**
         * 2941co: the headers for the next redirect hop. A step down from https
         * to http is refused outright — the storage account's Basic credentials
         * (WebDAV) or a bearer would go over the wire in clear text. A hop to
         * another origin (protocol, host or port) loses Authorization, Cookie
         * and Proxy-Authorization for itself and every later hop, as reqwest
         * does in the desktop door (remove_sensitive_headers). The same origin
         * keeps them. Pure, so it can be tested like `checkTarget`.
         */
        fun headersForHop(from: URL, to: URL, headers: Map<String, String>): Map<String, String> {
            if (from.protocol == "https" && to.protocol != "https") {
                throw CommandError("request_failed: redirect from https to ${to.protocol} refused")
            }
            val sameOrigin = from.protocol == to.protocol &&
                from.host.equals(to.host, ignoreCase = true) &&
                effectivePort(from) == effectivePort(to)
            if (sameOrigin) return headers
            return headers.filterKeys { it.lowercase() !in SENSITIVE_HEADERS }
        }

        fun responseTooLarge(soFar: Long, next: Long): Boolean =
            next > RESPONSE_MAX_BYTES || soFar > RESPONSE_MAX_BYTES - next

        /**
         * 2941cm, as lib.rs `native_http_ip_refused` (2912y): this machine,
         * link-local (incl. cloud metadata 169.254.169.254, fe80::/10),
         * unspecified, broadcast, multicast. Private LAN ranges stay allowed — a
         * NAS with WebDAV or MinIO is a real storage host. IPv4-mapped IPv6
         * addresses arrive as Inet4Address from the JDK.
         */
        fun ipRefused(addr: InetAddress): Boolean =
            addr.isLoopbackAddress ||
                addr.isLinkLocalAddress ||
                addr.isAnyLocalAddress ||
                addr.isMulticastAddress ||
                (addr is Inet4Address && addr.address.all { it == 0xFF.toByte() })

        /**
         * Where the request may go: http(s) only, never `localhost`, and never a
         * host of which ANY resolved address is refused (a name with a public
         * and a local address is the rebinding trick). Limit: HttpURLConnection
         * resolves once more when it connects; a name that answers differently
         * between the two lookups is not caught here.
         */
        fun checkTarget(url: URL, resolve: (String) -> Array<InetAddress> = { InetAddress.getAllByName(it) }) {
            if (url.protocol != "https" && url.protocol != "http") throw CommandError("bad_url: scheme ${url.protocol}")
            val bare = url.host.lowercase().trim('[', ']').trimEnd('.')
            if (bare.isEmpty()) throw CommandError("target_not_allowed: no host")
            if (bare == "localhost" || bare.endsWith(".localhost")) throw CommandError("target_not_allowed: $bare")
            val addrs = try {
                resolve(bare)
            } catch (e: Exception) {
                throw CommandError("request_failed: ${e.javaClass.simpleName}: ${e.message}")
            }
            if (addrs.isEmpty()) throw CommandError("request_failed: no address for $bare")
            if (addrs.any { ipRefused(it) }) throw CommandError("target_not_allowed: $bare")
        }
    }
}
