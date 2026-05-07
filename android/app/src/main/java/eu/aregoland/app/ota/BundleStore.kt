package eu.aregoland.app.ota

import android.content.Context
import java.io.File

/**
 * Verwaltet die Bundle-Verzeichnisse im App-private Storage:
 *
 *   filesDir/ota/
 *     current/   <- aktiv vom WebView genutzt
 *     previous/  <- letztes als gut markiertes Bundle, für Rollback
 *     staging/   <- frisch extrahiert, noch nicht aktiviert
 *     initial/   <- aus assets/initial-bundle.tar.gz extrahiert (one-shot)
 *
 * Verzeichnis-Operationen werden so atomar wie auf POSIX möglich umgesetzt
 * (rename(2) ist atomar innerhalb derselben filesystem partition; App-Files
 * sind alle auf derselben).
 */
class BundleStore(context: Context) {

    private val root = File(context.filesDir, "ota")

    val currentDir: File get() = File(root, "current")
    val previousDir: File get() = File(root, "previous")
    val stagingDir: File get() = File(root, "staging")
    val initialDir: File get() = File(root, "initial")

    init {
        root.mkdirs()
    }

    fun freshStagingDir(): File {
        if (stagingDir.exists()) stagingDir.deleteRecursively()
        stagingDir.mkdirs()
        return stagingDir
    }

    /**
     * Aktiviert das in staging/ liegende Bundle:
     * - bisheriges previous/ wird gelöscht
     * - bisheriges current/ wird zu previous/
     * - staging/ wird zu current/
     */
    fun promoteStagingToCurrent(): Boolean {
        if (!stagingDir.exists()) return false
        if (previousDir.exists()) previousDir.deleteRecursively()
        if (currentDir.exists()) {
            if (!currentDir.renameTo(previousDir)) return false
        }
        return stagingDir.renameTo(currentDir)
    }

    /**
     * Rollback: previous/ wird zu current/. Aktuelles current/ wird gelöscht
     * (es war defekt). Liefert true, wenn ein previous/ verfügbar war.
     */
    fun rollbackToPrevious(): Boolean {
        if (!previousDir.exists()) return false
        if (currentDir.exists()) currentDir.deleteRecursively()
        return previousDir.renameTo(currentDir)
    }

    /**
     * Initial-Bundle wurde extrahiert — als current adoptieren, wenn current/
     * leer ist. Beweglich, damit der Asset-Loader auf dem gleichen Pfad
     * arbeiten kann egal woher das Bundle kommt.
     */
    fun adoptInitialAsCurrent(): Boolean {
        if (!initialDir.exists() || initialDir.list().isNullOrEmpty()) return false
        if (currentDir.exists() && !currentDir.list().isNullOrEmpty()) return false
        if (currentDir.exists()) currentDir.deleteRecursively()
        // initialDir kopieren statt rename, damit es bei Cache-Wipe wieder
        // aus dem Asset re-extrahiert werden kann ohne Mehraufwand.
        copyRecursive(initialDir, currentDir)
        return true
    }

    fun resetCurrent() {
        if (currentDir.exists()) currentDir.deleteRecursively()
    }

    fun resetPrevious() {
        if (previousDir.exists()) previousDir.deleteRecursively()
    }

    fun hasCurrentBundle(): Boolean {
        val indexHtml = File(currentDir, "index.html")
        return indexHtml.exists() && indexHtml.length() > 0
    }

    private fun copyRecursive(src: File, dst: File) {
        if (src.isDirectory) {
            dst.mkdirs()
            src.listFiles()?.forEach { child ->
                copyRecursive(child, File(dst, child.name))
            }
        } else {
            src.inputStream().use { input ->
                dst.outputStream().use { output -> input.copyTo(output) }
            }
        }
    }
}
