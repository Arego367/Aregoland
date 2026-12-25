package eu.aregoland.plugin.nativebridge

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationManagerCompat
import androidx.localbroadcastmanager.content.LocalBroadcastManager
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject

/**
 * FCM-Wecksignal-Dienst der Tauri-Android-Hülle (Aufgabe 497p, Deckblatt 497).
 *
 * Empfängt das INHALTSLOSE Wecksignal des Signaling-Servers (Google-Push) und
 * neue/rotierte Tokens. Per Manifest-Merge (siehe AndroidManifest.xml dieses
 * Plugins) ins generierte gen/android-Projekt eingebunden — KEIN Eingriff ins
 * generierte Projekt (CEO 497g/497j B).
 *
 * EISERNE REGEL — der Push trägt KEINEN Inhalt: Der Server schickt nur Routing-
 * Metadaten (z.B. `_t`, `kind`), nie Nachrichten/Namen. Seit 905a steht auch die
 * Anruf-Raum-ID nicht mehr drin, sondern nur die kurzlebige Zufalls-Kennung
 * `rn`/`rt`, die allein dieses Gerät auflösen kann ([CallGateLogic]) — der
 * Push-Vermittler soll nicht mitlesen, wer wen anruft. Dieser Dienst gibt sie
 * nur als Weck-Ereignis an die WebView weiter; die App baut daraufhin ihre
 * P2P-Verbindung neu auf und zieht die eigentliche (verschlüsselte) Nachricht
 * bzw. das Anruf-Offer ausschließlich über den P2P-Kanal nach. Seit 3407 steht
 * auch die Art (`kind`, `quiet`, `test`) nicht mehr im Klartext, sondern
 * versiegelt in `s` ([WakeSeal]) — Google sieht nicht, ob ein Gerät Familien-
 * oder Verwalter-Weckrufe bekommt.
 *
 * Bewusst MINIMAL (nur Wecksignal + Token): die SICHTBAREN Benachrichtigungen
 * (Anruf-Banner/Klingelton am Sperrbildschirm 497s, Nachrichten-/Rest-Parität
 * 497r) kommen in ihren eigenen Schritten dazu. Hier wird NICHTS Sichtbares
 * gepostet.
 *
 * Brücke wie in der alten Kotlin-Hülle: Dienst -> LocalBroadcast -> das Tauri-
 * Plugin ([AregolandNativePlugin]) hört darauf und feuert das Plugin-Event in
 * die WebView (`pushWakeup` / `fcmTokenChanged`). So bleibt der Dienst von der
 * (ggf. gar nicht lebenden) WebView entkoppelt.
 */
class AregolandFcmService : FirebaseMessagingService() {

    override fun onCreate() {
        super.onCreate()
        // 4177: a push can start the process without a WebView — its crash, too,
        // leaves its cause in the native diagnosis.
        CrashCause.install(applicationContext)
    }

