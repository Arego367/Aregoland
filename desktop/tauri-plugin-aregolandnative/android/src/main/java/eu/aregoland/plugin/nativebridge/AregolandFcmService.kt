package eu.aregoland.plugin.nativebridge

import android.content.Intent
import android.util.Log
import androidx.localbroadcastmanager.content.LocalBroadcastManager
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject

/**
 * FCM-Wecksignal-Dienst der Tauri-Android-Hülle (Aufgabe 497p, Deckblatt 497).
 *
 * Empfängt das INHALTSLOSE Wecksignal des Signaling-Servers (Google-Push) und
 * neue/rotierte Tokens. Per Manifest-Merge (siehe AndroidManifest.xml dieses
 * Plugins) ins generierte gen/android-Projekt eingebunden — KEIN Eingriff ins
 * generierte Projekt (CEO 497g/497j B).
 *
 * EISERNE REGEL — der Push trägt KEINEN Inhalt: Der Server schickt nur Routing-
 * Metadaten (z.B. `_t`, `room`), nie Nachrichten/Namen. Dieser Dienst gibt sie
 * nur als Weck-Ereignis an die WebView weiter; die App baut daraufhin ihre
 * P2P-Verbindung neu auf und zieht die eigentliche (verschlüsselte) Nachricht
 * bzw. das Anruf-Offer ausschließlich über den P2P-Kanal nach.
 *
 * Bewusst MINIMAL (nur Wecksignal + Token): die SICHTBAREN Benachrichtigungen
 * (Anruf-Banner/Klingelton am Sperrbildschirm 497s, Nachrichten-/Rest-Parität
 * 497r) kommen in ihren eigenen Schritten dazu. Hier wird NICHTS Sichtbares
 * gepostet.
 *
 * Brücke wie in der alten Kotlin-Hülle: Dienst -> LocalBroadcast -> das Tauri-
 * Plugin ([AregolandNativePlugin]) hört darauf und feuert das Plugin-Event in
 * die WebView (`pushWakeup` / `fcmTokenChanged`). So bleibt der Dienst von der
 * (ggf. gar nicht lebenden) WebView entkoppelt.
 */
class AregolandFcmService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        Log.d(TAG, "onNewToken (len=${token.length})")
        PushTokenStore.setToken(applicationContext, token)
        LocalBroadcastManager.getInstance(applicationContext).sendBroadcast(
            Intent(ACTION_NEW_TOKEN).putExtra(EXTRA_TOKEN, token)
        )
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        // Nur die (inhaltslosen) Routing-Metadaten weiterreichen — die WebView
        // wacht auf, verbindet P2P neu und holt den eigentlichen Inhalt
        // verschlüsselt über den P2P-Kanal. Kein Server-Inhalt, keine sichtbare
        // Benachrichtigung in diesem Schritt.
        val payload = JSONObject().apply {
            remoteMessage.data.forEach { (k, v) -> put(k, v) }
        }
        LocalBroadcastManager.getInstance(applicationContext).sendBroadcast(
            Intent(ACTION_WAKEUP).putExtra(EXTRA_PAYLOAD, payload.toString())
        )
    }

    companion object {
        private const val TAG = "AregoFcmService"

        const val ACTION_NEW_TOKEN = "eu.aregoland.plugin.nativebridge.NEW_TOKEN"
        const val ACTION_WAKEUP = "eu.aregoland.plugin.nativebridge.WAKEUP"
        const val EXTRA_TOKEN = "token"
        const val EXTRA_PAYLOAD = "payload"
    }
}
