package eu.aregoland.plugin.nativebridge

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat

/**
 * Baut die vollwertige eingehende-Anruf-Benachrichtigung (Aufgabe 84b, portiert
 * fuer die Tauri-Huelle in Aufgabe 497s, Deckblatt 497).
 *
 * Variante A (datensparsam, vom CEO gesetzt): der Push enthaelt KEINEN Namen und
 * KEIN Foto — nur "jemand ruft an" + Routing-Metadaten (room, callType). Titel ist
 * generisch ("Eingehender Anruf"), die Person traegt keinen echten Namen. Name/
 * Foto erscheinen erst, sobald die WebView verbunden ist (In-App-Anrufscreen) bzw.
 * den lokal aufgeloesten Namen ueber [AregolandNativePlugin.setIncomingCallerName]
 * nachreicht ([updateCaller]).
 *
 * Technik:
 *  - Eigener Kanal IMPORTANCE_HIGH mit Klingelton (Ringtone-Audio-Attribute) und
 *    Vibration → klingelt auch bei gesperrtem/geschlossenem Geraet (Hoer-
 *    Alternative + haptisch, EAA-Pflicht).
 *  - CallStyle.forIncomingCall (ab API 31) mit Annehmen/Ablehnen; auf aelteren
 *    Versionen Fallback auf normale Notification-Actions.
 *  - Full-Screen-Intent zeigt — bei gesperrtem/dunklem Bildschirm — die App ueber
 *    dem Sperrbildschirm (USE_FULL_SCREEN_INTENT im Plugin-Manifest).
 *
 * Die Annehmen/Ablehnen/Full-Screen-Intents starten die Tauri-Activity mit einer
 * eigenen Action + Routing-Extras. Anders als die alte Kotlin-Huelle (eigene
 * MainActivity-Klasse) kann das Plugin die generierte Tauri-Activity-Klasse nicht
 * direkt referenzieren — darum wird der Launch-Intent des eigenen Pakets
 * (getLaunchIntentForPackage, explizite Komponente) genommen und nur die Action/
 * Extras gesetzt. Das [AregolandNativePlugin] konsumiert die Action in onNewIntent
 * bzw. beim Kaltstart in load().
 */
object IncomingCallNotifier {
    const val CALL_CHANNEL_ID = "aregoland_calls"
    // 2941: Ruhezeit — gleicher Anruf, gleiche Anzeige (Banner/Vollbild/Annehmen),
    // aber OHNE Klingelton und Vibration. Ein Kanal-Ton laesst sich pro
    // Benachrichtigung nicht abstellen, darum ein zweiter, stummer Kanal.
    const val CALL_CHANNEL_SILENT_ID = "aregoland_calls_silent"
    // Konstant: es kann immer nur ein eingehender Anruf zugleich klingeln.
    const val CALL_NOTIFICATION_ID = 0x0CA11

    const val ACTION_CALL_INCOMING = "eu.aregoland.plugin.nativebridge.CALL_INCOMING"
    const val ACTION_CALL_ACCEPT = "eu.aregoland.plugin.nativebridge.CALL_ACCEPT"
    const val ACTION_CALL_DECLINE = "eu.aregoland.plugin.nativebridge.CALL_DECLINE"
    const val EXTRA_CALL_ROOM = "call_room"
    const val EXTRA_CALL_TYPE = "call_type"

    private const val TAG = "AregoCallNotifier"
    private const val REQ_FULLSCREEN = 0x20
    private const val REQ_ACCEPT = 0x21
    private const val REQ_DECLINE = 0x22

    // 440y: Daten des aktuell klingelnden Anrufs, damit updateCaller() die
    // Benachrichtigung mit dem (lokal aufgeloesten) Anrufer-Namen neu bauen kann.
    private var currentRoom: String? = null
    private var currentCallType: String = "audio"
    private var currentCallerName: String? = null

