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
 * Generische Wecksignal-Benachrichtigungen (Aufgabe 746 — finalisiert die
 * „Nachrichten-/Rest-Parität" aus 497r).
 *
 * Gegenstück zu [IncomingCallNotifier]/[MissedCallNotifier], nur für die
 * NICHT-Anruf-Weck-Typen: Chat-Nachricht, Datei, Kontakt-Anfrage, Termin,
 * Aufgabe, Liste, Familien-Ereignis, Erinnerung. Der native FCM-Dienst ruft
 * [show] auf, wenn die App bei einem inhaltslosen `{_t:'wakeup', kind:…}` NICHT
 * sichtbar ist. Vorher zeigte die Hülle für diese Typen NICHTS — der Server
 * schickte eine „Neue Nachricht" an den Kanal `aregoland_messages`, den es nativ
 * nie gab, sodass Android 8+ die Meldung lautlos verwarf.
 *
 * EISERNE REGEL: Der Push trägt KEINEN Inhalt — nur den Typ (`kind`). Der Text
 * ist generisch („Neue Nachricht" …), OHNE Absender/Vorschau. Die kurz geweckte
 * WebView reicht Namen/Vorschau rein lokal aus dem P2P-Inhalt nach (Anreicherung,
 * eigener Schritt) — nichts davon läuft je über den Server.
 *
 * Ein neuer Push desselben Typs ersetzt den vorigen (feste ID je Typ) — kein
 * Stapel, kein Ton-Spam. Töne-Schalter der WebView entscheidet laut/leise; da
 * Android den Ton fest an den Kanal bindet, gibt es je Kategorie einen lauten und
 * einen leisen Kanal.
 */
object WakeupNotifier {
    private const val TAG = "AregoWakeupNotifier"
    // Eigener Request-Code (≠ MissedCall REQ_OPEN 0x30), damit sich die
    // PendingIntents nicht überschreiben.
    private const val REQ_OPEN = 0x74

    /** Kanal-Kategorie: lauter Kanal (Ton/Vibration) + leise Variante. */
    private enum class Category(
        val loudId: String,
        val silentId: String,
        val loudNameRes: Int,
        val silentNameRes: Int,
        val descRes: Int,
        val loudImportance: Int,
    ) {
        MESSAGES(
            "aregoland_messages", "aregoland_messages_silent",
            R.string.wakeup_messages_channel_name, R.string.wakeup_messages_silent_channel_name,
            R.string.wakeup_messages_channel_desc, NotificationManager.IMPORTANCE_HIGH,
        ),
        UPDATES(
            "aregoland_updates", "aregoland_updates_silent",
            R.string.wakeup_updates_channel_name, R.string.wakeup_updates_silent_channel_name,
            R.string.wakeup_updates_channel_desc, NotificationManager.IMPORTANCE_DEFAULT,
        ),
        REMINDERS(
            "aregoland_reminders", "aregoland_reminders_silent",
            R.string.wakeup_reminders_channel_name, R.string.wakeup_reminders_silent_channel_name,
            R.string.wakeup_reminders_channel_desc, NotificationManager.IMPORTANCE_HIGH,
        ),
    }

    /** Ein aufgelöster Weck-Typ: Kategorie + generischer Text + feste Notification-ID. */
    private data class Resolved(val category: Category, val textRes: Int, val notificationId: Int)

    /**
     * Welche Typen zeigen gerade eine (generische) Meldung, und mit welchem Ton —
     * damit {@link enrich} sie mit dem lokal aufgelösten Absender/Vorschau auf
     * DEMSELBEN Kanal ersetzen kann und NUR dann (kein Wiederauferstehen einer
     * schon weggewischten Meldung). Thread-sicher: `show` läuft im FCM-Dienst-
     * Thread, `enrich` über den Plugin-Befehl auf dem UI-Thread.
     */
    private val shownSound = java.util.Collections.synchronizedMap(HashMap<String, Boolean>())

    private fun resolve(kind: String?): Resolved? = when (kind) {
        "message" -> Resolved(Category.MESSAGES, R.string.wakeup_text_message, 0x7460)
        "file" -> Resolved(Category.MESSAGES, R.string.wakeup_text_file, 0x7461)
        "contact" -> Resolved(Category.UPDATES, R.string.wakeup_text_contact, 0x7462)
        "calendar" -> Resolved(Category.UPDATES, R.string.wakeup_text_calendar, 0x7463)
        "task" -> Resolved(Category.UPDATES, R.string.wakeup_text_task, 0x7464)
        "list" -> Resolved(Category.UPDATES, R.string.wakeup_text_list, 0x7465)
        "guardian" -> Resolved(Category.UPDATES, R.string.wakeup_text_guardian, 0x7466)
        "reminder" -> Resolved(Category.REMINDERS, R.string.wakeup_text_reminder, 0x7467)
        // 'sync' (stiller Geräte-Abgleich) und Unbekanntes: KEINE sichtbare Meldung.
        else -> null
    }

    /**
     * Generische, inhaltsfreie Meldung für den Weck-Typ posten. No-Op bei
     * stillem/unbekanntem `kind`. `withSound` steuert laut/leise (Töne-Schalter).
     */
    fun show(ctx: Context, kind: String?, withSound: Boolean) {
        val k = kind ?: return
        val r = resolve(k) ?: return
        val text = ctx.getString(r.textRes)
        buildAndNotify(ctx, r, withSound, title = text, body = null, firstAlert = true)
        shownSound[k] = withSound
    }

    /**
     * Eine EINZELNE Erinnerung mit ihrem Termin-Namen posten — der Titel kommt
     * REIN LOKAL aus [RemindersStore] (gespiegeltes IndexedDB der WebView), NIE
     * aus dem Push. Gegenstück zu `fireDueReminders` im Service Worker, für die
     * native Hülle.
     *
     * Eigene Notification-ID je Erinnerung (abgeleitet aus der Kennung), damit
     * zwei gleichzeitig fällige Termine nebeneinander stehen statt einander zu
     * überschreiben — dieselbe Trennung, die im Service Worker die
     * `reminder-<id>`-Tags leisten. Die feste Typ-ID von [show] bleibt dem
     * generischen Fall vorbehalten.
     */
    fun showReminder(ctx: Context, reminderId: String, title: String, body: String?, withSound: Boolean) {
        val r = resolve("reminder") ?: return
        val slot = Resolved(r.category, r.textRes, reminderNotificationId(reminderId))
        buildAndNotify(ctx, slot, withSound, title = title, body = body, firstAlert = true)
    }

    /**
     * Stabile Notification-ID je Erinnerung: der volle Hash der Kennung, damit
     * gleichzeitig fällige Erinnerungen einander praktisch nie überschreiben
     * (ein auf wenige Slots gestutzter Hash täte das messbar oft). Dieselbe
     * Kennung ergibt dieselbe ID — ein Wiederholungs-Push ersetzt die Meldung,
     * statt sie zu verdoppeln.
     *
     * Die festen Typ-IDs (0x7460–0x7467) werden freigehalten: Träfe ein Hash
     * zufällig einen, überschriebe eine Erinnerung die „Neue Nachricht".
     */
    private fun reminderNotificationId(reminderId: String): Int {
        val h = reminderId.hashCode()
        return if (h in 0x7460..0x7467) h + 0x10000 else h
    }

    /**
     * 746 (B3): Ersetzt die generische Meldung eines Typs durch die inhaltsreiche
     * lokale (Absender als Titel, Vorschau als Text) — REIN LOKAL aus dem P2P-
     * Inhalt der geweckten WebView, NIE aus dem Push. No-Op, wenn für den Typ gerade
     * keine Meldung steht (z.B. App war sichtbar → nichts gepostet, oder schon
     * weggewischt). Kein erneuter Ton/Aufpoppen (`onlyAlertOnce`, LOW-Priorität).
     */
    fun enrich(ctx: Context, kind: String?, title: String?, body: String?) {
        val k = kind ?: return
        val r = resolve(k) ?: return
        if (!shownSound.containsKey(k)) return
        val withSound = shownSound[k] ?: false
        val safeTitle = title?.takeIf { it.isNotBlank() } ?: ctx.getString(r.textRes)
        buildAndNotify(ctx, r, withSound, title = safeTitle, body = body?.takeIf { it.isNotBlank() }, firstAlert = false)
    }

    private fun buildAndNotify(
        ctx: Context,
        r: Resolved,
        withSound: Boolean,
        title: String,
        body: String?,
        firstAlert: Boolean,
    ) {
        val channelId = ensureChannel(ctx, r.category, withSound)
        val category = when (r.category) {
            Category.MESSAGES -> NotificationCompat.CATEGORY_MESSAGE
            Category.REMINDERS -> NotificationCompat.CATEGORY_REMINDER
            Category.UPDATES -> NotificationCompat.CATEGORY_EVENT
        }
        val builder = NotificationCompat.Builder(ctx, channelId)
            .setSmallIcon(ctx.applicationInfo.icon)
            .setColor(ContextCompat.getColor(ctx, R.color.aregoland_blue))
            .setContentTitle(title)
            .setCategory(category)
            // Erst-Meldung darf aufpoppen/klingeln (laut); die Anreicherung ersetzt
            // still (LOW + onlyAlertOnce), damit sie nicht erneut Ton/Vibration auslöst.
            .setPriority(if (firstAlert && withSound) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_LOW)
            .setOnlyAlertOnce(!firstAlert)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setShowWhen(true)
            .setContentIntent(openAppPendingIntent(ctx))
        if (body != null) builder.setContentText(body)

        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(r.notificationId, builder.build())
    }

    /** Tap öffnet die App (Launch-Intent des eigenen Pakets). */
    private fun openAppPendingIntent(ctx: Context): PendingIntent {
        val intent = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
            ?: Intent(Intent.ACTION_MAIN).setPackage(ctx.packageName)
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(
            ctx, REQ_OPEN, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun ensureChannel(ctx: Context, cat: Category, withSound: Boolean): String {
        val id = if (withSound) cat.loudId else cat.silentId
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return id
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(id) != null) return id

        val importance = if (withSound) cat.loudImportance else NotificationManager.IMPORTANCE_LOW
        val name = ctx.getString(if (withSound) cat.loudNameRes else cat.silentNameRes)
        val channel = NotificationChannel(id, name, importance).apply {
            description = ctx.getString(cat.descRes)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            setShowBadge(true)
            if (withSound) {
                // Vibration als Hör-Alternative (EAA) — der System-Standardton bleibt
                // (kein setSound: der Kanal nutzt den Default-Benachrichtigungston).
                enableVibration(true)
            } else {
                setSound(null, null)
                enableVibration(false)
            }
        }
        try {
            nm.createNotificationChannel(channel)
        } catch (t: Throwable) {
            Log.w(TAG, "createNotificationChannel failed", t)
        }
        return id
    }
}
