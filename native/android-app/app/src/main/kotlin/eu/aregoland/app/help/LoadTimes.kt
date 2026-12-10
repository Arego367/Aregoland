package eu.aregoland.app.help

import android.os.Process
import android.os.SystemClock

/**
 * The speed probe „Ladezeiten" for the native app (card 2 2.3.6; 6097ay): the
 * web's `load-times.ts` in the native app's few points. The start line
 * `core=… usable=… ms` counts from the process start — `core` when the core
 * stood open, `usable` when the first screen stood; a point never reached
 * reads „–". Then `screen <place>` with the time from the tap that opened a
 * place of the stack (`module:<tile>`, `menu:<entry>`, `weather`, `dashboard`)
 * to the first frame it stands in. Places only, no ids: the keys name no
 * person.
 */
object LoadTimes {
    private val points = mutableMapOf<String, Long>()
    @Volatile private var askedAt: Long? = null
    @Volatile private var diag: Diagnostics? = null
    private var startWritten = false

    /** A point of the start reached now (the first time only). */
    @Synchronized
    fun mark(point: String, at: Long = SystemClock.uptimeMillis()) {
        points.putIfAbsent(point, at)
    }

    /** The first screen stands: hands over the writer and writes the start line, once per process. */
    @Synchronized
    fun finishBoot(diagnostics: Diagnostics, at: Long = SystemClock.uptimeMillis()) {
        diag = diagnostics
        mark("usable", at)
        if (startWritten) return
        startWritten = true
        val from = Process.getStartUptimeMillis()
        val line = LINE_POINTS.joinToString(" ") { p -> "$p=${points[p]?.let { (it - from).toString() } ?: "–"}" } + " ms"
        runCatching { diagnostics.log(PROBE, "start", line) }
    }

    /** Another place was asked for (a tap, the back key). */
    fun asked(at: Long = SystemClock.uptimeMillis()) {
        askedAt = at
    }

    /** The first frame [screen] stands in: `screen <name>` with the time since it was asked. */
    fun standing(screen: String, at: Long = SystemClock.uptimeMillis()) {
        val from = askedAt ?: return
        askedAt = null
        val took = at - from
        if (took < 0 || took > SCREEN_ASK_WINDOW_MS) return
        diag?.let { runCatching { it.log(PROBE, "screen $screen", "$took ms") } }
    }

    private const val PROBE = "speed"
    private val LINE_POINTS = listOf("core", "usable")

    /** A place asked for longer ago than this is not a place opening any more (the web's `SCREEN_ASK_WINDOW_MS`). */
    const val SCREEN_ASK_WINDOW_MS = 60_000L
}
