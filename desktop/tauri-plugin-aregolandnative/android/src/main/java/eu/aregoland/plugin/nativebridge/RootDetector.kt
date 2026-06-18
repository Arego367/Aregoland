package eu.aregoland.plugin.nativebridge

import android.os.Build
import android.util.Log
import java.io.File

/**
 * Root-/Jailbreak-Detection der Tauri-Android-Hülle (Aufgabe 497r, Deckblatt 497).
 *
 * 1:1-Portierung der alten Kotlin-Hülle (android/.../RootDetector.kt, Aufgabe
 * 1261d). Banking-Standard-Heuristik: sucht nach den üblichen su-Binaries,
 * Magisk-Markern und auffälligen Build-Tags. Kein 100%-Schutz — ein raffinierter
 * Angreifer kann jeden einzelnen Check umgehen, das ist bekannt und akzeptiert.
 * Soll Otto-Normal-Nutzer mit Magisk-Standard-Setup blockieren; wer den Schutz
 * mit Hide-Modulen umgeht, hat sich bewusst entschieden.
 *
 * Strategie: harter Block der nativen Hülle (AregolandNativePlugin.load() öffnet
 * stattdessen app.aregoland.eu im System-Browser und beendet die Activity). Der
 * Web-/Browser-Pfad bleibt offen — wer rootet, kann immer noch im Browser nutzen.
 *
 * ACHTUNG Test-Geräte: `test-keys`-Builds (Standard-Emulator!) lösen den Block
 * mit aus — wie schon in der alten Hülle. Geräte-Test auf echtem Handy, nicht im
 * Emulator.
 */
object RootDetector {

    private const val TAG = "RootDetector"

    // Klassische su-Binary-Pfade auf gerooteten Geräten (Magisk, SuperSU,
    // KingRoot, etc.). Hand-gepflegt aus rootbeer + OWASP-MSTG.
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
     * True wenn das Gerät mit hoher Wahrscheinlichkeit gerootet ist. Sammelt
     * mehrere Signale; false-positive bleibt möglich, aber vertretbar.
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
