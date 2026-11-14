package eu.aregoland.plugin.nativebridge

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
 * receiver). A swiped-away app has no WebView: nothing to keep alive, the
 * service is not started (the honest limit of 4.132). A high-priority FCM
 * message is one of the moments Android allows a foreground-service start from
 * the background. Android 14+: type `shortService` (no special permission, at
 * most 3 min, ended by [onTimeout] at the latest); before it no type is needed.
 *
 * HOW LONG. The thaw window plus a little ([WINDOW_MS]); a later wake-up
 * extends it. Then it stops itself and its notice goes with it.
 *
 * ITS NOTICE. Android requires one; it is silent, minimal importance, no badge,
 * one line „Aregoland holt Neues ab" and gone with the service.
 *
 * IRON RULE: local platform service, no server traffic of its own, stores
 * nothing.
 */
class WakeFetchService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val selfStop = Runnable {
        CallDiagStore.log(applicationContext, "wake-fgs:stop", "window over")
        try { stopSelf() } catch (_: Throwable) {}
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!startInForeground()) return START_NOT_STICKY
        handler.removeCallbacks(selfStop)
        handler.postDelayed(selfStop, WINDOW_MS)
        running = true
        return START_NOT_STICKY
    }

    /** Android 14+: a `shortService` past its time is ended here — never left to the system's ANR. */
    override fun onTimeout(startId: Int) {
        CallDiagStore.log(applicationContext, "wake-fgs:timeout", null)
        try { stopSelf() } catch (_: Throwable) {}
    }

    override fun onDestroy() {
        handler.removeCallbacks(selfStop)
        running = false
        super.onDestroy()
    }

    private fun startInForeground(): Boolean {
        ensureChannel(this)
        val notif: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(applicationInfo.icon)
            .setColor(ContextCompat.getColor(this, R.color.aregoland_blue))
            .setContentTitle(NotifTextsStore.text(this, R.string.wake_fetch_title))
            .setPriority(NotificationCompat.PRIORITY_MIN)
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

        @Volatile
        private var running = false

        /** Is the service holding the process right now? */
        fun isActive(): Boolean = running

        /**
         * Start (or extend) — from the FCM service while it handles a high-priority
         * push. Never throws: a refused start costs only the protection.
         */
        fun start(ctx: Context) {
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
            if (nm.getNotificationChannel(CHANNEL_ID) != null) return
            val channel = NotificationChannel(
                CHANNEL_ID,
                NotifTextsStore.text(ctx, R.string.wake_fetch_channel_name),
                NotificationManager.IMPORTANCE_MIN,
            ).apply {
                description = NotifTextsStore.text(ctx, R.string.wake_fetch_channel_desc)
                setShowBadge(false)
                setSound(null, null)
                enableVibration(false)
            }
            try { nm.createNotificationChannel(channel) } catch (t: Throwable) { Log.w(LOG_TAG, "createNotificationChannel failed", t) }
        }
    }
}
