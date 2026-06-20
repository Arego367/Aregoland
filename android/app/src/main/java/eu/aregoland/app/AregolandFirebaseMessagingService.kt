package eu.aregoland.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.localbroadcastmanager.content.LocalBroadcastManager
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject

/**
 * Empfaengt FCM-Pushes und neue Tokens.
 *
 * Zwei Modi:
 *  - Stiller Wakeup (nur data-Payload, ohne notification) → keine sichtbare
 *    Notification, statt dessen wird die Bruecke in die WebView getriggert
 *    (App soll Inbox/P2P-Verbindung neu pruefen).
 *  - Sichtbare Push (notification-Payload oder data.title/body) →
 *    Android-Notification anzeigen, Click oeffnet MainActivity mit
 *    Deep-Link-Daten als Intent-Extras.
 *
 * Inhalte sind irrelevant fuer die Plattform — Aregoland-Pushes enthalten
 * grundsaetzlich keine Nachrichteninhalte (P2P-Prinzip), nur Metadaten zum
 * Routing (z. B. Raum-ID).
 */
class AregolandFirebaseMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        Log.d(TAG, "onNewToken (len=${token.length})")
        PushTokenStore.setToken(applicationContext, token)
        val intent = Intent(ACTION_NEW_TOKEN).putExtra(EXTRA_TOKEN, token)
        LocalBroadcastManager.getInstance(applicationContext).sendBroadcast(intent)
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        val data = remoteMessage.data
        val notification = remoteMessage.notification
        val payload = JSONObject().apply {
            data.forEach { (k, v) -> put(k, v) }
        }

        if (data["_t"] == "callcancel") {
            // Aufgabe 424n: Der Anrufer hat aufgelegt, BEVOR angenommen wurde —
            // die noch klingelnde Anruf-Benachrichtigung wegräumen, sonst klingelt
            // das geschlossene/gesperrte Gerät endlos weiter.
            IncomingCallNotifier.cancel(applicationContext)
            // 440r: Falls ein natives Anruf-Deckblatt über dem Sperrbildschirm
            // steht, der (ggf. lebenden) MainActivity Bescheid geben, damit sie es
            // wegräumt — sonst bleibt es nach dem Auflegen hängen.
            LocalBroadcastManager.getInstance(applicationContext)
                .sendBroadcast(Intent(ACTION_CALL_CANCELLED))
            // 508a: Auch die (ggf. im Hintergrund lebende) WebView wecken und das
            // inhaltslose {_t:'callcancel', room} weiterreichen — bekam sie den Offer
            // schon über P2P, klingelt ihr eigenes In-App-Banner sonst weiter (das
            // P2P-hangup erreicht ein wieder eingeschlafenes Gerät nicht). Der
            // Web-Hörer räumt das Banner darauf weg (Geister-Klingeln).
            LocalBroadcastManager.getInstance(applicationContext)
                .sendBroadcast(Intent(ACTION_WAKEUP).putExtra(EXTRA_PAYLOAD, payload.toString()))
            return
        }

        if (data["_t"] == "wakeup" && data["kind"] == "message") {
            // Immer zuerst die WebView wecken (P2P-Reconnect → Nachricht wird
            // verschlüsselt nachgezogen, In-App-Banner bei sichtbarer App).
            val wake = Intent(ACTION_WAKEUP).putExtra(EXTRA_PAYLOAD, payload.toString())
            LocalBroadcastManager.getInstance(applicationContext).sendBroadcast(wake)

            if (notification != null) {
                // 459f: ZUVERLÄSSIGE anonyme Anzeige. Der Server schickte eine
                // notification-Display-Message (Stufe 'none', Nachrichten an, keine
                // Ruhezeit) — die zeigt das Android-SYSTEM am gesperrten/beendeten
                // Gerät DIREKT an (onMessageReceived läuft dann gar nicht). Hier
                // landet sie nur bei sichtbarer App; dann reicht das In-App-Banner,
                // wir posten NICHTS Eigenes (kein Doppel).
                return
            }

            // Stilles data-Wecksignal (Opt-in-Stufe 'sender'/'full', ODER vom
            // Server app-seitig zu filtern: Nachrichten aus / Ruhezeit). Bisheriger
            // 446d-Pfad: ist die App NICHT sichtbar, postet der Dienst selbst eine
            // (zunächst inhaltsfreie) Benachrichtigung; den Absender/Text füllt der
            // kurz geweckte WebView bei Stufe 'sender'/'full' rein LOKAL nach. Nur
            // wenn Push UND Nachrichten an sind; „Töne aus" → stiller Kanal;
            // Ruhezeit prüft MessageNotifier.show() selbst.
            if (!MainActivity.isAppVisible.get()
                && NotifPrefsStore.pushEnabled(applicationContext)
                && NotifPrefsStore.messagesEnabled(applicationContext)
            ) {
                MessageNotifier.show(applicationContext, NotifPrefsStore.soundsEnabled(applicationContext))
            }
            return
        }

        if (data["_t"] == "call") {
            // Eingehender Anruf (Aufgabe 84b). Variante A: der Push traegt nur
            // Routing-Metadaten (room + optional callType), KEINEN Namen/Foto.
            // Vollwertige Anruf-Benachrichtigung (Klingelton, Sperrbildschirm,
            // Annehmen/Ablehnen) statt einer normalen Notification.
            val room = data["room"] ?: ""
            val callType = data["callType"] ?: "audio"
            // 440: Ist die App sichtbar offen, zeigt sie ihr eigenes In-App-
            // Klingel-Banner, sobald das WebRTC-Offer ueber den verschluesselten
            // Kanal ankommt. Dann KEINE native Anruf-Notification — sonst stuenden
            // System-Benachrichtigung UND In-App-Banner doppelt nebeneinander
            // (Aras: „Handy-Toast zeigt Anruf, aber nicht in der App wenn offen").
            // Nur bei nicht sichtbarer App (Hintergrund/gesperrt) die native
            // Anruf-Benachrichtigung zeigen.
            // 448aj: …und nur, wenn der Nutzer Push UND Anrufe nicht abgeschaltet
            // hat. Der Wakeup-Broadcast unten läuft trotzdem, damit eine offene
            // App den Anruf weiterhin über ihr eigenes Banner annehmen kann.
            if (!MainActivity.isAppVisible.get()
                && NotifPrefsStore.pushEnabled(applicationContext)
                && NotifPrefsStore.callsEnabled(applicationContext)
            ) {
                IncomingCallNotifier.show(applicationContext, room, callType)
            }
            // Zusaetzlich die (ggf. lebende) WebView wecken, damit P2P sich neu
            // verbindet und das WebRTC-Offer ankommt — dieselbe Bruecke wie der
            // stille Wakeup. Ist der Prozess tot, holt MainActivity das Offer
            // nach dem Annehmen ueber den normalen Verbindungsaufbau.
            val wake = Intent(ACTION_WAKEUP).putExtra(EXTRA_PAYLOAD, payload.toString())
            LocalBroadcastManager.getInstance(applicationContext).sendBroadcast(wake)
        } else if (notification != null || data.containsKey("title") || data.containsKey("body")) {
            val title = notification?.title ?: data["title"] ?: getString(R.string.app_name)
            val body  = notification?.body  ?: data["body"]  ?: ""
            showNotification(title, body, payload)
        } else {
            // Stiller Wakeup OHNE kind=='message' (z.B. Kalender-Reminder, sonstige
            // Trigger) — Bruecke in die WebView triggern. Ein lebender WebView
            // verbindet P2P neu / prueft seinen lokalen Speicher. Der NACHRICHTEN-
            // Wakeup wird oben (459f) gesondert behandelt.
            val intent = Intent(ACTION_WAKEUP).putExtra(EXTRA_PAYLOAD, payload.toString())
            LocalBroadcastManager.getInstance(applicationContext).sendBroadcast(intent)
        }
    }

    private fun showNotification(title: String, body: String, payload: JSONObject) {
        ensureChannel(applicationContext)

        val click = Intent(applicationContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_NOTIFICATION_PAYLOAD, payload.toString())
        }
        val pi = PendingIntent.getActivity(
            applicationContext,
            payload.toString().hashCode(),
            click,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notif = NotificationCompat.Builder(applicationContext, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()

        val nm = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(payload.toString().hashCode(), notif)
    }

    companion object {
        private const val TAG = "AregoFcmService"
        const val CHANNEL_ID = "aregoland_default"

        const val ACTION_NEW_TOKEN = "eu.aregoland.app.NEW_TOKEN"
        const val ACTION_WAKEUP    = "eu.aregoland.app.WAKEUP"
        // 440r: Anrufer hat vor dem Annehmen aufgelegt → Sperrbildschirm-Deckblatt wegräumen.
        const val ACTION_CALL_CANCELLED = "eu.aregoland.app.CALL_CANCELLED"
        const val EXTRA_TOKEN      = "token"
        const val EXTRA_PAYLOAD    = "payload"
        const val EXTRA_NOTIFICATION_PAYLOAD = "notification_payload"

        fun ensureChannel(ctx: Context) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                    val channel = NotificationChannel(
                        CHANNEL_ID,
                        ctx.getString(R.string.app_name),
                        NotificationManager.IMPORTANCE_DEFAULT
                    )
                    nm.createNotificationChannel(channel)
                }
            }
        }
    }
}