    override fun onNewToken(token: String) {
        Log.d(TAG, "onNewToken (len=${token.length})")
        PushTokenStore.setToken(applicationContext, token)
        LocalBroadcastManager.getInstance(applicationContext).sendBroadcast(
            Intent(ACTION_NEW_TOKEN).putExtra(EXTRA_TOKEN, token)
        )
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        // 1029: Ist dieses Gerät aus dem Konto entfernt worden, tut die App gar
        // nichts mehr — die Hülle eingeschlossen. Der Push-Vermittler kennt die
        // Anmeldung noch (abmelden ginge nur über das Netz, und genau das ist zu),
        // also kommen Wecksignale weiter an; beantwortet wird keines. Ganz oben,
        // VOR jeder Auflösung und vor jedem Broadcast: nichts klingelt, nichts
        // wird angezeigt, die WebView wird nicht geweckt. Anders als Firebase es
        // für sichtbare Meldungen verlangt, ist hier gar nichts zu zeigen —
        // Android nimmt einem stillen Data-Push das nicht übel.
        if (NotifPrefsStore.deviceLocked(applicationContext)) {
            Log.d(TAG, "onMessageReceived: Gerät gesperrt — Push verworfen")
            return
        }

        // 3407: kind, quiet and test arrive sealed (`s`) — opened here once, so
        // everything below and the WebView read them as before.
        val data = WakeSeal.open(applicationContext, remoteMessage.data)
        // 3407t: key NAMES only, never values — shows on a device whether the
        // wake-up came sealed (`s`, no `kind`) and whether it opened.
        Log.d(
            TAG,
            "onMessageReceived: keys=${remoteMessage.data.keys.sorted().joinToString(",")} " +
                "sealed=${remoteMessage.data.containsKey("s")} opened=${data.containsKey("kind")}",
        )
        // 3495bz: one info line per wake-up — which kind. 3495cr: and which app —
        // on a test phone the store app, the test app and the Kotlin shell each
        // have their own token (3653d: the test world is an app of its own).
        Log.i(TAG, "wake kind=${data["kind"] ?: data["_t"] ?: "?"} pkg=$packageName tagged=${data.containsKey("ct")}")
        val payload = JSONObject().apply {
            data.forEach { (k, v) -> put(k, v) }
        }

        // 905a: Anruf-Pushes tragen die Raum-ID nicht mehr im Klartext, sondern nur
        // noch als kurzlebige Zufalls-Kennung `rn`/`rt` (der Push-Vermittler soll
        // nicht mitlesen, wer wen anruft). Für JEDEN Anruf-Typ hier einmal auflösen —
        // auch für callreject/callaccept, die weiter unten nur durchgereicht werden:
        // ohne aufgelösten Raum verstummt sonst der Wähl-Bildschirm des Anrufers
        // nicht mehr. Der aufgelöste Raum wandert in die Nutzlast für die WebView,
        // `rn`/`rt` bleiben daneben stehen, damit die WebView aus ihrem größeren
        // Wissen nachlösen kann, wo diese Liste hier nicht reichte.
        val isCallPush = data["_t"] == "call" || data["_t"] == "callcancel" ||
            data["_t"] == "callreject" || data["_t"] == "callaccept"
        val incoming = if (isCallPush) {
            CallContactsStore.resolveIncoming(applicationContext, data["rn"], data["rt"], data["room"], ringPush = data["_t"] == "call")
        } else {
            CallContactsStore.Incoming("", true)
        }
        if (isCallPush && incoming.room.isNotEmpty()) payload.put("room", incoming.room)

        // 558m: native Diagnose — welcher Push kam an (Typ + gekürzter Raum)? Sichtbar
        // auch dann, wenn die WebView gerade tot/eingefroren ist (Sperrbildschirm).
        // Der Raum steht hier NUR lokal auf dem Gerät (Diagnose-Ringpuffer), nie im Push.
        // 5406c: how old the push is (Google's send time against this clock) and
        // with which priority it came — a Doze flush shows as a large age and
        // `normal` against `high` sent (Android deprioritises a sender whose
        // high pushes show nothing). Both are push metadata, only on the device.
        val ageMs = pushAgeMs(remoteMessage)
        CallDiagStore.log(
            applicationContext,
            "fcm:push",
            "type=${data["_t"] ?: "?"} room=${CallDiagStore.shortId(incoming.room)} appVisible=${AppVisibility.visible.get()} " +
                "age=${if (ageMs < 0) "?" else "${ageMs}ms"} prio=${prioName(remoteMessage.priority)}/${prioName(remoteMessage.originalPriority)}",
        )

        // 5406b: a call push older than its window is history, not a call. The
        // server gives it an FCM ttl (60 s ring, 120 s cancel/reject/accept),
        // this is the net for an FCM that hands it out later anyway: without it
        // a phone back from a day offline rang full-screen for every old call,
        // and its old cancel then posted „Verpasster Anruf" for each. Dropped
        // whole — no notification, no missed call, no WebView wake.
        if (isCallPush && ageMs > callPushWindowMs(data["_t"])) {
            CallDiagStore.log(applicationContext, "fcm:call-stale", "type=${data["_t"]} age=${ageMs}ms")
            return
        }

        when (data["_t"]) {
            "callcancel" -> {
                // Aufgabe 424n: Der Anrufer hat aufgelegt, BEVOR angenommen wurde —
                // die noch klingelnde Anruf-Benachrichtigung wegräumen, sonst klingelt
                // das geschlossene/gesperrte Gerät endlos weiter. Und (440r) einem ggf.
                // ueber dem Sperrbildschirm stehenden Anruf-Deckblatt Bescheid geben.
                // 509f: War das Gerät am Klingeln (die native Anruf-Benachrichtigung
                // stand, d.h. App nicht sichtbar) und der Anrufer hat aufgelegt, ohne
                // dass angenommen wurde → das ist ein VERPASSTER Anruf. Statt nur die
                // Klingel-Benachrichtigung wegzuräumen, eine STILLE (nicht klingelnde)
                // „Verpasster Anruf"-Benachrichtigung posten (Aras 509: Push erst bei
                // verpassten Anrufen). Generisch — der Name steht NIE im Push; die kurz
                // geweckte WebView reicht ihn lokal nach. Nur wenn Push UND Anrufe an
                // sind (gleiches Gate wie die eingehende Anruf-Benachrichtigung).
                // 5406b: a cancel ends only ITS call. A late cancel of an earlier
                // call must not silence the one ringing now and post a missed
                // call for it. 6751: nor may a cancel whose room did not resolve:
                // a ring with a known room would resolve its own cancel, so this
                // one belongs to another call (a sister device's room). It ends
                // only a ring that has no room itself.
                // The WebView still hears it: it matches the room itself.
                if (IncomingCallNotifier.isRingingOtherThan(incoming.room)) {
                    CallDiagStore.log(
                        applicationContext,
                        "fcm:cancel-other",
                        "room=${CallDiagStore.shortId(incoming.room)} ringing=${CallDiagStore.shortId(IncomingCallNotifier.ringingRoom() ?: "")}",
                    )
                    LocalBroadcastManager.getInstance(applicationContext).sendBroadcast(
                        Intent(ACTION_WAKEUP).putExtra(EXTRA_PAYLOAD, payload.toString())
                    )
                    return
                }
                val wasRinging = IncomingCallNotifier.isRinging()
                val wasVideo = IncomingCallNotifier.isVideoCall()
                IncomingCallNotifier.cancel(applicationContext)
                // 905x: NICHT mehr am Master-Schalter „Benachrichtigungen" —
                // ein verpasster Anruf gehört zum Anruf, nicht zu den Meldungen
                // (siehe den Block im `call`-Zweig unten).
                if (wasRinging
                    && !AppVisibility.visible.get()
                    && NotifPrefsStore.callsEnabled(applicationContext)
                ) {
                    MissedCallNotifier.show(applicationContext, wasVideo)
                }
                LocalBroadcastManager.getInstance(applicationContext).sendBroadcast(
                    Intent(ACTION_CALL_CANCELLED)
                )
                // 508a: Auch die (ggf. im Hintergrund lebende) WebView wecken und das
                // inhaltslose {_t:'callcancel', room} weiterreichen — bekam sie den
                // Offer schon über P2P, klingelt ihr eigenes In-App-Banner sonst
                // weiter (das P2P-hangup erreicht ein wieder eingeschlafenes Gerät
                // nicht). Der Web-Hörer räumt das Banner darauf weg (Geister-Klingeln).
                LocalBroadcastManager.getInstance(applicationContext).sendBroadcast(
                    Intent(ACTION_WAKEUP).putExtra(EXTRA_PAYLOAD, payload.toString())
                )
                return
            }
            "call" -> {
                // Eingehender Anruf (Aufgabe 84b). Variante A: der Push traegt nur
                // Routing-Metadaten (verschleierte Raum-Kennung + optional callType),
                // KEINEN Namen/Foto.
                // Nur bei NICHT sichtbarer App (Hintergrund/gesperrt) die native
                // Anruf-Benachrichtigung (Klingelton/Vibration/Sperrbildschirm) zeigen
                // — eine offene App zeigt ihr eigenes In-App-Klingel-Banner (kein
                // Doppel). Und nur, wenn Push UND Anrufe nicht abgeschaltet sind.
                val room = incoming.room
                val callType = data["callType"] ?: "audio"
                // 550q (Variante B): Kontakte-only-Gate auf dem Gerät. Ist der
                // Anruf-Raum NICHT in der vom Web gespiegelten Kontakt-/Erlaubt-
                // Liste, wird der Anruf STILL abgewiesen — keine Benachrichtigung,
                // kein Wecken. Der Anrufer merkt nichts (stiller Abwurf), das
                // gesperrte Kind-Gerät klingelt für Fremde nie. Der Server kennt
                // die Liste nicht (liegt nur lokal).
                // 905a: Das Gate steckt jetzt in der Auflösung der Zufalls-Kennung —
                // sie geht genau dann auf, wenn der Raum in der Liste steht.
                if (!incoming.allowed) {
                    CallDiagStore.log(applicationContext, "fcm:call-dropped", "Raum nicht in Kontakt-Liste")
                    return
                }
                // 905x (Aras): Ein Anruf ist KEINE Benachrichtigung und hängt
                // deshalb NICHT mehr am Master-Schalter `push`. Wer Meldungen
                // abschaltet, bleibt trotzdem telefonisch erreichbar. Vorher
                // stand hier zusätzlich `pushEnabled(...)`, und weil bei
                // Kind-Konten der Master ab Werk aus ist, klingelte ein
                // gesperrtes Kind-Handy nie — auch nicht für den Verwalter.
                // Der Anruf behält seine EIGENEN Schutzstufen: den Verwalter-
                // Schalter `calls_enabled` (Server, vor dem Push) und die
                // Kontakte-only-Liste (`incoming.allowed` oben).
                if (!AppVisibility.visible.get()
                    && NotifPrefsStore.callsEnabled(applicationContext)
                ) {
                    // 650a: DEN Plattform-Gate mitprotokollieren, an dem der
                    // Sperrbildschirm-Anruf real hängt. Ab Android 14 (API 34) ist
                    // die Full-Screen-Intent-Sonderberechtigung NICHT mehr ab
                    // Installation erteilt — fehlt sie, degradiert Android den
                    // Anruf-Full-Screen still zu einer stummen Kopfzeilen-Meldung,
                    // der Sperrbildschirm geht GAR NICHT an (Aras' Symptom). Ohne
                    // POST_NOTIFICATIONS erscheint überhaupt nichts. Beide Zustände
                    // stehen jetzt im Sperrbildschirm-Mitschnitt, statt geraten zu werden.
                    // 4965c: und ob die Ruhezeit den Klingelton stumm schaltet
                    // (IncomingCallNotifier nimmt dann den stillen Kanal) — #256
                    // zeigte den Anruf, ob er klang, sagte keine Zeile.
                    CallDiagStore.log(
                        applicationContext,
                        "fcm:notif-show",
                        "type=$callType room=${CallDiagStore.shortId(room)} fsi=${canUseFullScreenIntent(applicationContext)} notif=${NotificationManagerCompat.from(applicationContext).areNotificationsEnabled()} still=${QuietHoursStore.isQuietNow(applicationContext)}",
                    )
                    IncomingCallNotifier.show(applicationContext, room, callType)
                } else {
                    CallDiagStore.log(
                        applicationContext,
                        "fcm:notif-skip",
                        "appVisible=${AppVisibility.visible.get()} push=${NotifPrefsStore.pushEnabled(applicationContext)} calls=${NotifPrefsStore.callsEnabled(applicationContext)}",
                    )
                }
                // Zusaetzlich die (ggf. lebende) WebView wecken, damit P2P sich neu
                // verbindet und das WebRTC-Offer ueber den verschluesselten Kanal
                // ankommt — dieselbe Bruecke wie der stille Wakeup.
                LocalBroadcastManager.getInstance(applicationContext).sendBroadcast(
                    Intent(ACTION_WAKEUP).putExtra(EXTRA_PAYLOAD, payload.toString())
                )
                return
            }
        }

        // 746 (finalisiert 497r): Generische, INHALTSFREIE Weck-Benachrichtigung je
        // Typ (kind) posten, wenn die App NICHT sichtbar ist. Vorher zeigte die Hülle
        // hier nichts — der Server schickte eine „Neue Nachricht" an den Kanal
        // `aregoland_messages`, den es nativ nie gab, sodass Android sie lautlos
        // verwarf. Jetzt baut die Hülle die Meldung selbst (wie beim Anruf).
        // 'sync' (stiller Geräte-Abgleich) und Unbekanntes posten nichts
        // ([WakeupNotifier.show] gibt dann null zurück). Gegatet über die
        // gespiegelten Schalter + Ruhezeit — der Server pusht bedingungslos, das
        // Empfangsgerät entscheidet lokal (eiserne Regel 535l). Der Weckruf selbst
        // (WebView → P2P → lokale Anreicherung) geht unten IMMER durch.
        // 956: Den Weckruf AUFHEBEN — und zwar ZUERST, vor allem anderen. Der
        // Broadcast weiter unten erreicht nur eine lebende WebView; genau die gibt
        // es am gesperrten Handy oft nicht mehr (Prozess beendet, Hintergrund-
        // WebView verworfen, oder sie lädt gerade noch). Dann war der Ruf lautlos
        // weg: Die Meldung stand da, die App erfuhr nie davon, und die Nachricht
        // blieb beim Absender liegen. Aus dem Speicher holt die (auch kalt)
        // startende WebView ihn nach und weckt den Absender zurück.
        //
        // WARUM GANZ OBEN: Wirft der Meldungs-Block darunter (fehlende Berechtigung,
        // fehlender Kanal), bräche `onMessageReceived` ab — dann wäre der Weckruf
        // auch aus dem Speicher weg, also genau dort verloren, wo er gebraucht wird.
        //
        // WARUM IMMER, nicht nur bei unsichtbarer App: „sichtbar" heißt nicht „die
        // Web-Schicht ist bereit" — beim Antippen einer Meldung ist die Activity
        // sofort sichtbar, die WebView bootet aber noch Sekunden. Ein Weckruf in
        // diesem Fenster wäre weder aufgehoben noch zugestellt. Ein überflüssig
        // aufgehobener Ruf kostet dagegen nichts: Die Web-Seite verwirft die
        // doppelte Zustellung über die einmalige Kennung `rn`.
        //
        // Nur mit Kennung sinnvoll — ohne sie ist nicht bestimmbar, wer erreichen
        // wollte, und es gäbe beim Nachholen nichts anzustoßen.
        val rn = data["rn"]
        val rt = data["rt"]
        if (!rn.isNullOrEmpty() && !rt.isNullOrEmpty()) {
            PendingWakeStore.add(applicationContext, rn, rt, data["kind"])
        }

        val kind = data["kind"]
        // Test-Benachrichtigung: der Nutzer hat sich selbst eine geschickt
        // (Einstellungen → Benachrichtigungen → Test). Der Server lässt das NUR
        // ans eigene Gerät zu; die Markierung ist eine Zeichenkette, weil
        // FCM-Datenfelder immer Zeichenketten sind.
        val isTest = data["test"] == "1"
        // 956: 'deliver' ist wie 'sync' STILL — der Rück-Weckruf „ich bin wach,
        // schick jetzt" meldet DIESEM Gerät nichts Neues, er stößt nur seine
        // wartende Sendung an. Eine Meldung dafür wäre schlicht falsch.
        // 3495j: 'seen' — another own device read, and nothing is unread there
        // any more. Silent like 'sync'; the message notices of this device go
        // (a swiped-away app has no WebView that could withdraw them).
        if (kind == "seen") WakeupNotifier.clearRead(applicationContext, null)
        // 3495cd: a message/file wake-up that names only muted chats posts
        // nothing — not even for a moment (Aras: „jeder stumme Chat … bleibt
        // am Handy ganz still, auch bei geschlossener App"). Decided here,
        // because the page that knows the chat is frozen or gone by now
        // (3495cc). The broadcast below still goes: the message arrives.
        val mutedOnly = (kind == "message" || kind == "file")
            && MutedWakeLogic.onlyMuted(data["cn"], data["ct"], MutedChatsStore.keys(applicationContext))
        if (mutedOnly) Log.i(TAG, "muted kind=$kind: no notice pkg=$packageName")
        // 6259: the wake trail said only „type=wakeup" — which kind came and
        // whether a notice was posted (and if not, which switch held it) could
        // not be read afterwards when a person missed a message. One line per
        // wake-up, closed words only (kind is content-free, nothing else).
        if (data["_t"] == "wakeup") {
            val notice = when {
                kind == null -> "ohne-art"
                !WakeupNotifier.hasNotice(kind) -> "still-art"
                mutedOnly -> "stummer-chat"
                AppVisibility.visible.get() -> "app-vorn"
                !NotifPrefsStore.pushEnabled(applicationContext) -> "aus-gesamt"
                QuietHoursStore.isQuietNow(applicationContext) -> "ruhezeit"
                !NotifPrefsStore.typeEnabled(applicationContext, kind) -> "aus-art"
                !NotificationManagerCompat.from(applicationContext).areNotificationsEnabled() -> "android-aus"
                else -> "gezeigt"
            }
            CallDiagStore.log(applicationContext, "wake:notice", "kind=${kind ?: "-"} meldung=$notice leise=${data["quiet"] == "1"}")
        }
        if (WakeupNotifier.hasNotice(kind)
            && !mutedOnly
            && !AppVisibility.visible.get()
            && NotifPrefsStore.pushEnabled(applicationContext)
            && !QuietHoursStore.isQuietNow(applicationContext)
        ) {
            // Per-Typ-Schalter (746 B5): Nachricht/Datei am Nachrichten-Schalter,
            // Kontakt/Termin/Aufgabe/Liste an ihrem eigenen; Familie/Erinnerung nur
            // am Master. Default je an.
            if (NotifPrefsStore.typeEnabled(applicationContext, kind)) {
                // 1763: `quiet` vom Server — das Ziel hat im laufenden Fenster
                // schon genug Töne bekommen. Gemeldet wird trotzdem, nur leise.
                val sounds = NotifPrefsStore.soundsEnabled(applicationContext) && data["quiet"] != "1"
                // Erinnerungen NENNEN den Termin: der Titel liegt lokal im
                // gespiegelten Erinnerungs-Plan (RemindersStore). Nur wenn sich
                // nichts Fälliges zuordnen lässt, bleibt es bei der generischen
                // „Erinnerung" — nie eine Meldung ohne Aussage weglassen.
                if (isTest) {
                    // Test zuerst: sonst zeigte ein Test vom Typ „Erinnerung"
                    // einen zufällig gerade fälligen echten Termin statt der
                    // Test-Meldung.
                    WakeupNotifier.showTest(applicationContext, kind, sounds)
                } else if (kind == "reminder" && showDueReminders(sounds)) {
                    // erledigt — die benannten Meldungen stehen
                } else {
                    WakeupNotifier.show(applicationContext, kind, sounds, data["cn"], data["ct"])
                }
            }
        }

        // Stiller Wakeup: nur die (inhaltslosen) Routing-Metadaten weiterreichen —
        // die WebView wacht auf, verbindet P2P neu und holt den eigentlichen Inhalt
        // verschlüsselt über den P2P-Kanal. Kein Server-Inhalt.
        val pageAlive = LocalBroadcastManager.getInstance(applicationContext).sendBroadcast(
            Intent(ACTION_WAKEUP).putExtra(EXTRA_PAYLOAD, payload.toString())
        )
        // 4892s: the thaw alone did not reach the page on the Galaxy (Android 15):
        // an app on HOME is cached, and the cached-apps freezer froze it and its
        // WebView renderer again right after this push. A short foreground service
        // holds the process out of the freezer for the thaw window. Only with a
        // living WebView (the broadcast found the plugin) and an app not in front;
        // a high-priority push is the moment Android allows the start.
        // 6259: a wake-up the living page took keeps only the short replay window.
        if (pageAlive && !rn.isNullOrEmpty()) PendingWakeStore.markReached(applicationContext, rn)
        val visible = AppVisibility.visible.get()
        Log.i(TAG, "wake to page kind=${kind ?: "?"} pageAlive=$pageAlive visible=$visible")
        // 6145: only a wake that brings something to fetch or send gets the window
        // (and with it the notice „Aregoland holt Neues ab"); sync/seen/reminder
        // and a muted-only wake stay still — the page runs again on opening.
        if (data["_t"] == "wakeup" && pageAlive && !visible) {
            if (WakeFetchService.wantsWindow(kind, mutedOnly)) WakeFetchService.start(applicationContext)
            else CallDiagStore.log(applicationContext, "wake-fgs:skip", "kind=${kind ?: "?"} stumm=$mutedOnly")
        }
        // 5539: why a wake-up opened no thaw window. The receiver lives from the
        // page's first load to the end of the process, so `pageAlive=false` means
        // this process has no page at all: Android ended the app and FCM started a
        // bare process for this push. No activity may be started from the
        // background, so nothing fetches now — the notice stands, the wake waits
        // in PendingWakeStore (6259: 7 days, 24 at most, silent kinds not kept) until
        // the person opens the app, which then wakes the sender back.
        if (data["_t"] == "wakeup" && !pageAlive && !visible) {
            CallDiagStore.log(applicationContext, "push:no-thaw", "grund=keine-seite ${processState()}")
        }
    }

