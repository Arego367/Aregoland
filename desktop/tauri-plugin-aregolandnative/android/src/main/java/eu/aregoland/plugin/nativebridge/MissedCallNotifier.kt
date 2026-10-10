package eu.aregoland.plugin.nativebridge

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * Verpasster-Anruf-Benachrichtigung (Aufgabe 509f, Aras' Vorgabe in Deckblatt 509).
 *
 * Aras: „Pusch solte erst bei Verpassten Anrufen angezeigt werden." Solange ein
 * Anruf KLINGELT, gibt es keine sichtbare „du wirst angerufen"-Push (das macht das
 * In-App-Banner bzw. — bei geschlossener App — die klingelnde [IncomingCallNotifier]-
 * Benachrichtigung). ERST wenn der Anruf verpasst wurde (Anrufer hat aufgelegt, ohne
 * dass angenommen wurde), poppt diese hier auf.
 *
 * Unterschied zur [IncomingCallNotifier]:
 *  - STILLER Kanal IMPORTANCE_DEFAULT, KEIN Klingelton, KEIN Dauerton — poppt nur
 *    einmal auf (EAA: kein Auto-Play/Dauerton).
 *  - Nicht ongoing, autoCancel → wegwischbar, Tap öffnet die App.
 *  - Sperrbildschirm-sichtbar (VISIBILITY_PUBLIC), aber ohne Full-Screen-Intent.
 *
 * Variante A (datensparsam, wie beim eingehenden Anruf): der Push trägt KEINEN
 * Namen. Titel ist zunächst generisch („Verpasster Anruf"); die kurz geweckte
 * WebView löst den Anrufer-Namen REIN lokal auf (Kontakt/Profil) und reicht ihn
 * über [AregolandNativePlugin.notifyMissedCallCaller] → [updateCaller] nach. Steht
 * nie im Push, läuft nie über Firebase.
 */
object MissedCallNotifier {
    const val MISSED_CHANNEL_ID = "aregoland_missed_calls"
    // Konstant: ein verpasster Anruf zugleich genügt — ein neuer ersetzt den alten.
    const val MISSED_NOTIFICATION_ID = 0x0CA12

    private const val TAG = "AregoMissedNotifier"
    private const val REQ_OPEN = 0x30

    // Zustand der zuletzt gezeigten Benachrichtigung, damit updateCaller() sie mit
    // dem (lokal aufgelösten) Namen neu bauen kann. Ob sie noch STEHT, sagt allein
    // das System (isShowing) — Wegwischen und Tippen (autoCancel) melden sich hier
    // nicht, ein eigenes Flag bliebe danach stehen (Audit P2-1).
    private var currentIsVideo = false
    private var currentName: String? = null

    /** Generisch zeigen (ohne Namen) — gerufen vom FCM-Dienst beim callcancel. */
    fun show(ctx: Context, isVideo: Boolean) {
        currentIsVideo = isVideo
        currentName = null
        buildAndNotify(ctx, isVideo, null)
    }

    /**
     * Anrufer-Namen nachreichen (WebView, rein lokal aufgelöst). Greift nur, solange
     * die generische Benachrichtigung noch steht; baut sie mit „Verpasster Anruf von
     * <Name>" neu. No-Op, wenn keine Verpasst-Benachrichtigung gezeigt wird (z.B.
     * App war sichtbar — dann hat der FCM-Dienst nichts gepostet).
     */
    fun updateCaller(ctx: Context, name: String) {
        if (name.isBlank() || name == currentName || !isShowing(ctx)) return
        currentName = name
        buildAndNotify(ctx, currentIsVideo, name)
    }

    private fun buildAndNotify(ctx: Context, isVideo: Boolean, callerName: String?) {
        ensureMissedChannel(ctx)

        val title = callerName?.takeIf { it.isNotBlank() }?.let {
            NotifTextsStore.text(ctx,
                if (isVideo) R.string.missed_call_from_video else R.string.missed_call_from, it
            )
        } ?: NotifTextsStore.text(ctx,
            if (isVideo) R.string.missed_call_title_video else R.string.missed_call_title
        )

        val builder = NotificationCompat.Builder(ctx, MISSED_CHANNEL_ID)
            .setSmallIcon(ctx.applicationInfo.icon)
            .setColor(ContextCompat.getColor(ctx, R.color.aregoland_blue))
            .setContentTitle(title)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(false)
            .setAutoCancel(true)
            // Name-Nachreichen baut die Meldung (gleiche ID) neu — kein erneuter Ton.
            .setOnlyAlertOnce(true)
            .setShowWhen(true)
            .setContentIntent(openAppPendingIntent(ctx))

        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(MISSED_NOTIFICATION_ID, builder.build())
    }

    /** Steht die Verpasst-Benachrichtigung noch in der Leiste? */
    private fun isShowing(ctx: Context): Boolean {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        return try {
            nm.activeNotifications.any { it.id == MISSED_NOTIFICATION_ID && it.packageName == ctx.packageName }
        } catch (t: Throwable) {
            Log.w(TAG, "activeNotifications failed", t)
            false
        }
    }

    fun cancel(ctx: Context) {
        currentIsVideo = false
        currentName = null
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(MISSED_NOTIFICATION_ID)
    }

    /** Tap öffnet die App (Launch-Intent des eigenen Pakets, keine Anruf-Action). */
    private fun openAppPendingIntent(ctx: Context): PendingIntent {
        val intent = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
            ?: Intent(Intent.ACTION_MAIN).setPackage(ctx.packageName)
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(
            ctx, REQ_OPEN, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun ensureMissedChannel(ctx: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(MISSED_CHANNEL_ID) != null) return

        // Eigener Kanal, IMPORTANCE_DEFAULT: erscheint auf dem Sperrbildschirm und in
        // der Leiste, aber OHNE Klingelton/Dauerton (kein setSound mit Ringtone).
        val channel = NotificationChannel(
            MISSED_CHANNEL_ID,
            NotifTextsStore.text(ctx, R.string.missed_call_channel_name),
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = NotifTextsStore.text(ctx, R.string.missed_call_channel_desc)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            setShowBadge(true)
        }
        try {
            nm.createNotificationChannel(channel)
        } catch (t: Throwable) {
            Log.w(TAG, "createNotificationChannel failed", t)
        }
    }
}
