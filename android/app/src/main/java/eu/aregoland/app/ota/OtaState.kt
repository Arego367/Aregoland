package eu.aregoland.app.ota

import android.content.Context
import android.content.SharedPreferences

/**
 * State des OTA-Konsumenten — was ist aktiv, was ist Reserve, welche Hashes sind als
 * "lief mindestens einmal sauber durch" markiert. Persistiert in SharedPreferences,
 * eine eigene Datei (kein Default-Pref-Schatten).
 *
 * Crash-Modell:
 * - bootInProgress wird beim Aktivitäts-Start auf true gesetzt.
 * - markActiveBundleHealthy() (vom WebView nach erfolgreichem onPageFinished) löscht
 *   die Markierung und addiert den activeHash zu knownGood.
 * - Beim nächsten Start: war bootInProgress noch true und ist activeHash nicht in
 *   knownGood → letzter Lauf hat es nicht bis "healthy" geschafft → Rollback.
 */
class OtaState(context: Context) {

    private val prefs: SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    var activeHash: String?
        get() = prefs.getString(KEY_ACTIVE, null)
        set(value) = prefs.edit().putString(KEY_ACTIVE, value).apply()

    var previousHash: String?
        get() = prefs.getString(KEY_PREVIOUS, null)
        set(value) = prefs.edit().putString(KEY_PREVIOUS, value).apply()

    /**
     * Hash eines Bundles, das im staging/ extrahiert auf den nächsten Boot
     * wartet. Wird vom Updater gesetzt und beim nächsten App-Start vom
     * Manager (vor dem WebView-Load) promoted, damit kein Race mit dem
     * laufenden WebView entsteht.
     */
    var pendingHash: String?
        get() = prefs.getString(KEY_PENDING, null)
        set(value) = prefs.edit().putString(KEY_PENDING, value).apply()

    val knownGood: Set<String>
        get() = prefs.getStringSet(KEY_KNOWN_GOOD, emptySet()) ?: emptySet()

    fun addKnownGood(hash: String) {
        val updated = knownGood.toMutableSet()
        if (updated.add(hash)) {
            // Begrenzen, damit das Set nicht unbegrenzt wächst.
            while (updated.size > MAX_KNOWN_GOOD) updated.remove(updated.first())
            prefs.edit().putStringSet(KEY_KNOWN_GOOD, updated).apply()
        }
    }

    fun forgetKnownGood(hash: String) {
        val updated = knownGood.toMutableSet()
        if (updated.remove(hash)) {
            prefs.edit().putStringSet(KEY_KNOWN_GOOD, updated).apply()
        }
    }

    var bootInProgress: Boolean
        get() = prefs.getBoolean(KEY_BOOT_IN_PROGRESS, false)
        set(value) = prefs.edit().putBoolean(KEY_BOOT_IN_PROGRESS, value).apply()

    /**
     * Wird ausschließlich beim Hash-Tausch genutzt (alt → neu): atomar, damit ein
     * Crash zwischen den drei Schritten nicht zu Halb-Zuständen führt.
     */
    fun swapActive(newActive: String?, newPrevious: String?) {
        prefs.edit()
            .putString(KEY_ACTIVE, newActive)
            .putString(KEY_PREVIOUS, newPrevious)
            .apply()
    }

    companion object {
        private const val PREFS_NAME = "ota_state"
        private const val KEY_ACTIVE = "activeHash"
        private const val KEY_PREVIOUS = "previousHash"
        private const val KEY_PENDING = "pendingHash"
        private const val KEY_KNOWN_GOOD = "knownGoodHashes"
        private const val KEY_BOOT_IN_PROGRESS = "bootInProgress"
        private const val MAX_KNOWN_GOOD = 8
    }
}
