package eu.aregoland.plugin.nativebridge

import android.content.Context
import android.util.Log
import org.json.JSONObject

/**
 * Master-Schalter der Benachrichtigungen am gesperrten Gerät (Aufgabe 448aj,
 * portiert für die Tauri-Hülle in Aufgabe 497y).
 *
 * Die WebView spiegelt die Schalter (Push, Nachrichten, Anrufe, Töne) über
 * [AregolandNativePlugin.setNotifPrefs] hierher in app-private SharedPreferences.
 * Der FCM-Dienst (kommt mit 497p) liest sie, bevor er am gesperrten/geschlossenen
 * Gerät eine Anruf-/Nachrichten-Benachrichtigung zeigt — so wirken die Ein/Aus-
 * Schalter auch ohne lebende WebView.
 *
 * Inhaltsfrei: nur vier Wahr/Falsch-Werte, keine Kontakte. Default je Schalter
 * ist AN, solange die WebView noch nichts gespiegelt hat. Gleicher Prefs-Name/
 * Key wie die alte Kotlin-Hülle, damit der FCM-Dienst dieselben Werte liest.
 */
object NotifPrefsStore {
    private const val PREFS = "aregoland_notif_prefs"
    private const val KEY_PUSH = "push"
    private const val KEY_MESSAGES = "messages"
    private const val KEY_CALLS = "calls"
    private const val KEY_SOUNDS = "sounds"
    // 746 (B5): Per-Typ-Schalter für die Hintergrund-Anzeige der neuen Weck-Typen.
    private const val KEY_CONTACT = "contact"
    private const val KEY_CALENDAR = "calendar"
    private const val KEY_TASK = "task"
    private const val KEY_LIST = "list"
    // 873f: weitere Per-Typ-Schalter — Datei, Kreis-Moment, Familie, Haus/Raum,
    // Erinnerung.
    private const val KEY_FILES = "files"
    private const val KEY_MOMENTS = "moments"
    private const val KEY_FAMILY = "family"
    private const val KEY_SPACES = "spaces"
    private const val KEY_REMINDERS = "reminders"
    // 5562: a Nest's „Braucht deine Aufmerksamkeit" (category `nest`, 5561).
    private const val KEY_NEST = "nest"
    // 1029: Geräte-Sperre. Kein Schalter des Nutzers, sondern ein Zustand:
    // Ist dieses Gerät aus dem Konto entfernt worden, tut die App gar nichts
    // mehr — auch die Hülle nicht. Reist im selben gespiegelten JSON mit,
    // damit es dafür keinen zweiten Kanal braucht. Default FALSCH: eine Hülle,
    // die noch nichts gespiegelt bekommen hat, sperrt niemanden aus.
    private const val KEY_DEVICE_LOCKED = "deviceLocked"
    private const val TAG = "AregoNotifPrefs"

    /** JSON-Objekt { push, messages, calls, sounds, contact, calendar, task, list,
     *  files, moments, family, spaces, reminders } aus der WebView speichern
     *  (fehlende Felder → Default an). */
    fun save(ctx: Context, prefsJson: String?) {
        if (prefsJson.isNullOrBlank()) return
        try {
            val o = JSONObject(prefsJson)
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putBoolean(KEY_PUSH, o.optBoolean(KEY_PUSH, true))
                .putBoolean(KEY_MESSAGES, o.optBoolean(KEY_MESSAGES, true))
                .putBoolean(KEY_CALLS, o.optBoolean(KEY_CALLS, true))
                .putBoolean(KEY_SOUNDS, o.optBoolean(KEY_SOUNDS, true))
                .putBoolean(KEY_CONTACT, o.optBoolean(KEY_CONTACT, true))
                .putBoolean(KEY_CALENDAR, o.optBoolean(KEY_CALENDAR, true))
                .putBoolean(KEY_TASK, o.optBoolean(KEY_TASK, true))
                .putBoolean(KEY_LIST, o.optBoolean(KEY_LIST, true))
                .putBoolean(KEY_FILES, o.optBoolean(KEY_FILES, true))
                .putBoolean(KEY_MOMENTS, o.optBoolean(KEY_MOMENTS, true))
                .putBoolean(KEY_FAMILY, o.optBoolean(KEY_FAMILY, true))
                .putBoolean(KEY_SPACES, o.optBoolean(KEY_SPACES, true))
                .putBoolean(KEY_REMINDERS, o.optBoolean(KEY_REMINDERS, true))
                .putBoolean(KEY_NEST, o.optBoolean(KEY_NEST, true))
                .putBoolean(KEY_DEVICE_LOCKED, o.optBoolean(KEY_DEVICE_LOCKED, false))
                .apply()
        } catch (t: Throwable) {
            Log.w(TAG, "save failed", t)
        }
    }

    private fun flag(ctx: Context, key: String): Boolean =
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(key, true)

    /**
     * 1029: Ist dieses Gerät gesperrt (aus dem Konto entfernt)? Dann zeigt die
     * Hülle NICHTS mehr — kein Klingeln, keine Nachricht, keinen Weckruf. Die
     * Sperre steht über allen Schaltern: sie ist kein „will ich nicht", sondern
     * „dieses Gerät gehört nicht mehr dazu".
     *
     * Default FALSCH (anders als die Schalter oben, die auf AN stehen): Solange
     * nichts gespiegelt wurde, gilt „nicht gesperrt" — ein leerer Speicher darf
     * niemanden aussperren.
     */
    fun deviceLocked(ctx: Context): Boolean =
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_DEVICE_LOCKED, false)

    /** Master: ist Push überhaupt erlaubt? */
    fun pushEnabled(ctx: Context): Boolean = flag(ctx, KEY_PUSH)

    /** Sollen Nachrichten-Benachrichtigungen erscheinen? (zusätzlich zu Push.) */
    fun messagesEnabled(ctx: Context): Boolean = flag(ctx, KEY_MESSAGES)

    /** Sollen Anruf-Benachrichtigungen erscheinen? (zusätzlich zu Push.) */
    fun callsEnabled(ctx: Context): Boolean = flag(ctx, KEY_CALLS)

    /** Sollen Benachrichtigungstöne abgespielt werden? */
    fun soundsEnabled(ctx: Context): Boolean = flag(ctx, KEY_SOUNDS)

    /**
     * 746 (B5) / 873f: Per-Typ-Schalter für einen Weck-Typ (kind). Nachricht am
     * Nachrichten-Schalter; Datei/contact/calendar/task/list/moment/space/family/
     * reminder an ihrem eigenen; 'guardian' folgt (Legacy) dem Familien-Schalter;
     * alles übrige (sync/revoke) nur am Master. Default an.
     */
    fun typeEnabled(ctx: Context, kind: String?): Boolean = when (kind) {
        "message" -> messagesEnabled(ctx)
        "file" -> flag(ctx, KEY_FILES)
        "contact" -> flag(ctx, KEY_CONTACT)
        "calendar" -> flag(ctx, KEY_CALENDAR)
        "task" -> flag(ctx, KEY_TASK)
        "list" -> flag(ctx, KEY_LIST)
        "moment" -> flag(ctx, KEY_MOMENTS)
        "space" -> flag(ctx, KEY_SPACES)
        "family", "guardian" -> flag(ctx, KEY_FAMILY)
        "reminder" -> flag(ctx, KEY_REMINDERS)
        "nest" -> flag(ctx, KEY_NEST)
        else -> true
    }
}
