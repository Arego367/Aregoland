package eu.aregoland.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.localbroadcastmanager.content.LocalBroadcastManager

/**
 * Empfaengt den "Ablehnen"-Tap der eingehenden-Anruf-Benachrichtigung (84b).
 *
 * Manifest-registriert, damit der Tap auch greift, wenn der App-Prozess
 * gerade nicht laeuft (das System startet den Prozess zur Zustellung).
 *
 * Aufgaben:
 *  1. Benachrichtigung abbrechen → stoppt Klingelton/Vibration sofort.
 *  2. Auflegen-Signal an die WebView/Frontend reichen — als LocalBroadcast an
 *     die (ggf. laufende) MainActivity, die es als
 *     "aregolandnative:call-rejected" in die WebView dispatcht. Lebt der
 *     Prozess nicht, gibt es nichts aufzulegen; der Anrufer laeuft in den
 *     Timeout.
 */
class CallActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != IncomingCallNotifier.ACTION_CALL_DECLINE) return
        val room = intent.getStringExtra(IncomingCallNotifier.EXTRA_CALL_ROOM) ?: ""
        val callType = intent.getStringExtra(IncomingCallNotifier.EXTRA_CALL_TYPE) ?: "audio"

        IncomingCallNotifier.cancel(context)

        val local = Intent(ACTION_CALL_REJECTED)
            .putExtra(IncomingCallNotifier.EXTRA_CALL_ROOM, room)
            .putExtra(IncomingCallNotifier.EXTRA_CALL_TYPE, callType)
        LocalBroadcastManager.getInstance(context).sendBroadcast(local)
    }

    companion object {
        const val ACTION_CALL_REJECTED = "eu.aregoland.app.CALL_REJECTED"
    }
}
