package eu.aregoland.shell

import android.app.Activity
import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.BatteryManager
import android.os.Debug
import android.os.PowerManager
import android.os.Process
import android.view.WindowManager
import android.webkit.WebView
import org.json.JSONObject

/**
 * The test app's variant (3653d, card 0.130; Aras 3653a: „die Test-App nur
 * nachbauen vom Original und diese eine Funktion einfügen"). Its own package
 * (`….test`), so the system keeps it apart from the store app — its own file
 * store, Keystore, wake key and push token. The one function: the page is
 * https://dev.aregoland.eu, the test server's, never the embedded bundle; the
 * page learns it is the test app from `get_world` = `test`. A test device is
 * read from a distance: the WebView is debuggable over the cable, the screen
 * stays on while the app is in front, and `device_metrics` (3653aa) gives the
 * page's minute row the device's own figures.
 */
object AppVariant {
    const val TEST_APP = true

    const val PAGE_ORIGIN = "https://dev.aregoland.eu"
    const val START_URL = "$PAGE_ORIGIN/"

    private var app: Context? = null

    /** Only https, only dev.aregoland.eu, default port. */
    fun isPageOrigin(scheme: String?, host: String?, port: Int): Boolean =
        scheme == "https" && host == "dev.aregoland.eu" && (port == -1 || port == 443)

    fun hostCommand(cmd: String, call: Call): Boolean = when (cmd) {
        "get_world" -> { call.resolve("test"); true }
        "device_metrics" -> { call.resolve(app?.let { deviceMetrics(it) } ?: JSONObject()); true }
        else -> false
    }

    fun onWebViewMade(activity: Activity, view: WebView) {
        app = activity.applicationContext
        WebView.setWebContentsDebuggingEnabled(true)
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    @Suppress("UNUSED_PARAMETER")
    fun onStart(ctx: Context) {}

    private const val PREFS = "aregoland_testmesswerte"
    private const val SEEN_EXIT = "exit_seen"

    /**
     * 3653aa: the same names as every shell's `device_metrics` (card 0.130):
     * `memFootprint` (this process's PSS, bytes), `memAvail` and `memLow` (the
     * device's), `cpuMs` (process CPU time), `thermal` (PowerManager status
     * 0 none … 6 shutdown) and `thermalHeadroom`, `battery` 0–100 and
     * `charging`, `crashes`/`anrs` since the last row (ApplicationExitInfo).
     */
    fun deviceMetrics(ctx: Context): JSONObject {
        val out = JSONObject()
        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        runCatching {
            val info = Debug.MemoryInfo().also { Debug.getMemoryInfo(it) }
            out.put("memFootprint", info.totalPss.toLong() * 1024)
        }
        runCatching {
            val mi = ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
            out.put("memAvail", mi.availMem)
            out.put("memLow", mi.lowMemory)
        }
        out.put("cpuMs", Process.getElapsedCpuTime())
        runCatching {
            val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
            out.put("thermal", pm.currentThermalStatus)
            val headroom = pm.getThermalHeadroom(10)
            if (!headroom.isNaN()) out.put("thermalHeadroom", headroom.toDouble())
        }
        runCatching {
            val bm = ctx.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
            val level = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
            if (level in 0..100) out.put("battery", level)
            out.put("charging", bm.isCharging)
        }
        runCatching {
            val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val seen = prefs.getLong(SEEN_EXIT, 0L)
            val exits = am.getHistoricalProcessExitReasons(ctx.packageName, 0, 20).filter { it.timestamp > seen }
            out.put("crashes", exits.count { it.reason == ApplicationExitInfo.REASON_CRASH || it.reason == ApplicationExitInfo.REASON_CRASH_NATIVE })
            out.put("anrs", exits.count { it.reason == ApplicationExitInfo.REASON_ANR })
            exits.maxOfOrNull { it.timestamp }?.let { prefs.edit().putLong(SEEN_EXIT, it).apply() }
        }
        return out
    }
}
