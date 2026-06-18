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
 */
object RingtonePlayer {
    private const val TAG = "AregoRingtone"
    private var player: MediaPlayer? = null

    @Synchronized
    fun start(ctx: Context) {
        stopLocked()
        val uri = RingtoneManager.getActualDefaultRingtoneUri(ctx, RingtoneManager.TYPE_RINGTONE)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            ?: return
        try {
            val mp = MediaPlayer()
            mp.setAudioAttributes(
                AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .build()
            )
            mp.setDataSource(ctx, uri)
            mp.isLooping = true
            mp.setOnPreparedListener {
                // Race: stop() koennte zwischen prepareAsync und prepared liegen.
                synchronized(this) { if (player === it) it.start() }
            }
            mp.setOnErrorListener { _, what, extra ->
                Log.w(TAG, "MediaPlayer error what=$what extra=$extra"); true
            }
            player = mp
            mp.prepareAsync()
        } catch (t: Throwable) {
            Log.w(TAG, "start failed", t)
            stopLocked()
        }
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
