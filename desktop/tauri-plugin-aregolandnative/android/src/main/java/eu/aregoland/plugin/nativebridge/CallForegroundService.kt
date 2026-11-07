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
        val cameraTypeApplied = startInForeground(video)
        videoType = cameraTypeApplied
        CallDiagStore.log(applicationContext, "fg-service:started", "video=$video camType=$cameraTypeApplied")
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
        videoType = false
        CallDiagStore.log(applicationContext, "fg-service:stopped", null)
        super.onDestroy()
    }

    /**
     * @return true, wenn der Kamera-Typ tatsächlich deklariert wurde (bzw. auf
     * alten Androids ohne Typ-Mechanik nichts weiter nötig ist). false heißt:
     * Video angefragt, aber Kamera-Typ (noch) nicht setzbar — ein späterer
     * [ensureStarted]-Aufruf mit video=true versucht das Upgrade erneut.
     */
    private fun startInForeground(video: Boolean): Boolean {
        ensureChannel(this)
        val notif: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(applicationInfo.icon)
            .setColor(ContextCompat.getColor(this, R.color.aregoland_blue))
            .setContentTitle(NotifTextsStore.text(this, R.string.call_ongoing_title))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .setShowWhen(false)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                var camApplied = false
                // 892 (Diagnose): Fehlt RECORD_AUDIO, weist Android ab Version 14
                // den Start mit Mikrofon-Typ zurueck — der Dienst stirbt unten im
                // Catch und der Anruf bleibt tonlos. Bisher stand dazu nur ein
                // Log.w im Systemprotokoll, das am Geraet niemand sieht. Der
                // Zustand gehoert in dieselbe Anruf-Diagnose wie alles andere,
                // sonst ist „es klingelt, aber niemand hoert etwas" nicht
                // nachvollziehbar. Der Kamera-Typ darueber wird laengst so
                // geprueft — das hier zieht das Mikrofon gleich.
                //
                // NUR ab Android 14 (UPSIDE_DOWN_CAKE) melden: davor startet der
                // Dienst auch ohne RECORD_AUDIO ganz normal. Ein Eintrag dort
                // wuerde etwas Falsches behaupten — und eine Diagnose, die luegt,
                // ist schlimmer als gar keine, weil die Fehlersuche ihr glaubt.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
                    ContextCompat.checkSelfPermission(this, android.Manifest.permission.RECORD_AUDIO) !=
                    android.content.pm.PackageManager.PERMISSION_GRANTED
                ) {
                    CallDiagStore.log(
                        applicationContext,
                        "fg-service:no-mic-permission",
                        "RECORD_AUDIO fehlt — Vordergrunddienst startet nicht, Anruf bleibt ohne Ton",
                    )
                }
                // Kamera-Typ nur deklarieren, wenn die CAMERA-Laufzeit-Permission
                // schon erteilt ist — ab Android 14 wirft startForeground sonst eine
                // SecurityException und der Dienst stürbe KOMPLETT (auch Mikrofon weg).
                // Beim allerersten Video-Anruf (Permission-Dialog kommt erst mit
                // getUserMedia) startet der Dienst also mic-only; sobald der lokale
                // Video-Stream steht, reicht die WebView den Video-Typ nach (669).
                if (video && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
                    ContextCompat.checkSelfPermission(this, android.Manifest.permission.CAMERA) ==
                        android.content.pm.PackageManager.PERMISSION_GRANTED
                ) {
                    type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
                    camApplied = true
                }
                startForeground(NOTIF_ID, notif, type)
                return if (video) camApplied else false
            } else {
                // Vor Android 10 gibt es keine FGS-Typen — nichts weiter deklarierbar.
                startForeground(NOTIF_ID, notif)
                return video
            }
        } catch (t: Throwable) {
            // Fehlt die Laufzeit-Permission (RECORD_AUDIO/CAMERA) oder verbietet die
            // Android-14-Hintergrund-Start-Regel den Start, lieber sauber aufgeben als
            // crashen — getUserMedia meldet den Fehler dann sichtbar in der WebView.
            // 892: zusaetzlich in die Anruf-Diagnose, nicht nur ins Systemprotokoll.
            // Ab Ziel-API-Level 35/36 zieht Android die Hintergrund-Start-Regeln
            // weiter an; scheitert der Dienst kuenftig haeufiger, muss man das am
            // Geraet ablesen koennen statt es zu erraten.
            Log.w(TAG, "startForeground failed", t)
            try {
                CallDiagStore.log(
                    applicationContext,
                    "fg-service:start-failed",
                    "${t.javaClass.simpleName}: ${t.message}",
                )
            } catch (_: Throwable) {}
            try { stopSelf() } catch (_: Throwable) {}
            return false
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
         * Von außen abfragbar (Weckruf-Auftauen im Plugin): läuft gerade ein
         * Anruf-Vordergrunddienst? Dann darf das Wieder-Einfrieren der WebView
         * (pauseTimers wirkt prozessweit!) NICHT feuern.
         */
        fun isActive(): Boolean = isRunning

        /**
         * Läuft der Dienst mit tatsächlich DEKLARIERTEM Kamera-Typ? (669: Ohne den
         * Kamera-Typ entzieht Android der App beim Minimieren die Kamera — der
         * Video-Anruf bricht ab. Mikrofon-Typ allein hält nur den Ton.)
         */
        @Volatile
        private var videoType = false

        /**
         * Anruf-Vordergrunddienst starten (idempotent — erneuter Start aktualisiert nur
         * Typ/Watchdog). `video=true` deklariert zusätzlich den Kamera-Typ (Videoanruf).
         */
        fun start(ctx: Context, video: Boolean) {
            // 4386: without RECORD_AUDIO, Android 14+ refuses the microphone type —
            // #193 showed the start tried anyway and ending in a SecurityException
            // (and a service started by startForegroundService that never reaches
            // startForeground risks the system's timeout crash). Not started at all
            // then; once getUserMedia has the permission, the WebView calls again
            // (notifyCallScreenVisible when the local audio stands) and it starts.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
                ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.RECORD_AUDIO) !=
                android.content.pm.PackageManager.PERMISSION_GRANTED
            ) {
                try {
                    CallDiagStore.log(
                        ctx.applicationContext,
                        "fg-service:no-mic-permission",
                        "RECORD_AUDIO fehlt — Vordergrunddienst wartet auf die Mikrofon-Freigabe",
                    )
                } catch (_: Throwable) {}
                return
            }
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
         * Dienst sicherstellen — ohne Typ-Herabstufung, aber MIT Typ-Aufwertung (669):
         *  - läuft er nicht → mit dem angefragten Typ starten,
         *  - läuft er mic-only und `video=true` → erneuter Start deklariert den
         *    Kamera-Typ nach (Video-Anruf in der offenen App angenommen/gestartet —
         *    sonst entzieht Android beim Minimieren die Kamera),
         *  - läuft er schon mit Kamera-Typ → nichts tun (ein Audio-Aufruf wie
         *    notifyCallScreenVisible ohne video stuft NICHT auf nur-Mikrofon herab).
         */
        fun ensureStarted(ctx: Context, video: Boolean = false) {
            if (isRunning && (videoType || !video)) return
            start(ctx, video)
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
                NotifTextsStore.text(ctx, R.string.call_ongoing_channel_name),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = NotifTextsStore.text(ctx, R.string.call_ongoing_channel_desc)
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
