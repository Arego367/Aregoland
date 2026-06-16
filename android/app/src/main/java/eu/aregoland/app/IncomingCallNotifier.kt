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
 * und KEIN Foto — nur "jemand ruft an" + Routing-Metadaten. Titel ist generisch
 * ("Eingehender Anruf"), die Person traegt keinen echten Namen, der Untertitel
 * nennt nur die Anruf-Art ("Sprachanruf"/"Videoanruf"). Name/Foto erscheinen
 * erst, sobald die WebView verbunden ist (In-App-Anrufscreen).
 *
 * 460a: Die rohe Raum-Kennung wird NICHT mehr angezeigt — sie sah aus wie eine
 * Geraete-ID und hatte fuer den Nutzer keinen Wert (Forgejo #26).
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

    // 440y: Daten des aktuell klingelnden Anrufs, damit updateCaller() die
    // Benachrichtigung mit dem (lokal aufgelösten) Anrufer-Namen neu bauen kann,
    // ohne dass der Aufrufer room/callType erneut kennen muss.
    private var currentRoom: String? = null
    private var currentCallType: String = "audio"
    private var currentCallerName: String? = null

    fun show(ctx: Context, room: String, callType: String) {
        currentRoom = room
        currentCallType = callType
        currentCallerName = null
        buildAndNotify(ctx, room, callType, null)
    }

    /**
     * 440y: Anrufer-Namen nachreichen. Die WebView löst ihn REIN lokal auf
     * (Kontakt/Profil) und meldet ihn über die NativeBridge — er steht nie im
     * Push. Greift nur, solange ein Anruf klingelt; baut die Benachrichtigung mit
     * dem Namen als Titel neu, damit dort steht, WER anruft.
     */
    fun updateCaller(ctx: Context, name: String) {
        val room = currentRoom ?: return
        if (name.isBlank() || name == currentCallerName) return
        currentCallerName = name
        buildAndNotify(ctx, room, currentCallType, name)
    }

    private fun buildAndNotify(ctx: Context, room: String, callType: String, callerName: String?) {
        ensureCallChannel(ctx)

        // Full-Screen / Anzeige: App im neutralen "eingehend"-Zustand oeffnen.
        val fullScreenPi = activityPendingIntent(ctx, REQ_FULLSCREEN, ACTION_CALL_INCOMING, room, callType)
        // Annehmen → App oeffnen und in den Anruf springen.
        val acceptPi = activityPendingIntent(ctx, REQ_ACCEPT, ACTION_CALL_ACCEPT, room, callType)
        // 448ab: Ablehnen → wie Annehmen ein Activity-Start (frueher ein
        // LocalBroadcast). Der Broadcast erreichte die WebView NUR, solange die
        // App im Vordergrund lief — genau dann wird diese Benachrichtigung aber gar
        // nicht gezeigt. Folge: bei geschlossener/gesperrter App lief das Ablehnen
        // ins Leere, der Anrufer bekam nichts mit (Aras 448ab). Als Activity-Start
        // bringt MainActivity die WebView hoch, die das Ablehnen samt Reject-Push
        // an den Anrufer sendet — und schickt sich danach selbst in den Hintergrund.
        val declinePi = activityPendingIntent(ctx, REQ_DECLINE, ACTION_CALL_DECLINE, room, callType)

        // 440y: Ist ein lokal aufgelöster Anrufer-Name da, steht ER als Titel/
        // Person (also WER anruft); sonst der generische „Eingehender Anruf" —
        // 448ab: bei Video-Anruf „Eingehender Videoanruf".
        val isVideo = callType == "video"
        val displayName = callerName?.takeIf { it.isNotBlank() }
            ?: ctx.getString(
                if (isVideo) R.string.call_incoming_title_video else R.string.call_incoming_title
            )
        val caller = Person.Builder()
            .setName(displayName)
            .setImportant(true)
            .build()

        val builder = NotificationCompat.Builder(ctx, CALL_CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setColor(ContextCompat.getColor(ctx, R.color.aregoland_blue))
            .setContentTitle(displayName)
            // 460a: Untertitel zeigt nur die Anruf-Art („Sprachanruf"/„Videoanruf").
            // Früher stand bei Sprach-Anrufen die rohe Raum-Kennung hier — die sieht
            // aus wie eine Geräte-ID und hat für den Nutzer keinen Wert (Forgejo #26).
            .setContentText(
                ctx.getString(
                    if (isVideo) R.string.call_incoming_video_label
                    else R.string.call_incoming_audio_label
                )
            )
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            // 440y: Nur beim ERSTEN Anzeigen klingeln/vibrieren. updateCaller()
            // baut die Benachrichtigung mit dem Anrufer-Namen neu (gleiche ID) —
            // ohne dieses Flag würde dabei der Klingelton neu starten (Stottern).
            .setOnlyAlertOnce(true)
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
        currentRoom = null
        currentCallType = "audio"
        currentCallerName = null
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
