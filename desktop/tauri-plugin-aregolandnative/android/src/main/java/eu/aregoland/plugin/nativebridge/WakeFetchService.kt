package eu.aregoland.plugin.nativebridge

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * The short foreground service of a wake-up (cover sheet 4892s, card 4.132).
 *
 * WHY. A wake-up push thaws the frozen WebView for 45 s
 * ([AregolandNativePlugin.thawWebViewForWakeup]) so the page can fetch the
 * message without the app being opened. On the Galaxy (Android 15) that never
 * ran: the FCM service got the push and posted the notice, but the page did not
 * stir until the app was opened (4892s — no `wake-delivery` line in between).
 * An app on HOME is a CACHED process, and Android's cached-apps freezer freezes
 * it — and the WebView's renderer, whose importance follows the app's — a few
 * seconds after the push was handled; `resumeTimers` cannot reach a frozen
 * process. While a foreground service runs, the process is no cached process,
 * so neither it nor its renderer is frozen.
 *
 * WHEN. Started by [AregolandFcmService] for a `_t:'wakeup'` while the app is not
 * visible and a WebView is alive to thaw (the broadcast found the plugin's
 * receiver), and only for a wake that brings something to fetch or send
 * ([wantsWindow], 6145): not for the silent own-device kinds `sync`/`seen`,
 * not for `reminder` (shown natively), not for a muted-only message wake. A swiped-away app has no WebView: nothing to keep alive, the
 * service is not started (the honest limit of 4.132). A high-priority FCM
 * message is one of the moments Android allows a foreground-service start from
 * the background. Android 14+: type `shortService` (no special permission, at
 * most 3 min, ended by [onTimeout] at the latest); before it no type is needed.
 *
 * HOW LONG. The thaw window plus a little ([WINDOW_MS]); a later wake-up
 * extends it — only the timer, the notice is not posted again (6145). Then it
 * stops itself and its notice goes with it.
 *
 * ITS NOTICE. Android requires one; it is silent, minimal importance, no badge,
 * one line „Aregoland holt Neues ab" and gone with the service. A tap opens
 * the app at the chat list (6145; before, it had no target).
 *
 * IRON RULE: local platform service, no server traffic of its own, stores
 * nothing.
 */
