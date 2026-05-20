package eu.aregoland.app

import android.os.Build
import android.util.Log
import java.io.File

/**
 * Root-/Jailbreak-Detection (Aufgabe 1261d).
 *
 * Banking-Standard-Heuristik. Sucht nach den ueblichen su-Binaries,
 * Magisk-Markern und auffaelligen Build-Tags. Kein 100%-Schutz — ein
 * raffinierter Angreifer kann jeden einzelnen Check umgehen, das ist
 * bekannt und akzeptiert. Soll Otto-Normal-Nutzer mit Magisk-Standard-
 * Setup blockieren; wer den Schutz mit Hide-Modulen umgeht, hat sich
 * bewusst entschieden.
 *
 * Strategie: harter Block der nativen Huelle. Web-/Browser-Pfad bleibt
 * offen — wer rootet, kann immer noch app.aregoland.eu im Browser nutzen.
 */
object RootDetector {

    private const val TAG = "RootDetector"

    // Klassische su-Binary-Pfade auf gerooteten Geraeten (Magisk, SuperSU,
    // KingRoot, etc.). Die Liste ist hand-gepflegt aus dem rootbeer-Projekt
    // und dem owasp-Mobile-Security-Testing-Guide.
    private val SU_PATHS = arrayOf(
        "/system/bin/su",
        "/system/xbin/su",
        "/sbin/su",
        "/system/sd/xbin/su",
        "/system/bin/failsafe/su",
        "/data/local/xbin/su",
        "/data/local/bin/su",
        "/data/local/su",
        "/su/bin/su",
        "/su/xbin/su",
        "/su/bin",
        "/system/app/Superuser.apk",
        "/system/etc/init.d/99SuperSUDaemon",
        "/dev/com.koushikdutta.superuser.daemon/"
    )

    // Magisk-spezifische Marker. Magisk versucht zwar zu verstecken, viele
    // Standard-Installationen tun das nicht.
    private val MAGISK_PATHS = arrayOf(
        "/sbin/.magisk",
        "/sbin/.core/mirror",
        "/sbin/.core/img",
        "/cache/.disable_magisk",
        "/dev/.magisk.unblock",
        "/cache/magisk.log",
        "/data/adb/magisk",
        "/data/adb/modules",
        "/data/adb/post-fs-data.d",
        "/data/adb/service.d"
    )

    /**
     * True wenn das Geraet mit hoher Wahrscheinlichkeit gerootet ist.
     * Sammelt mehrere Signale, false-positive bleibt moeglich aber
     * vertretbar — wer einen Test-Build mit test-keys laeuft hat, weiss
     * was er tut.
     */
    fun isDeviceRooted(): Boolean {
        if (hasSuBinary()) { Log.i(TAG, "Root-Signal: su-binary"); return true }
        if (hasMagiskMarker()) { Log.i(TAG, "Root-Signal: magisk-marker"); return true }
        if (hasTestKeysBuild()) { Log.i(TAG, "Root-Signal: test-keys build"); return true }
        if (canExecuteSu()) { Log.i(TAG, "Root-Signal: su-exec"); return true }
        return false
    }

    private fun hasSuBinary(): Boolean {
        for (p in SU_PATHS) {
            try { if (File(p).exists()) return true } catch (_: Throwable) {}
        }
        return false
    }

    private fun hasMagiskMarker(): Boolean {
        for (p in MAGISK_PATHS) {
            try { if (File(p).exists()) return true } catch (_: Throwable) {}
        }
        return false
    }

    private fun hasTestKeysBuild(): Boolean {
        return try {
            Build.TAGS?.contains("test-keys") == true
        } catch (_: Throwable) { false }
    }

    private fun canExecuteSu(): Boolean {
        return try {
            val p = Runtime.getRuntime().exec(arrayOf("which", "su"))
            val out = p.inputStream.bufferedReader().use { it.readText().trim() }
            p.waitFor()
            out.isNotEmpty()
        } catch (_: Throwable) { false }
    }
}
