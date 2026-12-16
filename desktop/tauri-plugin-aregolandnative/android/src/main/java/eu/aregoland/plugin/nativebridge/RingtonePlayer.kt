package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.util.Log

/**
 * Spielt den STANDARD-Klingelton des Geraets (RingtoneManager TYPE_RINGTONE)
 * geloopt ab — fuer das In-App-Anruf-Banner im Vordergrund (Aufgabe 440f,
 * portiert fuer die Tauri-Huelle in Aufgabe 497s).
 *
 * Hintergrund/gesperrt klingelt die System-Anruf-Benachrichtigung bereits mit
 * genau diesem Standard-Ton (siehe [IncomingCallNotifier]). Im Vordergrund zeigt
 * die App ihr eigenes Banner OHNE System-Benachrichtigung — damit es dort
 * GENAUSO klingt wie der gewohnte Handy-Klingelton (statt eines synthetisierten
 * Eigenbau-Tons, der wie ein Warnton wirkte), spielt dieser Player denselben
 * Standard-Klingelton ab. Aufruf ueber die Plugin-Befehle start_ringtone /
 * stop_ringtone (call-tone.ts -> nativeStartRingtone/nativeStopRingtone).
 *
 * MediaPlayer statt Ringtone: zuverlaessiges Loopen ueber alle API-Level
 * (Ringtone.isLooping erst ab API 28). USAGE_NOTIFICATION_RINGTONE legt den Ton
 * auf den Klingel-Stream — die App-Logik (Ruhezeiten/Stumm) entscheidet bereits
 * im WebView, ob ueberhaupt gestartet wird.
 *
 * 6216: ONE call = ONE ringtone. Over the lock screen the system call
 * notification stays (it is the only channel there) and rang with its own
 * channel sound while this player rang the same tone a moment later — two
 * offset rings that sound like the call came twice. Whoever rings second hands
 * the sound to one source: starting here silences a ringing call notification
 * ([IncomingCallNotifier.silenceForInAppRing]), and a notification posted while
 * this player runs goes out on the silent channel ([isActive]).
 */
object RingtonePlayer {
    private const val TAG = "AregoRingtone"
    private var player: MediaPlayer? = null

    /** 6216: is the in-app ringtone ringing now (read by IncomingCallNotifier). */
    @Synchronized
    fun isActive(): Boolean = player != null

    /** 6216x: why the last start rang nothing (null = it rang); read by CallRingProbe. */
    @Volatile
    var lastError: String? = null
        private set

    /** 6478: the reason [lastError] names when the phone has no ringtone chosen. */
    const val NO_RINGTONE = "no ringtone chosen on this phone"

    /** 6478: has the person chosen a ringtone at all (not „None")? Read by CallRingProbe. */
    fun hasChosenRingtone(ctx: Context): Boolean =
        try { RingtoneManager.getActualDefaultRingtoneUri(ctx, RingtoneManager.TYPE_RINGTONE) != null } catch (_: Throwable) { true }

    @Synchronized
    fun start(ctx: Context) {
        stopLocked()
        // 6216x: the person's chosen ringtone first, then the system default —
        // a chosen tone that cannot be opened (moved file, no read right) must
        // not leave the call silent in the app. Each failure is named in the
        // call diagnosis instead of only in logcat.
        // 6478: no chosen ringtone (the phone's ringtone set to „None") is the
        // person's choice of silence — the system call notification resolves
        // the same default to nothing and stays silent too. Then the app rings
        // nothing as well, and says so instead of failing on the default uri.
        val chosen = hasChosenRingtone(ctx)
        if (!chosen) {
            lastError = NO_RINGTONE
            CallDiagStore.log(ctx, "ring:no-ringtone", "phone ringtone is None — call stays silent")
            return
        }
        val candidates = listOfNotNull(
            RingtoneManager.getActualDefaultRingtoneUri(ctx, RingtoneManager.TYPE_RINGTONE),
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
        ).distinct()
        val failures = mutableListOf<String>()
        for (uri in candidates) {
            try {
                val mp = MediaPlayer()
                try {
                    mp.setAudioAttributes(
                        AudioAttributes.Builder()
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                            .build()
                    )
                    mp.setDataSource(ctx, uri)
                } catch (t: Throwable) {
                    try { mp.release() } catch (_: Throwable) {}
                    throw t
                }
                mp.isLooping = true
                mp.setOnPreparedListener {
                    // Race: stop() koennte zwischen prepareAsync und prepared liegen.
                    synchronized(this) { if (player === it) it.start() }
                }
                mp.setOnErrorListener { _, what, extra ->
                    Log.w(TAG, "MediaPlayer error what=$what extra=$extra")
                    CallDiagStore.log(ctx, "ring:player-error", "what=$what extra=$extra")
                    true
                }
                player = mp
                mp.prepareAsync()
                lastError = null
                // 6216: the system call notification must not ring alongside.
                IncomingCallNotifier.silenceForInAppRing(ctx)
                return
            } catch (t: Throwable) {
                Log.w(TAG, "start failed for ${uri.scheme}://${uri.authority}", t)
                stopLocked()
                failures += "${uri.scheme}://${uri.authority} ${t.javaClass.simpleName}"
            }
        }
        lastError = failures.joinToString("; ")
        CallDiagStore.log(ctx, "ring:start-failed", lastError)
    }

    @Synchronized
    fun stop() = stopLocked()

    private fun stopLocked() {
        player?.let {
            try { if (it.isPlaying) it.stop() } catch (_: Throwable) {}
            try { it.release() } catch (_: Throwable) {}
        }
        player = null
    }
}
