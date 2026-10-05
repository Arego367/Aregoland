package eu.aregoland.plugin.nativebridge

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log

/**
 * Erinnerungen, die das GERÄT selbst stellt — ohne Netz, ohne Server.
 *
 * Das Problem, das es löst (Aras: „Wenn es offline ist oder Flugzeugmodus, dann
 * ist die Erinnerung am Arsch"): Bisher hing die Erinnerung an einem Wecksignal
 * vom Server. Der führte dafür pro Gerät eine Liste „dieses Gerät erwartet um
 * 14:00 etwas" und schickte zur Zeit einen Google-Push. Ohne Netz kam nichts —
 * obwohl das Gerät die Uhrzeit kennt und den Termin ohnehin lokal hat.
 *
 * Jetzt stellt Android den Wecker: [AlarmManager] feuert zur Zeit einen
 * Broadcast an [ReminderAlarmReceiver], der die Meldung aus dem lokal
 * gespiegelten Plan ([RemindersStore]) postet. Das läuft im Flugmodus, bei
 * abgeschaltetem Push und bei ganz geschlossener App — der Broadcast startet
 * den App-Prozess selbst.
 *
 * **Kette statt Menge:** Es steht immer nur EIN Wecker — der für den nächsten
 * fälligen Eintrag. Hat er gefeuert, setzt er den Wecker für den übernächsten.
 * Hunderte gleichzeitige Wecker wären auf Android unzuverlässiger (die
 * Plattform drosselt genaue Wecker) und müssten bei jeder Plan-Änderung einzeln
 * aufgeräumt werden.
 *
 * **Genau oder ungefähr:** Ab Android 12 ist der genaue Wecker eine eigene
 * Berechtigung ([AlarmManager.canScheduleExactAlarms]); ab Android 14 ist sie
 * nicht mehr ab Installation erteilt. Fehlt sie, wird der ungenaue Wecker
 * gestellt (`setAndAllowWhileIdle`) — der feuert trotzdem, im Ruhezustand nur
 * mit etwas Versatz. Lieber ein paar Minuten später als gar nicht; die
 * Berechtigung wird nicht erzwungen.
 *
 * **Nach dem Neustart:** Android verwirft beim Ausschalten alle Wecker. Der
 * [ReminderBootReceiver] stellt sie daraus wieder her — sowie nach einem
 * App-Update und nach einer Uhr-/Zeitzonen-Umstellung.
 */
object ReminderAlarms {
    private const val TAG = "AregoReminderAlarms"

    /** Eigene Action, damit der Broadcast eindeutig ist. */
    const val ACTION_REMINDER_DUE = "eu.aregoland.plugin.nativebridge.REMINDER_DUE"

    /**
     * Request-Code des Wecker-PendingIntent. Genau einer (siehe „Kette statt
     * Menge") — ein neuer Aufruf ersetzt den vorigen über FLAG_UPDATE_CURRENT.
     * Liegt außerhalb der Notification-Request-Codes (0x74xx, siehe
     * [WakeupNotifier]).
     */
    private const val REQ_ALARM = 0x7500

    /**
     * Mindest-Vorlauf. Ein Wecker auf „jetzt" oder in der Vergangenheit feuert
     * sofort — das ist gewollt (nachholen), aber eine Sekunde Luft verhindert,
     * dass das Stellen und das Feuern ineinanderlaufen, während gerade noch
     * gespeichert wird.
     */
    private const val MIN_LEAD_MS = 1_000L

