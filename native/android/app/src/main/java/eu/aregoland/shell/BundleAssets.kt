package eu.aregoland.shell

import android.content.res.AssetManager
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.FileNotFoundException
import java.io.InputStream
import java.net.URLDecoder

/**
 * Serves the bundle built into the APK (the repo's dist/, see app/build.gradle.kts)
 * under the shell's origin — 0.91 „Serving the bundle".
 *
 * The origin is `http://tauri.localhost`, the one the Tauri shell serves under
 * on Android. Browser storage belongs to exactly that name; a switch-over build
 * that served the page under any other name would start on empty storage (0.91
 * „The origin"). It is fixed here, never derived at run time.
 *
 * Stage 1 has one source only, the built-in bundle. The over-the-air folder in
 * front of it comes with the over-the-air path in stage 2.
 */
class BundleAssets(private val assets: AssetManager, private val contentSecurityPolicy: String) {

    /** The answer for a request on the origin, or a 404. Never null: nothing on the origin goes to the network. */
    fun serve(rawPath: String?): WebResourceResponse {
        val path = normalize(rawPath) ?: return notFound()
        open(path)?.let { return respond(path, it) }
        // A route of the single-page app (no file extension) gets the page itself.
        if (!path.substringAfterLast('/').contains('.')) {
            open(INDEX)?.let { return respond(INDEX, it) }
        }
        return notFound()
    }

    /** Plain segments only; `..`, empty and NUL segments are not served (0.91 „Path safety"). */
    private fun normalize(rawPath: String?): String? {
        val decoded = try {
            URLDecoder.decode((rawPath ?: "/").replace("+", "%2B"), "UTF-8")
        } catch (e: IllegalArgumentException) {
            return null
        }
        val trimmed = decoded.trimStart('/')
        if (trimmed.isEmpty()) return INDEX
        val segments = trimmed.split('/')
        for (segment in segments) {
            if (segment.isEmpty() || segment == "." || segment == ".." || segment.contains('\u0000')) return null
        }
        return trimmed
    }

    private fun open(path: String): InputStream? = try {
        assets.open(path, AssetManager.ACCESS_STREAMING)
    } catch (e: FileNotFoundException) {
        null
    }

    private fun respond(path: String, stream: InputStream): WebResourceResponse {
        val mime = mimeType(path)
        val headers = HashMap<String, String>()
        if (mime == "text/html") {
            headers["Content-Security-Policy"] = contentSecurityPolicy
            // The page must never come from a cache: a new APK brings a new bundle.
            headers["Cache-Control"] = "no-store"
        }
        val encoding = if (mime.startsWith("text/") || mime == "application/javascript" || mime == "application/json") "utf-8" else null
        return WebResourceResponse(mime, encoding, 200, "OK", headers, stream)
    }

    private fun notFound(): WebResourceResponse =
        WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    private fun mimeType(path: String): String = when (path.substringAfterLast('.', "").lowercase()) {
        "html", "htm" -> "text/html"
        "js", "mjs" -> "application/javascript"
        "css" -> "text/css"
        "json", "map" -> "application/json"
        "webmanifest" -> "application/manifest+json"
        "wasm" -> "application/wasm"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "webp" -> "image/webp"
        "gif" -> "image/gif"
        "ico" -> "image/x-icon"
        "avif" -> "image/avif"
        "woff2" -> "font/woff2"
        "woff" -> "font/woff"
        "ttf" -> "font/ttf"
        "mp3" -> "audio/mpeg"
        "ogg" -> "audio/ogg"
        "wav" -> "audio/wav"
        "mp4" -> "video/mp4"
        "webm" -> "video/webm"
        "txt" -> "text/plain"
        "xml" -> "application/xml"
        "pdf" -> "application/pdf"
        else -> "application/octet-stream"
    }

    companion object {
        const val SCHEME = "http"
        const val HOST = "tauri.localhost"
        const val ORIGIN = "$SCHEME://$HOST"
        const val INDEX = "index.html"
        const val START_URL = "$ORIGIN/"
    }
}
