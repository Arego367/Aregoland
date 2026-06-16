package eu.aregoland.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject

/**
 * Baut die lokale Nachrichten-Benachrichtigung (Aufgabe 446d).
 *
 * Gegenstück zur Anruf-Benachrichtigung ([IncomingCallNotifier]), aber für
 * eingehende Chat-Nachrichten und mit anderem Verhalten:
 *  - Eigener Kanal IMPORTANCE_HIGH mit kurzem NACHRICHTEN-Ton
 *    (RingtoneManager.TYPE_NOTIFICATION, NICHT der Klingelton) und kurzer
 *    Vibration → meldet sich auch bei gesperrtem/geschlossenem Gerät, klingelt
 *    aber nicht durchgehend wie ein Anruf.
 *  - App-Icon-Zähler (setShowBadge) → ungelesene Nachrichten als Badge-Punkt.
 *  - Sperrbildschirm-Banner (VISIBILITY_PUBLIC), aber INHALTSFREI.
 *
 * Datensparsamkeit (446e, konsistent zur Anruf-Variante A): Im gesperrten/
 * beendeten Zustand gibt es keinen lebenden WebView, der Absender/Inhalt LOKAL
 * auflösen könnte — über Google/FCM läuft ohnehin nie ein Inhalt. Diese
 * Benachrichtigung ist daher bewusst generisch („Du hast eine neue Nachricht").
 * Tippen öffnet die App, die dann P2P neu verbindet, lokal entschlüsselt und den
 * echten Chat mit ungelesenen Nachrichten zeigt.
 *
 * Mehrere Nachrichten-Wecksignale in Folge fallen über die konstante
 * [MESSAGE_NOTIFICATION_ID] zu EINER Benachrichtigung zusammen (keine 10
 * einzelnen) — die genaue Bündelung pro Chat passiert in der App, sobald der
 * WebView wieder lebt.
 */
object MessageNotifier {
    const val MESSAGE_CHANNEL_ID = "aregoland_messages"
    // 448aj: Stiller Schwester-Kanal — genutzt, wenn der Nutzer „Töne" aus hat.
    // Kanäle können ihren Ton nach dem Anlegen nicht ändern, daher zwei Kanäle.
    const val MESSAGE_CHANNEL_SILENT_ID = "aregoland_messages_silent"
    // Konstant: alle inhaltsfreien Nachrichten-Wecksignale teilen sich eine
    // Benachrichtigung, damit nicht pro Push eine neue Zeile entsteht.
    const val MESSAGE_NOTIFICATION_ID = 0x05E7

    private const val REQ_OPEN = 0x30

    /**
     * 448bx: Chat-Kennung für den Tap auf die Nachrichten-Benachrichtigung. Steht
     * NICHT im Push (datensparsam) und NICHT auf dem Sperrbildschirm — die kurz
     * geweckte WebView reicht sie über [update] nach, sobald sie die Nachricht im
     * Hintergrund empfangen hat. Tippen trägt sie dann im Klick-Payload ans Web,
     * das exakt diesen Chat öffnet. Bleibt sie leer (Nachricht noch nicht da),
     * führt der Tap in die Menschen-Liste. @Volatile: gesetzt vom JS-Interface-
     * Thread ([update]), gelesen beim Bauen der Meldung.
     */
    @Volatile
    private var pendingChatId: String? = null

