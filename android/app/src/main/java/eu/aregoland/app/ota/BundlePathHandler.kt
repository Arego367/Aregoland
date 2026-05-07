package eu.aregoland.app.ota

import android.webkit.MimeTypeMap
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import java.io.File
import java.io.FileInputStream

/**
 * Liefert Files aus einem lokalen Bundle-Verzeichnis als WebResourceResponse.
 * Für nicht-vorhandene Pfade gibt der Handler `null` zurück — der WebView fällt
 * dann auf den regulären HTTPS-Request zurück (z.B. `/api/...` oder Pfade, die
 * nicht im Bundle liegen).
 *
 * Schutz gegen Path-Traversal über canonicalPath-Vergleich.
 */
class BundlePathHandler(private val rootDirSupplier: () -> File) : WebViewAssetLoader.PathHandler {

    override fun handle(path: String): WebResourceResponse? {
        val root = rootDirSupplier().canonicalFile
        if (!root.exists()) return null
        val sanitized = path.trimStart('/')
        val candidate = if (sanitized.isEmpty()) root else File(root, sanitized).canonicalFile
        if (candidate.path != root.path && !candidate.path.startsWith(root.path + File.separator)) {
            return null
        }
        val target = if (candidate.isDirectory) File(candidate, "index.html") else candidate
        if (!target.exists() || !target.isFile) return null
        return WebResourceResponse(
            mimeType(target.name),
            null,
            FileInputStream(target)
        )
    }

    private fun mimeType(filename: String): String {
        val ext = filename.substringAfterLast('.', "").lowercase()
        return when (ext) {
            "html", "htm" -> "text/html"
            "js", "mjs" -> "application/javascript"
            "css" -> "text/css"
            "json" -> "application/json"
            "wasm" -> "application/wasm"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "ico" -> "image/x-icon"
            "woff" -> "font/woff"
            "woff2" -> "font/woff2"
            "ttf" -> "font/ttf"
            "map" -> "application/json"
            "txt" -> "text/plain"
            "webmanifest" -> "application/manifest+json"
            else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
        }
    }
}
