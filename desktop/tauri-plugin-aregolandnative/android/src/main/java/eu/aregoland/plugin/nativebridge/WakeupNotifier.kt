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
import androidx.core.app.NotificationManagerCompat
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
    // Basis für den Request-Code (≠ MissedCall REQ_OPEN 0x30), damit sich die
    // PendingIntents nicht überschreiben. Je Meldung kommt die Notification-ID
    // dazu (siehe openAppPendingIntent): Die festen Typ-IDs landen alle im
    // 0x74xx-Bereich und treffen die Anruf-Codes (0x20–0x22, 0x30) nie. Nur der
    // Hash-Code einer Erinnerung könnte rechnerisch einen davon treffen (1 zu
    // 4 Mrd.); der Ausgang wäre harmlos — eine der beiden Meldungen verlöre ihr
    // Ziel-Extra und ihr Tap öffnete nur die App, wie vorher überall.
    private const val REQ_OPEN = 0x74
    /** 3522bg: the group key of a notice - one per notification id, never shared. */
    private const val GROUP_PREFIX = "aregoland_wake_"

    /** Intent-Extra mit dem Sprung-Ziel (JSON, siehe notification-target.ts). */
    const val EXTRA_TARGET = "aregoland_notification_target"

    /**
     * EIGENE Action für den Tap auf eine Weck-Meldung — sie ist der Grund, warum
     * das Ziel überhaupt ankommt, und darf nie wieder wegfallen.
     *
     * Android vergleicht einen startenden Intent per `filterEquals` mit dem
     * Wurzel-Intent der schon laufenden Task. Verglichen werden Action,
     * Kategorie, Komponente und Daten — **Extras nicht**. Der blanke
     * Launch-Intent aus `getLaunchIntentForPackage` ist Zeichen für Zeichen
     * derselbe wie der, mit dem der Nutzer die App vom Startbildschirm aus
     * geöffnet hat. Ohne eigene Action gilt der Tap Android deshalb als „App-
     * Symbol nochmal angetippt": Es holt die vorhandene Task nach vorn, ruft
     * KEIN `onNewIntent` und wirft das Ziel-Extra still weg. Der Nutzer landet
     * da, wo er die App zuletzt verlassen hat — auf der Startseite (1336).
     *
     * Mit eigener Action schlägt `filterEquals` fehl, der Intent wird wirklich
     * zugestellt und `consumeNotificationTargetIntent` findet sein Extra. Genau
     * dieselbe Sperre umgeht der Anruf-Weg seit jeher, indem er seine
     * `ACTION_CALL_*` setzt (siehe `IncomingCallNotifier.activityPendingIntent`)
     * — und nur deshalb hat der Anruf funktioniert, während die Meldung nicht
     * ans Ziel führte.
     */
    const val ACTION_NOTIFICATION_TAP = "eu.aregoland.plugin.nativebridge.NOTIFICATION_TAP"

    /** Kanal-Kategorie: lauter Kanal (Ton/Vibration) + leise Variante. */
    internal enum class Category(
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

    /**
     * 3495c: Typen, deren Meldung schon den lokal aufgelösten Inhalt trägt
     * ([enrich]). Eine solche Meldung gehört zu einer echten Nachricht und wird
     * von [withdraw] nie zurückgenommen.
     */
    private val enrichedKinds = java.util.Collections.synchronizedSet(HashSet<String>())

    /**
     * 3495c: zurückgenommene grobe Meldungen — Typ → (Ton, wann). Eine Meldung
     * je Typ deckt mehrere Weckrufe: ging die stumme Gruppe zuerst ein und kommt
     * danach die echte Nachricht, darf [enrich] sie wieder posten, statt still
     * auszufallen. Nur [WITHDRAWN_REVIVE_MS] lang; danach ist der Weckruf vorbei.
     */
    private val withdrawnAt = java.util.Collections.synchronizedMap(HashMap<String, Pair<Boolean, Long>>())
    private const val WITHDRAWN_REVIVE_MS = 2 * 60_000L

    /**
     * 3495j: the chat an enriched notice of the kind leads to (its encoded
     * target) — so a read on another own device withdraws exactly the notice
     * of that chat ([clearRead]).
     */
    private val enrichedTarget = java.util.Collections.synchronizedMap(HashMap<String, String>())

    /**
     * Feste Notification-ID der TEST-Meldung. Eigener Platz neben den Typ-IDs
     * (0x7460–0x746B), damit ein Test nie eine echte Meldung überschreibt — und
     * damit ein zweiter Test den ersten ersetzt statt zu stapeln.
     */
    private const val TEST_NOTIFICATION_ID = 0x746F

    private fun resolve(kind: String?): Resolved? = when (kind) {
        "message" -> Resolved(Category.MESSAGES, R.string.wakeup_text_message, 0x7460)
        "file" -> Resolved(Category.MESSAGES, R.string.wakeup_text_file, 0x7461)
        "contact" -> Resolved(Category.UPDATES, R.string.wakeup_text_contact, 0x7462)
        "calendar" -> Resolved(Category.UPDATES, R.string.wakeup_text_calendar, 0x7463)
        "task" -> Resolved(Category.UPDATES, R.string.wakeup_text_task, 0x7464)
        "list" -> Resolved(Category.UPDATES, R.string.wakeup_text_list, 0x7465)
        "guardian" -> Resolved(Category.UPDATES, R.string.wakeup_text_guardian, 0x7466)
        "reminder" -> Resolved(Category.REMINDERS, R.string.wakeup_text_reminder, 0x7467)
        // 873f: Kreis-Moment, Haus/Raum, Verwalter-/Familien-Ereignis. 'family'
        // ist kanonisch; 'guardian' bleibt als Legacy-Synonym (oben, 0x7466).
        "moment" -> Resolved(Category.UPDATES, R.string.wakeup_text_moment, 0x7468)
        "space" -> Resolved(Category.UPDATES, R.string.wakeup_text_space, 0x7469)
        "family" -> Resolved(Category.UPDATES, R.string.wakeup_text_family, 0x746A)
        // 5562: the Nest woke its owner's device — „Dein Nest braucht deine
        // Aufmerksamkeit". The page names the Nest (enrich) or takes it back.
        "nest" -> Resolved(Category.UPDATES, R.string.wakeup_text_nest, 0x746B)
        // 'sync' (stiller Geräte-Abgleich), 'revoke' (Rückzug/Absage einer Freigabe —
        // die App holt die Rücknahme still nach), 'deliver' (Rück-Weckruf „ich bin
        // wach, schick jetzt" — für DIESES Gerät gibt es nichts Neues zu sehen, es
        // soll nur seine wartende Sendung losschicken) und Unbekanntes: KEINE
        // sichtbare Meldung. Der Weck-Broadcast an die WebView läuft trotzdem
        // (FCM-Dienst).
        else -> null
    }

    /**
     * 6307: whether a wake-up of this kind posts a notice at all. The one
     * source for every caller that has to tell a silent kind from a shown one
     * — the FCM service kept its own list (sync/deliver/seen) and missed
     * `revoke`, so a revoke knock on a device with notices off read
     * „meldung=android-aus" as if a notice had been held back (diag #395).
     */
    fun hasNotice(kind: String?): Boolean = resolve(kind) != null

    /**
     * Generische, inhaltsfreie Meldung für den Weck-Typ posten. No-Op bei
     * stillem/unbekanntem `kind`. `withSound` steuert laut/leise (Töne-Schalter).
     */
    fun show(ctx: Context, kind: String?, withSound: Boolean, chatNonce: String? = null, chatTags: String? = null) {
        val k = kind ?: return
        val r = resolve(k) ?: return
        val text = NotifTextsStore.text(ctx, r.textRes)
        buildAndNotify(ctx, r, withSound, title = text, body = null, firstAlert = true, target = taggedTarget(k, chatNonce, chatTags))
        // 3202ca: without the notification permission (Android 13+; `pm clear`
        // or a reinstall takes it back) the system drops the notice without a
        // word — no enqueue, nothing in the shade. The line says so, or a log
        // reads as „posted" while nothing stood (Galaxy, 19.11.2026).
        val allowed = NotificationManagerCompat.from(ctx).areNotificationsEnabled()
        Log.i(TAG, "show kind=$k (coarse) pkg=${ctx.packageName}${if (allowed) "" else " BLOCKED notifications off for the app"}")
        shownSound[k] = withSound
        enrichedKinds.remove(k)
        enrichedTarget.remove(k)
        withdrawnAt.remove(k)
    }

    /**
     * 3495j: Read on another own device — the message notices go. `target`
     * null: nothing is unread any more (the „seen" wake of a sibling, or the
     * WebView counted its own rows) — message and file notices go, coarse or
     * enriched. With a target: only the notice whose enriched target is that
     * chat. A withdrawn notice is not revived by a late [enrich] either: it was
     * read.
     */
    fun clearRead(ctx: Context, target: String?) {
        Log.i(TAG, "clearRead ${if (target == null) "all" else "chat"}")
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        for (k in listOf("message", "file")) {
            val r = resolve(k) ?: continue
            if (target != null && enrichedTarget[k] != target) continue
            shownSound.remove(k)
            enrichedKinds.remove(k)
            enrichedTarget.remove(k)
            withdrawnAt.remove(k)
            nm.cancel(r.notificationId)
        }
    }

    /**
     * 3495c: Die grobe Meldung des Typs zurücknehmen — die geweckte WebView hat
     * den Inhalt gesehen und es gibt nichts zu melden (Chat stummgeschaltet,
     * Ruhezeit, Schalter aus). No-Op, sobald die Meldung angereichert ist:
     * dann steht sie für eine echte Nachricht. Der Server kann das nicht
     * entscheiden — er kennt weder Chat noch Stummschaltung (S2).
     */
    fun withdraw(ctx: Context, kind: String?) {
        Log.i(TAG, "withdraw kind=$kind")
        val k = kind ?: return
        val r = resolve(k) ?: return
        if (k == "nest") { cancelNest(ctx, r); return } // 5562
        if (enrichedKinds.contains(k)) return
        val sound = shownSound.remove(k) ?: return
        withdrawnAt[k] = Pair(sound, System.currentTimeMillis())
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(r.notificationId)
    }

    /**
     * 5562: a Nest notice stands for no single message — when the page finds
     * nothing un-hidden left on this device, it goes, enriched or not, and does
     * not come back by itself (no revive window).
     */
    private fun cancelNest(ctx: Context, r: Resolved) {
        shownSound.remove("nest")
        enrichedKinds.remove("nest")
        enrichedTarget.remove("nest")
        withdrawnAt.remove("nest")
        (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(r.notificationId)
    }

    /**
     * TEST-Benachrichtigung posten — der Nutzer hat in den Einstellungen „Test
     * senden" gedrückt, und der Server hat den Weckruf ein paar Sekunden später
     * an SEIN EIGENES Gerät geschickt (nur dorthin erlaubt).
     *
     * Bewusst auf dem KANAL DES GEZOGENEN TYPS (Nachrichten/Aktualisierungen/
     * Erinnerungen) und mit dessen Ton-Einstellung: nur so prüft der Test den
     * echten Weg — ein in den Android-Einstellungen abgeschalteter Kanal fällt
     * dann auch im Test auf. Titel und Text sagen aber klar „Test", damit
     * niemand nach einer Nachricht sucht, die es nie gab.
     *
     * Der Tap führt zurück in die Benachrichtigungs-Einstellungen: so prüft ein
     * Test beides — kommt die Meldung an UND führt das Antippen wohin.
     */
    fun showTest(ctx: Context, kind: String?, withSound: Boolean) {
        val r = resolve(kind) ?: return
        val slot = Resolved(r.category, r.textRes, TEST_NOTIFICATION_ID)
        buildAndNotify(
            ctx, slot, withSound,
            title = NotifTextsStore.text(ctx, R.string.wakeup_test_title),
            body = NotifTextsStore.text(ctx, R.string.wakeup_test_body, NotifTextsStore.text(ctx, r.textRes)),
            firstAlert = true,
            target = targetForKind("test"),
        )
    }

    /**
     * GROBES Sprung-Ziel für einen Weck-Typ, als JSON fürs Intent-Extra.
     *
     * Spiegel von `targetForWakeupKind` in `src/app/lib/notification-target.ts` —
     * dort steht das Format, hier die Kotlin-Seite. Das Doppel ist unvermeidbar:
     * Der FCM-Dienst muss die Meldung samt Ziel posten können, wenn die WebView
     * gar nicht läuft, und über den Push darf das Ziel nicht kommen (eiserne
     * Regel). Ändert sich das Mapping dort, muss es hier mit.
     *
     * Nur der Screen, nie eine Kennung: mehr weiß an dieser Stelle niemand — den
     * genauen Chat/Termin löst die App selbst lokal auf.
     */
    /**
     * 3495bn: the screen a target JSON leads to ("chat", "messages" …) - for a
     * log line that tells an enriched notice from a coarse one without naming
     * the chat (no id, no content in the device log).
     */
    fun screenOf(target: String?): String? =
        target?.let { Regex("\"screen\"\\s*:\\s*\"(\\w+)\"").find(it)?.groupValues?.get(1) }

    /**
     * 3522cd: a message/file notice's target carries the wake's blinded chat
     * tags (`cn`, `ct` — base64url, copied as they came), so the page can open
     * the chat they name at once (wake-target-chat.ts). Anything not base64url
     * is left out: the target is JSON built here.
     */
    private val TAG_SAFE = Regex("^[A-Za-z0-9_.-]{8,400}$")
    fun taggedTarget(kind: String, chatNonce: String?, chatTags: String?): String? {
        val base = targetForKind(kind) ?: return null
        // 7100: without tags the notice says when it was posted, so the page never
        // takes an older unread chat (or older Kreis news) for the reported one.
        val timed = base.dropLast(1) + ""","at":${System.currentTimeMillis()}}"""
        if (kind == "moment") return timed
        if (kind != "message" && kind != "file") return base
        if (chatNonce.isNullOrEmpty() || chatTags.isNullOrEmpty()) return timed
        if (!TAG_SAFE.matches(chatNonce) || !TAG_SAFE.matches(chatTags)) return timed
        return """{"screen":"messages","cn":"$chatNonce","ct":"$chatTags"}"""
    }

    private fun targetForKind(kind: String): String? = when (kind) {
        "message", "file" -> """{"screen":"messages"}"""
        "contact" -> """{"screen":"contacts"}"""
        "calendar", "task", "list", "reminder" -> """{"screen":"calendar"}"""
        // 'family' (kanonisch) + 'guardian' (Legacy) → Familie.
        "guardian", "family" -> """{"screen":"family"}"""
        // Moment → Kreis, Haus-Neuigkeit → Haus-Übersicht. Welches Haus es war,
        // weiß der inhaltsfreie Weckruf nicht — die App verfeinert das lokal.
        "moment" -> """{"screen":"kreis"}"""
        "space" -> """{"screen":"spaces"}"""
        // 5562: which Nest, the wake does not know — the Wolke (notification-target.ts).
        "nest" -> """{"screen":"nest"}"""
        // Selbst-Test: kein echter Weck-Typ (der Test läuft mit dem gezogenen Typ
        // + der Markierung `test`), sein Ziel gehört aber in dieselbe Tabelle —
        // sonst liefe das Doppel Web/Hülle auseinander. Zurück auf die Seite, von
        // der aus der Test gestartet wurde.
        "test" -> """{"screen":"notifications"}"""
        else -> null
    }

    /**
     * Eine EINZELNE Erinnerung posten — Titel und Text kommen REIN LOKAL aus
     * [RemindersStore] (gespiegelter Plan der WebView), NIE aus dem Netz.
     * Gegenstück zu `fireDueReminders` im Service Worker, für die native Hülle.
     *
     * Leerer Titel ist ein gültiger Fall und KEIN Fehler: Der Nutzer hat
     * „Termin-Namen zeigen" aus, der Plan kommt dann absichtlich ohne Namen.
     * Dann meldet die Erinnerung das generische „Erinnerung" — sie klingelt
     * pünktlich, nennt nur nichts.
     *
     * Eigene Notification-ID je Erinnerung (abgeleitet aus der Kennung), damit
     * zwei gleichzeitig fällige Termine nebeneinander stehen statt einander zu
     * überschreiben — dieselbe Trennung, die im Service Worker die
     * `reminder-<id>`-Tags leisten. Die feste Typ-ID von [show] bleibt dem
     * generischen Fall vorbehalten.
     */
    fun showReminder(
        ctx: Context,
        reminderId: String,
        title: String,
        body: String?,
        target: String?,
        withSound: Boolean,
    ) {
        val r = resolve("reminder") ?: return
        val slot = Resolved(r.category, r.textRes, reminderNotificationId(reminderId))
        val named = title.isNotBlank()
        // Das GENAUE Ziel (welcher Termin) kommt fertig aus dem gespiegelten
        // Plan — die WebView hat es beim Spiegeln aus der Reminder-Kennung
        // aufgelöst. Fehlt es, trägt der Tap wenigstens in den Alltag.
        buildAndNotify(
            ctx, slot, withSound,
            title = if (named) title else NotifTextsStore.text(ctx, r.textRes),
            body = if (named) body else null,
            firstAlert = true,
            target = target ?: targetForKind("reminder"),
        )
    }

    /**
     * Stabile Notification-ID je Erinnerung: der volle Hash der Kennung, damit
     * gleichzeitig fällige Erinnerungen einander praktisch nie überschreiben
     * (ein auf wenige Slots gestutzter Hash täte das messbar oft). Dieselbe
     * Kennung ergibt dieselbe ID — ein Wiederholungs-Push ersetzt die Meldung,
     * statt sie zu verdoppeln.
     *
     * Die festen Typ-IDs (0x7460–0x746B) werden freigehalten: Träfe ein Hash
     * zufällig einen, überschriebe eine Erinnerung die „Neue Nachricht".
     */
    private fun reminderNotificationId(reminderId: String): Int {
        val h = reminderId.hashCode()
        return if (h in 0x7460..0x746B) h + 0x10000 else h
    }

    /**
     * 746 (B3): Ersetzt die generische Meldung eines Typs durch die inhaltsreiche
     * lokale (Absender als Titel, Vorschau als Text) — REIN LOKAL aus dem P2P-
     * Inhalt der geweckten WebView, NIE aus dem Push. No-Op, wenn für den Typ gerade
     * keine Meldung steht (z.B. App war sichtbar → nichts gepostet, oder schon
     * weggewischt). Kein erneuter Ton/Aufpoppen (`onlyAlertOnce`, LOW-Priorität).
     */
    fun enrich(ctx: Context, kind: String?, title: String?, body: String?, target: String?) {
        val k = kind ?: return
        val r = resolve(k) ?: return
        var fresh = false
        if (!shownSound.containsKey(k)) {
            // 3495c: eben zurückgenommen, und jetzt kam doch etwas zu Meldendes
            // desselben Weckrufs — wieder posten (still: der Ton lief schon).
            val back = withdrawnAt.remove(k)
            if (back != null && System.currentTimeMillis() - back.second <= WITHDRAWN_REVIVE_MS) {
                shownSound[k] = back.first
            } else {
                // 3522co: nothing stands for this kind — the sender reached this
                // device over a line that still stood (the app in the background)
                // and woke nobody, so no coarse notice was posted. The page decided
                // that this one is to be told (its switch, mute, quiet time): post
                // it now as a first notice, with the sound setting the shell keeps.
                // Before, it returned here: a picture into a backgrounded app made
                // no notice at all (P98 run 2).
                shownSound[k] = NotifPrefsStore.soundsEnabled(ctx)
                fresh = true
            }
        }
        val withSound = shownSound[k] ?: false
        enrichedKinds.add(k)
        if (target.isNullOrBlank()) enrichedTarget.remove(k) else enrichedTarget[k] = target
        val safeTitle = title?.takeIf { it.isNotBlank() } ?: NotifTextsStore.text(ctx, r.textRes)
        // 3495bn: which way the tap will go - content-free, the screen only.
        Log.i(TAG, "enrich kind=$k target=${screenOf(target) ?: "coarse"} fresh=$fresh")
        buildAndNotify(
            ctx, r, withSound, title = safeTitle, body = body?.takeIf { it.isNotBlank() },
            firstAlert = fresh,
            // Beim Anreichern weiß die WebView, WER geschrieben hat — also auch,
            // welcher Chat gemeint ist. Der Tap führt dann direkt dorthin statt
            // nur auf die Liste. Fehlt das genaue Ziel, bleibt es beim groben.
            target = target?.takeIf { it.isNotBlank() } ?: targetForKind(k),
        )
    }

    private fun buildAndNotify(
        ctx: Context,
        r: Resolved,
        withSound: Boolean,
        title: String,
        body: String?,
        firstAlert: Boolean,
        target: String?,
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
            .setContentIntent(openAppPendingIntent(ctx, r.notificationId, target))
            // 3522bg: a group of its own per notice. Ungrouped notices of one app
            // are bundled by the system (Android's auto-group, on Samsung from the
            // second one): the bundle shows only the newest - „Neue Nachricht (3)"
            // over a „Neue Datei" posted 3 s earlier - and its tap opens the app
            // without any notice's target. With its own group and no summary,
            // every kind stands on its own line and its tap carries its target.
            .setGroup(GROUP_PREFIX + r.notificationId)
        if (body != null) builder.setContentText(body)

        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(r.notificationId, builder.build())
    }

    /**
     * Tap öffnet die App AN DER STELLE, um die es ging: Das Ziel reist als
     * Intent-Extra mit (JSON, weil Extras flach sind) — rein lokal gebildet, nie
     * aus dem Push. `AregolandNativePlugin` liest es und reicht es in die
     * WebView.
     */
    fun openAppPendingIntent(ctx: Context, notificationId: Int, target: String?): PendingIntent {
        // 3522cj: the tap opens NotificationTapActivity first — it keeps the
        // target (TappedTargetStore) and opens the app. Straight to the app's
        // activity, the target was lost wherever Android re-created that
        // activity in a task left in the recent apps (the new intent never
        // reached the plugin). The own action stays: the activity hands it on.
        val intent = Intent(ctx, NotificationTapActivity::class.java)
        intent.action = ACTION_NOTIFICATION_TAP
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
        if (target != null) intent.putExtra(EXTRA_TARGET, target)
        return PendingIntent.getActivity(
            // Request-Code je Meldung: Zwei PendingIntents mit gleichem Code und
            // gleichem Intent gelten Android als identisch — dann bekäme die
            // Erinnerung „Zahnarzt" das Ziel der zuletzt gebauten Meldung
            // untergeschoben. Die Notification-ID trennt sie sauber.
            ctx, REQ_OPEN xor notificationId, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun ensureChannel(ctx: Context, cat: Category, withSound: Boolean): String {
        val id = if (withSound) cat.loudId else cat.silentId
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return id
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(id) != null) return id

        val importance = if (withSound) cat.loudImportance else NotificationManager.IMPORTANCE_LOW
        val name = NotifTextsStore.text(ctx, if (withSound) cat.loudNameRes else cat.silentNameRes)
        val channel = NotificationChannel(id, name, importance).apply {
            description = NotifTextsStore.text(ctx, cat.descRes)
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
