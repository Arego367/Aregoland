package eu.aregoland.shell

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import eu.aregoland.plugin.nativebridge.CallForegroundService
import eu.aregoland.plugin.nativebridge.NotifTextsStore
import eu.aregoland.plugin.nativebridge.R

/**
 * 5059: the foreground service of a screen share (cards 4.135 / 6.25).
 *
 * Android hands out a MediaProjection only to a service that already runs in
 * the foreground with the type `mediaProjection` (Android 14 and newer), and
 * only after the person said yes in the system's own dialog. This service is
 * that holder and nothing else: it starts with the dialog's answer, goes into
 * the foreground, takes the projection and gives it to [ScreenCapture]. It
 * lives beside the call's own service (CallForegroundService keeps the mic,
 * the camera and the WebView alive) and only as long as the share.
 *
 * Its notification says „Bildschirm wird geteilt" (the page pushes the
 * language's text, `screen_share_ongoing_title`) on the call's channel; a tap
 * brings the person back into the app. Nothing leaves the device here.
 */
class ScreenShareService : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val code = intent?.getIntExtra(EXTRA_CODE, 0) ?: 0
        @Suppress("DEPRECATION")
        val data: Intent? = intent?.getParcelableExtra(EXTRA_DATA)
        val handover = takeHandover()
        if (data == null || handover == null) {
            handover?.invoke(null)
            stopSelf()
            return START_NOT_STICKY
        }
        val projection = try {
            startForeground(NOTIF_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
            getSystemService(MediaProjectionManager::class.java).getMediaProjection(code, data)
        } catch (t: Throwable) {
            Log.w(TAG, "screen share foreground/projection failed", t)
            null
        }
        if (projection == null) {
            stopSelf()
        }
        main.post { handover(projection) }
        // Not restarted by the system: a projection never survives the process.
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        running = false
        super.onDestroy()
    }

    private fun notification(): Notification {
        ensureChannel(this)
        val open = packageManager.getLaunchIntentForPackage(packageName)
            ?.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        val tap = open?.let {
            PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        return NotificationCompat.Builder(this, CallForegroundService.CHANNEL_ID)
            .setSmallIcon(applicationInfo.icon)
            .setColor(ContextCompat.getColor(this, R.color.aregoland_blue))
            .setContentTitle(NotifTextsStore.text(this, R.string.screen_share_ongoing_title))
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .apply { if (tap != null) setContentIntent(tap) }
            .build()
    }

    companion object {
        private const val TAG = "AregolandScreenShare"
        private const val EXTRA_CODE = "code"
        private const val EXTRA_DATA = "data"
        // Beside the call service's 0x0CA13 — its own, so ending one leaves the other.
        private const val NOTIF_ID = 0x0CA15
        private val main = Handler(Looper.getMainLooper())

        @Volatile
        private var running = false
        private var pending: ((MediaProjection?) -> Unit)? = null

        @Synchronized
        private fun takeHandover(): ((MediaProjection?) -> Unit)? = pending.also { pending = null }

        /**
         * Start with the dialog's answer; [then] gets the projection on the UI
         * thread, null when the system refused it. One share at a time.
         */
        fun begin(ctx: Context, resultCode: Int, data: Intent, then: (MediaProjection?) -> Unit) {
            synchronized(this) {
                pending?.invoke(null)
                pending = then
            }
            running = true
            val i = Intent(ctx, ScreenShareService::class.java)
                .putExtra(EXTRA_CODE, resultCode)
                .putExtra(EXTRA_DATA, data)
            try {
                ctx.startForegroundService(i)
            } catch (t: Throwable) {
                Log.w(TAG, "startForegroundService failed", t)
                running = false
                takeHandover()?.let { h -> main.post { h(null) } }
            }
        }

        fun end(ctx: Context) {
            if (!running) return
            running = false
            ctx.stopService(Intent(ctx, ScreenShareService::class.java))
        }

        /** The call's channel — made here too, should the call service not have made it yet. */
        private fun ensureChannel(ctx: Context) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            if (nm.getNotificationChannel(CallForegroundService.CHANNEL_ID) != null) return
            val channel = NotificationChannel(
                CallForegroundService.CHANNEL_ID,
                NotifTextsStore.text(ctx, R.string.call_ongoing_channel_name),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = NotifTextsStore.text(ctx, R.string.call_ongoing_channel_desc)
                setSound(null, null)
            }
            nm.createNotificationChannel(channel)
        }
    }
}