    /**
     * 5539: process age and Android's limits on this app, in closed words —
     * `prozess=<s>s` (a few seconds = FCM just started it), the standby bucket
     * and whether the person restricted the app in the battery settings.
     */
    private fun processState(): String {
        val ageS = (android.os.SystemClock.elapsedRealtime() - android.os.Process.getStartElapsedRealtime()) / 1000
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return "prozess=${ageS}s"
        val bucket = try {
            val usm = getSystemService(Context.USAGE_STATS_SERVICE) as android.app.usage.UsageStatsManager
            when (usm.appStandbyBucket) {
                android.app.usage.UsageStatsManager.STANDBY_BUCKET_ACTIVE -> "aktiv"
                android.app.usage.UsageStatsManager.STANDBY_BUCKET_WORKING_SET -> "arbeitsset"
                android.app.usage.UsageStatsManager.STANDBY_BUCKET_FREQUENT -> "haeufig"
                android.app.usage.UsageStatsManager.STANDBY_BUCKET_RARE -> "selten"
                45 /* STANDBY_BUCKET_RESTRICTED, API 30 */ -> "eingeschraenkt"
                else -> "?"
            }
        } catch (_: Throwable) { "?" }
        val restricted = try {
            (getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager).isBackgroundRestricted
        } catch (_: Throwable) { false }
        return "prozess=${ageS}s bucket=$bucket akku-sperre=${if (restricted) "ja" else "nein"}"
    }