    /**
     * Zeigt die inhaltsfreie Nachrichten-Benachrichtigung. Aufruf nur, wenn die
     * App NICHT sichtbar ist (Hintergrund/gesperrt/beendet) — bei sichtbarer App
     * zeigt der WebView sein eigenes In-App-Banner (kein Doppel, wie beim Anruf).
     *
     * @param sound Töne-Schalter (448aj): false → stiller Kanal (kein Ton/keine
     *   Vibration), die Meldung erscheint aber weiterhin auf dem Sperrbildschirm.
     */
    fun show(ctx: Context, sound: Boolean = true) {
        // 446f: Läuft gerade eine Ruhezeit (eigen oder vom Verwalter gesetzt),
        // KEINE sichtbare/hörbare Nachrichten-Benachrichtigung am gesperrten
        // Gerät. Der Wakeup-Broadcast (P2P-Reconnect) ist schon raus; die
        // Nachricht wartet still, bis der Nutzer die App öffnet.
        if (QuietHoursStore.isQuietNow(ctx)) return
        val channelId = if (sound) MESSAGE_CHANNEL_ID else MESSAGE_CHANNEL_SILENT_ID
        ensureMessageChannel(ctx, sound)

        // 448bx: Frische generische Wecke — die Chat-Kennung der vorigen Meldung
        // verfällt; die WebView reicht für DIESE Welle eine neue über update() nach,
        // sobald sie die Nachricht empfangen hat. So öffnet ein Tap nie versehentlich
        // einen alten Chat, bevor der echte feststeht.
        pendingChatId = null

        // Inhaltsfreie Erst-Meldung — Absender/Inhalt stehen nicht im Push. Hat
        // der Nutzer die Chat-Vorschau (448aq) hochgestellt, reicht der kurz
        // geweckte WebView sie über update() nach.
        val notif = build(
            ctx, channelId,
            ctx.getString(R.string.app_name),
            ctx.getString(R.string.msg_notification_body),
        )

        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(MESSAGE_NOTIFICATION_ID, notif)
    }

    /**
     * 448aq: Reicht den REIN LOKAL aufgelösten Absender-Namen + Vorschau-Text an
     * die bereits gezeigte Nachrichten-Benachrichtigung nach (Gegenstück zu
     * [IncomingCallNotifier.updateCaller]). Aktualisiert NUR eine schon sichtbare
     * Meldung — wurde keine gezeigt (Master-Schalter aus, Ruhezeit), bleibt es
     * dabei. Leere Felder fallen auf den generischen Text zurück, sodass „nur
     * Name" (Stufe `sender`) den Inhalt weiterhin auslässt. `setOnlyAlertOnce`
     * sorgt dafür, dass das Nachreichen nicht erneut tönt/vibriert.
     *
     * 448bx: `chatId` wird — sofern gesetzt — für den Tap gemerkt, AUCH bei Stufe
     * „none" (wo Name/Text leer bleiben). Sie steht nie auf dem Sperrbildschirm,
     * nur im Klick-Payload, damit der Tap exakt diesen Chat öffnet.
     */
    fun update(ctx: Context, sender: String, preview: String, chatId: String = "") {
        if (sender.isBlank() && preview.isBlank() && chatId.isBlank()) return
        // Nichts nachreichen, wenn die generische Meldung gar nicht (mehr) hängt.
        if (!isShowing(ctx)) return
        // 448bx: Chat-Kennung für den Tap merken (auch wenn Name/Text leer sind).
        if (chatId.isNotBlank()) pendingChatId = chatId
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val sound = NotifPrefsStore.soundsEnabled(ctx)
        val channelId = if (sound) MESSAGE_CHANNEL_ID else MESSAGE_CHANNEL_SILENT_ID
        ensureMessageChannel(ctx, sound)

        val title = if (sender.isNotBlank()) sender else ctx.getString(R.string.app_name)
        val text = if (preview.isNotBlank()) preview else ctx.getString(R.string.msg_notification_body)
        nm.notify(MESSAGE_NOTIFICATION_ID, build(ctx, channelId, title, text))
    }

