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
 * Vordergrund-Dienst für laufende Anrufe (Aufgabe 558).
 *
 * WARUM: Ab Android 11 gibt das System den Mikrofon-/Kamera-Zugriff (getUserMedia)
 * NICHT frei, solange die App nicht als echter Vordergrund-Prozess mit einem
 * laufenden Vordergrund-Dienst des passenden Typs (microphone/camera) läuft. Wird
 * ein Anruf vom SPERRBILDSCHIRM oder aus dem GESCHLOSSENEN Zustand angenommen,
 * ist die App genau das nicht — die WebView bekommt kein Mikrofon, das WebRTC-
 * Answer scheitert stumm, und für Aras „passiert nichts" (Aufgabe 538/550/558).
 * Bei OFFENER App (echter Vordergrund) klappt der Anruf, weil dort der Mikrofon-
 * Zugriff ohnehin erlaubt ist — genau dieser Unterschied ist der Bug.
 *
 * Dieser Dienst wird beim ANNEHMEN/STARTEN eines Anrufs gestartet (VOR getUserMedia)
 * und beim Auflegen gestoppt. Er bewirkt zweierlei:
 *   1. Mikrofon (+ Kamera bei Video) wird der WebView freigegeben, auch gesperrt.
 *   2. Der Prozess bekommt Vordergrund-Priorität — der P2P-Verbindungsaufbau läuft
 *      damit auch bei gesperrtem/dunklem Gerät durch (kein Doze-Throttling), sodass
 *      das WebRTC-Offer überhaupt ankommt.
 *
 * EISERNE REGEL unberührt: rein lokaler Plattform-Dienst, KEIN Server-Verkehr,
 * speichert nichts. Reine Plattform-Schicht (kein Fremd-Baustein).
 */
class CallForegroundService : Service() {
    private val watchdog = Handler(Looper.getMainLooper())
    private val selfStop = Runnable {
        Log.w(TAG, "Selbst-Stop nach Maximaldauer — sicherheitshalber beenden")
        try { stopSelf() } catch (_: Throwable) {}
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val video = intent?.getBooleanExtra(EXTRA_VIDEO, false) ?: false
        startInForeground(video)
        CallDiagStore.log(applicationContext, "fg-service:started", "video=$video")
        // 558 (Leck-Sicherung): Stirbt die WebView nach der Annahme, ohne dass ihr
        // callState je auf 'idle' rendert, bleibt der reguläre Stop (notifyCallEnded)
        // aus und der Dienst klebte. Ein nativer Selbst-Stop-Watchdog (unabhängig vom
        // JS) beendet ihn nach einer großzügigen Maximaldauer. Jeder Start re-armt ihn.
        watchdog.removeCallbacks(selfStop)
        watchdog.postDelayed(selfStop, MAX_CALL_MS)
        isRunning = true
        // NOT_STICKY: Wird der Dienst vom System getötet, NICHT ohne Anruf neu
        // starten — der nächste Anruf startet ihn ohnehin frisch.
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        watchdog.removeCallbacks(selfStop)
        isRunning = false
        CallDiagStore.log(applicationContext, "fg-service:stopped", null)
        super.onDestroy()
    }

    private fun startInForeground(video: Boolean) {
        ensureChannel(this)
        val notif: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(applicationInfo.icon)
            .setColor(ContextCompat.getColor(this, R.color.aregoland_blue))
            .setContentTitle(getString(R.string.call_ongoing_title))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .setShowWhen(false)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                if (video && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
                }
                startForeground(NOTIF_ID, notif, type)
            } else {
                startForeground(NOTIF_ID, notif)
            }
        } catch (t: Throwable) {
            // Fehlt die Laufzeit-Permission (RECORD_AUDIO/CAMERA) oder verbietet die
            // Android-14-Hintergrund-Start-Regel den Start, lieber sauber aufgeben als
            // crashen — getUserMedia meldet den Fehler dann sichtbar in der WebView.
            Log.w(TAG, "startForeground failed", t)
            try { stopSelf() } catch (_: Throwable) {}
        }
    }

    companion object {
        private const val TAG = "AregoCallFgs"
        const val CHANNEL_ID = "aregoland_call_ongoing"
        const val NOTIF_ID = 0x0CA13
        const val EXTRA_VIDEO = "video"
        // Großzügige Obergrenze: ein realer Anruf bleibt darunter; der Watchdog ist
        // nur die Reißleine gegen einen nach Zombie-WebView klebenden Dienst.
        private const val MAX_CALL_MS = 4L * 60L * 60L * 1000L // 4 h

        /** Läuft der Dienst gerade? (prozessweit; same-process companion-Flag.) */
        @Volatile
        private var isRunning = false

        /**
         * Anruf-Vordergrunddienst starten (idempotent — erneuter Start aktualisiert nur
         * Typ/Watchdog). `video=true` deklariert zusätzlich den Kamera-Typ (Videoanruf).
         */
        fun start(ctx: Context, video: Boolean) {
            val i = Intent(ctx, CallForegroundService::class.java).putExtra(EXTRA_VIDEO, video)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    ctx.startForegroundService(i)
                } else {
                    ctx.startService(i)
                }
            } catch (t: Throwable) {
                Log.w(TAG, "start failed", t)
            }
        }

        /**
         * Dienst nur starten, wenn er NICHT schon läuft — ohne Typ-Herabstufung. Ein
         * über [start] mit Kamera-Typ laufender Video-Anruf wird so von einem späteren
         * Audio-Aufruf (notifyCallScreenVisible) nicht auf nur-Mikrofon zurückgesetzt.
         */
        fun ensureStarted(ctx: Context) {
            if (isRunning) return
            start(ctx, false)
        }

        /** Anruf-Vordergrunddienst stoppen (idempotent — kein Fehler, wenn nicht läuft). */
        fun stop(ctx: Context) {
            try {
                ctx.stopService(Intent(ctx, CallForegroundService::class.java))
            } catch (t: Throwable) {
                Log.w(TAG, "stop failed", t)
            }
        }

        private fun ensureChannel(ctx: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(CHANNEL_ID) != null) return
            val channel = NotificationChannel(
                CHANNEL_ID,
                ctx.getString(R.string.call_ongoing_channel_name),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = ctx.getString(R.string.call_ongoing_channel_desc)
                setShowBadge(false)
                setSound(null, null)
                enableVibration(false)
            }
            try {
                nm.createNotificationChannel(channel)
            } catch (t: Throwable) {
                Log.w(TAG, "createNotificationChannel failed", t)
            }
        }
    }
}
