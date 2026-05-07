package eu.aregoland.app.ota

import android.util.Log
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Holt /version.json vom Endpoint, lädt das angegebene Bundle herunter und
 * extrahiert es in den BundleStore. Verifiziert den sha256-Hash gegen das
 * Manifest, bevor das Bundle als staging promoted wird.
 *
 * Liefert das Ergebnis als sealed class statt Boolean, damit der Manager
 * sinnvoll loggen kann.
 */
class OtaUpdater(
    private val endpointBase: String,
    private val store: BundleStore,
    private val state: OtaState
) {

    sealed class Result {
        object UpToDate : Result()
        data class Pending(val newHash: String) : Result()
        data class Failed(val reason: String, val cause: Throwable? = null) : Result()
    }

    /**
     * Lädt das Manifest, vergleicht mit dem aktuell aktiven (oder bereits
     * vorgemerkten) Hash und legt bei Bedarf das neue Bundle nach `staging/`,
     * markiert es als `pendingHash`. Promote auf `current/` macht der Manager
     * beim nächsten App-Start — so kollidiert er nicht mit dem WebView, der
     * gerade aus `current/` liest.
     */
    fun checkAndStage(): Result {
        return try {
            val manifest = fetchVersionManifest() ?: return Result.Failed("version.json leer/ungültig")
            val newHash = manifest.optString("hash").lowercase()
            val bundleUrl = manifest.optString("bundleUrl")
            if (newHash.isEmpty() || bundleUrl.isEmpty()) {
                return Result.Failed("Manifest ohne hash/bundleUrl: $manifest")
            }
            val alreadyActive = newHash == state.activeHash && store.hasCurrentBundle()
            val alreadyPending = newHash == state.pendingHash && File(store.stagingDir, "index.html").exists()
            if (alreadyActive || alreadyPending) {
                return Result.UpToDate
            }
            val absoluteBundleUrl = resolveUrl(endpointBase, bundleUrl)
            val tempArchive = File.createTempFile("bundle-", ".tar.gz", store.stagingDir.parentFile)
            try {
                downloadTo(absoluteBundleUrl, tempArchive)
                val gotHash = sha256(tempArchive)
                if (!gotHash.equals(newHash, ignoreCase = true)) {
                    return Result.Failed("Hash-Mismatch: erwartet $newHash, bekommen $gotHash")
                }
                val staging = store.freshStagingDir()
                tempArchive.inputStream().use { TarGzExtractor.extract(it, staging) }
                if (!File(staging, "index.html").exists()) {
                    return Result.Failed("Bundle ohne index.html — Format unerwartet")
                }
                state.pendingHash = newHash
                Result.Pending(newHash)
            } finally {
                tempArchive.delete()
            }
        } catch (t: Throwable) {
            Log.w(TAG, "OTA-Update fehlgeschlagen", t)
            Result.Failed(t.message ?: t::class.java.simpleName, t)
        }
    }

    private fun fetchVersionManifest(): JSONObject? {
        val url = URL("$endpointBase/version.json")
        val conn = (url.openConnection() as HttpURLConnection).apply {
            connectTimeout = TIMEOUT_MS
            readTimeout = TIMEOUT_MS
            requestMethod = "GET"
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Cache-Control", "no-cache")
        }
        try {
            if (conn.responseCode != 200) return null
            val contentType = conn.contentType ?: ""
            if (!contentType.startsWith("application/json")) {
                // SPA-Fallback liefert text/html — dann ist /version.json
                // (noch) nicht ausgeliefert.
                return null
            }
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            return JSONObject(body)
        } finally {
            conn.disconnect()
        }
    }

    private fun downloadTo(absoluteUrl: String, dest: File) {
        val url = URL(absoluteUrl)
        val conn = (url.openConnection() as HttpURLConnection).apply {
            connectTimeout = TIMEOUT_MS
            readTimeout = TIMEOUT_MS
            requestMethod = "GET"
        }
        try {
            if (conn.responseCode != 200) {
                throw IOException("Bundle-Download HTTP ${conn.responseCode}")
            }
            conn.inputStream.use { input ->
                dest.outputStream().use { out -> input.copyTo(out) }
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun sha256(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(8192)
            while (true) {
                val read = input.read(buf)
                if (read <= 0) break
                md.update(buf, 0, read)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    private fun resolveUrl(base: String, candidate: String): String {
        if (candidate.startsWith("http://") || candidate.startsWith("https://")) return candidate
        return if (candidate.startsWith("/")) base.trimEnd('/') + candidate
        else base.trimEnd('/') + "/" + candidate
    }

    companion object {
        private const val TAG = "OtaUpdater"
        private const val TIMEOUT_MS = 15_000
    }
}
