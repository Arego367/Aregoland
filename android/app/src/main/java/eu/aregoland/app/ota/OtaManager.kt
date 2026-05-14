package eu.aregoland.app.ota

import android.content.Context
import android.util.Log
import java.io.File

/**
 * Orchestriert den OTA-Konsumenten gegen einen einzelnen Endpoint.
 * Der Endpoint ist hartcodiert auf `app.aregoland.eu` (siehe
 * `app/build.gradle` → `WEBVIEW_URL_PRODUCTION`); die Native-App spricht
 * niemals mit einer Test-/Dev-Umgebung.
 *
 * Lebenszyklus pro App-Start:
 * 1. [prepareLaunchSource] (Main-Thread, synchron, schnell):
 *    a. Pending-Bundle aus letztem Lauf promoten (staging/ → current/),
 *       so dass kein Race mit der WebView entsteht.
 *    b. Crash-Check: hat der letzte Lauf den Healthy-Marker erreicht?
 *       Wenn nicht → Rollback auf previous (oder Initial / Endpoint).
 *    c. Initial-Bundle aus assets/ extrahieren, falls noch nicht da.
 *    d. Liefert die zu ladende Quelle (lokales Bundle oder Online-Fallback).
 * 2. [triggerBackgroundUpdate] (Hintergrund-Thread): version.json holen,
 *    bei neuerem Hash Bundle laden + ins staging/ extrahieren + pending
 *    setzen. Promote macht der nächste Start.
 * 3. [markActiveBundleHealthy] (vom WebView nach erstem onPageFinished):
 *    addiert activeHash zu knownGood, löscht Crash-Marker.
 */
class OtaManager(
    context: Context,
    private val endpointBase: String,
    private val initialBundleAsset: String = "initial-bundle.tar.gz"
) {

    private val appContext: Context = context.applicationContext
    private val store = BundleStore(appContext)
    private val state = OtaState(appContext)
    private val updater = OtaUpdater(endpointBase, store, state)

    sealed class LaunchSource {
        /** Lokales Bundle vorhanden — WebView lädt index.html unter Endpoint-Origin. */
        data class LocalBundle(val rootDir: File, val originUrl: String) : LaunchSource()
        /** Kein lokales Bundle — WebView lädt direkt vom Endpoint (Online-Fallback). */
        data class RemoteOnly(val url: String) : LaunchSource()
    }

    fun prepareLaunchSource(): LaunchSource {
        promotePendingIfReady()
        applyCrashRollbackIfNeeded()
        ensureInitialBundleExtracted()
        if (!store.hasCurrentBundle()) {
            store.adoptInitialAsCurrent()
            if (store.hasCurrentBundle() && state.activeHash == null) {
                // Initial-Bundle übernommen — als knownGood eintragen, damit der
                // erste Boot mit Initial nicht versehentlich als Crash gewertet
                // wird. Hash hier nicht bekannt, also nur den Marker neutralisieren.
                state.bootInProgress = false
            }
        }
        if (store.hasCurrentBundle()) {
            state.bootInProgress = true
            return LaunchSource.LocalBundle(store.currentDir, "$endpointBase/")
        }
        // Letzter Rettungsanker: WebView lädt direkt vom Endpoint.
        state.bootInProgress = false
        return LaunchSource.RemoteOnly(endpointBase)
    }

    fun markActiveBundleHealthy() {
        state.activeHash?.let { state.addKnownGood(it) }
        state.bootInProgress = false
    }

    fun triggerBackgroundUpdate() {
        Thread({
            when (val result = updater.checkAndStage()) {
                is OtaUpdater.Result.Pending ->
                    Log.i(TAG, "OTA: neues Bundle ${result.newHash.take(12)} ist staged, wirkt beim nächsten Start")
                is OtaUpdater.Result.UpToDate ->
                    Log.d(TAG, "OTA: aktiv (${state.activeHash?.take(12) ?: "—"}) ist aktuell")
                is OtaUpdater.Result.Failed ->
                    Log.w(TAG, "OTA: Update-Versuch verworfen — ${result.reason}")
            }
        }, "ota-updater").start()
    }

    private fun promotePendingIfReady() {
        val pending = state.pendingHash ?: return
        if (!File(store.stagingDir, "index.html").exists()) {
            // Pending markiert, aber staging/ leer (z.B. Crash mitten in Extraktion).
            state.pendingHash = null
            return
        }
        val previous = state.activeHash
        if (!store.promoteStagingToCurrent()) {
            Log.w(TAG, "OTA: Promote von pending=$pending fehlgeschlagen — pending bleibt für nächsten Versuch")
            return
        }
        state.swapActive(pending, previous)
        state.pendingHash = null
        // Frischer Promote → noch nicht knownGood. bootInProgress wird unten gesetzt.
        Log.i(TAG, "OTA: pending → active ${pending.take(12)} (vorher ${previous?.take(12) ?: "—"})")
    }

    private fun applyCrashRollbackIfNeeded() {
        val active = state.activeHash ?: return
        if (state.knownGood.contains(active)) {
            state.bootInProgress = false
            return
        }
        if (!state.bootInProgress) {
            // Aktiver Hash ist neu (gerade promoted), aber kein offener Crash-Marker
            // → der wird beim Boot unten gesetzt, regulärer Probe-Lauf.
            return
        }
        Log.w(TAG, "OTA: vorheriger Start lief nicht bis healthy — Rollback aus ${active.take(12)}")
        state.forgetKnownGood(active)
        val previousHash = state.previousHash
        if (previousHash != null && store.rollbackToPrevious()) {
            state.swapActive(previousHash, null)
        } else {
            store.resetCurrent()
            state.swapActive(null, null)
        }
        state.bootInProgress = false
    }

    private fun ensureInitialBundleExtracted() {
        if (store.initialDir.exists() && !store.initialDir.list().isNullOrEmpty()) return
        val assetExists = try {
            appContext.assets.open(initialBundleAsset).use { true }
        } catch (_: Throwable) {
            false
        }
        if (!assetExists) return
        try {
            appContext.assets.open(initialBundleAsset).use { input ->
                if (store.initialDir.exists()) store.initialDir.deleteRecursively()
                store.initialDir.mkdirs()
                TarGzExtractor.extract(input, store.initialDir)
            }
            Log.i(TAG, "OTA: Initial-Bundle aus assets/$initialBundleAsset extrahiert")
        } catch (t: Throwable) {
            Log.w(TAG, "OTA: Initial-Bundle konnte nicht extrahiert werden", t)
            store.initialDir.deleteRecursively()
        }
    }

    val activeHash: String? get() = state.activeHash

    companion object {
        private const val TAG = "OtaManager"
    }
}