class WakeFetchService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val selfStop = Runnable {
        CallDiagStore.log(applicationContext, "wake-fgs:stop", "window over")
        Log.i(LOG_TAG, "wake-fgs stop window over")
        try { stopSelf() } catch (_: Throwable) {}
    }

    private val importanceProbe = Runnable {
        try {
            val info = ActivityManager.RunningAppProcessInfo()
            ActivityManager.getMyMemoryState(info)
            Log.i(LOG_TAG, "wake-fgs probe importance=${info.importance} afterMs=$PROBE_DELAY_MS")
            CallDiagStore.log(applicationContext, "wake-fgs:probe", "importance=${info.importance}")
        } catch (_: Throwable) {}
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // 6145: already in the foreground — only the timer moves; a second
        // startForeground would post the notice again. 6145aa: only while the
        // window has not run out — a frozen looper can leave `running` set past
        // its end (selfStop never ran); then it is a fresh start.
        if (inWindow()) {
            extendWindow()
            return START_NOT_STICKY
        }
        if (!startInForeground()) return START_NOT_STICKY
        extendWindow()
        instance = this
        running = true
        // 6145aa: does the process really stand at foreground-service level, and
        // does its looper run? A late or missing line says the freezer still holds it.
        handler.postDelayed(importanceProbe, PROBE_DELAY_MS)
        return START_NOT_STICKY
    }

    /** Thread-safe: the FCM service calls it from its worker thread. */
    private fun extendWindow() {
        untilElapsed = SystemClock.elapsedRealtime() + WINDOW_MS
        handler.removeCallbacks(selfStop)
        handler.postDelayed(selfStop, WINDOW_MS)
    }

    /** Android 14+: a `shortService` past its time is ended here — never left to the system's ANR. */
    override fun onTimeout(startId: Int) {
        CallDiagStore.log(applicationContext, "wake-fgs:timeout", null)
        Log.i(LOG_TAG, "wake-fgs timeout")
        clearState()
        try { stopSelf() } catch (_: Throwable) {}
    }

    override fun onDestroy() {
        handler.removeCallbacks(selfStop)
        handler.removeCallbacks(importanceProbe)
        clearState()
        super.onDestroy()
    }

    private fun clearState() {
        if (instance === this || instance == null) {
            running = false
            instance = null
            untilElapsed = 0L
        }
    }

    private fun startInForeground(): Boolean {
        ensureChannel(this)
        val notif: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(applicationInfo.icon)
            .setColor(ContextCompat.getColor(this, R.color.aregoland_blue))
            .setContentTitle(NotifTextsStore.text(this, R.string.wake_fetch_title))
            .setContentText(NotifTextsStore.text(this, R.string.wake_fetch_body))
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setContentIntent(WakeupNotifier.openAppPendingIntent(this, NOTIF_ID, CHAT_LIST_TARGET))
            .setOngoing(true)
            .setShowWhen(false)
            .build()
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
            } else {
                startForeground(NOTIF_ID, notif)
            }
            CallDiagStore.log(applicationContext, "wake-fgs:start", "windowMs=$WINDOW_MS")
            Log.i(LOG_TAG, "wake-fgs start windowMs=$WINDOW_MS")
            true
        } catch (t: Throwable) {
            // Refused (background start not allowed at this moment, e.g. the push
            // came at normal priority): the thaw still runs, only unprotected.
            Log.w(LOG_TAG, "wake-fgs start refused: ${t.javaClass.simpleName}")
            try { CallDiagStore.log(applicationContext, "wake-fgs:refused", "${t.javaClass.simpleName}: ${t.message}") } catch (_: Throwable) {}
            try { stopSelf() } catch (_: Throwable) {}
            false
        }
    }

    companion object {
        /** The tag the device checks read (`adb-steps logcat-dump` takes AregoFcmService). */
        private const val LOG_TAG = "AregoFcmService"
        const val CHANNEL_ID = "aregoland_wake_fetch"
        const val NOTIF_ID = 0x0F37C
        /** The thaw window ([AregolandNativePlugin.WAKEUP_THAW_MS], 45 s) and a margin for the last frames. */
        const val WINDOW_MS = 55_000L

        /** The tap target of the notice: the chat list (same JSON as a message notice). */
        private const val CHAT_LIST_TARGET = """{"screen":"messages"}"""

        @Volatile
        private var running = false

        @Volatile
        private var instance: WakeFetchService? = null

        /** 6145aa: end of the current window (elapsedRealtime); the flag alone can outlive a frozen looper. */
        @Volatile
        private var untilElapsed = 0L

        /** Running AND its window not yet over (a margin so a wake near the end starts fresh). */
        private fun inWindow(): Boolean =
            running && SystemClock.elapsedRealtime() < untilElapsed - EXTEND_MARGIN_MS

        /** A wake this close to the window's end gets a fresh start, not an extension. */
        private const val EXTEND_MARGIN_MS = 3_000L

        /** When the importance probe looks after a fresh start. */
        private const val PROBE_DELAY_MS = 5_000L

        /**
         * 6145: does this wake need the thaw window? Only when the page has
         * something to fetch or to send. The silent own-device kinds `sync`
         * (another own device changed something) and `seen` (read there) carry
         * nothing for this device that cannot wait for the next opening;
         * `reminder` is shown by the shell itself; a message/file wake that
         * names only muted chats stays still. `deliver` keeps the window — the
         * page must run to send what waits for the woken peer. A wake without a
         * kind (relay catch-up, 372) keeps it too.
         */
        fun wantsWindow(kind: String?, mutedOnly: Boolean): Boolean {
            if (mutedOnly) return false
            return when (kind) {
                "sync", "seen", "reminder" -> false
                else -> true
            }
        }

        /** Is the service holding the process right now? */
        fun isActive(): Boolean = inWindow()

        /**
         * Start (or extend) — from the FCM service while it handles a high-priority
         * push. Never throws: a refused start costs only the protection.
         */
        fun start(ctx: Context) {
            // 6145: running — extend the timer in place, no new start, no new notice.
            // 6145aa: only inside a live window; past it (stale flag after a frozen
            // looper or a system stop) the service is started anew.
            val live = instance
            if (inWindow() && live != null) {
                live.extendWindow()
                CallDiagStore.log(ctx.applicationContext, "wake-fgs:extend", null)
                Log.i(LOG_TAG, "wake-fgs extend windowMs=$WINDOW_MS")
                return
            }
            if (running) {
                CallDiagStore.log(ctx.applicationContext, "wake-fgs:stale", "window over, starting anew")
                Log.i(LOG_TAG, "wake-fgs stale window over, starting anew")
                running = false
                instance = null
            }
            val i = Intent(ctx, WakeFetchService::class.java)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i) else ctx.startService(i)
            } catch (t: Throwable) {
                Log.w(LOG_TAG, "wake-fgs start failed: ${t.javaClass.simpleName}")
                try { CallDiagStore.log(ctx.applicationContext, "wake-fgs:start-failed", "${t.javaClass.simpleName}: ${t.message}") } catch (_: Throwable) {}
            }
        }

        private fun ensureChannel(ctx: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val name = NotifTextsStore.text(ctx, R.string.wake_fetch_channel_name)
            val desc = NotifTextsStore.text(ctx, R.string.wake_fetch_channel_desc)
            // 6145ap: an existing channel keeps the person's settings, but its name and
            // description follow the current text — createNotificationChannel with the
            // same id updates exactly those two, so phones with the old text get the new one.
            val existing = nm.getNotificationChannel(CHANNEL_ID)
            if (existing != null && existing.name?.toString() == name && existing.description == desc) return
            val channel = NotificationChannel(
                CHANNEL_ID,
                name,
                NotificationManager.IMPORTANCE_MIN,
            ).apply {
                description = desc
                setShowBadge(false)
                setSound(null, null)
                enableVibration(false)
            }
            try { nm.createNotificationChannel(channel) } catch (t: Throwable) { Log.w(LOG_TAG, "createNotificationChannel failed", t) }
        }
    }
}
