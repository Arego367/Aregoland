package eu.aregoland.app.system

import android.os.Build
import android.util.Log
import java.io.File

/**
 * Root detection of the native app (cover 4076c, card 0 App Module.md 0.135),
 * moved over from the Tauri plugin's `RootDetector` (497r, before that the old
 * Kotlin shell, 1261d) with the same signals and the same consequence: a rooted
 * phone runs Aregoland only in the browser.
 *
 * A banking-style heuristic — the usual su binaries, Magisk markers, a
 * `test-keys` build, `which su`. No 100 % protection: a determined person gets
 * past each check, which is known and accepted. It stops the ordinary Magisk
 * setup; whoever hides root with modules has decided so.
 *
 * Test devices: a `test-keys` build (the plain AOSP emulator image) is blocked
 * too, as in the Tauri app — test on Google Play images or the real phone.
 */
object RootDetector {
    private const val TAG = "RootDetector"

    private val SU_PATHS = arrayOf(
        "/system/bin/su", "/system/xbin/su", "/sbin/su", "/system/sd/xbin/su",
        "/system/bin/failsafe/su", "/data/local/xbin/su", "/data/local/bin/su",
        "/data/local/su", "/su/bin/su", "/su/xbin/su", "/su/bin",
        "/system/app/Superuser.apk", "/system/etc/init.d/99SuperSUDaemon",
        "/dev/com.koushikdutta.superuser.daemon/",
    )

    private val MAGISK_PATHS = arrayOf(
        "/sbin/.magisk", "/sbin/.core/mirror", "/sbin/.core/img", "/cache/.disable_magisk",
        "/dev/.magisk.unblock", "/cache/magisk.log", "/data/adb/magisk", "/data/adb/modules",
        "/data/adb/post-fs-data.d", "/data/adb/service.d",
    )

    /** Computed once per process: the check reads paths and runs `which su`. */
    val rooted: Boolean by lazy { isDeviceRooted() }

    private fun isDeviceRooted(): Boolean {
        if (SU_PATHS.any(::exists)) { Log.i(TAG, "root signal: su binary"); return true }
        if (MAGISK_PATHS.any(::exists)) { Log.i(TAG, "root signal: magisk marker"); return true }
        if (hasTestKeysBuild()) { Log.i(TAG, "root signal: test-keys build"); return true }
        if (canExecuteSu()) { Log.i(TAG, "root signal: su exec"); return true }
        return false
    }

    private fun exists(p: String): Boolean = try { File(p).exists() } catch (_: Throwable) { false }

    private fun hasTestKeysBuild(): Boolean = try { Build.TAGS?.contains("test-keys") == true } catch (_: Throwable) { false }

    private fun canExecuteSu(): Boolean = try {
        val p = Runtime.getRuntime().exec(arrayOf("which", "su"))
        val out = p.inputStream.bufferedReader().use { it.readText().trim() }
        p.waitFor()
        out.isNotEmpty()
    } catch (_: Throwable) { false }
}
