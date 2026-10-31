package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.os.Build
import android.os.Looper

/**
 * 4177: the Android side of [CrashCauseLogic].
 *
 * [install] puts a default uncaught-exception handler in front of the one
 * already there (Android's own, which shows the dialog and ends the process).
 * It writes ONE line `absturz:java` to [CallDiagStore] — synchronously, the
 * process is about to go — and then hands the throwable on unchanged.
 *
 * [nativeDetail] reads the cause of a native crash from the exit record of the
 * previous process: the signal word and, from API 31, the tombstone's crashing
 * thread and library names.
 */
object CrashCause {

    @Volatile
    private var installed = false

    private class Handler(
        private val ctx: Context,
        private val previous: Thread.UncaughtExceptionHandler?,
    ) : Thread.UncaughtExceptionHandler {
        override fun uncaughtException(thread: Thread, error: Throwable) {
            try {
                val main = thread === Looper.getMainLooper().thread
                CallDiagStore.log(ctx, "absturz:java", CrashCauseLogic.javaLine(error, main), sync = true)
            } catch (_: Throwable) {
                // The diagnosis must never stand in the way of the crash itself.
            }
            if (previous != null) {
                previous.uncaughtException(thread, error)
            } else {
                android.os.Process.killProcess(android.os.Process.myPid())
                kotlin.system.exitProcess(10)
            }
        }
    }

    /** Once per process; later calls (a second WebView, the push service) do nothing. */
    @Synchronized
    fun install(ctx: Context) {
        if (installed) return
        installed = true
        try {
            val previous = Thread.getDefaultUncaughtExceptionHandler()
            if (previous is Handler) return
            Thread.setDefaultUncaughtExceptionHandler(Handler(ctx.applicationContext ?: ctx, previous))
        } catch (_: Throwable) {
        }
    }

    /**
     * The extra words for an exit record: for a native crash ` signal=… faden=…
     * libs=… unser=…`, for a Java crash ` art=<Class>` when Android named one.
     * Empty for every other reason or when nothing is readable.
     */
    fun exitDetail(last: android.app.ApplicationExitInfo): String {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return ""
        return try {
            when (last.reason) {
                android.app.ApplicationExitInfo.REASON_CRASH_NATIVE -> {
                    val tomb = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) readTrace(last) else ""
                    if (tomb.contains("signal=")) {
                        tomb
                    } else {
                        val sig = CrashCauseLogic.signalWord(last.description)
                        (if (sig.isNotEmpty()) " signal=$sig" else "") + tomb
                    }
                }
                android.app.ApplicationExitInfo.REASON_CRASH -> {
                    val art = CrashCauseLogic.javaClassFromDescription(last.description)
                    if (art.isNotEmpty()) " art=$art" else ""
                }
                else -> ""
            }
        } catch (_: Throwable) {
            ""
        }
    }

    private fun readTrace(last: android.app.ApplicationExitInfo): String {
        val stream = try {
            last.traceInputStream
        } catch (_: Throwable) {
            null
        } ?: return ""
        return try {
            stream.use { s ->
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(64 * 1024)
                while (out.size() < CrashCauseLogic.MAX_TOMBSTONE_BYTES) {
                    val n = s.read(buf)
                    if (n < 0) break
                    out.write(buf, 0, n)
                }
                // A cut tombstone still parses up to the cut when the threads stand
                // early; when not, the summary says `tombstone=unlesbar`.
                CrashCauseLogic.tombstoneSummary(out.toByteArray())
            }
        } catch (_: Throwable) {
            ""
        }
    }
}