    // 538q: Ein sichtbarer Client (offene WebView) hat diesen Raum gerade als Anruf
    // uebernommen und zeigt das In-App-Banner. Wir merken Raum + Zeitpunkt, damit ein
    // knapp DANACH eintreffender call-Push keine doppelte native Benachrichtigung
    // postet (Race: das WebRTC-Offer kommt ueber P2P an und triggert das Banner,
    // BEVOR der langsamere FCM-call-Push ankommt — dann lief das frueher gepostete
    // cancel ins Leere, und die Benachrichtigung erschien doppelt). Kurzes Fenster,
    // damit ein spaeterer echter Hintergrund-Anruf desselben Raums nicht faelschlich
    // unterdrueckt wird.
    private var claimedRoom: String? = null
    private var claimedAtMs: Long = 0L
    private const val CLAIM_WINDOW_MS = 8_000L

    /**
     * 509f: Stand zum callcancel-Zeitpunkt für den FCM-Dienst — klingelte gerade ein
     * (am Sperrbildschirm/Hintergrund gezeigter) Anruf? Dann ist der callcancel ein
     * VERPASSTER Anruf, und [MissedCallNotifier] springt ein. War nichts am Klingeln
     * (App sichtbar → keine native Anruf-Benachrichtigung gepostet), kein Verpasst.
     */
    fun isRinging(): Boolean = currentRoom != null
    /** 5406b: the room ringing now, for the cancel's diag line. */
    fun ringingRoom(): String? = currentRoom
    /** 5406b: does a call ring whose room is not this one? 6751: `room` is empty when the push did not resolve. */
    fun isRingingOtherThan(room: String): Boolean = currentRoom.let { it != null && it != room }
    fun isVideoCall(): Boolean = currentCallType == "video"

    fun show(ctx: Context, room: String, callType: String) {
        // 538q: Hat ein sichtbarer Client diesen Anruf gerade uebernommen (Banner
        // laeuft schon), KEINE doppelte native Benachrichtigung posten.
        if (room.isNotEmpty() && room == claimedRoom
            && System.currentTimeMillis() - claimedAtMs < CLAIM_WINDOW_MS
        ) {
            Log.d(TAG, "show skipped: room already claimed by a visible client")
            return
        }
        // 6751: a ring without a room never replaces one that has its room — it
        // could be answered by nobody, and the real call would lose its buttons.
        if (room.isEmpty() && !currentRoom.isNullOrEmpty()) {
            Log.d(TAG, "show skipped: a call with a known room rings already")
            return
        }
        currentRoom = room
        currentCallType = callType
        currentCallerName = null
        buildAndNotify(ctx, room, callType, null)
    }

    /**
     * 538q: Ein sichtbarer Client (offene, entsperrte App) zeigt das In-App-Klingel-
     * Banner und ist damit der ALLEINIGE sichtbare Kanal. Eine bereits gepostete
     * native Anruf-Benachrichtigung wegraeumen UND den Raum kurzzeitig als
     * „beansprucht" merken, damit ein knapp danach eintreffender call-Push (Banner
     * zuerst, Push danach) keine doppelte Benachrichtigung mehr postet. Schliesst die
     * Race-Luecke, die das blosse Wegraeumen offen liess. Ueber dem Sperrbildschirm
     * wird diese Funktion NICHT gerufen (dort ist die native Anzeige der einzige
     * Kanal — der Schutz liegt in cancelIncomingCallNotification).
     */
    fun claimByVisibleClient(ctx: Context, room: String?) {
        if (!room.isNullOrEmpty()) {
            claimedRoom = room
            claimedAtMs = System.currentTimeMillis()
        }
        cancelNotificationOnly(ctx)
    }

    /**
     * 6216: the in-app ringtone ([RingtonePlayer]) took over the sound. A call
     * notification still standing (over the lock screen it is not cleared — it
     * is the only channel there) is posted again on the silent channel: Android
     * stops a playing notification sound when its update carries none, and the
     * notification itself (lock screen, full screen, accept/decline) stays.
     * One call, one ringtone.
     */
    fun silenceForInAppRing(ctx: Context) {
        val room = currentRoom ?: return
        CallDiagStore.log(ctx, "ring:one-source", "room=${CallDiagStore.shortId(room)} notif→silent")
        buildAndNotify(ctx, room, currentCallType, currentCallerName)
    }