    /** Wecker für den nächsten fälligen Eintrag stellen (oder abbestellen). */
    fun reschedule(ctx: Context) {
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val pi = alarmPendingIntent(ctx)
        // 2944d #4: a locked device sets no alarm at all (the plan stays; the
        // WebView mirrors it again after unlocking, which re-arms the chain).
        val next = if (NotifPrefsStore.deviceLocked(ctx)) null else RemindersStore.nextPending(ctx)
        if (next == null) {
            try { am.cancel(pi) } catch (t: Throwable) { Log.w(TAG, "cancel failed", t) }
            return
        }
        var at = maxOf(next, System.currentTimeMillis() + MIN_LEAD_MS)
        // 2944d #10 (Aras): due inside quiet hours → ring at the END of the
        // quiet period instead. Without this a past-due entry kept during quiet
        // hours would re-arm the alarm one second ahead, over and over.
        QuietHoursStore.quietEndAt(ctx, at)?.let { at = maxOf(at, it) }
        try {
            if (canScheduleExact(am)) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            } else {
                // Ohne die Sonderberechtigung: ungenau, aber es feuert.
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            }
        } catch (t: Throwable) {
            // SecurityException, wenn die Berechtigung zwischen Prüfung und
            // Setzen entzogen wurde — dann eben ungenau statt gar nicht.
            Log.w(TAG, "exact alarm rejected, falling back", t)
            try {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            } catch (t2: Throwable) {
                Log.w(TAG, "alarm failed", t2)
            }
        }
    }

    /**
     * Der Wecker hat geklingelt: alles Fällige melden, abhaken und den Wecker
     * für den nächsten Eintrag stellen.
     *
     * Dieselben Tore wie im Service Worker und im Wecksignal-Weg: Master-
     * Schalter, Erinnerungs-Schalter. Abgeschaltet heißt NICHT anzeigen —
     * abgehakt wird trotzdem, sonst stauen sich die Erinnerungen und kämen beim
     * Wieder-Einschalten alle verspätet auf einmal.
     *
     * 2944d #4: locked device (same flag as AregolandFcmService) → nothing is
     * shown and nothing is marked; [reschedule] then sets no new alarm.
     * 2944d #10 (Aras): quiet hours → not shown and NOT marked; [reschedule]
     * sets the alarm to the end of the quiet period, where it is shown.
     */
    fun fireDue(ctx: Context) {
        val now = System.currentTimeMillis()
        if (NotifPrefsStore.deviceLocked(ctx)) {
            reschedule(ctx)
            return
        }
        val due = try {
            RemindersStore.due(ctx, now, allowSlack = false)
        } catch (t: Throwable) {
            Log.w(TAG, "due lookup failed", t)
            emptyList()
        }
        if (due.isNotEmpty()) {
            val enabled = NotifPrefsStore.pushEnabled(ctx)
                && NotifPrefsStore.typeEnabled(ctx, "reminder")
            if (enabled && QuietHoursStore.quietEndAt(ctx, now) != null) {
                reschedule(ctx)
                return
            }
            if (enabled) {
                val sounds = NotifPrefsStore.soundsEnabled(ctx)
                for (d in due) {
                    WakeupNotifier.showReminder(ctx, d.id, d.title, d.body, d.target, sounds)
                }
            }
            RemindersStore.markFired(ctx, due.last().fireAt)
        }
        reschedule(ctx)
    }

    /** Ab Android 12 braucht der GENAUE Wecker eine eigene Berechtigung. */
    private fun canScheduleExact(am: AlarmManager): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        return try {
            am.canScheduleExactAlarms()
        } catch (t: Throwable) {
            false
        }
    }

    private fun alarmPendingIntent(ctx: Context): PendingIntent {
        val intent = Intent(ctx, ReminderAlarmReceiver::class.java).setAction(ACTION_REMINDER_DUE)
        return PendingIntent.getBroadcast(
            ctx, REQ_ALARM, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}

/**
 * Empfängt den Wecker und postet die fällige Erinnerung. Läuft auch, wenn die
 * App gar nicht offen ist — Android startet den Prozess für den Broadcast.
 */
class ReminderAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
        val ctx = context?.applicationContext ?: return
        try {
            ReminderAlarms.fireDue(ctx)
        } catch (t: Throwable) {
            Log.w("AregoReminderAlarms", "fire failed", t)
        }
    }
}

/**
 * Stellt die Wecker nach einem Geräte-Neustart wieder her — Android wirft beim
 * Ausschalten alle weg. Ebenso nach einem App-Update (der Ersatz des Pakets
 * löscht sie) und nach einer Uhr-/Zeitzonen-Umstellung (der Zeitpunkt liegt fest
 * in Millisekunden, aber ein gestellter Wecker muss neu ausgerichtet werden).
 */
class ReminderBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
        val ctx = context?.applicationContext ?: return
        try {
            ReminderAlarms.reschedule(ctx)
        } catch (t: Throwable) {
            Log.w("AregoReminderAlarms", "boot reschedule failed", t)
        }
    }
}