    /** Baut die Nachrichten-Benachrichtigung mit gegebenem Titel/Text. */
    private fun build(ctx: Context, channelId: String, title: String, text: String): Notification {
        // Tippen öffnet die App. Payload markiert die Quelle, damit der WebView
        // (sobald er lebt) zur Nachrichten-Ansicht navigieren kann — Inhalt steht
        // nicht im Push, der echte Chat entsteht erst nach dem P2P-Reconnect.
        // 448bx: Chat-Kennung mitgeben, sofern die WebView sie schon nachgereicht
        // hat (pendingChatId) — App.tsx öffnet damit exakt diesen Chat. Ohne sie
        // (Nachricht noch nicht empfangen) bleibt es bei {type:message}; der Tap
        // führt dann in die Menschen-Liste.
        val payload = JSONObject().put("type", "message").apply {
            pendingChatId?.takeIf { it.isNotBlank() }?.let { put("chatId", it) }
        }.toString()
        val click = Intent(ctx, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(AregolandFirebaseMessagingService.EXTRA_NOTIFICATION_PAYLOAD, payload)
        }
        val pi = PendingIntent.getActivity(
            ctx, REQ_OPEN, click,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        return NotificationCompat.Builder(ctx, channelId)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setColor(ContextCompat.getColor(ctx, R.color.aregoland_blue))
            .setContentTitle(title)
            .setContentText(text)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            // Folge-Wecksignale (und das Inhalt-Nachreichen) sollen nicht erneut
            // tönen/vibrieren — eine gesammelte Meldung reicht, bis der Nutzer sie
            // öffnet.
            .setOnlyAlertOnce(true)
            .setContentIntent(pi)
            .build()
    }

    /** Räumt die Nachrichten-Benachrichtigung weg (z. B. wenn der Nutzer die App öffnet). */
    fun cancel(ctx: Context) {
        // 448bx: Mit der Meldung verfällt auch die gemerkte Chat-Kennung.
        pendingChatId = null
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(MESSAGE_NOTIFICATION_ID)
    }

    /**
     * 448bv: Hängt gerade die Nachrichten-Benachrichtigung (generisch oder schon
     * nachgefüllt)? Der Entsperr-Empfänger (MainActivity, ACTION_USER_PRESENT)
     * weckt die WebView nur dann zum lokalen Nachreichen von Name/Text — hängt
     * keine Meldung, gäbe es nichts zu aktualisieren.
     */
    fun isShowing(ctx: Context): Boolean {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        return nm.activeNotifications.any { it.id == MESSAGE_NOTIFICATION_ID }
    }

    /**
     * 459f: Beide Nachrichten-Kanäle (mit/ohne Ton) im Voraus anlegen. Nötig, weil
     * der ZUVERLÄSSIGE Nachrichten-Push jetzt eine notification-Display-Message ist,
     * die das Android-SYSTEM direkt anzeigt (ohne die App zu wecken). Auf Android O+
     * zeigt das System eine FCM-Benachrichtigung NUR an, wenn ihr Kanal schon
     * existiert — sonst ginge die Meldung verloren. Wird in MainActivity.onCreate
     * aufgerufen.
     */
    fun ensureChannels(ctx: Context) {
        ensureMessageChannel(ctx, sound = true)
        ensureMessageChannel(ctx, sound = false)
    }

    private fun ensureMessageChannel(ctx: Context, sound: Boolean) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channelId = if (sound) MESSAGE_CHANNEL_ID else MESSAGE_CHANNEL_SILENT_ID
        if (nm.getNotificationChannel(channelId) != null) return

        val channel = NotificationChannel(
            channelId,
            ctx.getString(if (sound) R.string.msg_channel_name else R.string.msg_channel_silent_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = ctx.getString(R.string.msg_channel_desc)
            if (sound) {
                // Kurzer NACHRICHTEN-Ton (TYPE_NOTIFICATION) — bewusst NICHT der
                // Klingelton (TYPE_RINGTONE), den der Anruf-Kanal nutzt.
                val tone = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                val attrs = AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .build()
                setSound(tone, attrs)
                enableVibration(true)
                // Kurzer Doppel-Impuls — deutlich kürzer als das Anruf-Muster.
                vibrationPattern = longArrayOf(0, 250, 150, 250)
            } else {
                // 448aj: „Töne aus" → kein Ton, keine Vibration; die Meldung
                // erscheint trotzdem sichtbar auf dem Sperrbildschirm.
                setSound(null, null)
                enableVibration(false)
            }
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            setShowBadge(true)
        }
        nm.createNotificationChannel(channel)
    }
}
