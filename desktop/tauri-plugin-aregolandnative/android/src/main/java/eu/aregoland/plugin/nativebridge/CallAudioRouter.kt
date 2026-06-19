package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.util.Log

/**
 * Deterministisches Anruf-Ton-Routing ueber den nativen AudioManager
 * (Aufgabe 504o, Deckblatt 504).
 *
 * Hintergrund: Die WebRTC-Wiedergabe in der Android-System-WebView landet
 * unbestimmt mal auf dem Ohr-Hoerer, mal auf dem Lautsprecher — die Web-Plattform
 * bietet KEINE API, um die Audio-Route zu steuern. Aras' Wunsch (504m): ein Anruf
 * startet IMMER als normales Telefonat (Ohr-Hoerer), mit einem Knopf zum
 * Umschalten auf Lautsprecher. Das geht nur nativ.
 *
 * Aufruf ueber den Plugin-Befehl set_call_audio_mode (bridge.ts ->
 * nativeSetCallAudioMode):
 *  - active=true:  AudioManager-Modus MODE_IN_COMMUNICATION (Telefonat-Routing,
 *                  aktiviert Hardware-Echo-Cancellation/AGC) + Route auf Hoerer
 *                  bzw. Lautsprecher.
 *  - active=false: Route freigeben (clearCommunicationDevice/setSpeakerphoneOn(false))
 *                  und zurueck auf MODE_NORMAL — beim Auflegen.
 *
 * Ab API 31 (Android 12) ueber setCommunicationDevice(TYPE_BUILTIN_EARPIECE/
 * _BUILTIN_SPEAKER); darunter ueber das deprecated setSpeakerphoneOn (das in
 * MODE_IN_COMMUNICATION zwischen Hoerer und Lautsprecher schaltet). AudioManager
 * ist ein Plattform-Dienst des OS — keine Fremd-Lib (eiserne Regel erfuellt).
 */
object CallAudioRouter {
    private const val TAG = "AregoCallAudio"

    /**
     * Setzt den Anruf-Audio-Modus. [active]=true schaltet auf Telefonat-Routing
     * und legt die Route auf Lautsprecher ([speaker]=true) bzw. Ohr-Hoerer
     * ([speaker]=false). [active]=false gibt die Route frei und stellt den
     * Normal-Modus wieder her.
     */
    @Synchronized
    fun setMode(ctx: Context, active: Boolean, speaker: Boolean) {
        val am = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        try {
            if (active) {
                am.mode = AudioManager.MODE_IN_COMMUNICATION
                routeTo(am, speaker)
            } else {
                clearRoute(am)
                am.mode = AudioManager.MODE_NORMAL
            }
        } catch (t: Throwable) {
            Log.w(TAG, "setMode(active=$active, speaker=$speaker) failed", t)
        }
    }

    private fun routeTo(am: AudioManager, speaker: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val targetType = if (speaker) {
                AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
            } else {
                AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
            }
            val device = am.availableCommunicationDevices.firstOrNull { it.type == targetType }
            if (device != null) {
                am.clearCommunicationDevice()
                am.setCommunicationDevice(device)
            } else {
                // Kein eingebautes Ziel (z.B. Tablet ohne Ohr-Hoerer) — Fallback.
                @Suppress("DEPRECATION")
                am.isSpeakerphoneOn = speaker
            }
        } else {
            @Suppress("DEPRECATION")
            am.isSpeakerphoneOn = speaker
        }
    }

    private fun clearRoute(am: AudioManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            am.clearCommunicationDevice()
        } else {
            @Suppress("DEPRECATION")
            am.isSpeakerphoneOn = false
        }
    }
}
