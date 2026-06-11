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
import androidx.core.app.Person
import androidx.core.content.ContextCompat

/**
 * Baut die vollwertige eingehende-Anruf-Benachrichtigung (Aufgabe 84b).
 *
 * Variante A (datensparsam, vom CEO gesetzt): der Push enthaelt KEINEN Namen
 * und KEIN Foto — nur "jemand ruft an" + Raum-Kennung. Titel ist generisch
 * ("Eingehender Anruf"), die Person traegt keinen echten Namen. Name/Foto
 * erscheinen erst, sobald die WebView verbunden ist (In-App-Anrufscreen).
 *
 * Technik:
 *  - Eigener Kanal IMPORTANCE_HIGH mit Klingelton (Ringtone-Audio-Attribute)
 *    und Vibration → klingelt auch bei gesperrtem/geschlossenem Geraet.
 *  - CallStyle.forIncomingCall (ab API 31) mit Annehmen/Ablehnen; auf aelteren
 *    Versionen Fallback auf normale Notification-Actions.
 *  - Full-Screen-Intent zeigt — bei gesperrtem/dunklem Bildschirm — die App
 *    ueber dem Sperrbildschirm (USE_FULL_SCREEN_INTENT im Manifest). Das
 *    Full-Screen-Ziel ist die App im NEUTRALEN "eingehend"-Zustand, NICHT
 *    Annehmen: der Nutzer entscheidet ueber die Knoepfe der Benachrichtigung
 *    bzw. das In-App-Banner.
 */
object IncomingCallNotifier {
    const val CALL_CHANNEL_ID = "aregoland_calls"
    // Konstant: es kann immer nur ein eingehender Anruf zugleich klingeln.
    const val CALL_NOTIFICATION_ID = 0x0CA11

    const val ACTION_CALL_INCOMING = "eu.aregoland.app.CALL_INCOMING"
    const val ACTION_CALL_ACCEPT = "eu.aregoland.app.CALL_ACCEPT"
    const val ACTION_CALL_DECLINE = "eu.aregoland.app.CALL_DECLINE"
    const val EXTRA_CALL_ROOM = "call_room"
    const val EXTRA_CALL_TYPE = "call_type"

    private const val REQ_FULLSCREEN = 0x20
    private const val REQ_ACCEPT = 0x21
    private const val REQ_DECLINE = 0x22

    fun show(ctx: Context, room: String, callType: String) {
        ensureCallChannel(ctx)

        // Full-Screen / Anzeige: App im neutralen "eingehend"-Zustand oeffnen.
        val fullScreenPi = activityPendingIntent(ctx, REQ_FULLSCREEN, ACTION_CALL_INCOMING, room, callType)
        // Annehmen → App oeffnen und in den Anruf springen.
        val acceptPi = activityPendingIntent(ctx, REQ_ACCEPT, ACTION_CALL_ACCEPT, room, callType)
        // Ablehnen → Broadcast (kein Activity-Start), schickt Auflegen-Signal.
        val declinePi = declinePendingIntent(ctx, room, callType)

        val caller = Person.Builder()
            .setName(ctx.getString(R.string.call_incoming_title))
            .setImportant(true)
            .build()

        val builder = NotificationCompat.Builder(ctx, CALL_CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setColor(ContextCompat.getColor(ctx, R.color.aregoland_blue))
            .setContentTitle(ctx.getString(R.string.call_incoming_title))
            .setContentText(roomLabel(ctx, room))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            // Aufgabe 424n: Sicherheitsnetz — sollte der „Anrufer hat aufgelegt"-
            // Wegräum-Push verloren gehen, verstummt die Benachrichtigung nach 35s
            // von selbst (etwas über dem 30s-Klingel-Timeout der App), statt endlos
            // weiterzuklingeln.
            .setTimeoutAfter(35_000L)
            .setContentIntent(fullScreenPi)
            .setFullScreenIntent(fullScreenPi, true)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setStyle(
                NotificationCompat.CallStyle.forIncomingCall(caller, declinePi, acceptPi)
            )
        } else {
            // Aeltere Versionen kennen keinen CallStyle: zwei Actions + Person
            // im Builder reichen fuer Klingeln, Sperrbildschirm und Knoepfe.
            builder
                .addPerson(caller)
                .addAction(0, ctx.getString(R.string.call_decline), declinePi)
                .addAction(0, ctx.getString(R.string.call_accept), acceptPi)
        }

        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(CALL_NOTIFICATION_ID, builder.build())
    }

    fun cancel(ctx: Context) {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(CALL_NOTIFICATION_ID)
    }

    private fun activityPendingIntent(
        ctx: Context, requestCode: Int, action: String, room: String, callType: String,
    ): PendingIntent {
        val intent = Intent(ctx, MainActivity::class.java).apply {
            this.action = action
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(EXTRA_CALL_ROOM, room)
            putExtra(EXTRA_CALL_TYPE, callType)
        }
        return PendingIntent.getActivity(
            ctx, requestCode, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun declinePendingIntent(ctx: Context, room: String, callType: String): PendingIntent {
        val intent = Intent(ctx, CallActionReceiver::class.java).apply {
            action = ACTION_CALL_DECLINE
            putExtra(EXTRA_CALL_ROOM, room)
            putExtra(EXTRA_CALL_TYPE, callType)
        }
        return PendingIntent.getBroadcast(
            ctx, REQ_DECLINE, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun roomLabel(ctx: Context, room: String): String {
        // Variante A: keine Inhalte — nur eine kurze, technische Raum-Kennung.
        val short = if (room.length > 12) room.take(12) + "…" else room
        return if (short.isEmpty()) ctx.getString(R.string.call_incoming_title)
        else ctx.getString(R.string.call_incoming_room, short)
    }

    private fun ensureCallChannel(ctx: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CALL_CHANNEL_ID) != null) return

        val ringtone = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
        val attrs = AudioAttributes.Builder()
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .build()
        val channel = NotificationChannel(
            CALL_CHANNEL_ID,
            ctx.getString(R.string.call_channel_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = ctx.getString(R.string.call_channel_desc)
            setSound(ringtone, attrs)
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 800, 600, 800, 600, 800)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            setShowBadge(true)
        }
        nm.createNotificationChannel(channel)
    }
}