    /**
     * 440y: Anrufer-Namen nachreichen. Die WebView loest ihn REIN lokal auf
     * (Kontakt/Profil) und meldet ihn ueber das Plugin — er steht nie im Push.
     * Greift nur, solange ein Anruf klingelt; baut die Benachrichtigung mit dem
     * Namen als Titel neu, damit dort steht, WER anruft.
     */
    fun updateCaller(ctx: Context, name: String) {
        val room = currentRoom ?: return
        if (name.isBlank() || name == currentCallerName) return
        currentCallerName = name
        buildAndNotify(ctx, room, currentCallType, name)
    }

    private fun buildAndNotify(ctx: Context, room: String, callType: String, callerName: String?) {
        // 2941: Ruhezeit wie in der App — der Anruf wird gezeigt, aber still.
        // 6216: also silent while the in-app ringtone rings — one source of sound.
        val quiet = QuietHoursStore.isQuietNow(ctx) || RingtonePlayer.isActive()
        ensureCallChannel(ctx)

        val fullScreenPi = activityPendingIntent(ctx, REQ_FULLSCREEN, ACTION_CALL_INCOMING, room, callType)
        val acceptPi = activityPendingIntent(ctx, REQ_ACCEPT, ACTION_CALL_ACCEPT, room, callType)
        val declinePi = activityPendingIntent(ctx, REQ_DECLINE, ACTION_CALL_DECLINE, room, callType)

        val isVideo = callType == "video"
        val displayName = callerName?.takeIf { it.isNotBlank() }
            ?: NotifTextsStore.text(ctx,
                if (isVideo) R.string.call_incoming_title_video else R.string.call_incoming_title
            )
        val caller = Person.Builder()
            .setName(displayName)
            .setImportant(true)
            .build()

        val builder = NotificationCompat.Builder(ctx, if (quiet) CALL_CHANNEL_SILENT_ID else CALL_CHANNEL_ID)
            .setSmallIcon(ctx.applicationInfo.icon)
            .setColor(ContextCompat.getColor(ctx, R.color.aregoland_blue))
            .setContentTitle(displayName)
            // 460a: Untertitel zeigt nur die Anruf-Art ("Sprachanruf"/"Videoanruf").
            .setContentText(
                NotifTextsStore.text(ctx,
                    if (isVideo) R.string.call_incoming_video_label
                    else R.string.call_incoming_audio_label
                )
            )
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            // 440y: Nur beim ERSTEN Anzeigen klingeln/vibrieren — updateCaller()
            // baut die Benachrichtigung (gleiche ID) sonst mit neuem Klingelstart neu.
            .setOnlyAlertOnce(true)
            // 424n: Sicherheitsnetz — geht der "aufgelegt"-Wegraeum-Push verloren,
            // verstummt die Benachrichtigung nach 35s (ueber dem 30s-Klingel-Timeout).
            .setTimeoutAfter(35_000L)
            // 739: Tippen auf die Benachrichtigung SELBST nimmt den Anruf direkt an
            // (acceptPi = ACTION_CALL_ACCEPT), statt nur die App zu öffnen und dann im
            // In-App-Banner ein ZWEITES Mal „Annehmen" zu verlangen (Aras' Befund: App
            // geschlossen, nicht gesperrt — Tap auf die Standard-Android-Anruf-
            // Benachrichtigung soll sofort verbinden). Der Full-Screen-Intent bleibt auf
            // ACTION_CALL_INCOMING: bei gesperrtem Gerät startet Android IHN automatisch
            // und zeigt die Wähl-Übersicht (Annehmen/Ablehnen), wo der Nutzer wählt.
            // Ablehnen bleibt über die „Ablehnen"-Aktion der CallStyle möglich.
            .setContentIntent(acceptPi)
            .setFullScreenIntent(fullScreenPi, true)
        // Vor API 26 gibt es keine Kanaele: Ton/Vibration hingen an der
        // Benachrichtigung selbst — in der Ruhezeit ausdruecklich abstellen.
        // 2941bj: NUR dort. Ab 8 regelt der stille Kanal den Ton; setSilent kann
        // dort Banner und Vollbild unterdruecken, die der Kanal behalten soll.
        if (quiet && Build.VERSION.SDK_INT < Build.VERSION_CODES.O) builder.setSilent(true)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setStyle(
                NotificationCompat.CallStyle.forIncomingCall(caller, declinePi, acceptPi)
            )
        } else {
            builder
                .addPerson(caller)
                .addAction(0, NotifTextsStore.text(ctx, R.string.call_decline), declinePi)
                .addAction(0, NotifTextsStore.text(ctx, R.string.call_accept), acceptPi)
        }

        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(CALL_NOTIFICATION_ID, builder.build())
    }

    fun cancel(ctx: Context) {
        // 538q: Der Anruf ist vorbei (callcancel/angenommen/abgelehnt) — auch die
        // Raum-Beanspruchung loeschen, damit ein spaeterer Anruf desselben Raums
        // wieder ganz normal nativ klingeln darf.
        claimedRoom = null
        claimedAtMs = 0L
        cancelNotificationOnly(ctx)
    }

    /** Nur die sichtbare Benachrichtigung wegraeumen, OHNE die Raum-Beanspruchung
     *  (538q) anzufassen — von claimByVisibleClient genutzt, das den Raum gerade
     *  erst beansprucht hat. */
    private fun cancelNotificationOnly(ctx: Context) {
        currentRoom = null
        currentCallType = "audio"
        currentCallerName = null
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(CALL_NOTIFICATION_ID)
    }

    /**
     * Launch-Intent des eigenen Pakets (explizite Komponente auf die Tauri-
     * Activity) mit gesetzter Action + Routing-Extras. Die Action ersetzt das
     * ACTION_MAIN des Launch-Intents; die Komponente bleibt gesetzt, also startet
     * weiterhin die richtige Activity. NEW_TASK|SINGLE_TOP: bei laufender (single-
     * Task-)Activity greift onNewIntent, sonst Kaltstart -> load() liest getIntent().
     */
    private fun activityPendingIntent(
        ctx: Context, requestCode: Int, action: String, room: String, callType: String,
    ): PendingIntent {
        val intent = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
            ?: Intent(Intent.ACTION_MAIN).setPackage(ctx.packageName)
        intent.action = action
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        intent.putExtra(EXTRA_CALL_ROOM, room)
        intent.putExtra(EXTRA_CALL_TYPE, callType)
        return PendingIntent.getActivity(
            ctx, requestCode, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun ensureCallChannel(ctx: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        ensureSilentCallChannel(nm, ctx)
        if (nm.getNotificationChannel(CALL_CHANNEL_ID) != null) return

        val ringtone = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
        val attrs = AudioAttributes.Builder()
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .build()
        val channel = NotificationChannel(
            CALL_CHANNEL_ID,
            NotifTextsStore.text(ctx, R.string.call_channel_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = NotifTextsStore.text(ctx, R.string.call_channel_desc)
            setSound(ringtone, attrs)
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 800, 600, 800, 600, 800)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            setShowBadge(true)
        }
        try {
            nm.createNotificationChannel(channel)
        } catch (t: Throwable) {
            Log.w(TAG, "createNotificationChannel failed", t)
        }
    }

    /** 2941: Stummer Zwilling des Anruf-Kanals fuer die Ruhezeit — gleiche
     *  Wichtigkeit (Kopfzeile/Vollbild bleiben), aber ohne Ton und Vibration. */
    private fun ensureSilentCallChannel(nm: NotificationManager, ctx: Context) {
        if (nm.getNotificationChannel(CALL_CHANNEL_SILENT_ID) != null) return
        val channel = NotificationChannel(
            CALL_CHANNEL_SILENT_ID,
            NotifTextsStore.text(ctx, R.string.call_channel_silent_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = NotifTextsStore.text(ctx, R.string.call_channel_silent_desc)
            setSound(null, null)
            enableVibration(false)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            setShowBadge(true)
        }
        try {
            nm.createNotificationChannel(channel)
        } catch (t: Throwable) {
            Log.w(TAG, "createNotificationChannel (silent) failed", t)
        }
    }
}