    /**
     * Die gerade fälligen Erinnerungen MIT ihrem Termin-Namen posten — der Titel
     * kommt rein lokal aus dem gespiegelten Erinnerungs-Plan, nie aus dem Push
     * (der trägt nur `kind:'reminder'`). Das ist das Gegenstück zu
     * `fireDueReminders` im Service Worker, den es in der nativen Hülle nicht
     * gibt.
     *
     * @return true, wenn mindestens eine benannte Meldung steht. false → der
     *   Aufrufer postet die generische „Erinnerung" (Plan noch nie gespiegelt,
     *   oder nichts Fälliges zuzuordnen) — es bleibt nie ganz still.
     */
    private fun showDueReminders(withSound: Boolean): Boolean {
        val ctx = applicationContext
        val now = System.currentTimeMillis()
        val due = try {
            RemindersStore.due(ctx, now)
        } catch (t: Throwable) {
            Log.w(TAG, "reminder lookup failed", t)
            return false
        }
        if (due.isEmpty()) return false
        for (d in due) {
            WakeupNotifier.showReminder(ctx, d.id, d.title, d.body, d.target, withSound)
        }
        // ALLES Gezeigte abhaken, bis zum spätesten davon — `due` enthält genau
        // das, was gerade gepostet wurde, nie mehr.
        //
        // Auch einen Eintrag, den nur die Vorlauf-Toleranz hergab: Der Server
        // schickt pro Zeitpunkt GENAU EIN Wecksignal und räumt die Zeile danach
        // — auf einen zweiten Anlauf für dieselbe Erinnerung zu warten, hieße
        // ewig warten. Bliebe sie offen, wäre sie beim nächsten Wecksignal
        // „fällig" und verdeckte die Erinnerung, die dann wirklich dran ist:
        // ab da zeigte jeder Push dauerhaft den VORHERIGEN Termin.
        //
        // Nur bis zum spätesten Gezeigten, nicht bis `now`: sonst gälten auch
        // spätere Erinnerungen als erledigt und blieben bei ihrem eigenen
        // Wecksignal stumm.
        RemindersStore.markFired(ctx, due.last().fireAt)
        return true
    }

    companion object {
        private const val TAG = "AregoFcmService"

        /** 5406b: a ring lives as long as its FCM ttl (server.js `FCM_CALL_RING_TTL`). */
        private const val CALL_RING_WINDOW_MS = 60_000L
        /** 5406b: cancel/reject/accept one ring longer (`FCM_CALL_SIGNAL_TTL`). */
        private const val CALL_SIGNAL_WINDOW_MS = 120_000L

        internal fun callPushWindowMs(type: String?): Long =
            if (type == "call") CALL_RING_WINDOW_MS else CALL_SIGNAL_WINDOW_MS

        /** Age from Google's send time; -1 when FCM gave none. */
        internal fun pushAgeMs(m: RemoteMessage): Long {
            val sent = m.sentTime
            return if (sent <= 0L) -1L else System.currentTimeMillis() - sent
        }

        internal fun prioName(p: Int): String = when (p) {
            RemoteMessage.PRIORITY_HIGH -> "high"
            RemoteMessage.PRIORITY_NORMAL -> "normal"
            else -> "unknown"
        }

        /**
         * 650a: Darf die App den Anruf-Full-Screen-Intent über dem Sperrbildschirm
         * feuern? Vor Android 14 (API 34) ab Installation erteilt → true. Ab
         * Android 14 nur, wenn der Nutzer die Sonderberechtigung „Vollbild-
         * Benachrichtigungen" gewährt hat (canUseFullScreenIntent). Ist sie nicht
         * erteilt, zeigt Android statt der klingelnden Anruf-Vollansicht nur eine
         * stumme Kopfzeilen-Meldung — der Sperrbildschirm bleibt dunkel.
         */
        fun canUseFullScreenIntent(ctx: Context): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return true
            val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            return nm?.canUseFullScreenIntent() ?: false
        }

        const val ACTION_NEW_TOKEN = "eu.aregoland.plugin.nativebridge.NEW_TOKEN"
        const val ACTION_WAKEUP = "eu.aregoland.plugin.nativebridge.WAKEUP"
        // 440r: Anrufer hat vor dem Annehmen aufgelegt → Sperrbildschirm-Deckblatt wegräumen.
        const val ACTION_CALL_CANCELLED = "eu.aregoland.plugin.nativebridge.CALL_CANCELLED"
        const val EXTRA_TOKEN = "token"
        const val EXTRA_PAYLOAD = "payload"
    }
}
