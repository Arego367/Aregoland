package eu.aregoland.plugin.nativebridge

import android.Manifest
import android.app.Activity
import android.app.Application
import android.app.KeyguardManager
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.IntentFilter
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.localbroadcastmanager.content.LocalBroadcastManager
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONArray
import com.google.firebase.messaging.FirebaseMessaging
import eu.aregoland.plugin.nativebridge.weather.WeatherWidgetProvider
import eu.aregoland.plugin.nativebridge.day.DayWidgetShared
import eu.aregoland.plugin.nativebridge.autofill.AutofillSettings
import eu.aregoland.plugin.nativebridge.passkey.PasskeySettings
import eu.aregoland.plugin.nativebridge.passkey.PasskeyVault
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Native Android-Brücke als Tauri-Plugin (Aufgabe 497y, Deckblatt 497).
 *
 * Löst die alte window.AregoNative-WebView-Brücke (android/.../NativeBridge.kt)
 * ab. Das Frontend ruft die Befehle über Tauri-IPC (`plugin:aregolandnative|*`,
 * src/app/lib/native/bridge.ts). Erste Runde: nur die einfachen Befehle —
 * Geräte-Info, Play-Store-Link, Ruhezeiten, Benachrichtigungs-Schalter. FCM
 * (497p), Hardware-Schlüssel (497o), Anruf (497s) und Rest-Parität (497r)
 * folgen in eigenen Schritten.
 *
 * Inhaltsfrei: setQuietHours/setNotifPrefs spiegeln nur Zeitfenster bzw. vier
 * Wahr/Falsch-Schalter in app-private SharedPreferences — keine Kontakte, kein
 * Inhalt (eiserne Regel). Sie liegen brach, bis der FCM-Dienst (497p) sie liest.
 */
@InvokeArg
class PasskeysArgs {
    var itemsJson: String? = null
    var wipe: Boolean = false
}

@InvokeArg
class BrightnessArgs {
    var on: Boolean = false
}

@InvokeArg
class MutedChatsArgs {
    var mutedJson: String? = null
}

@InvokeArg
class CallRingProbeArgs {
    var step: String = "state"
}

@InvokeArg
class CallDiagArgs {
    var on: Boolean = false
}

@InvokeArg
class QuietHoursArgs {
    var windowsJson: String? = null
}

@InvokeArg
class NotifPrefsArgs {
    var prefsJson: String? = null
}

@InvokeArg
class NotifTextsArgs {
    var textsJson: String? = null
}

@InvokeArg
class AutofillItemsArgs {
    var itemsJson: String? = null
}

@InvokeArg
class CallContactsArgs {
    var contactsJson: String? = null
}

@InvokeArg
class RemindersArgs {
    var remindersJson: String? = null
}

@InvokeArg
class AliasArgs {
    var alias: String? = null
}

@InvokeArg
class GenerateHardwareKeyArgs {
    var alias: String? = null
    var attestationChallengeB64: String? = null
}

@InvokeArg
class SignHardwareKeyArgs {
    var alias: String? = null
    var dataB64: String? = null
}

/** 2949be: one blob for `mirror_seal` / `mirror_open`. */
@InvokeArg
class MirrorBlobArgs {
    var dataB64: String? = null
}

@InvokeArg
class EnablePhotoBackupArgs {
    var includeExisting: Boolean? = null
}

@InvokeArg
class ReadMediaArgs {
    var uri: String? = null
}

/** 4317: a page of the phone gallery. */
@InvokeArg
class ListDeviceMediaArgs {
    var before: String? = null
    var limit: Int? = null
}

/** 4317: a gallery preview. */
@InvokeArg
class DeviceMediaThumbnailArgs {
    var uri: String? = null
    var size: Int? = null
}

/** 4317: a piece of a shared file. */
@InvokeArg
class ReadSharedFileRangeArgs {
    var id: String? = null
    var offset: Long? = null
    var length: Long? = null
}

/** 4317: one shared file. */
@InvokeArg
class SharedFileArgs {
    var id: String? = null
}

@InvokeArg
class ReadMediaRangeArgs {
    var uri: String? = null
    var offset: Long? = null
    var length: Long? = null
}

/** 4239: folder sync — a root (the picked tree's URI) and a path below it. */
@InvokeArg
class SaveArgs {
    var id: String? = null
    var name: String? = null
    var mime: String? = null
    var dataB64: String? = null
}

@InvokeArg
class FolderArgs {
    var root: String? = null
    var path: String? = null
    var offset: Long? = null
    var len: Long? = null
    var dataB64: String? = null
    var append: Boolean? = null
}

@InvokeArg
class ReverseGeocodeArgs {
    var latitude: Double? = null
    var longitude: Double? = null
    var language: String? = null
}

@InvokeArg
class WeatherWidgetLocationArgs {
    var locationJson: String? = null
}

@InvokeArg
class DayWidgetDataArgs {
    var dataJson: String? = null
}

@InvokeArg
class CallerNameArgs {
    var name: String? = null
}

@InvokeArg
class EnrichWakeupArgs {
    var kind: String? = null
    var title: String? = null
    var body: String? = null
    /** Genaues Sprung-Ziel (JSON), von der WebView lokal aufgelöst. */
    var target: String? = null
}

@InvokeArg
class WithdrawWakeupArgs {
    var kind: String? = null
}

@InvokeArg
class LogLineArgs {
    var line: String? = null
}

@InvokeArg
class WakeWindowProbeArgs {
    var hiddenMs: Long = 0L
}

@InvokeArg
class ClearReadWakeupArgs {
    var target: String? = null
}

@InvokeArg
class CallAudioModeArgs {
    var active: Boolean? = null
    /** Before 4470 the only choice; still read when `route` is missing. */
    var speaker: Boolean? = null
    /** 4470: bluetooth | wired | earpiece | speaker; null keeps the standing pick. */
    var route: String? = null
}

/**
 * 2037a: The WebView reports back that the target of a notification tap has
 * arrived. `tid` is the running number of that tap — the buffer is only cleared
 * when the shell still holds the same one, otherwise the acknowledgement of an
 * old tap would tear away a newer target that arrived in the meantime.
 */
@InvokeArg
class AckNotificationTargetArgs {
    var tid: Long? = null
}

@InvokeArg
class CallRoomArgs {
    var room: String? = null
}

// 669: Anruf-Screen sichtbar — bei Video-Anruf muss der Vordergrunddienst den
// Kamera-Typ deklarieren, sonst entzieht Android beim Minimieren die Kamera.
@InvokeArg
class CallScreenVisibleArgs {
    var video: Boolean? = null
}

@TauriPlugin(
    permissions = [
        // Foto-Sicherung (Aufgabe 497ap): Lese-Permissions für Bilder/Videos.
        // READ_MEDIA_IMAGES/VIDEO ab Android 13, READ_EXTERNAL_STORAGE darunter.
        // requestPermissionForAlias("media", …) fragt alle an; das System ignoriert
        // die jeweils SDK-fremde Permission stumm (maxSdkVersion im Manifest).
        //
        // READ_MEDIA_VISUAL_USER_SELECTED muss MIT angefragt werden: erst dann
        // zeigt der Dialog ab Android 14 die Stufe „Ausgewählte Fotos zulassen",
        // und nur dann bleibt die Auswahl über das Prozess-Ende hinaus bestehen.
        // Auf Android ≤ 13 kennt die Plattform sie nicht und lehnt sie stumm ab —
        // das Ergebnis liest ohnehin PhotoBackupObserver.hasPermissions() selbst,
        // nicht der Alias-Status.
        Permission(
            strings = [
                Manifest.permission.READ_MEDIA_IMAGES,
                Manifest.permission.READ_MEDIA_VIDEO,
                Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED,
                Manifest.permission.READ_EXTERNAL_STORAGE,
            ],
            // Literal statt der companion-Konstante: eine Klassen-Annotation
            // kann companion-Member nicht als bloßen Namen auflösen. Wert muss
            // == MEDIA_PERMISSION_ALIAS bleiben (im Klassenrumpf unten genutzt).
            alias = "media",
        ),
        // Standort (Deckblatt 1185, Support #108): NUR der ungefähre Ort. Wetter
        // und Tagebuch brauchen die Stadt, nicht den Hauseingang — mehr abzufragen,
        // als der Zweck trägt, wäre Datenminimierung verletzt (R6).
        // ACCESS_FINE_LOCATION fragen wir bewusst NIE an; deshalb holt
        // [AregolandLocation] den Ort auch nie vom GPS_PROVIDER.
        // Literal statt companion-Konstante (siehe Kommentar beim media-Alias);
        // Wert muss == AregolandLocation.PERMISSION_ALIAS bleiben.
        Permission(
            strings = [Manifest.permission.ACCESS_COARSE_LOCATION],
            alias = "location",
        ),
        // 3412: Benachrichtigungen (Android 13+), gefragt erst bei der ersten
        // Nutzung (requestNotificationPermission), nie beim Start.
        Permission(
            strings = [Manifest.permission.POST_NOTIFICATIONS],
            alias = "notifications",
        ),
        // 7169: saving into the download folder, asked at the first save and only before Android 10.
        Permission(
            strings = [Manifest.permission.WRITE_EXTERNAL_STORAGE],
            alias = "saves",
        ),
    ]
)
class AregolandNativePlugin(private val activity: Activity) : Plugin(activity) {

    // ── FCM-Wecksignal-Brücke (Aufgabe 497p) ─────────────────────────────────
    //
    // Der FirebaseMessagingService ([AregolandFcmService]) läuft entkoppelt von
    // der WebView (er kann auch ohne sie starten). Er meldet Wecksignal + neue
    // Tokens per LocalBroadcast; dieser Empfänger fängt sie und feuert das
    // entsprechende Plugin-Event in die WebView (`pushWakeup`/`fcmTokenChanged`).
    // Das Frontend (src/app/lib/native/bridge.ts) spiegelt diese Plugin-Events
    // auf die gewohnten window-CustomEvents `aregolandnative:push-wakeup` /
    // `aregolandnative:fcm-token-changed` — derselbe Vertrag wie die alte
    // Kotlin-Hülle, daher ändert sich an den JS-Hörern nichts.
    private val fcmReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                AregolandFcmService.ACTION_NEW_TOKEN -> {
                    val token = intent.getStringExtra(AregolandFcmService.EXTRA_TOKEN) ?: return
                    trigger("fcmTokenChanged", JSObject().put("token", token))
                }
                AregolandFcmService.ACTION_WAKEUP -> {
                    val raw = intent.getStringExtra(AregolandFcmService.EXTRA_PAYLOAD) ?: "{}"
                    // Hintergrund-Empfang: bei einem stillen Nachrichten-Weckruf
                    // (_t:'wakeup') die eingefrorene WebView ZUERST kurz auftauen —
                    // sonst erreicht das Plugin-Event unten nur eine stehende JS-Welt
                    // und die Zustellung wartete doch wieder aufs App-Öffnen.
                    // Anruf-Typen (_t:'call' …) haben ihre eigene Weck-Mechanik.
                    val t = runCatching { org.json.JSONObject(raw).optString("_t") }.getOrDefault("")
                    val injected = t == "wakeup" && thawWebViewForWakeup() && injectWakeIntoPage(raw)
                    // Inhaltsloses Routing-Payload (z.B. {_t,room}) 1:1 ins JS reichen.
                    // 6145al: while hidden, the plugin event is held until the app is
                    // visible again (the Galaxy delivered all of them in one burst on
                    // opening); the injected copy above is what runs now. The page
                    // throttles the twin (15 s), so the later burst costs nothing.
                    trigger("pushWakeup", runCatching { JSObject(raw) }.getOrElse { JSObject() })
                    if (injected) Log.i("AregoFcmService", "push:thaw injected")
                }
                AregolandFcmService.ACTION_CALL_CANCELLED -> {
                    // 440r: Der Anrufer hat aufgelegt, bevor angenommen wurde — ein
                    // ueber dem Sperrbildschirm stehendes Anruf-Deckblatt wegraeumen,
                    // sonst bleibt es haengen.
                    activity.runOnUiThread {
                        if (lockCallOverlay != null) {
                            dismissLockCallOverlay()
                            moveToBackground()
                        }
                    }
                }
            }
        }
    }

    // ── „Handy entsperrt" (448bv, für die Tauri-Hülle nachgezogen) ───────────
    //
    // Beim Entsperren des Geräts soll die App genauso reagieren wie bei Rückkehr in
    // den Vordergrund: Signaling-Leitung wecken + wartende Pakete nachschicken
    // (`use-p2p-handlers`), Inbox-Verbindung neu aufbauen (`use-inbox-listener`).
    // Beide JS-Hörer warten seit der alten Kotlin-Hülle auf `userUnlocked`; beim
    // Umzug auf Tauri kam der Sender nicht mit, die Pfade waren also tot: Wer sein
    // Handy entsperrte, ohne die App zu öffnen, löste nichts aus.
    //
    // ACTION_USER_PRESENT ist ein SYSTEM-Broadcast und lässt sich nicht im Manifest
    // deklarieren (Android 8+), also dynamisch registrieren — über
    // `ContextCompat.registerReceiver` mit RECEIVER_NOT_EXPORTED, weil Android 14+
    // (targetSdk 34+) sonst beim Registrieren eine SecurityException wirft.
    private val userPresentReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != Intent.ACTION_USER_PRESENT) return
            trigger("userUnlocked", JSObject())
        }
    }
    private var userPresentRegistered = false

    // ── Anruf-Status (Aufgabe 497s) ──────────────────────────────────────────
    //
    // Sperrbildschirm-Deckblatt + Verbindungs-Abdeckung der Tauri-Activity. Die
    // Felder werden ausschliesslich vom UI-Thread gelesen/geschrieben (alle
    // Overlay-Methoden laufen ueber activity.runOnUiThread). Spiegelt das Verhalten
    // der alten Kotlin-Huelle (android/.../MainActivity.kt, 440r/440am/440y/448ab).
    private val mainHandler = Handler(Looper.getMainLooper())
    private var lockCallOverlay: View? = null
    private var lockCallTimeout: Runnable? = null
    private var lockCallTitle: TextView? = null
    private var pendingCallerName: String? = null
    private var callOverLockscreen = false
    // Sperrbildschirm-Annehmen (739): Referenz auf die WebView, um sie im Locked-
    // Pfad AKTIV aufzuwecken. Am Sperrbildschirm zeichnet die Hülle nur natives
    // Overlay über die WebView (buildLockCallOverlay/buildConnectingCover); die
    // WebView bleibt eingefroren, ihr JS feuert nie `visibilitychange→visible`,
    // also läuft weder drainPendingCallEvents noch ensureFreshConnection — das
    // Signaling reconnectet nie, das WebRTC-Offer kommt nie an, der Anruf bricht
    // nach 30 s ab (Aras' „gesperrt: Annehmen tut nichts"). Mit dieser Referenz
    // stoßen wir die WebView beim Annehmen aus der Benachrichtigung direkt an
    // (wakeWebViewForCall) — gesperrt UND geschlossen-aber-offen.
    private var callWebView: WebView? = null

    // Hintergrund-Empfang: bis wann läuft das aktuelle Auftau-Fenster
    // ([thawWebViewForWakeup])? Ein späterer Weckruf verlängert es — nur der
    // letzte Wieder-Einfrier-Lauf friert dann wirklich ein.
    @Volatile
    private var thawUntilElapsed = 0L

    /** 7285: the WebView has been told it is shown, for a wake-up ([openWakeWindow]). */
    private var wakeWindowOpen = false

    /**
     * 3378: true while [thawWebViewForWakeup] has frozen the WebView again
     * (onPause + pauseTimers). pauseTimers holds for EVERY WebView of the process
     * until someone calls resumeTimers — and wry's activity calls only
     * `webView.onResume()` on return, never resumeTimers. So a person who opened
     * the app after a wake-up push (the notification, or simply „after a while")
     * found a WebView that drew nothing: the black window. [unfreezeWebView]
     * undoes it whenever the activity comes back or goes.
     */
    private var frozenByThaw = false

    // Native -> JS Anruf-Ereignisse (callIncoming/callAccepted/callRejected).
    //
    // 550aa — RE-ZUSTELLBARER Puffer statt Einmal-Latch. Die App lädt ihr Frontend
    // remote (frontendDist=app.aregoland.eu); Android friert/verwirft die Hintergrund-
    // WebView ("Zombie", 448au/538af) und lädt sie beim Aufwachen NEU. Der alte
    // Mechanismus setzte `callJsReady` EINMALIG auf true (erster drainPendingCallEvents)
    // und nie zurück — nach einem WebView-Reload feuerte emitCall die Events darum per
    // trigger() in die schon tote/neu ladende WebView, wo KEIN Hoerer sie fing: das
    // native „Annehmen" (callAccepted) ging verloren, der Anruf verband nie, erst das
    // spätere In-App-Banner + manuelles Tippen klappte (Aras 550aa, gesperrt/geschlossen).
    //
    // Jetzt: JEDES Anruf-Event wird mit Zeitstempel gepuffert (zusätzlich zum Live-
    // trigger, falls JS bereit). Jeder frische Mount ruft drainPendingCallEvents() und
    // bekommt so alle NOCH FRISCHEN (< TTL) Events erneut — egal ob die WebView kalt
    // startet, neu lädt oder durchlief. Stale Events (Anruf längst vorbei) werden per
    // TTL bereinigt; doppelte Zustellung an eine lebende WebView ist unschädlich (die
    // JS-Hoerer sind idempotent: ensureFreshConnection, Set-add, state-guarded accept).
    private val callEventLock = Any()
    private var callJsReady = false
    // Fortlaufende, prozessweit eindeutige ID je Anruf-Event (550aa). Liegt im
    // Payload als `cid`; die JS-Seite verwirft ein bereits behandeltes `cid` —
    // so ist die Mehrfach-Zustellung desselben Events (Live + drain-Nachreichung)
    // unschädlich, ein wirklich verlorenes (nie gesehenes) kommt aber durch.
    private var callEventSeq = 0L
    private data class PendingCallEvent(val event: String, val data: JSObject, val at: Long)
    private val pendingCallEvents = ArrayList<PendingCallEvent>()
    /**
     * Ziel einer angetippten Weck-Meldung (JSON), bis die WebView es abholt.
     *
     * Wird IMMER gepuffert, auch wenn [callJsReady] „bereit" behauptet — genau
     * wie [emitCall] und aus demselben Grund (550aa): `callJsReady` ist beim
     * `onNewIntent` womöglich eine Lüge. Hat Android die Hintergrund-WebView
     * verworfen, steht es noch auf true, denn zurückgesetzt wird es erst in
     * `load()` — und das läuft NACH `onNewIntent`. Ein Live-`trigger` liefe dann
     * in eine tote Seite ohne Hörer. Und weil der FCM-Dienst die Meldung nur bei
     * NICHT sichtbarer App postet, trifft jeder Tap genau diesen Zustand: Wer
     * hier auf den Live-Pfad vertraut und den Puffer leert, verliert das Ziel im
     * Normalfall des Features.
     *
     * Der Puffer bleibt darum stehen, bis [notificationTargetTtlMs] ihn räumt;
     * die JS-Seite verwirft eine doppelte Zustellung über `tid` (dasselbe Muster
     * wie `cid` beim Anruf) — sonst spränge die Sichtbarkeits-Drain nach jedem
     * Live-Tap ein zweites Mal.
     */
    private var pendingNotificationTarget: String? = null
    /**
     * Laufende Nummer des gepufferten Ziels — die JS-Seite dedupliziert darüber.
     *
     * Startwert ist die UHRZEIT, nicht 0: Der Zähler lebt nur im Prozess, die
     * JS-Seite muss sich die zuletzt gesehene Nummer aber über einen
     * WebView-Neustart hinweg merken (sonst spränge sie nach einem Reload
     * erneut zum selben Ziel, solange der Puffer noch steht). Begänne der Zähler
     * bei jedem Prozessstart wieder bei 0, hielte die JS-Seite ein legitim NEUES
     * Ziel für ein schon gesehenes und verwürfe es — der Verlust wäre zurück,
     * nur seltener und schwerer zu finden. Mit der Uhrzeit als Startwert ist
     * jede Nummer prozessübergreifend neu.
     */
    private var notificationTargetSeq = System.currentTimeMillis()
    /** Wann das Ziel angetippt wurde (elapsedRealtime), für die TTL. */
    private var pendingNotificationTargetAt = 0L
    /**
     * Wie lange ein unzugestelltes Ziel gilt. Großzügig, weil eine kalt
     * startende WebView ihr Frontend aus dem Netz lädt — aber nicht unbegrenzt:
     * Sonst spränge ein Tap, dessen Start damals scheiterte, Stunden später beim
     * nächsten Öffnen in einen längst gelesenen Chat.
     */
    private val notificationTargetTtlMs = 120_000L
    // 666k: Deckt die volle Warte-Kette ab — der Anrufer wartet bei gemeldetem
    // „Angenommen" bis zu 120s (RING_ACCEPT_MAX_TOTAL_MS im CallManager), und die
    // WebView lädt ihr Frontend remote (Kaltstart kann auf langsamem Netz deutlich
    // dauern). Ein natives „Annehmen" muss diese ganze Spanne überleben, sonst wird
    // es vor dem ersten drainPendingCallEvents weggeräumt und der Nutzer muss im
    // Banner ein zweites Mal annehmen. Älter als das ist ein Anruf sicher vorbei.
    private val callEventTtlMs = 120_000L

    /** Überholte Anruf-Events verwerfen (muss unter callEventLock laufen). */
    private fun pruneStaleCallEvents(now: Long) {
        pendingCallEvents.removeAll { now - it.at > callEventTtlMs }
    }

    // Aktivitaets-Sichtbarkeit prozessweit (der FCM-Dienst liest sie, um bei
    // sichtbarer App KEINE native Anruf-Benachrichtigung zu zeigen — dann greift
    // das In-App-Banner). Ueber registerActivityLifecycleCallbacks gepflegt, statt
    // auf Tauri-Lifecycle-Weiterleitung zu setzen.
    private var lifecycleCallbacks: Application.ActivityLifecycleCallbacks? = null

    // Einmal pro Prozess berechnetes Root-Signal (Aufgabe 497r). Der Check liest
    // Dateipfade/Build-Tags und ruft `which su` — nicht jedes Mal neu ausführen.
    private val rooted: Boolean by lazy { RootDetector.isDeviceRooted() }

    // Foto-Sicherung (Aufgabe 497ap). Lazy: der ContentObserver wird erst beim
    // ersten Enable registriert. Der emit-Callback feuert das Tauri-Plugin-Event
    // `photoBackupBatch` auf dem UI-Thread (trigger erreicht so sicher die WebView).
    // Der Lazy-Halter bleibt greifbar, damit der Resume-Haken unten den Beobachter
    // nur anstößt, wenn es ihn überhaupt schon gibt (sonst legte jedes Resume ihn an).
    private val photoBackupLazy = lazy {
        PhotoBackupObserver(activity.applicationContext) { batch ->
            activity.runOnUiThread { trigger("photoBackupBatch", batch) }
        }
    }
    private val photoBackup: PhotoBackupObserver by photoBackupLazy

    /** 4317: the phone gallery and its worker (thumbnails and pages off the UI thread). */
    private val deviceGallery by lazy { DeviceGallery(activity.applicationContext) }
    private val galleryWorker by lazy { Executors.newFixedThreadPool(3) }

    /** Ungefährer Standort über Androids LocationManager (Deckblatt 1185). */
    private val location by lazy { AregolandLocation(activity) }

    // ── Ordner-Abgleich (4239, Karte 10 10.61) ───────────────────────────────
    //
    // The folder hands ([FolderHands]) behind `plugin:aregolandnative|folder_*`,
    // the same names and answers as the PC shell's host commands. Every call but
    // the picker runs on ONE worker thread of its own: a listing of a large tree
    // or a piece of a video must not hold the bridge, and one at a time keeps a
    // download's pieces in order.
    private val folders by lazy { FolderHands(activity.applicationContext) }
    private val folderWorker by lazy { Executors.newSingleThreadExecutor() }

    private fun folderCall(invoke: Invoke, work: (FolderArgs) -> JSObject) {
        // 4239s: a command without arguments (folder_roots: Rust sends `()`) parses to
        // null — taken as an empty FolderArgs, else Kotlin's null check kills the app.
        val args: FolderArgs = (try { invoke.parseArgs(FolderArgs::class.java) } catch (_: Exception) { null }) ?: FolderArgs()
        folderWorker.execute {
            try {
                invoke.resolve(work(args))
            } catch (t: Throwable) {
                Log.w(TAG, "folder call failed: ${t.message}")
                invoke.reject(t.message ?: t.javaClass.simpleName)
            }
        }
    }

    private fun FolderArgs.rootArg(): String = root ?: throw IllegalStateException("invalid args: root")
    private fun FolderArgs.pathArg(): String = path ?: throw IllegalStateException("invalid args: path")

    @Command
    fun folderRoots(invoke: Invoke) = folderCall(invoke) { JSObject().put("roots", JSONArray(folders.roots())) }

    /** The system's folder picker; the pick is kept (persisted tree permission). Cancelled = picked null. */
    @Command
    fun folderPick(invoke: Invoke) {
        try {
            startActivityForResult(invoke, FolderHands.pickIntent(), "folderPicked")
        } catch (e: ActivityNotFoundException) {
            invoke.reject("picker_unavailable")
        }
    }

    @ActivityCallback
    fun folderPicked(invoke: Invoke, result: ActivityResult) {
        val tree = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || tree == null) {
            invoke.resolve(JSObject())
            return
        }
        folderWorker.execute {
            try {
                invoke.resolve(JSObject().put("picked", JSObject(folders.adopt(tree).toString())))
            } catch (t: Throwable) {
                Log.w(TAG, "folder pick failed: ${t.message}")
                invoke.reject(t.message ?: t.javaClass.simpleName)
            }
        }
    }

    @Command
    fun folderForget(invoke: Invoke) = folderCall(invoke) { folders.forget(it.rootArg()); JSObject() }

    @Command
    fun folderList(invoke: Invoke) = folderCall(invoke) { JSObject().put("files", folders.list(it.rootArg())) }

    @Command
    fun folderStamp(invoke: Invoke) = folderCall(invoke) { JSObject().put("value", folders.stamp(it.rootArg())) }

    @Command
    fun folderReadChunk(invoke: Invoke) = folderCall(invoke) {
        JSObject().put("value", folders.readChunk(it.rootArg(), it.pathArg(), it.offset ?: 0L, it.len ?: 0L))
    }

    @Command
    fun folderWriteChunk(invoke: Invoke) = folderCall(invoke) {
        folders.writeChunk(it.rootArg(), it.pathArg(), it.dataB64 ?: throw IllegalStateException("invalid args: dataB64"), it.append ?: false)
        JSObject()
    }

    @Command
    fun folderWriteDone(invoke: Invoke) = folderCall(invoke) { folders.writeDone(it.rootArg(), it.pathArg()); JSObject() }

    @Command
    fun folderRemove(invoke: Invoke) = folderCall(invoke) { folders.remove(it.rootArg(), it.pathArg()); JSObject() }

    // ── 7169: files the page saves ([PhoneSaves]) ───────────────────────────
    private val saves by lazy { PhoneSaves(activity.applicationContext) }
    private val saveWorker by lazy { Executors.newSingleThreadExecutor() }

    private fun saveCall(invoke: Invoke, work: (SaveArgs) -> JSObject) {
        val args: SaveArgs = (try { invoke.parseArgs(SaveArgs::class.java) } catch (_: Exception) { null }) ?: SaveArgs()
        saveWorker.execute {
            try {
                invoke.resolve(work(args))
            } catch (t: Throwable) {
                // No name: it can tell who was called.
                Log.w(TAG, "save failed: ${t.javaClass.simpleName}")
                invoke.reject(t.message ?: t.javaClass.simpleName)
            }
        }
    }

    private fun SaveArgs.idArg(): String = id ?: throw IllegalStateException("invalid args: id")

    private fun mayNotSave(): Boolean = PhoneSaves.needsPermission() &&
        activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED

    @Command
    fun saveBegin(invoke: Invoke) {
        if (mayNotSave()) requestPermissionForAlias("saves", invoke, "onSavePermissionResult") else beginSave(invoke)
    }

    @PermissionCallback
    fun onSavePermissionResult(invoke: Invoke) {
        if (mayNotSave()) invoke.reject("permission_denied") else beginSave(invoke)
    }

    private fun beginSave(invoke: Invoke) = saveCall(invoke) {
        JSObject().put("value", saves.begin(it.name ?: throw IllegalStateException("invalid args: name"), it.mime ?: ""))
    }

    @Command
    fun saveChunk(invoke: Invoke) = saveCall(invoke) {
        saves.chunk(it.idArg(), it.dataB64 ?: throw IllegalStateException("invalid args: dataB64"))
        JSObject()
    }

    @Command
    fun saveDone(invoke: Invoke) = saveCall(invoke) { JSObject().put("value", saves.done(it.idArg())) }

    @Command
    fun saveDrop(invoke: Invoke) = saveCall(invoke) { saves.drop(it.idArg()); JSObject() }

    @Command
    fun saveFolderOpen(invoke: Invoke) {
        try {
            activity.startActivity(PhoneSaves.folderIntent())
            invoke.resolve(JSObject())
        } catch (e: ActivityNotFoundException) {
            invoke.reject("no_file_app")
        }
    }

    @Command
    fun folderFreeSpace(invoke: Invoke) = folderCall(invoke) { JSObject().put("value", folders.freeSpace(it.rootArg())) }

    /**
     * Plugin-Lifecycle: sobald die WebView lädt, zuerst die Root-Detection
     * (Aufgabe 497r — harter Block der nativen Hülle wie die alte Kotlin-Hülle:
     * gerootetes Gerät -> app.aregoland.eu im System-Browser öffnen und Activity
     * beenden, der Web-Pfad bleibt offen). Sonst den FCM-Broadcast-Empfänger
     * registrieren. Idempotent über das App-Leben (Tauri lädt eine WebView);
     * nicht abgemeldet — der Empfänger lebt mit dem App-Prozess.
     */
    override fun load(webView: WebView) {
        super.load(webView)
        // 4177: from here on an uncaught Java crash leaves its cause in the diagnosis.
        CrashCause.install(activity.applicationContext)
        // 739: WebView-Referenz halten — nötig, um sie beim Annehmen aus der
        // Benachrichtigung aktiv aufzuwecken (wakeWebViewForCall), da die WebView sonst
        // (gesperrt: hinter dem nativen Overlay; geschlossen-aber-offen: von Android
        // pausiert) eingefroren im Hintergrund bliebe.
        callWebView = webView
        // 4317: photos through the system photo picker, not the app „Dateien"
        // (Family Link holds it under an expired screen-time limit).
        PhotoPickerChromeClient.install(activity, webView)
        // 7169: half-written files of the page before this one go.
        saveWorker.execute { saves.dropAll() }
        // 4317: what another app shared — the page reads the inbox when it changes.
        SharedInbox.onChanged = { activity.runOnUiThread { trigger("sharedFilesChanged", JSObject()) } }
        // 3378: the first frame — wordmark and spinner at once, not a black
        // window until the page has drawn its own splash.
        rootContainer()?.let { BootCover.show(activity, it, webView) }
        if (rooted) {
            Log.w(TAG, "Root erkannt — native Hülle wird beendet, Browser-Fallback")
            try {
                Toast.makeText(
                    activity.applicationContext,
                    NotifTextsStore.text(activity.applicationContext, R.string.rooted_browser_only),
                    Toast.LENGTH_LONG
                ).show()
            } catch (_: Throwable) {}
            try {
                activity.startActivity(
                    Intent(Intent.ACTION_VIEW, Uri.parse("https://app.aregoland.eu"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (t: Throwable) {
                Log.w(TAG, "Browser-Fallback fehlgeschlagen", t)
            }
            activity.finish()
            return
        }
        // 550aa — Eine frisch (neu) ladende WebView ist noch NICHT bereit: callJsReady
        // zurücksetzen, bis ihr eigenes drainPendingCallEvents() wieder „bereit" meldet.
        // Sonst feuerte emitCall nach einem Hintergrund-WebView-Reload live in eine tote
        // Seite (verlorenes „Annehmen"). Gepufferte Events bleiben erhalten (TTL) und
        // werden vom nächsten drain nachgereicht.
        synchronized(callEventLock) { callJsReady = false }
        // 5406j: a new native trail line goes to the page at once while it listens
        // (callJsReady = its drain ran) — not only at the next start/return.
        CallDiagStore.onWritten = { entries ->
            if (synchronized(callEventLock) { callJsReady }) {
                activity.runOnUiThread { trigger("callNativeDiag", JSObject().put("entries", entries)) }
            }
        }
        // 558m: native Diagnose — die WebView (re)lädt gerade. Sehen wir das am
        // Sperrbildschirm NACH einem callAccepted, lebt die WebView wieder; bleibt es
        // aus, blieb sie tot und das gepufferte „Annehmen" konnte nie greifen.
        // 3536m: and WHY it loads. A call died with a fresh page (#105, #102) and
        // the report could not say whether the process had been ended (then: how)
        // or only the activity was new in a running process.
        val firstInProcess = !processStarted
        processStarted = true
        CallDiagStore.log(
            activity.applicationContext,
            "webview:load",
            if (firstInProcess) "prozess=neu${lastProcessExit()}" else "prozess=lief weiter",
        )

        LocalBroadcastManager.getInstance(activity.applicationContext).registerReceiver(
            fcmReceiver,
            IntentFilter().apply {
                addAction(AregolandFcmService.ACTION_NEW_TOKEN)
                addAction(AregolandFcmService.ACTION_WAKEUP)
                addAction(AregolandFcmService.ACTION_CALL_CANCELLED)
            }
        )

        // „Handy entsperrt" (448bv): SYSTEM-Broadcast, darum dynamisch + über
        // ContextCompat mit RECEIVER_NOT_EXPORTED (Android 14+ verlangt das Flag).
        // `load()` kann bei einem WebView-Neuaufbau mehrfach laufen — doppeltes
        // Registrieren würde den Empfänger zweimal feuern lassen, darum das Flag.
        if (!userPresentRegistered) {
            try {
                ContextCompat.registerReceiver(
                    activity.applicationContext,
                    userPresentReceiver,
                    IntentFilter(Intent.ACTION_USER_PRESENT),
                    ContextCompat.RECEIVER_NOT_EXPORTED,
                )
                userPresentRegistered = true
            } catch (t: Throwable) {
                // Nie den Start gefährden — ohne diesen Empfänger fehlt nur der
                // Entsperr-Anstoß, alles andere läuft weiter.
                Log.w(TAG, "registerReceiver(USER_PRESENT) failed", t)
            }
        }

        // Sichtbarkeit der Activity prozessweit pflegen (Aufgabe 497s): der
        // FCM-Dienst liest isAppVisible, um bei offener App KEINE native Anruf-
        // Benachrichtigung zu zeigen (dann greift das In-App-Banner — kein Doppel).
        registerVisibilityTracking()

        // 6884: a rebuilt activity leaves no old page behind (the net under
        // desktop/android-config-changes.mjs, which keeps it from being rebuilt).
        RebuiltActivity.endOldPages(activity) { old -> if (callWebView === old) callWebView = null }

        // Kaltstart: wurde die App durch das Antippen der Anruf-Benachrichtigung
        // (Annehmen/Ablehnen/Full-Screen) gestartet, traegt der Launch-Intent die
        // Anruf-Action — jetzt verarbeiten (Events puffern bis drainPendingCallEvents).
        consumeCallIntent(activity.intent)
        // Kaltstart über den Tap auf eine Weck-Meldung: Das Ziel liegt schon im
        // Launch-Intent, die JS-Hörer stehen erst gleich — hier nur puffern, das
        // Ausliefern macht drainPendingCallEvents („Frontend ist bereit").
        consumeNotificationTargetIntent(activity.intent)
    }

    /**
     * Anruf-Intents der laufenden Activity (singleTask): Annehmen/Ablehnen/Full-
     * Screen aus der Anruf-Benachrichtigung kommen hier an, wenn der Prozess schon
     * lebt. Beim Kaltstart greift stattdessen der activity.intent-Pfad in load().
     */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        consumeCallIntent(intent)
        // Tap auf eine Weck-Meldung bei lebender App — das Ziel geht direkt in
        // die WebView. Beim Kaltstart greift stattdessen der load()-Pfad.
        consumeNotificationTargetIntent(intent)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        SystemTextSize.follow(callWebView, newConfig)
    }

    /**
     * Steckbrief der Hülle. applicationId/versionName/versionCode kommen aus dem
     * PackageManager der WIRKLICH installierten App (eu.aregoland.app) — NICHT
     * aus der BuildConfig dieses Plugin-Moduls (die trägt die Plugin-Version,
     * nicht die App-Version). versionCode ist numerisch (version-sync.ts).
     *
     * Es wird NUR gemeldet, was wirklich implementiert ist: hardwareKeystore ist
     * seit 497o true (AndroidKeyStore-Befehle unten), fcmAvailable seit 497p true
     * (FCM-Wecksignal, getFcmToken unten). certPinning seit 497r true
     * (NetworkSecurityConfig, AndroidManifest -> res/xml/network_security_config.xml).
     * rootDetected meldet den real berechneten Wert (497r) — in der Praxis false,
     * weil gerootete Geräte schon in load() geblockt werden und die WebView/JS gar
     * nicht erst erreichen. playIntegrityAvailable bleibt false, bis Play-Integrity
     * in seinem eigenen Schritt geschaltet wird.
     */
    @Command
    fun shellInfo(invoke: Invoke) {
        val ctx = activity.applicationContext
        val pkgName = ctx.packageName
        var versionName = ""
        var versionCode = 0L
        try {
            val pi = ctx.packageManager.getPackageInfo(pkgName, 0)
            versionName = pi.versionName ?: ""
            versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pi.longVersionCode
            } else {
                @Suppress("DEPRECATION")
                pi.versionCode.toLong()
            }
        } catch (t: Throwable) {
            Log.w(TAG, "getPackageInfo failed", t)
        }

        // 658b: Handy-Modell (Hersteller + Modell) für die Diagnose. Rein technisch,
        // nicht identifizierend — hilft bei gerätespezifischen Fehlern.
        val deviceModel = "${Build.MANUFACTURER} ${Build.MODEL}".trim()

        val ret = JSObject()
        ret.put("platform", "android")
        ret.put("applicationId", pkgName)
        ret.put("versionName", versionName)
        ret.put("versionCode", versionCode)
        ret.put("deviceModel", deviceModel)
        ret.put("fcmAvailable", true)
        ret.put("hardwareKeystore", true)
        ret.put("rootDetected", rooted)
        ret.put("certPinning", true)
        ret.put("playIntegrityAvailable", false)
        // 4193u: this shell can restart itself (restartApp) — the page shows
        // „Jetzt neu starten" only where this stands.
        ret.put("selfRestart", true)
        invoke.resolve(ret)
    }

    /**
     * Play-Store-Deep-Link auf den eigenen Eintrag. Bevorzugt market:// (öffnet
     * die Play-Store-App), Fallback auf die Web-URL. Debug-Suffix .debug für den
     * Store-Link abschneiden (Vorlage: alte NativeBridge.openPlayStore).
     */
    @Command
    fun openPlayStore(invoke: Invoke) {
        val packageId = activity.packageName.removeSuffix(".debug")
        val marketUri = Uri.parse("market://details?id=$packageId")
        val webUri = Uri.parse("https://play.google.com/store/apps/details?id=$packageId")
        try {
            val market = Intent(Intent.ACTION_VIEW, marketUri)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                activity.startActivity(market)
            } catch (_: ActivityNotFoundException) {
                activity.startActivity(
                    Intent(Intent.ACTION_VIEW, webUri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            }
        } catch (t: Throwable) {
            Log.w(TAG, "openPlayStore failed", t)
        }
        invoke.resolve()
    }

    /**
     * FCM-Wecksignal (Aufgabe 497p). Liefert das zuletzt bekannte FCM-Token (oder
     * "" wenn noch keins da ist) und stößt zugleich einen Refresh an: ein neu
     * rotiertes Token wird gespeichert und als `fcmTokenChanged`-Plugin-Event in
     * die WebView gefeuert (über den LocalBroadcast oben). Das Frontend
     * registriert das Token signiert beim Signaling-Server (setupNativePush-
     * Registration). Inhaltslos — nur der opake Token-String.
     *
     * Vorlage: alte Kotlin-Hülle NativeBridge.getFcmToken. FirebaseMessaging ist
     * über die Ressourcen-Konfiguration (res/values/aregoland_firebase.xml) per
     * FirebaseInitProvider initialisiert — kein google-services-Gradle-Plugin nötig.
     */
    @Command
    fun getFcmToken(invoke: Invoke) {
        val ctx = activity.applicationContext
        try {
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                if (task.isSuccessful) {
                    val token = task.result
                    if (!token.isNullOrEmpty() && token != PushTokenStore.getToken(ctx)) {
                        PushTokenStore.setToken(ctx, token)
                        LocalBroadcastManager.getInstance(ctx).sendBroadcast(
                            Intent(AregolandFcmService.ACTION_NEW_TOKEN)
                                .putExtra(AregolandFcmService.EXTRA_TOKEN, token)
                        )
                    }
                } else {
                    Log.w(TAG, "FirebaseMessaging.token failed", task.exception)
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "FirebaseMessaging.token threw", t)
        }
        invoke.resolve(JSObject().put("token", PushTokenStore.getToken(ctx) ?: ""))
    }

    /**
     * 3407: der Wake Key dieser Installation ([PushTokenStore.wakeKey]). Die
     * WebView meldet ihn mit dem FCM-Token an; der Server versiegelt darunter
     * die Art jedes Weckrufs, [WakeSeal] öffnet sie.
     */
    @Command
    fun getPushWakeKey(invoke: Invoke) {
        invoke.resolve(JSObject().put("key", PushTokenStore.wakeKey(activity.applicationContext)))
    }

    /**
     * 3653d: what the switch „Testumgebung" left in this install goes — the
     * test world's second wake key, its Keystore keys (`testwelt-…`, 2952mm)
     * and dev's page storage in this WebView. Called by the store app's Rust
     * side once per start (never by the test app, whose page IS dev's); each
     * part is a no-op once it is gone.
     */
    @Command
    fun forgetTestWorld(invoke: Invoke) {
        val ctx = activity.applicationContext
        PushTokenStore.forgetTestWorldKey(ctx)
        HardwareKeyStore.deleteWithPrefix(TEST_WORLD_KEY_PREFIX)
        try { android.webkit.WebStorage.getInstance().deleteOrigin(TEST_WORLD_ORIGIN) } catch (t: Throwable) { Log.w(TAG, "deleteOrigin failed", t) }
        invoke.resolve()
    }

    /** Ruhezeit-Fenster (JSON-Array) in app-private SharedPreferences spiegeln. */
    @Command
    fun setQuietHours(invoke: Invoke) {
        val args = invoke.parseArgs(QuietHoursArgs::class.java)
        QuietHoursStore.save(activity.applicationContext, args.windowsJson)
        // 2944d #10: an alarm already set inside a now-quiet period moves to its end.
        ReminderAlarms.reschedule(activity.applicationContext)
        invoke.resolve()
    }

    /** 3495cd: die Schlüssel der stummen Chats — der FCM-Dienst bleibt für sie still. */
    @Command
    fun setMutedChats(invoke: Invoke) {
        val args = invoke.parseArgs(MutedChatsArgs::class.java)
        MutedChatsStore.save(activity.applicationContext, args.mutedJson)
        invoke.resolve()
    }

    /** 4998: the call diagnostics switch — [CallDiagStore] records only while it is on. */
    @Command
    fun setCallDiag(invoke: Invoke) {
        val args = invoke.parseArgs(CallDiagArgs::class.java)
        CallDiagStore.setEnabled(activity.applicationContext, args.on)
        invoke.resolve()
    }

    /** Master-Schalter (JSON-Objekt) in app-private SharedPreferences spiegeln. */
    @Command
    fun setNotifPrefs(invoke: Invoke) {
        val args = invoke.parseArgs(NotifPrefsArgs::class.java)
        NotifPrefsStore.save(activity.applicationContext, args.prefsJson)
        invoke.resolve()
    }

    /**
     * 2958: Notification texts of the page's language (JSON object keyed by the
     * string resource names) into app-private SharedPreferences — see
     * [NotifTextsStore]. Interface texts only, nothing about the user.
     */
    @Command
    fun setNotifTexts(invoke: Invoke) {
        val args = invoke.parseArgs(NotifTextsArgs::class.java)
        NotifTextsStore.save(activity.applicationContext, args.textsJson)
        invoke.resolve()
    }

    /**
     * 550q: Erlaubte Anruf-Pair-Rooms (Kontakte-only-Gate, Variante B) in
     * app-private SharedPreferences spiegeln. Der FCM-Dienst prüft sie, bevor er
     * am gesperrten Gerät klingelt. Inhaltsfrei — nur opake Raum-IDs, keine
     * Kontaktliste/Namen.
     */
    @Command
    fun setCallContacts(invoke: Invoke) {
        val args = invoke.parseArgs(CallContactsArgs::class.java)
        CallContactsStore.save(activity.applicationContext, args.contactsJson)
        invoke.resolve()
    }

    /**
     * Spiegelt den Erinnerungs-Plan der WebView (Kennung, Titel, Zeitpunkt, aus
     * dem lokalen IndexedDB) in app-private SharedPreferences UND stellt daraus
     * die Wecker der Plattform ([ReminderAlarms]). Ab da braucht die Erinnerung
     * weder Netz noch Server: Android weckt zur Zeit selbst, auch im Flugmodus
     * und bei ganz geschlossener App.
     *
     * Antwortet `{ local: true }` — daran erkennt die WebView, dass sie beim
     * Server KEINE Zeitpunkte mehr hinterlegen muss. Eine ältere Hülle
     * antwortet ohne dieses Feld; dort bleibt der Server-Weg als Netz.
     */
    @Command
    fun setReminders(invoke: Invoke) {
        val args = invoke.parseArgs(RemindersArgs::class.java)
        val ctx = activity.applicationContext
        RemindersStore.save(ctx, args.remindersJson)
        ReminderAlarms.reschedule(ctx)
        invoke.resolve(JSObject().apply { put("local", true) })
    }

    /**
     * 650a: Anruf-Bereitschaft der Plattform-Berechtigungen. Ein eingehender Anruf
     * klingelt am gesperrten/geschlossenen Gerät nur, wenn BEIDES erteilt ist:
     *  - `postNotifications` — POST_NOTIFICATIONS (Android 13+); ohne sie erscheint
     *    überhaupt keine Anruf-Benachrichtigung.
     *  - `fullScreenIntent` — die Sonderberechtigung „Vollbild-Benachrichtigungen"
     *    (Android 14+); ohne sie degradiert Android den Anruf-Full-Screen still zu
     *    einer stummen Kopfzeilen-Meldung → der Sperrbildschirm geht GAR NICHT an.
     * Beide sind auf frisch installierten Apps standardmäßig NICHT erteilt. Das
     * Frontend liest den Stand und bietet in den Anruf-Einstellungen das Nachholen an.
     */
    @Command
    fun callReadiness(invoke: Invoke) {
        val ctx = activity.applicationContext
        val ret = JSObject()
        ret.put("fullScreenIntent", AregolandFcmService.canUseFullScreenIntent(ctx))
        ret.put("postNotifications", NotificationManagerCompat.from(ctx).areNotificationsEnabled())
        invoke.resolve(ret)
    }

    /**
     * 650a: Öffnet für DIESE App die Android-14-Sonderseite „Vollbild-
     * Benachrichtigungen" (ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT), damit der
     * Nutzer die klingelnde Anruf-Vollansicht über dem Sperrbildschirm erlauben
     * kann. Vor Android 14 ist die Berechtigung ab Installation erteilt → dann
     * öffnen wir stattdessen die App-Detail-Einstellungen (Benachrichtigungen).
     */
    @Command
    fun openFullScreenIntentSettings(invoke: Invoke) {
        val uri = Uri.parse("package:${activity.packageName}")
        try {
            val action = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT
            } else {
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS
            }
            activity.startActivity(
                Intent(action, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        } catch (t: Throwable) {
            // Fehlt die Sonderseite auf einem OEM-Build, wenigstens die App-Details öffnen.
            try {
                activity.startActivity(
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (t2: Throwable) {
                Log.w(TAG, "openFullScreenIntentSettings failed", t2)
            }
        }
        invoke.resolve()
    }

    // ── Akku-Ausnahme (956) ──────────────────────────────────────────────────
    //
    // WARUM: Eine Nachricht liegt beim Absender und fließt nur P2P. Legt Android
    // die App schlafen, geht sie nicht raus — das ist die Wurzel von „Meldung da,
    // Nachricht nicht". Wer die App vom Akku-Sparen ausnimmt, wird seltener und
    // weniger hart eingefroren. Samsung greift dabei erfahrungsgemäß härter durch
    // als andere Hersteller.
    //
    // Die App hat den Nutzer bis 956 NIE danach gefragt — das war schlicht eine
    // ungenutzte Möglichkeit. Sie kostet ihn nichts Dauerhaftes: ein Dialog, ein
    // Tipp, danach nie wieder (kein Hinweis in der Leiste, kein Dauer-Dienst).

    /**
     * Ist diese App vom Akku-Sparen ausgenommen? Reines Nachsehen — dafür braucht
     * es keine Berechtigung. Vor Android 6 gab es die Sparmaßnahme nicht, dort
     * gilt die App als ausgenommen.
     */
    @Command
    fun batteryUnrestricted(invoke: Invoke) {
        val ret = JSObject()
        ret.put("unrestricted", isBatteryUnrestricted())
        invoke.resolve(ret)
    }

    private fun isBatteryUnrestricted(): Boolean =
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) true
            else {
                val pm = activity.getSystemService(Context.POWER_SERVICE) as PowerManager
                pm.isIgnoringBatteryOptimizations(activity.packageName)
            }
        } catch (t: Throwable) {
            // Lieber „ausgenommen" annehmen als einen Hinweis zeigen, der nichts
            // bewirkt: Kommt die Auskunft nicht, hilft auch der Dialog nicht.
            Log.w(TAG, "batteryUnrestricted check failed", t)
            true
        }

    /**
     * Fragt den Nutzer, ob die App vom Akku-Sparen ausgenommen werden darf.
     *
     * Erster Weg: der System-Dialog für GENAU DIESE App (ein Tipp auf „Zulassen"
     * genügt). Er verlangt die Berechtigung REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
     * im Manifest.
     *
     * Zweiter Weg als Auffangnetz: die System-LISTE aller Apps. Die braucht keine
     * Berechtigung, verlangt dem Nutzer aber das Suchen ab. Sie greift, wenn der
     * Dialog auf einem Hersteller-Build fehlt oder die Berechtigung nicht zieht —
     * dann steht der Nutzer wenigstens an der richtigen Stelle statt vor nichts.
     *
     * Kein No-Op bei schon erteilter Ausnahme: Ruft die Oberfläche das auf, will
     * der Nutzer die Stelle sehen. Ob es nötig ist, entscheidet sie vorher über
     * [batteryUnrestricted].
     */
    @Command
    fun requestBatteryUnrestricted(invoke: Invoke) {
        val uri = Uri.parse("package:${activity.packageName}")
        val direkt = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, uri)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            activity.startActivity(direkt)
        } catch (t: Throwable) {
            Log.w(TAG, "battery dialog unavailable, falling back to list", t)
            try {
                activity.startActivity(
                    Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (t2: Throwable) {
                // Letzte Stufe: die App-Detail-Seite. Von dort führt jeder
                // Hersteller-Build irgendwie zur Akku-Einstellung.
                try {
                    activity.startActivity(
                        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    )
                } catch (t3: Throwable) {
                    Log.w(TAG, "requestBatteryUnrestricted failed", t3)
                }
            }
        }
        invoke.resolve()
    }

    // ── Hardware-Schlüssel (Aufgabe 497o) ────────────────────────────────────
    //
    // AndroidKeyStore-Hardware-Schlüssel (ECDSA P-256, StrongBox/TEE, Attestation).
    // PFLICHT für die Android-Anmeldung. Krypto in [HardwareKeyStore]. Ergebnis-
    // Objekte spiegeln NativeHardwareKeyResult/SignatureResult (src-tauri/models.rs);
    // Fehler über invoke.reject (-> Rust-Error -> Frontend wirft).

    /** Prüft, ob unter dem Alias bereits ein Hardware-Schlüssel angelegt ist. */
    @Command
    fun hasHardwareKey(invoke: Invoke) {
        val args = invoke.parseArgs(AliasArgs::class.java)
        val ret = JSObject()
        ret.put("value", HardwareKeyStore.has(args.alias ?: ""))
        invoke.resolve(ret)
    }

    /**
     * Legt einen ECDSA-P-256-Schlüssel an (StrongBox bevorzugt, TEE-Fallback) und
     * liefert { publicKeyJwk, securityLevel, unlockedDeviceRequired, attestation? }.
     */
    @Command
    fun generateHardwareKey(invoke: Invoke) {
        val args = invoke.parseArgs(GenerateHardwareKeyArgs::class.java)
        try {
            val result = HardwareKeyStore.generate(args.alias ?: "", args.attestationChallengeB64 ?: "")
            val ret = JSObject()
            ret.put("publicKeyJwk", result.publicKeyJwk)
            ret.put("securityLevel", result.securityLevel)
            ret.put("unlockedDeviceRequired", result.unlockedDeviceRequired)
            // 589e: volle Cert-Kette als JSON-Array (Leaf → … → Google-Root).
            if (result.attestationChain != null) ret.put("attestationChain", JSONArray(result.attestationChain))
            invoke.resolve(ret)
        } catch (t: Throwable) {
            Log.w(TAG, "generateHardwareKey failed", t)
            invoke.reject(t.message ?: t.javaClass.simpleName)
        }
    }

    /** Signiert die Bytes (Base64) mit dem Hardware-Schlüssel: { signatureBase64 }. */
    @Command
    fun signWithHardwareKey(invoke: Invoke) {
        val args = invoke.parseArgs(SignHardwareKeyArgs::class.java)
        try {
            val sig = HardwareKeyStore.sign(args.alias ?: "", args.dataB64 ?: "")
            val ret = JSObject()
            ret.put("signatureBase64", sig)
            invoke.resolve(ret)
        } catch (t: Throwable) {
            Log.w(TAG, "signWithHardwareKey failed", t)
            // 3712: the key is bound to an unlocked phone (setUnlockedDeviceRequired),
            // so a sign in a push wake on a locked phone fails. Said as one word,
            // the app keeps the job and retries it at the unlock (sign-unlock.ts).
            val km = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
            invoke.reject(if (km?.isDeviceLocked == true) "device_locked" else t.message ?: t.javaClass.simpleName)
        }
    }

    /** 2949be: seals a native mirror file with the AndroidKeyStore key: { dataB64 }. */
    @Command
    fun mirrorSeal(invoke: Invoke) {
        val args = invoke.parseArgs(MirrorBlobArgs::class.java)
        try {
            val ret = JSObject()
            ret.put("dataB64", MirrorSealKey.seal(args.dataB64 ?: ""))
            invoke.resolve(ret)
        } catch (t: Throwable) {
            Log.w(TAG, "mirrorSeal failed", t)
            invoke.reject(t.message ?: t.javaClass.simpleName)
        }
    }

    /** 2949be: opens a sealed mirror file: { dataB64 }; rejects `mirror_key_gone` when it never will. */
    @Command
    fun mirrorOpen(invoke: Invoke) {
        val args = invoke.parseArgs(MirrorBlobArgs::class.java)
        try {
            val ret = JSObject()
            ret.put("dataB64", MirrorSealKey.open(args.dataB64 ?: ""))
            invoke.resolve(ret)
        } catch (t: Throwable) {
            Log.w(TAG, "mirrorOpen failed", t)
            invoke.reject(t.message ?: t.javaClass.simpleName)
        }
    }

    /**
     * 597j: the copy the autofill service may fill from (index + sealed secrets,
     * `AutofillVault`). Resolves { stored, error } — `error` is
     * `autofill_no_screen_lock` when the phone has no secure screen lock.
     */
    @Command
    fun setAutofillItems(invoke: Invoke) {
        val args = invoke.parseArgs(AutofillItemsArgs::class.java)
        val error = AutofillSettings.save(activity.applicationContext, args.itemsJson ?: "[]")
        if (error != null) Log.w(TAG, "setAutofillItems: $error")
        val ret = JSObject()
        ret.put("stored", error == null)
        ret.put("error", error ?: "")
        invoke.resolve(ret)
    }

    /** 597j: { supported, enabled, screenLock, stored } for the vault's settings card. */
    @Command
    fun autofillStatus(invoke: Invoke) {
        val st = AutofillSettings.status(activity.applicationContext)
        val ret = JSObject()
        ret.put("supported", st.supported)
        ret.put("enabled", st.enabled)
        ret.put("screenLock", st.screenLock)
        ret.put("stored", st.stored)
        invoke.resolve(ret)
    }

    /** 597j: opens Android's autofill-service choice: { value: Boolean }. */
    @Command
    fun openAutofillSettings(invoke: Invoke) {
        val ret = JSObject()
        ret.put("value", AutofillSettings.openSettings(activity))
        invoke.resolve(ret)
    }

    /**
     * 597cw: the copy the passkey provider signs from (`PasskeyVault`).
     * Resolves { stored, error } like `setAutofillItems`; `wipe` clears it all.
     */
    @Command
    fun setPasskeys(invoke: Invoke) {
        val args = invoke.parseArgs(PasskeysArgs::class.java)
        val error = PasskeySettings.save(activity.applicationContext, args.itemsJson ?: "[]", args.wipe)
        if (error != null) Log.w(TAG, "setPasskeys: $error")
        val ret = JSObject()
        ret.put("stored", error == null)
        ret.put("error", error ?: "")
        invoke.resolve(ret)
    }

    /** 597cw: the passkeys made on this phone the vault has not taken yet: { itemsJson }. */
    @Command
    fun takeNewPasskeys(invoke: Invoke) {
        val ret = JSObject()
        ret.put("itemsJson", PasskeyVault.takeNew(activity.applicationContext))
        invoke.resolve(ret)
    }

    /** 597cw: { supported, enabled, screenLock, stored } for the settings card „Passkeys". */
    @Command
    fun passkeyStatus(invoke: Invoke) {
        val st = PasskeySettings.status(activity.applicationContext)
        val ret = JSObject()
        ret.put("supported", st.supported)
        ret.put("enabled", st.enabled)
        ret.put("screenLock", st.screenLock)
        ret.put("stored", st.stored)
        invoke.resolve(ret)
    }

    /** 597cw: opens Android's choice of passkey providers: { value: Boolean }. */
    @Command
    fun openPasskeySettings(invoke: Invoke) {
        val ret = JSObject()
        ret.put("value", PasskeySettings.openSettings(activity))
        invoke.resolve(ret)
    }

    /** 597ay: full brightness while the vault's show view is open, the system's own after: { value: Boolean }. */
    @Command
    fun setFullBrightness(invoke: Invoke) {
        val args = invoke.parseArgs(BrightnessArgs::class.java)
        val act = activity
        act.runOnUiThread {
            ScreenBrightness.set(act, args.on)
            val ret = JSObject()
            ret.put("value", true)
            invoke.resolve(ret)
        }
    }

    /** Entfernt den Hardware-Schlüssel-Eintrag: { value: Boolean }. */
    @Command
    fun deleteHardwareKey(invoke: Invoke) {
        val args = invoke.parseArgs(AliasArgs::class.java)
        val ret = JSObject()
        ret.put("value", HardwareKeyStore.delete(args.alias ?: ""))
        invoke.resolve(ret)
    }

    // ── Foto-Sicherung (Aufgabe 497ap) ───────────────────────────────────────
    //
    // MediaStore-ContentObserver in [PhotoBackupObserver]. Neue Aufnahmen kommen
    // als `photoBackupBatch`-Event, das Permission-Ergebnis als
    // `photoBackupPermissionResult`-Event (beide auf window-Events gespiegelt,
    // bridge.ts). EISERNE REGEL: der Upload geht direkt in die Nutzer-Wolke (JS),
    // nichts über den Server.

    /** Läuft der Observer gerade? { value: Boolean }. */
    @Command
    fun isPhotoBackupRunning(invoke: Invoke) {
        invoke.resolve(JSObject().put("value", photoBackup.isRunning()))
    }

    /**
     * Reicht das erteilte Recht zum Lesen? { value: Boolean }. True auch beim
     * Teil-Zugriff („Ausgewählte Fotos zulassen", Android 14+) und wenn nur EINE
     * Familie erlaubt ist — dann sichert die App eben nur das Erlaubte, statt mit
     * „keine Berechtigung" ganz auszufallen.
     */
    @Command
    fun hasMediaPermissions(invoke: Invoke) {
        invoke.resolve(JSObject().put("value", photoBackup.hasPermissions()))
    }

    /**
     * Stößt die Laufzeit-Permission-Anfrage an. Nur bei VOLLEM Zugriff auf beide
     * Familien wird der Dialog übersprungen — bei Teil-Zugriff muss er erneut
     * aufgehen, damit der Nutzer seine Foto-Auswahl erweitern kann (Androids
     * Muster: nochmal anfragen = Wiederauswahl-Dialog). Sonst über den Tauri-
     * Permission-Mechanismus (requestPermissionForAlias) anfragen — das Resultat
     * liefert [onMediaPermissionResult]. Fire-and-forget für das Frontend: der
     * invoke wird (vom Callback) aufgelöst, das Ergebnis kommt als Event.
     */
    @Command
    fun requestMediaPermissions(invoke: Invoke) {
        if (photoBackup.hasFullPermissions()) {
            trigger(
                "photoBackupPermissionResult",
                JSObject().put("granted", true).put("mode", photoBackup.accessModeName()),
            )
            invoke.resolve()
            return
        }
        requestPermissionForAlias(MEDIA_PERMISSION_ALIAS, invoke, "onMediaPermissionResult")
    }

    /**
     * Callback nach der Permission-Anfrage: Ergebnis als Event feuern + invoke
     * lösen. `mode` sagt zusätzlich, WIE viel erteilt wurde ("full"/"partial"/
     * "none") — beim Teil-Zugriff sieht die App nur die freigegebenen Elemente.
     * Danach den laufenden Beobachter nachziehen: bei Teil-Zugriff meldet der
     * MediaStore eine frisch erweiterte Freigabe nicht zuverlässig als
     * Inhalts-Änderung, ohne diesen Anstoß bliebe sie liegen.
     */
    @PermissionCallback
    fun onMediaPermissionResult(invoke: Invoke) {
        val granted = photoBackup.hasPermissions()
        trigger(
            "photoBackupPermissionResult",
            JSObject().put("granted", granted).put("mode", photoBackup.accessModeName()),
        )
        photoBackup.refreshAccess()
        invoke.resolve()
    }

    // ── Standort (Deckblatt 1185, Support #108) ──────────────────────────────
    //
    // Warum überhaupt ein eigener Befehl, wo die WebView `navigator.geolocation`
    // mitbringt: In der Tauri/wry-WebView beantwortet wry die Standort-Abfrage
    // erst nach `PermissionHelper.hasPermissions(activity, [COARSE, FINE])` —
    // und diese Prüfung verlangt BEIDE. FINE fragen wir aus Datenminimierung nie
    // an (R6), also ist die Prüfung immer falsch, also startet wry bei JEDER
    // Anfrage eine Berechtigungs-Activity. Die schiebt die WebView weg, die
    // WebView stellt ihre Anfrage beim Zurückkommen neu — Schleife, bis der
    // Timeout im Web-Teil zuschlägt. Ausführlich in [AregolandLocation].
    //
    // Der Befehl löst den invoke IMMER auf (Erfolg) oder ab (Grund als Text) —
    // nie beides, nie keines. Koordinaten werden nirgends geloggt (S2/R7).

    /**
     * Einen ungefähren Standort holen. Fehlt die Berechtigung, fragt der Befehl
     * sie an und antwortet danach — der Nutzer sieht also genau einen Dialog und
     * bekommt im selben Zug sein Ergebnis, ohne ein zweites Mal zu tippen.
     */
    @Command
    fun getLocation(invoke: Invoke) {
        if (!location.hasPermission()) {
            requestPermissionForAlias(AregolandLocation.PERMISSION_ALIAS, invoke, "onLocationPermissionResult")
            return
        }
        deliverLocation(invoke)
    }

    /** Nach dem Berechtigungs-Dialog: erteilt → messen, abgelehnt → Grund melden. */
    @PermissionCallback
    fun onLocationPermissionResult(invoke: Invoke) {
        if (!location.hasPermission()) {
            invoke.reject("permission-denied")
            return
        }
        deliverLocation(invoke)
    }

    private fun deliverLocation(invoke: Invoke) {
        location.current(LOCATION_TIMEOUT_MS) { result ->
            when (result) {
                is AregolandLocation.Result.Fix -> {
                    val payload = JSObject()
                        .put("latitude", result.latitude)
                        .put("longitude", result.longitude)
                        .put("ageMs", result.ageMs)
                    result.accuracyMeters?.let { payload.put("accuracyMeters", it.toDouble()) }
                    invoke.resolve(payload)
                }
                is AregolandLocation.Result.Failure -> invoke.reject(result.reason)
            }
        }
    }

    /**
     * 3526: the town of a coordinate through the phone's own lookup
     * ([AregolandGeocoder]). Always resolves: `{ name }`, `name` absent when
     * nothing was found — the app then keeps „Mein Standort".
     */
    @Command
    fun reverseGeocode(invoke: Invoke) {
        val args = invoke.parseArgs(ReverseGeocodeArgs::class.java)
        val lat = args.latitude
        val lon = args.longitude
        if (lat == null || lon == null) {
            invoke.reject("bad-coordinates")
            return
        }
        AregolandGeocoder.placeName(activity, lat, lon, args.language, GEOCODE_TIMEOUT_MS) { name ->
            val payload = JSObject()
            if (name != null) payload.put("name", name)
            invoke.resolve(payload)
        }
    }

    /**
     * 3412: POST_NOTIFICATIONS, wenn eine Benachrichtigungs-Funktion zum ersten
     * Mal genutzt wird (notif-permission-ask.ts) — nie beim Start, also nie vor
     * der Datenschutz-Einwilligung. Steht sie schon, kommt kein Dialog;
     * Android selbst zeigt ihn nach zwei Ablehnungen nicht mehr. Antwortet
     * `{value}`: jetzt erteilt ja/nein.
     */
    @Command
    fun requestNotificationPermission(invoke: Invoke) {
        if (notificationsAllowed()) {
            invoke.resolve(JSObject().put("value", true))
            return
        }
        // 3547: from here on the person has been asked — a "no" now reads as
        // refused (notificationPermissionState), not as "not yet decided".
        markNotificationsAsked(activity)
        requestPermissionForAlias("notifications", invoke, "onNotificationPermissionResult")
    }

    /**
     * 3547: the notification permission as the settings page shows it —
     * `granted`, `default` (never asked: the system dialog can still come) or
     * `denied` (refused, or switched off in the phone's settings: only the
     * settings page helps). Below Android 13 there is no dialog at all, so a
     * missing permission is always `denied`. Only looks, never asks.
     */
    @Command
    fun notificationPermissionState(invoke: Invoke) {
        val state = when {
            notificationsAllowed() -> "granted"
            Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU -> "denied"
            ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) ==
                android.content.pm.PackageManager.PERMISSION_GRANTED -> "denied"
            notificationsAsked(activity) -> "denied"
            else -> "default"
        }
        invoke.resolve(JSObject().put("state", state))
    }

    /**
     * 3547: this app's notification page in the phone's settings — the one way
     * back after a refusal (Android shows the dialog no more). Falls back to the
     * app details page where a build lacks it.
     */
    @Command
    fun openNotificationSettings(invoke: Invoke) {
        try {
            activity.startActivity(
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        } catch (t: Throwable) {
            try {
                activity.startActivity(
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${activity.packageName}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (t2: Throwable) {
                Log.w(TAG, "openNotificationSettings failed", t2)
            }
        }
        invoke.resolve()
    }

    @PermissionCallback
    fun onNotificationPermissionResult(invoke: Invoke) {
        invoke.resolve(JSObject().put("value", notificationsAllowed()))
    }

    private fun notificationsAllowed(): Boolean =
        NotificationManagerCompat.from(activity.applicationContext).areNotificationsEnabled()

    private fun notificationsAsked(ctx: Context): Boolean =
        ctx.getSharedPreferences(NOTIF_ASK_PREFS, Context.MODE_PRIVATE).getBoolean("asked", false)

    private fun markNotificationsAsked(ctx: Context) {
        ctx.getSharedPreferences(NOTIF_ASK_PREFS, Context.MODE_PRIVATE).edit().putBoolean("asked", true).apply()
    }

    /** Observer einschalten. includeExisting=false (Default) sichert nur Neues. */
    @Command
    fun enablePhotoBackup(invoke: Invoke) {
        val args = invoke.parseArgs(EnablePhotoBackupArgs::class.java)
        try {
            photoBackup.enable(args.includeExisting ?: false)
            invoke.resolve()
        } catch (t: Throwable) {
            Log.w(TAG, "enablePhotoBackup failed", t)
            invoke.reject(t.message ?: t.javaClass.simpleName)
        }
    }

    /** Observer ausschalten. */
    @Command
    fun disablePhotoBackup(invoke: Invoke) {
        try {
            photoBackup.disable()
            invoke.resolve()
        } catch (t: Throwable) {
            Log.w(TAG, "disablePhotoBackup failed", t)
            invoke.reject(t.message ?: t.javaClass.simpleName)
        }
    }

    /**
     * Bytes einer MediaStore-Aufnahme als Base64: { base64 }. ASYNC (GOTCHA) —
     * die Blobs können mehrere MB groß sein. Fehler über invoke.reject (-> Rust-
     * Error -> Frontend liefert null und überspringt das Item).
     */
    @Command
    fun readMediaItemBytes(invoke: Invoke) {
        val args = invoke.parseArgs(ReadMediaArgs::class.java)
        try {
            val base64 = photoBackup.readBytesBase64(args.uri ?: "")
            invoke.resolve(JSObject().put("base64", base64))
        } catch (t: Throwable) {
            Log.w(TAG, "readMediaItemBytes failed", t)
            invoke.reject(t.message ?: t.javaClass.simpleName)
        }
    }

    /**
     * Ein Ausschnitt einer MediaStore-Aufnahme: { base64, size } (2916c) — das
     * Nest liest große Videos Stück für Stück statt am Stück.
     */
    @Command
    fun readMediaItemRange(invoke: Invoke) {
        val args = invoke.parseArgs(ReadMediaRangeArgs::class.java)
        try {
            val (base64, size) = photoBackup.readRangeBase64(args.uri ?: "", args.offset ?: 0L, args.length ?: 0L)
            invoke.resolve(JSObject().put("base64", base64).put("size", size))
        } catch (t: Throwable) {
            Log.w(TAG, "readMediaItemRange failed", t)
            invoke.reject(t.message ?: t.javaClass.simpleName)
        }
    }

    // ── Handy-Galerie und Teilen (4317, Karte 10) ────────────────────────────

    /**
     * A page of the phone's photos and videos, newest first:
     * { items, next, mode } (DeviceGallery.list; `mode` = none | partial | full).
     * Without access the page is empty and `mode` says why.
     */
    @Command
    fun listDeviceMedia(invoke: Invoke) {
        val args = invoke.parseArgs(ListDeviceMediaArgs::class.java)
        galleryWorker.execute {
            try {
                val mode = photoBackup.accessModeName()
                val page = if (mode == "none") org.json.JSONObject().put("items", JSONArray()).put("next", "")
                    else deviceGallery.list(args.before, args.limit ?: 60)
                invoke.resolve(JSObject(page.put("mode", mode).toString()))
            } catch (t: Throwable) {
                Log.w(TAG, "listDeviceMedia failed", t)
                invoke.reject(t.message ?: t.javaClass.simpleName)
            }
        }
    }

    /** A small JPEG preview of a gallery item: { base64 } ("" when the phone has none). */
    @Command
    fun deviceMediaThumbnail(invoke: Invoke) {
        val args = invoke.parseArgs(DeviceMediaThumbnailArgs::class.java)
        galleryWorker.execute {
            try {
                invoke.resolve(JSObject().put("base64", deviceGallery.thumbnail(args.uri ?: "", args.size ?: 256)))
            } catch (t: Throwable) {
                invoke.reject(t.message ?: t.javaClass.simpleName)
            }
        }
    }

    /** How much of the gallery the app may read: { value: none | partial | full }. */
    @Command
    fun mediaAccessMode(invoke: Invoke) {
        invoke.resolve(JSObject().put("value", photoBackup.accessModeName()))
    }

    /** Android's page of this app (permissions) — the way back after a refusal. */
    @Command
    fun openAppSettings(invoke: Invoke) {
        try {
            activity.startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${activity.packageName}"))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        } catch (t: Throwable) {
            Log.w(TAG, "openAppSettings failed", t)
        }
        invoke.resolve()
    }

    /** What other apps shared and waits in the inbox: { items } (SharedInbox.list). */
    @Command
    fun listSharedFiles(invoke: Invoke) {
        galleryWorker.execute {
            try {
                invoke.resolve(JSObject().put("items", SharedInbox.list(activity.applicationContext)))
            } catch (t: Throwable) {
                invoke.reject(t.message ?: t.javaClass.simpleName)
            }
        }
    }

    /** A piece of a shared file: { base64, size }. */
    @Command
    fun readSharedFileRange(invoke: Invoke) {
        val args = invoke.parseArgs(ReadSharedFileRangeArgs::class.java)
        galleryWorker.execute {
            try {
                val (base64, size) = SharedInbox.readRange(activity.applicationContext, args.id ?: "", args.offset ?: 0L, args.length ?: 0L)
                invoke.resolve(JSObject().put("base64", base64).put("size", size))
            } catch (t: Throwable) {
                invoke.reject(t.message ?: t.javaClass.simpleName)
            }
        }
    }

    /** Remove a shared file from the inbox (it landed in the Wolke, or was thrown away). */
    @Command
    fun removeSharedFile(invoke: Invoke) {
        val args = invoke.parseArgs(SharedFileArgs::class.java)
        galleryWorker.execute {
            try {
                SharedInbox.remove(activity.applicationContext, args.id ?: "")
                invoke.resolve()
            } catch (t: Throwable) {
                invoke.reject(t.message ?: t.javaClass.simpleName)
            }
        }
    }

    // ── Wetter-Widget (Aufgabe 497aq) ────────────────────────────────────────
    //
    // Homescreen-AppWidget ([WeatherWidgetProvider]). Das Widget hat keinen
    // Zugriff auf localStorage der WebView — das Frontend spiegelt den aktiven
    // Standort als JSON in app-private SharedPreferences, der Provider rendert
    // von dort und holt Open-Meteo selbst (direkt vom Gerät, kein Server —
    // eiserne Regel). setWeatherWidgetLocation legt den Standort ab (leer/null
    // entfernt ihn), refreshWeatherWidget stößt ein sofortiges Update aller
    // installierten Widgets an (z.B. nach Pull-to-refresh im Web).

    /** Aktiven Standort (JSON) in SharedPreferences spiegeln; leer/null entfernt ihn. */
    @Command
    fun setWeatherWidgetLocation(invoke: Invoke) {
        val args = invoke.parseArgs(WeatherWidgetLocationArgs::class.java)
        try {
            WeatherWidgetProvider.saveLocation(activity.applicationContext, args.locationJson)
            invoke.resolve()
        } catch (t: Throwable) {
            Log.w(TAG, "setWeatherWidgetLocation failed", t)
            invoke.reject(t.message ?: t.javaClass.simpleName)
        }
    }

    /** Sofortiges Refresh aller installierten Wetter-Widgets. */
    @Command
    fun refreshWeatherWidget(invoke: Invoke) {
        try {
            WeatherWidgetProvider.requestUpdate(activity.applicationContext)
            invoke.resolve()
        } catch (t: Throwable) {
            Log.w(TAG, "refreshWeatherWidget failed", t)
            invoke.reject(t.message ?: t.javaClass.simpleName)
        }
    }

    // ── Alltag-Widgets (Aufgabe 697) ─────────────────────────────────────────
    //
    // Zwei Homescreen-AppWidgets („Heute" + „Monat", [DayWidgetShared]). Beide
    // haben keinen Zugriff auf localStorage — die WebView spiegelt einen kompakten
    // Alltag-Schnappschuss (Termine/Geburtstage/Aufgaben + Monats-Raster + Theme-
    // Farben) als JSON in app-private SharedPreferences, die Provider rendern von
    // dort (kein Server — eiserne Regel). setDayWidgetData legt den Schnappschuss
    // ab (leer/null entfernt ihn), refreshDayWidget stößt ein sofortiges Update an.

    /** Alltag-Schnappschuss (JSON) in SharedPreferences spiegeln; leer/null entfernt ihn. */
    @Command
    fun setDayWidgetData(invoke: Invoke) {
        val args = invoke.parseArgs(DayWidgetDataArgs::class.java)
        try {
            DayWidgetShared.save(activity.applicationContext, args.dataJson)
            invoke.resolve()
        } catch (t: Throwable) {
            Log.w(TAG, "setDayWidgetData failed", t)
            invoke.reject(t.message ?: t.javaClass.simpleName)
        }
    }

    /** Sofortiges Refresh aller installierten Alltag-Widgets. */
    @Command
    fun refreshDayWidget(invoke: Invoke) {
        try {
            DayWidgetShared.requestUpdateAll(activity.applicationContext)
            invoke.resolve()
        } catch (t: Throwable) {
            Log.w(TAG, "refreshDayWidget failed", t)
            invoke.reject(t.message ?: t.javaClass.simpleName)
        }
    }

    // ── Anruf (Aufgabe 497s, Deckblatt 497) ──────────────────────────────────
    //
    // Kernstueck: Anruf in der Tauri-Android-Huelle genau wie in der alten Kotlin-
    // Huelle. Native Klingel-Benachrichtigung (Klingelton + Vibration + Full-Screen
    // ueber dem Sperrbildschirm) zeigt der FCM-Dienst bei geschlossener/gesperrter
    // App ([AregolandFcmService] -> [IncomingCallNotifier]). Diese Befehle decken
    // den Vordergrund-/Sperrbildschirm-Anruf der lebenden WebView ab:
    //  - start_ringtone/stop_ringtone: echter Geraete-Klingelton geloopt fuers
    //    In-App-Banner (call-tone.ts; Hintergrund klingelt der Notif-Kanal selbst).
    //  - set_incoming_caller_name: lokal aufgeloester Name ans Sperrbildschirm-
    //    Deckblatt + die System-Benachrichtigung (NIE aus dem Push, 440y).
    //  - notify_call_screen_visible/notify_call_ended: Sperrbildschirm-Abdeckung
    //    entfernen bzw. nach dem Auflegen wieder sperren (440am).
    // Native -> JS Ereignisse (callIncoming/callAccepted/callRejected) feuert das
    // Plugin per trigger(); bridge.ts spiegelt sie auf die window-Events
    // aregolandnative:call-incoming/-accepted/-rejected (use-p2p-handlers/App.tsx).

    /** Echten Standard-Klingelton geloopt starten (In-App-Banner im Vordergrund). */
    @Command
    fun startRingtone(invoke: Invoke) {
        try { RingtonePlayer.start(activity.applicationContext) }
        catch (t: Throwable) { Log.w(TAG, "startRingtone failed", t) }
        invoke.resolve()
    }

    /** 6216g: the one-ringtone probe for the test devices (CallRingProbe). */
    @Command
    fun callRingProbe(invoke: Invoke) {
        val step = try { invoke.parseArgs(CallRingProbeArgs::class.java).step } catch (_: Throwable) { "state" }
        val ret = JSObject()
        try { ret.put("value", CallRingProbe.run(activity.applicationContext, step)) }
        catch (t: Throwable) { Log.w(TAG, "callRingProbe failed", t); ret.put("value", "{\"error\":\"${t.javaClass.simpleName}\"}") }
        invoke.resolve(ret)
    }

    /** Klingelton stoppen (annehmen/ablehnen/Timeout). */
    @Command
    fun stopRingtone(invoke: Invoke) {
        try { RingtonePlayer.stop() }
        catch (t: Throwable) { Log.w(TAG, "stopRingtone failed", t) }
        invoke.resolve()
    }

    /**
     * Lokal aufgeloesten Anrufer-Namen nachreichen (440y): an die System-Anruf-
     * Benachrichtigung UND ans native Sperrbildschirm-Deckblatt. Steht NIE im Push.
     */
    @Command
    fun setIncomingCallerName(invoke: Invoke) {
        val name = invoke.parseArgs(CallerNameArgs::class.java).name
        if (!name.isNullOrBlank()) {
            try {
                IncomingCallNotifier.updateCaller(activity.applicationContext, name)
            } catch (t: Throwable) {
                Log.w(TAG, "updateCaller failed", t)
            }
            activity.runOnUiThread {
                pendingCallerName = name
                lockCallTitle?.text = name
            }
        }
        invoke.resolve()
    }

    /**
     * 746 (B3): Reicht den REIN LOKAL aufgelösten Absender + Vorschau an die schon
     * gepostete generische Weck-Benachrichtigung des Typs nach (ersetzt „Neue
     * Nachricht" durch Absender + Vorschau). Steht NIE im Push. No-Op, wenn für
     * den Typ gerade keine Meldung steht.
     */
    @Command
    fun enrichWakeup(invoke: Invoke) {
        val args = invoke.parseArgs(EnrichWakeupArgs::class.java)
        val kind = args.kind
        // 955: NICHT bei sichtbarer App. Anreichern postet eine System-Meldung
        // (nm.notify) — bei offener App wäre das die zweite Ansage derselben
        // Nachricht neben dem Hinweis in der App. Aras: "Es reicht wenn es auf
        // App der Toast kommt". Derselbe Blick wie im FCM-Dienst, der aus dem
        // gleichen Grund gar nichts postet, solange die App vorne ist.
        if (!kind.isNullOrBlank() && !isAppVisible.get()) {
            try {
                WakeupNotifier.enrich(activity.applicationContext, kind, args.title, args.body, args.target)
            } catch (t: Throwable) {
                Log.w(TAG, "enrichWakeup failed", t)
            }
        }
        invoke.resolve()
    }

    /**
     * 3495c: Nimmt die grobe Weck-Meldung des Typs zurück — die WebView hat den
     * Inhalt gesehen und es gibt nichts zu melden (stummer Chat, Ruhezeit,
     * Schalter aus). No-Op, wenn sie schon angereichert ist.
     */
    @Command
    fun withdrawWakeup(invoke: Invoke) {
        val args = invoke.parseArgs(WithdrawWakeupArgs::class.java)
        try {
            WakeupNotifier.withdraw(activity.applicationContext, args.kind)
        } catch (t: Throwable) {
            Log.w(TAG, "withdrawWakeup failed", t)
        }
        invoke.resolve()
    }

    /**
     * 3495bs: Eine inhaltsfreie Zeile der Seite (Push-Sonde) ins Geräte-Log,
     * Tag `AregoPage` — für Geräte-Prüfungen per adb.
     */
    @Command
    fun logLine(invoke: Invoke) {
        val args = invoke.parseArgs(LogLineArgs::class.java)
        args.line?.takeIf { it.isNotBlank() }?.let { Log.i("AregoPage", it.take(300)) }
        invoke.resolve()
    }

    /**
     * 7285: plays the wake window on the app in front, for the scenario
     * `connection.wake-window`: the WebView is told it is hidden, [WakeWindowProbeArgs.hiddenMs]
     * later (long enough to be frozen) the window opens as for a wake-up and a
     * message wake-up goes in, then everything is as before. The page finds the
     * times in `window.__aregoWakeProbe`. Answers at once — the page cannot wait
     * for an answer while it is frozen.
     */
    @Command
    fun wakeWindowProbe(invoke: Invoke) {
        val hiddenMs = invoke.parseArgs(WakeWindowProbeArgs::class.java).hiddenMs.coerceIn(1_000L, 120_000L)
        invoke.resolve()
        mainHandler.post {
            val wv = callWebView ?: return@post
            showWebViewAs(wv, View.GONE)
            mainHandler.postDelayed(Runnable {
                val openAt = System.currentTimeMillis()
                openWakeWindow(wv, probe = true)
                injectWakeIntoPage("{\"_t\":\"wakeup\",\"kind\":\"message\"}")
                mainHandler.postDelayed(Runnable {
                    val opened = wakeWindowOpen
                    val endAt = System.currentTimeMillis()
                    closeWakeWindow(wv, shown = false)
                    mainHandler.postDelayed(Runnable {
                        showWebViewAs(wv, View.VISIBLE)
                        tellPage(wv, "shown")
                        try {
                            wv.evaluateJavascript("window.__aregoWakeProbe={openAt:$openAt,endAt:$endAt,opened:$opened}", null)
                        } catch (_: Throwable) {}
                    }, WAKE_PROBE_AFTER_MS)
                }, WAKE_PROBE_OPEN_MS)
            }, hiddenMs)
        }
    }

    /**
     * 3495j: Auf einem anderen eigenen Gerät gelesen — die Nachrichten-Meldung
     * dieses Chats (`target`) geht; ohne Ziel alle, es ist nichts mehr ungelesen.
     */
    @Command
    fun clearReadWakeup(invoke: Invoke) {
        val args = invoke.parseArgs(ClearReadWakeupArgs::class.java)
        try {
            WakeupNotifier.clearRead(activity.applicationContext, args.target?.takeIf { it.isNotBlank() })
        } catch (t: Throwable) {
            Log.w(TAG, "clearReadWakeup failed", t)
        }
        invoke.resolve()
    }

    /**
     * 440am: Der Anruf-Screen der WebView ist sichtbar — die native "Verbindung
     * wird aufgebaut"-Abdeckung entfernen (Ton/Bild ueber dem Sperrbildschirm
     * sichtbar). No-Op auf entsperrtem Geraet (callOverLockscreen == false).
     */
    @Command
    fun notifyCallScreenVisible(invoke: Invoke) {
        // 558: Anruf-Screen ist sichtbar -> Anruf-Vordergrunddienst sicherstellen. Deckt den
        // AUSGEHENDEN/Vordergrund-Anruf ab (beim eingehenden lief er schon ueber acceptCall)
        // und haelt das Mikrofon, falls der Bildschirm waehrend des Gespraechs sperrt.
        // 669: Die WebView gibt den Anruf-Typ mit. Bei VIDEO muss der Dienst den
        // Kamera-Typ deklarieren — der native acceptCall-Pfad (Benachrichtigung/
        // Sperrbildschirm) tat das schon, aber beim Annehmen/Starten IN der offenen
        // App lief der Dienst nur mit Mikrofon-Typ: Android entzog der App beim
        // Minimieren die Kamera und der Video-Anruf brach ab. ensureStarted wertet
        // einen mic-only laufenden Dienst auf Kamera-Typ auf, stuft aber nie herab.
        val video = try {
            invoke.parseArgs(CallScreenVisibleArgs::class.java).video == true
        } catch (_: Throwable) {
            false
        }
        CallForegroundService.ensureStarted(activity.applicationContext, video)
        // 568: native Diagnose — Erfolgssignal: die WebView meldet ihren Anruf-Screen
        // sichtbar, die „Verbindung wird aufgebaut"-Abdeckung weicht. Fehlt diese Zeile am
        // Sperrbildschirm, hat die WebView den Anruf zwar bekommen, aber nie aufgebaut/
        // gerendert (WebRTC hing) — der Kern von „kann nicht annehmen".
        CallDiagStore.log(activity.applicationContext, "webview:call-screen-visible", "lock=$callOverLockscreen")
        activity.runOnUiThread { if (callOverLockscreen) removeLockCallOverlayView() }
        invoke.resolve()
    }

    /**
     * 440am: Anruf beendet — lief er ueber dem Sperrbildschirm, wieder sperren
     * (Rest-Abdeckung weg, Flag zurueck, App in den Hintergrund). No-Op sonst.
     */
    @Command
    fun notifyCallEnded(invoke: Invoke) {
        // 558: Anruf vorbei -> Vordergrunddienst stoppen (Mikrofon/Kamera + Prioritaet
        // freigeben). MUSS hier stehen, weil relockAfterCall fuer Nicht-Sperrbildschirm-
        // Anrufe frueh zurueckkehrt und den Stop sonst nie erreichte.
        CallForegroundService.stop(activity.applicationContext)
        // 568: native Diagnose — die WebView meldet den Anruf beendet (Auflegen/Fehler).
        CallDiagStore.log(activity.applicationContext, "webview:call-ended", "lock=$callOverLockscreen")
        activity.runOnUiThread { relockAfterCall() }
        invoke.resolve()
    }

    /**
     * 509a: Raeumt die native System-Anruf-Benachrichtigung weg, wenn die App im
     * Vordergrund (entsperrt) ist — dann zeigt die WebView ihr eigenes In-App-
     * Klingel-Banner und ist der ALLEINIGE sichtbare Kanal (Aras' Vorgabe: „App
     * offen → nur in der App"). Behebt zwei Faelle: (a) ein Sichtbarkeits-Haenger
     * liess die FCM-Seite die Benachrichtigung trotz offener App posten — Banner UND
     * System-Benachrichtigung klingelten doppelt; (b) das Gerät klingelte im
     * Hintergrund, der Nutzer holt die App nach vorn und nimmt im Banner an — ohne
     * dieses Wegraeumen klingelte die alte Benachrichtigung weiter („ich ging dran,
     * es klingelte weiter"). UEBER DEM SPERRBILDSCHIRM (508) NICHT wegraeumen — dort
     * ist das native Anruf-Deckblatt der einzige sichtbare Kanal. Der Vordergrund-
     * Check liegt auf der Web-Seite (document.visibilityState); hier nur der
     * Sperrbildschirm-Schutz.
     *
     * 538q: Wird optional der Anruf-Raum (room) mitgegeben, beansprucht der sichtbare
     * Client diesen Raum kurzzeitig — ein knapp DANACH eintreffender call-Push wird
     * dann gar nicht erst als native Benachrichtigung gepostet (schliesst die Race-
     * Luecke „Banner zuerst, Push danach", bei der das blosse Wegraeumen ins Leere
     * lief und die Benachrichtigung doppelt erschien). Ohne room nur wegraeumen.
     */
    @Command
    fun cancelIncomingCallNotification(invoke: Invoke) {
        if (!callOverLockscreen && !isDeviceLocked()) {
            val room = try {
                invoke.parseArgs(CallRoomArgs::class.java).room
            } catch (_: Throwable) {
                null
            }
            IncomingCallNotifier.claimByVisibleClient(activity.applicationContext, room)
        }
        invoke.resolve()
    }

    /**
     * 509f: Lokal aufgelösten Anrufer-Namen an die bereits gepostete „Verpasster
     * Anruf"-Benachrichtigung nachreichen (Gegenstück zu setIncomingCallerName, aber
     * für den verpassten Anruf). Steht NIE im Push. No-Op, wenn gerade keine Verpasst-
     * Benachrichtigung gezeigt wird (App war sichtbar → der FCM-Dienst hat nichts
     * gepostet, dann reicht die In-App-Verlaufsliste).
     */
    @Command
    fun notifyMissedCallCaller(invoke: Invoke) {
        val name = invoke.parseArgs(CallerNameArgs::class.java).name
        if (!name.isNullOrBlank()) {
            try {
                MissedCallNotifier.updateCaller(activity.applicationContext, name)
            } catch (t: Throwable) {
                Log.w(TAG, "notifyMissedCallCaller failed", t)
            }
        }
        invoke.resolve()
    }

    /**
     * Das Frontend ruft diesen Befehl, sobald es nach dem Mount seine
     * window-Hoerer (use-p2p-handlers/App.tsx) registriert hat. Ab jetzt gepufferte
     * Kaltstart-Anruf-Events (callIncoming/callAccepted/callRejected) ins JS spuelen
     * und kuenftige Events live durchreichen.
     */
    @Command
    fun drainPendingCallEvents(invoke: Invoke) {
        val now = SystemClock.elapsedRealtime()
        val toFlush: List<PendingCallEvent>
        synchronized(callEventLock) {
            callJsReady = true
            pruneStaleCallEvents(now)
            // NICHT leeren: ein evtl. erneuter WebView-Reload kurz darauf soll dieselben
            // noch frischen Events nochmals bekommen. Die TTL-Bereinigung hält den Puffer
            // klein; doppelte Zustellung ist auf der JS-Seite idempotent (550aa).
            toFlush = ArrayList(pendingCallEvents)
        }
        // 558m: Gelegenheit nutzen — bei jedem Frontend-„bereit" den persistenten
        // nativen Anruf-Mitschnitt (überlebt tote WebView/TTL) an die WebView reichen.
        // Sie sortiert ihn nach Zeitstempel in die teilbare Diagnose ein. Das Frontend
        // ruft drainPendingCallEvents beim Mount UND bei jedem Wieder-Sichtbarwerden
        // (flushNativeColdStartCalls), also kommt der Mitschnitt nach jedem Aufwachen mit.
        val nativeDiag = CallDiagStore.readJson(activity.applicationContext)
        // 956: Weckrufe nachreichen, die die Web-Schicht nie erreicht haben (App
        // war beendet oder die Hintergrund-WebView verworfen — der Normalfall am
        // gesperrten Handy). Sie gehen denselben Weg wie ein frisch eingetroffener
        // Weckruf; die Web-Seite zieht daraufhin die Leitung zum Absender hoch und
        // weckt ihn zurück, damit er die wartende Nachricht endlich losschickt.
        val pendingWakes = runCatching {
            org.json.JSONArray(PendingWakeStore.readJson(activity.applicationContext))
        }.getOrElse { org.json.JSONArray() }
        activity.runOnUiThread {
            toFlush.forEach { trigger(it.event, it.data) }
            trigger("callNativeDiag", JSObject().put("entries", nativeDiag))
            for (i in 0 until pendingWakes.length()) {
                val entry = pendingWakes.optJSONObject(i) ?: continue
                // `replayed` unterscheidet den Nachhol-Lauf im Diagnose-Bild vom
                // Live-Weckruf — sonst sähe beides gleich aus und man könnte nicht
                // erkennen, ob der Weckruf durchkam oder aufgehoben werden musste.
                runCatching { JSObject(entry.put("replayed", true).toString()) }
                    .onSuccess { trigger("pushWakeup", it) }
            }
        }
        if (pendingWakes.length() > 0) {
            CallDiagStore.log(
                activity.applicationContext,
                "push:wake-replay",
                "n=${pendingWakes.length()}",
            )
        }
        // „Frontend ist bereit" gilt auch fürs Benachrichtigungs-Ziel: Hat der
        // Nutzer die App über den Tap auf eine Meldung gestartet, wartet es hier
        // und wird jetzt nachgereicht (einmalig — siehe pendingNotificationTarget).
        flushPendingNotificationTarget()
        invoke.resolve()
    }

    /**
     * 504o/4470: Anruf-Ton-Routing ueber den nativen AudioManager. Bei active=true
     * Telefonat-Modus + Route (Bluetooth, Kabel, Hoerer, Lautsprecher — `route`,
     * ohne Wahl die beste vorhandene); bei active=false zurueck auf Normal-Modus
     * + Route frei. Antwortet mit den vorhandenen Routen und der aktiven.
     * Die WebRTC-WebView spielt nicht von allein deterministisch auf einer Route —
     * darum nativ (CallAudioRouter). Aufruf aus CallOverlay/SpaceCallOverlay.
     */
    @Command
    fun setCallAudioMode(invoke: Invoke) {
        val args = invoke.parseArgs(CallAudioModeArgs::class.java)
        // 4470: every route change during the call (a headset comes or goes)
        // reaches the call view as `callAudioRoutes`.
        CallAudioRouter.onChange = { state -> activity.runOnUiThread { trigger("callAudioRoutes", state) } }
        val route = args.route ?: if (args.speaker == true) CallAudioRouter.SPEAKER else null
        val state = CallAudioRouter.setMode(
            activity.applicationContext,
            args.active ?: false,
            route,
        )
        invoke.resolve(state)
    }

    /**
     * Tap auf eine Weck-Meldung: Das Ziel aus dem Intent-Extra holen und in die
     * WebView reichen. Läuft sie schon, sofort; sonst puffern, bis sie sich
     * bereit meldet (Kaltstart). Das Extra wird entfernt, damit ein erneutes
     * onResume denselben Sprung nicht wiederholt — genau wie der Anruf-Pfad
     * seine Action auf null setzt.
     */
    private fun consumeNotificationTargetIntent(intent: Intent?) {
        if (intent == null) return
        val target = intent.getStringExtra(WakeupNotifier.EXTRA_TARGET)
        // 2037b: the action is used up by this pass — exactly as the call path
        // sets its own to null. It stayed on `activity.intent` otherwise, and
        // every later `load()` (WebView rebuild) read it again: there was
        // nothing left to do (the extra is gone), but the trace wrote a second
        // line for the same tap. It does not go before `consumeCallIntent` —
        // that runs one line earlier and has already logged.
        if (intent.action == WakeupNotifier.ACTION_NOTIFICATION_TAP) intent.action = null
        if (target == null) return
        intent.removeExtra(WakeupNotifier.EXTRA_TARGET)
        if (target.isBlank()) return
        // 3522cj: it came with the intent — the tap activity's stored copy is not needed.
        TappedTargetStore.clear(activity.applicationContext)
        // 3522cd: the tap's way in the device log — whether a target came with it at all.
        Log.i("AregoWakeupNotifier", "tap target=${WakeupNotifier.screenOf(target) ?: "?"} tagged=${target.contains("\"ct\"")} live=$callJsReady")
        val deliverLive: Boolean
        val tid: Long
        synchronized(callEventLock) {
            tid = ++notificationTargetSeq
            // IMMER puffern (zeitgestempelt), NICHT nur wenn JS gerade unbereit
            // scheint — siehe pendingNotificationTarget: `callJsReady` kann hier
            // lügen, und dann wäre das Ziel weg.
            pendingNotificationTarget = target
            pendingNotificationTargetAt = SystemClock.elapsedRealtime()
            deliverLive = callJsReady
        }
        // Zusätzlich live feuern, falls die WebView wirklich lebt — dann springt
        // die App sofort, ohne auf den nächsten Drain zu warten.
        if (deliverLive) emitNotificationTarget(target, tid, replayed = false)
    }

    /**
     * Hand the buffered target (if still fresh) to the WebView. Does NOT clear
     * the buffer itself: a WebView that loads again should see the same target.
     * It is cleared once the WebView confirms receipt ([ackNotificationTarget])
     * — the TTL is only the last net now, for the case that no frontend reports
     * in at all.
     */
    private fun flushPendingNotificationTarget() {
        val target: String?
        val tid: Long
        // 3522cj: a tap whose intent never reached this plugin (an activity
        // re-created in a task from the recent apps) left its target with the
        // tap activity — taken here, once, when the page reports ready.
        val stored = TappedTargetStore.take(activity.applicationContext)
        synchronized(callEventLock) {
            if (pendingNotificationTarget != null &&
                SystemClock.elapsedRealtime() - pendingNotificationTargetAt > notificationTargetTtlMs
            ) {
                pendingNotificationTarget = null
            }
            if (stored != null) {
                notificationTargetSeq++
                pendingNotificationTarget = stored
                pendingNotificationTargetAt = SystemClock.elapsedRealtime()
                Log.i("AregoWakeupNotifier", "tap target taken from the tap activity: ${WakeupNotifier.screenOf(stored) ?: "?"}")
            }
            target = pendingNotificationTarget
            tid = notificationTargetSeq
        }
        if (target != null) {
            Log.i("AregoWakeupNotifier", "tap target handed to the page (buffered) tid=$tid")
            emitNotificationTarget(target, tid, replayed = true)
        }
    }

    /**
     * 2037a: the WebView has the target — clear the buffer.
     *
     * Without this acknowledgement the target went out again on EVERY "frontend
     * is ready" until the TTL expired; with a flapping line that meant dozens of
     * deliveries of the same tap (Support #129: 38 for two taps). The web side's
     * de-dup caught them, but the work ran anyway, and every replayed line drove
     * the next render.
     *
     * Only clear when the number is still the current one: a NEWER tap that
     * arrived in the meantime must not be torn away by the acknowledgement of
     * the old one.
     */
    @Command
    fun ackNotificationTarget(invoke: Invoke) {
        val tid = invoke.parseArgs(AckNotificationTargetArgs::class.java).tid
        if (tid != null) {
            synchronized(callEventLock) {
                if (tid == notificationTargetSeq) pendingNotificationTarget = null
            }
        }
        invoke.resolve()
    }

    /**
     * 3529: the device back on the start page. The page keeps the back press
     * (`onBackButtonPress`, device-back.ts) and asks for this only when it has
     * no level left to go back to — the app goes to the background as
     * Android's own back leaves a root activity, nothing is closed.
     */
    @Command
    fun leaveApp(invoke: Invoke) {
        activity.runOnUiThread { activity.moveTaskToBack(true) }
        invoke.resolve()
    }

    /**
     * 4193u: „Jetzt neu starten" in the row „Neue Version bereit" (card 0.1.79).
     * The content bundle the downloader staged serves only in a NEW process —
     * the running one stays pinned to the version it started with, and a page
     * reload changes nothing. So: start the launch activity as a fresh task and
     * end this process; Android starts the activity in a new process. Only on
     * the person's tap, never by itself (Support #91).
     */
    @Command
    fun restartApp(invoke: Invoke) {
        val launch = activity.packageManager.getLaunchIntentForPackage(activity.packageName)
        val component = launch?.component
        if (component == null) {
            invoke.reject("no launch activity")
            return
        }
        invoke.resolve()
        activity.runOnUiThread {
            try {
                activity.startActivity(Intent.makeRestartActivityTask(component))
            } catch (t: Throwable) {
                Log.w(TAG, "restartApp: start failed", t)
                return@runOnUiThread
            }
            Runtime.getRuntime().exit(0)
        }
    }

    /**
     * @param replayed false = this delivery belongs to the tap itself, true = it
     *   comes out of the buffer because a frontend reported ready again. The
     *   probe writes it down; without the distinction both looked the same in
     *   the dump (2037c).
     */
    private fun emitNotificationTarget(target: String, tid: Long, replayed: Boolean) {
        activity.runOnUiThread {
            trigger(
                "notificationClicked",
                JSObject().put("target", target).put("tid", tid).put("replayed", replayed),
            )
        }
    }

    /**
     * Native -> JS Anruf-Event. Ist JS bereit (drainPendingCallEvents lief),
     * direkt feuern; sonst puffern (Kaltstart, JS noch nicht gemountet).
     */
    private fun emitCall(event: String, data: JSObject) {
        val now = SystemClock.elapsedRealtime()
        val deliverLive: Boolean
        synchronized(callEventLock) {
            pruneStaleCallEvents(now)
            // 550aa — eindeutige cid vergeben (einmal, bleibt über Re-Zustellungen
            // gleich, da dasselbe JSObject gepuffert wird) → JS dedupliziert darüber.
            data.put("cid", ++callEventSeq)
            // IMMER puffern (zeitgestempelt), damit ein frisch ladender/auftauender Mount
            // das Event per drainPendingCallEvents nachgereicht bekommt. Zusätzlich live
            // feuern, falls JS schon bereit ist (laufende, lebende WebView).
            pendingCallEvents.add(PendingCallEvent(event, data, now))
            deliverLive = callJsReady
        }
        if (deliverLive) activity.runOnUiThread { trigger(event, data) }
    }

    /**
     * Anruf-Intent der Benachrichtigung verarbeiten (Vorlage MainActivity.
     * consumeCallIntent, 440r/440am): Annehmen/Ablehnen/Full-Screen. Die Action
     * wird konsumiert (auf null gesetzt), damit ein erneutes onResume sie nicht
     * wiederholt.
     */
    private fun consumeCallIntent(intent: Intent?) {
        if (intent == null) return
        val action = intent.action ?: return
        val rawRoom = intent.getStringExtra(IncomingCallNotifier.EXTRA_CALL_ROOM)
        val rawType = intent.getStringExtra(IncomingCallNotifier.EXTRA_CALL_TYPE)
        val room = rawRoom ?: ""
        val callType = rawType ?: "audio"

        // 558m: native Diagnose — das Antippen der Anruf-Benachrichtigung ist
        // verarbeitet worden (überlebt eine tote WebView, anders als emitCall/TTL).
        //
        // 2037b: the line now says only what REALLY stood in the intent. It
        // used to carry `type=…` ALWAYS, and because "audio" was substituted
        // when the extra was missing, an ordinary launch from the app icon
        // (`android.intent.action.MAIN`, with no call data at all) read like a
        // call intent in the dump. Support #129 held nine such lines, and they
        // looked as if the app kept reopening into a long-finished call — it was
        // plainly the launch from the icon.
        val hasCallExtras = rawRoom != null || rawType != null
        CallDiagStore.log(
            activity.applicationContext,
            "intent:$action",
            if (hasCallExtras) {
                "room=${CallDiagStore.shortId(room)} type=$callType locked=${isDeviceLocked()}"
            } else {
                "ohne Anruf-Daten locked=${isDeviceLocked()}"
            },
        )

        when (action) {
            IncomingCallNotifier.ACTION_CALL_DECLINE -> {
                intent.action = null
                IncomingCallNotifier.cancel(activity.applicationContext)
                emitCall("callRejected", JSObject().put("room", room).put("callType", callType))
                activity.runOnUiThread {
                    if (lockCallOverlay != null) dismissLockCallOverlay()
                    moveToBackground()
                }
            }
            IncomingCallNotifier.ACTION_CALL_INCOMING, IncomingCallNotifier.ACTION_CALL_ACCEPT -> {
                intent.action = null
                // App immer auf den Anruf vorbereiten (Verbindung zum Room hochziehen,
                // damit das WebRTC-Offer ankommt) — bei gesperrtem Geraet bleibt die
                // WebView hinter dem nativen Deckblatt verborgen.
                emitCall("callIncoming", JSObject().put("room", room).put("callType", callType))
                val autoAccept = action == IncomingCallNotifier.ACTION_CALL_ACCEPT
                activity.runOnUiThread {
                    if (isDeviceLocked() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                        wakeOverLockscreen()
                        showLockCallOverlay(room, callType, autoAccept)
                    } else if (autoAccept) {
                        acceptCall(room, callType)
                        // 739 (Schritt X): Auch im NICHT-gesperrten Fall (App geschlossen,
                        // Handy offen) die WebView AKTIV auftauen und die Annahme direkt
                        // injizieren — GENAU wie der bestätigt funktionierende Sperrbild-
                        // schirm-Pfad (acceptFromLock). Vorher verließ sich dieser Zweig auf
                        // Androids implizites Resume der eingefrorenen Hintergrund-WebView +
                        // Puffer/Drain; deren JS lief zu spät an, das vorgemerkte Annehmen
                        // wurde nicht rechtzeitig angewandt → der Nutzer sah das In-App-
                        // Banner und musste ein ZWEITES Mal annehmen (Aras' Befund Schritt X).
                        wakeWebViewForCall(room, callType)
                    }
                }
            }
        }
    }

    private fun isDeviceLocked(): Boolean {
        val km = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        return km?.isKeyguardLocked == true
    }

    /** Activity ueber den Sperrbildschirm bringen und Bildschirm wecken (Anruf-Standard). */
    private fun wakeOverLockscreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            activity.setShowWhenLocked(true)
            activity.setTurnScreenOn(true)
        }
    }

    /** Benachrichtigung abbrechen und die Annahme an die WebView melden (WebRTC laeuft dort). */
    private fun acceptCall(room: String, callType: String) {
        // 558: Anruf-Vordergrunddienst SOFORT starten — VOR dem getUserMedia der WebView.
        // Ohne ihn gibt Android am gesperrten/geschlossenen Geraet das Mikrofon (bei Video
        // auch die Kamera) nicht frei und das WebRTC-Answer scheitert stumm ("passiert
        // nichts"). Er haelt zugleich die Prozess-Prioritaet, damit der P2P-Verbindungs-
        // aufbau auch bei gesperrtem Geraet durchlaeuft (kein Doze-Throttling).
        CallForegroundService.start(activity.applicationContext, callType == "video")
        CallDiagStore.log(activity.applicationContext, "fg-service:start", "video=${callType == "video"}")
        IncomingCallNotifier.cancel(activity.applicationContext)
        // 558m: callAccepted gefeuert — und ob es LIVE in eine bereite WebView ging
        // oder (WebView tot/lädt) nur gepuffert wurde. Genau diese Unterscheidung war
        // bisher unsichtbar und ist der Kern des Sperrbildschirm-Bugs.
        val live = synchronized(callEventLock) { callJsReady }
        CallDiagStore.log(
            activity.applicationContext,
            "emit:callAccepted",
            "room=${CallDiagStore.shortId(room)} ${if (live) "live (WebView bereit)" else "gepuffert (WebView nicht bereit)"}",
        )
        emitCall("callAccepted", JSObject().put("room", room).put("callType", callType))
    }

    private fun rootContainer(): ViewGroup? =
        activity.findViewById(android.R.id.content)

    /**
     * Rand-zu-Rand (Aufgabe 892): Ab Ziel-API-Level 35 zeichnet Android jede
     * Activity zwingend unter Status- und Navigationsleiste — ein Abschalten
     * gibt es nicht mehr. Die WebView-Oberflaeche faengt das ueber
     * `env(safe-area-inset-*)` ab (viewport-fit=cover in index.html); die
     * beiden NATIVEN Deckblaetter hier hingen dagegen an einer festen
     * Polsterung und waeren unter Systemleiste bzw. Gestenbalken gerutscht —
     * ausgerechnet beim Anruf ueber dem Sperrbildschirm, wo der unterste Knopf
     * („Mit Nachricht ablehnen") dann nicht mehr sicher treffbar waere.
     *
     * Setzt darum Grundpolsterung PLUS Systemleisten/Kamera-Aussparung, und das
     * auf zwei Wegen: einmal sofort (das Deckblatt wird nachtraeglich
     * eingehaengt — ein Listener allein feuerte womoeglich erst nach dem ersten
     * Zeichnen, das Deckblatt saesse einen Moment falsch) und dauerhaft per
     * Listener fuer spaetere Aenderungen (Drehung, ein-/ausgeblendete Leisten).
     * Die Insets werden NICHT verbraucht — Geschwister-Views (die WebView)
     * bekommen sie unveraendert weiter.
     */
    private fun applyBarInsets(view: View, basePadding: Int) {
        fun pad(insets: WindowInsetsCompat?) {
            val bars = insets?.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            view.setPadding(
                basePadding + (bars?.left ?: 0),
                basePadding + (bars?.top ?: 0),
                basePadding + (bars?.right ?: 0),
                basePadding + (bars?.bottom ?: 0),
            )
        }
        // Beim Bauen haengt die View noch nicht am Fenster, getRootWindowInsets
        // liefert dann null — darum die decorView als Quelle dahinter.
        try {
            pad(
                ViewCompat.getRootWindowInsets(view)
                    ?: ViewCompat.getRootWindowInsets(activity.window.decorView),
            )
        } catch (t: Throwable) {
            Log.w(TAG, "Insets initial nicht lesbar", t)
            view.setPadding(basePadding, basePadding, basePadding, basePadding)
        }
        ViewCompat.setOnApplyWindowInsetsListener(view) { _, insets ->
            pad(insets)
            insets
        }
        try { ViewCompat.requestApplyInsets(view) } catch (_: Throwable) {}
    }

    /** App in den Hintergrund schicken (Sperrbildschirm erscheint wieder). */
    private fun moveToBackground() {
        try { activity.moveTaskToBack(true) } catch (_: Throwable) {}
    }

    /**
     * 440r/440am: Natives Anruf-Deckblatt ueber dem Sperrbildschirm. Verdeckt die
     * WebView und bietet nur Annehmen/Ablehnen. Annehmen entsperrt NICHT — der
     * Anruf laeuft ueber dem Sperrbildschirm (acceptFromLock).
     */
    private fun showLockCallOverlay(room: String, callType: String, autoAccept: Boolean) {
        // 568: native Diagnose — das Anruf-Deckblatt über dem Sperrbildschirm wird
        // aufgebaut. Erscheint diese Zeile NICHT, blieb der Anruf hinter dem Keyguard
        // unsichtbar (Wake/ShowWhenLocked-Pfad nie erreicht); erscheint sie, war der
        // native Sperrbildschirm-Weg aktiv. auto=true → direkt aus der Benachrichtigung
        // „Annehmen", auto=false → der Nutzer muss am Deckblatt tippen.
        CallDiagStore.log(
            activity.applicationContext,
            "lock:overlay-shown",
            "room=${CallDiagStore.shortId(room)} type=$callType autoAccept=$autoAccept",
        )
        val container = rootContainer() ?: return
        if (lockCallOverlay == null) {
            val overlay = buildLockCallOverlay(room, callType)
            lockCallOverlay = overlay
            container.addView(overlay)
            // Sicherheitsnetz: legt der Anrufer auf und geht der Wegraeum-Push
            // verloren, verschwindet das Deckblatt nach 35s von selbst.
            val timeout = Runnable { declineFromLock(room, callType) }
            lockCallTimeout = timeout
            mainHandler.postDelayed(timeout, 35_000L)
        }
        if (autoAccept) acceptFromLock(room, callType)
    }

    private fun buildLockCallOverlay(room: String, callType: String): View {
        val layout = LinearLayout(activity).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            )
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            isClickable = true
            isFocusable = true
            setBackgroundColor(ContextCompat.getColor(activity, R.color.aregoland_blue))
        }
        applyBarInsets(layout, dp(24))
        val title = TextView(activity).apply {
            text = pendingCallerName ?: NotifTextsStore.text(activity, R.string.call_incoming_title)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f)
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(8))
        }
        lockCallTitle = title
        val hint = TextView(activity).apply {
            text = NotifTextsStore.text(activity, R.string.call_locked_hint)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(40))
        }
        // WCAG-AA: weisser Text auf gruen/rot ueber 4.5:1; Touch-Ziel >= 44dp.
        val accept = lockCallButton(
            NotifTextsStore.text(activity, R.string.call_accept), 0xFF15803D.toInt(),
        ) { acceptFromLock(room, callType) }
        val decline = lockCallButton(
            NotifTextsStore.text(activity, R.string.call_decline), 0xFFB91C1C.toInt(),
        ) { declineFromLock(room, callType) }
        val declineMsg = lockCallButton(
            NotifTextsStore.text(activity, R.string.call_decline_message), 0xFF374151.toInt(),
        ) { declineWithMessageFromLock(room, callType) }
        layout.addView(title)
        layout.addView(hint)
        layout.addView(accept)
        layout.addView(decline)
        layout.addView(declineMsg)
        return layout
    }

    private fun lockCallButton(label: String, bgColor: Int, onClick: () -> Unit): Button =
        Button(activity).apply {
            text = label
            contentDescription = label
            isAllCaps = false
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            minHeight = dp(56)
            minimumHeight = dp(56)
            minWidth = dp(220)
            minimumWidth = dp(220)
            background = GradientDrawable().apply {
                cornerRadius = dp(12).toFloat()
                setColor(bgColor)
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = dp(12) }
            setOnClickListener { onClick() }
        }

    /**
     * 440am: Annehmen vom Sperrbildschirm — OHNE Entsperr-Zwang. Die Knoepfe
     * weichen einer "Verbindung wird aufgebaut"-Abdeckung; das Geraet bleibt per
     * setShowWhenLocked(true) sichtbar, die WebView nimmt den Anruf an. Nach dem
     * Auflegen (notify_call_ended) wird wieder gesperrt.
     */
    private fun acceptFromLock(room: String, callType: String) {
        CallDiagStore.log(activity.applicationContext, "lock:accept", "room=${CallDiagStore.shortId(room)}")
        callOverLockscreen = true
        showConnectingCover()
        acceptCall(room, callType)
        // 739: Die WebView am Sperrbildschirm AKTIV aufwecken. Ohne das bliebe sie
        // hinter dem nativen Cover eingefroren, ihr JS liefe nie an → das Offer käme
        // nie an und der Anruf bräche nach 30 s ab (Aras' Kern-Befund „gesperrt:
        // Annehmen tut nichts"). acceptCall hat den Vordergrunddienst schon gestartet
        // (Mikrofon frei); jetzt die WebView resumen und den Reconnect direkt anstoßen.
        wakeWebViewForCall(room, callType)
    }

    /**
     * 739: Die (evtl. von Android eingefrorene Hintergrund-)WebView beim Annehmen aus
     * der Benachrichtigung aktiv auftauen und den Anruf-Reconnect direkt in ihr JS
     * injizieren — statt darauf zu warten, dass die JS-Seite von selbst
     * `visibilitychange→visible` bekommt (am Sperrbildschirm feuert das nie, weil die
     * Hülle nur natives Overlay zeichnet; bei geschlossener-aber-offener App feuert es
     * zu spät, weil Androids implizites Resume die eingefrorene WebView erst verzögert
     * antaut — Aras' Zwei-Tap-Befund, Schritt X). Gilt für BEIDE Annehmen-Pfade
     * (acceptFromLock am Sperrbildschirm + der direkte acceptCall bei offenem Gerät).
     *
     * (1) onResume()/resumeTimers() taut die evtl. von Android pausierte WebView auf,
     *     sodass ihr JS-Thread wieder läuft.
     * (2) Wir injizieren die window-Events, die die App sonst über die Tauri-Brücke
     *     bekäme (`aregolandnative:call-incoming` + `:call-accepted`) — DIREKT, ohne
     *     den `callJsReady`/trigger-Umweg. `call-incoming` löst in use-p2p-handlers
     *     `ensureFreshConnection(room, urgent)` aus → das Signaling reconnectet und
     *     das (vom Anrufer alle 2 s über den Relay wiederholte) Offer kommt an;
     *     `call-accepted` merkt in App.tsx die Annahme vor (`nativeAcceptedRoomsRef`),
     *     die der Auto-Apply beim Offer-Eintreffen einlöst. Beide Hörer sind
     *     idempotent (cid-/state-guarded), Doppel-Zustellung über die Brücke schadet
     *     nicht. Best-effort — Fehler werden geschluckt.
     */
    private fun wakeWebViewForCall(room: String, callType: String) {
        val wv = callWebView ?: return
        try { wv.onResume() } catch (_: Throwable) {}
        try { wv.resumeTimers() } catch (_: Throwable) {}
        // Room/Typ als JSON-sichere String-Literale einbetten (Room ist `id1:id2`).
        val roomJs = org.json.JSONObject.quote(room)
        val typeJs = org.json.JSONObject.quote(callType)
        val js = """
            (function(){
              try {
                var d = { room: $roomJs, callType: $typeJs };
                window.dispatchEvent(new CustomEvent('aregolandnative:call-incoming', { detail: d }));
                window.dispatchEvent(new CustomEvent('aregolandnative:call-accepted', { detail: d }));
              } catch (e) {}
            })();
        """.trimIndent()
        // Kurz verzögert, damit onResume/resumeTimers greifen, bevor das JS läuft.
        mainHandler.postDelayed(Runnable {
            try { wv.evaluateJavascript(js, null) } catch (_: Throwable) {}
            CallDiagStore.log(
                activity.applicationContext,
                "call:webview-wake",
                "room=${CallDiagStore.shortId(room)} locked=${isDeviceLocked()}",
            )
        }, 250L)
    }

    /**
     * Hintergrund-Empfang: die eingefrorene WebView für ein kurzes Fenster
     * auftauen, damit ein stiller Nachrichten-Weckruf ({_t:'wakeup'}) wirklich
     * zugestellt wird — der Absender ist GENAU JETZT online, das ist der
     * perfekte Empfangs-Moment. Gegenstück zu [wakeWebViewForCall], nur ohne
     * Anruf-Events: onResume/resumeTimers lassen das JS wieder laufen, das
     * pushWakeup-Plugin-Event (fcmReceiver) erreicht dann die Hörer in
     * use-p2p-handlers, die Signaling/P2P neu verbinden und nachreichen.
     *
     * Dosierung: ein partieller Wakelock hält die CPU bei dunklem Bildschirm
     * wach — MIT Timeout erworben, nie manuell freigegeben (kein Leck). Nach
     * dem Fenster frieren wir selbst wieder ein (onPause/pauseTimers), aber
     * NUR wenn (a) die App nicht sichtbar wurde, (b) kein Anruf-Vordergrund-
     * dienst läuft (pauseTimers wirkt prozessweit — ein laufender Anruf darf
     * nicht angehalten werden) und (c) kein späterer Weckruf das Fenster
     * verlängert hat ([thawUntilElapsed]). Mehr Budget nimmt sich die Hülle
     * nicht — der Server drosselt Weckrufe ohnehin (60 s je Ziel).
     */
    @Volatile private var webViewVersionLogged = false

    private fun thawWebViewForWakeup(): Boolean {
        val wv = callWebView ?: run {
            Log.i("AregoFcmService", "push:thaw skipped: no webview")
            // 5539: every wake without a window says why in the diagnosis.
            CallDiagStore.log(activity.applicationContext, "push:no-thaw", "grund=keine-webview")
            return false
        }
        if (isAppVisible.get()) return false // sichtbar = JS läuft schon (fcm:push zeigt appVisible=true)
        // 4892s: in logcat too — the device check reads it there (CallDiagStore is not in logcat).
        Log.i("AregoFcmService", "push:thaw windowMs=$WAKEUP_THAW_MS")
        thawUntilElapsed = SystemClock.elapsedRealtime() + WAKEUP_THAW_MS
        try {
            val pm = activity.getSystemService(Context.POWER_SERVICE) as PowerManager
            pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "aregoland:wakeup-thaw")
                .acquire(WAKEUP_THAW_MS)
        } catch (_: Throwable) {}
        try { wv.onResume() } catch (_: Throwable) {}
        try { wv.resumeTimers() } catch (_: Throwable) {}
        CallDiagStore.log(activity.applicationContext, "push:thaw", "windowMs=$WAKEUP_THAW_MS")
        probePageAlive(wv)
        openWakeWindow(wv)
        mainHandler.postDelayed(Runnable {
            if (SystemClock.elapsedRealtime() < thawUntilElapsed) return@Runnable // verlängert
            // `windowVisibility` is the system's own word, not ours: a split screen shows an app that is not resumed.
            closeWakeWindow(wv, shown = isAppVisible.get() || wv.windowVisibility == View.VISIBLE)
            if (isAppVisible.get() || CallForegroundService.isActive()) return@Runnable
            // 3378: a finishing activity takes its WebView along; the global pause
            // would outlive it and freeze the next activity's WebView before its
            // first picture.
            if (activity.isFinishing || activity.isDestroyed) return@Runnable
            try { wv.onPause() } catch (_: Throwable) {}
            try { wv.pauseTimers() } catch (_: Throwable) {}
            frozenByThaw = true
            CallDiagStore.log(activity.applicationContext, "push:thaw-end", "wieder eingefroren")
        }, WAKEUP_THAW_MS)
        return true
    }

    /**
     * 7285: a bridge until the app fetches in the background by itself (4480e
     * removes it). The WebView freezes a page one minute after it was hidden:
     * then nothing that waits for an answer goes on, foreground service or not,
     * and a message in the Nest came only on opening. For the wake window the
     * WebView is told it is shown, through the public view call the system
     * itself uses for it. The page goes on hearing „hidden" (`wake-window.ts`);
     * only when it has answered so (`held`) the window opens. An older page, or
     * a WebView that does not follow: no window, as before.
     */
    private fun openWakeWindow(wv: WebView, probe: Boolean = false) {
        try {
            wv.evaluateJavascript(wakeWindowJs("open")) { answer ->
                val over = !probe && (isAppVisible.get() || SystemClock.elapsedRealtime() >= thawUntilElapsed)
                val opens = answer == "\"held\"" && !over
                Log.i("AregoFcmService", "push:thaw window opens=$opens answer=$answer")
                if (opens) {
                    wakeWindowOpen = true
                    showWebViewAs(wv, View.VISIBLE)
                } else if (answer == "\"held\"") {
                    tellPage(wv, if (isAppVisible.get()) "shown" else "end")
                }
            }
        } catch (_: Throwable) {}
    }

    /** The real state is back: the person has the app in front ([shown]), or the WebView is hidden again. */
    private fun closeWakeWindow(wv: WebView, shown: Boolean) {
        if (!wakeWindowOpen) return
        wakeWindowOpen = false
        if (!shown) showWebViewAs(wv, View.GONE)
        tellPage(wv, if (shown) "shown" else "end")
        Log.i("AregoFcmService", "push:thaw window closed shown=$shown")
    }

    private fun showWebViewAs(wv: WebView, visibility: Int) {
        try { wv.dispatchWindowVisibilityChanged(visibility) } catch (_: Throwable) {}
    }

    private fun tellPage(wv: WebView, command: String) {
        try { wv.evaluateJavascript(wakeWindowJs(command), null) } catch (_: Throwable) {}
    }

    private fun wakeWindowJs(command: String) =
        "(function(){try{return window.__aregoWakeWindow('$command')}catch(e){return ''}})()"

    /**
     * 6145al: hand the wake to the page directly — the same window event the
     * bridge relays (`aregolandnative:push-wakeup`, detail = the push payload),
     * as [wakeWebViewForCall] does for calls. Measured on the Galaxy (run 24275):
     * the hidden page answers evaluateJavascript within milliseconds, but the
     * plugin `trigger` reached it only when the app was opened again, so the
     * fetch never ran in the background. The payload is the content-free
     * routing JSON of the push; re-serialised, it is a safe JS literal.
     */
    /**
     * 6145ax: the trace was empty on the Galaxy — the handler never ran. Did the
     * page reload while hidden and hang in its start (no listener yet, the wakes
     * wait in the early-events backlog until the app is opened)? So beside the
     * trace: page age, how it was loaded, whether the boot splash still stands,
     * and since when the wake handler listens (0/absent = not listening).
     */
    private val PAGE_STATE_JS = """
        (function(){try{
          var s=document.getElementById('boot-splash');
          var n=(performance.getEntriesByType&&performance.getEntriesByType('navigation')[0])||{};
          var at=window.__aregoWakeListenAt||0;
          return JSON.stringify({t:(window.__aregoWakeTrace||[]).splice(0,50),up:Math.round(performance.now()),
            nav:n.type||'?',splash:!!(s&&!s.classList.contains('boot-hide')),
            listenAgoMs:at?Date.now()-at:-1,vis:document.visibilityState,path:location.pathname});
        }catch(e){return 'err '+e}})()
    """.trimIndent()

    private fun injectWakeIntoPage(raw: String): Boolean {
        val wv = callWebView ?: return false
        val detail = runCatching { org.json.JSONObject(raw).toString() }.getOrNull() ?: return false
        val js = "(function(){try{window.dispatchEvent(new CustomEvent('aregolandnative:push-wakeup',{detail:$detail}));}catch(e){}})();"
        val ok = try { wv.evaluateJavascript(js, null); true } catch (_: Throwable) { false }
        // 6145at: read what of it ran in the page (wakeTrace ring), 8 s later.
        if (ok) mainHandler.postDelayed(Runnable {
            try {
                wv.evaluateJavascript(PAGE_STATE_JS) { v ->
                    Log.i("AregoFcmService", "push:thaw page-trace ${v.take(3000)}")
                }
            } catch (_: Throwable) {}
        }, 8_000L)
        return ok
    }

    /**
     * 6145af: does the page's JS answer during the thaw? The service holds the
     * process at foreground level (probe 125) and still no wake-delivery came —
     * this tells a frozen renderer (no answer) from a page that runs but does
     * not deliver (answer with its visibility). Logcat only, content-free.
     */
    private fun probePageAlive(wv: android.webkit.WebView) {
        val asked = SystemClock.elapsedRealtime()
        var answered = false
        if (!webViewVersionLogged) {
            webViewVersionLogged = true
            val pkg = try { android.webkit.WebView.getCurrentWebViewPackage() } catch (_: Throwable) { null }
            Log.i("AregoFcmService", "push:thaw webview=${pkg?.packageName ?: "?"} ${pkg?.versionName ?: "?"}")
        }
        try {
            wv.evaluateJavascript("document.visibilityState") { v ->
                answered = true
                Log.i("AregoFcmService", "push:thaw js-alive afterMs=${SystemClock.elapsedRealtime() - asked} vis=$v")
            }
        } catch (t: Throwable) {
            Log.i("AregoFcmService", "push:thaw js-probe failed ${t.javaClass.simpleName}")
            return
        }
        mainHandler.postDelayed(Runnable {
            if (!answered) Log.i("AregoFcmService", "push:thaw js-silent afterMs=${SystemClock.elapsedRealtime() - asked}")
        }, 5_000L)
    }

    /**
     * 3378: undo the freeze of [thawWebViewForWakeup] — on every return of the
     * activity (whatever thawed or froze in between) and before it goes. Always
     * resumeTimers, not only when [frozenByThaw] says so: the call is cheap, and
     * a frozen WebView in front of the person is the one state that must not be.
     */
    private fun unfreezeWebView(reason: String) {
        thawUntilElapsed = 0L
        val wv = callWebView ?: return
        closeWakeWindow(wv, shown = reason == "resumed")
        try { wv.onResume() } catch (_: Throwable) {}
        try { wv.resumeTimers() } catch (_: Throwable) {}
        if (frozenByThaw) {
            frozenByThaw = false
            CallDiagStore.log(activity.applicationContext, "push:thaw-undo", reason)
        }
    }

    /** Knopflose "Verbindung wird aufgebaut"-Abdeckung, bis die WebView ihren Anruf-Screen meldet. */
    private fun showConnectingCover() {
        val container = rootContainer() ?: return
        removeLockCallOverlayView()
        val cover = buildConnectingCover()
        lockCallOverlay = cover
        container.addView(cover)
        val timeout = Runnable {
            // 568: native Diagnose — die „Verbindung wird aufgebaut"-Abdeckung lief ab,
            // OHNE dass die WebView je „webview:call-screen-visible" meldete: der Anruf
            // wurde am Sperrbildschirm angenommen, kam aber nie zustande.
            // 666k: 90s statt 45s — der Anrufer wartet bei gemeldetem „Angenommen" bis
            // zu 120s; die alte 45s-Frist stoppte den Vordergrunddienst und schickte die
            // App in den Hintergrund, während der Aufbau noch lief (Abbruch mittendrin).
            CallDiagStore.log(activity.applicationContext, "lock:connect-timeout (90s)", null)
            relockAfterCall()
        }
        lockCallTimeout = timeout
        mainHandler.postDelayed(timeout, 90_000L)
    }

    private fun buildConnectingCover(): View {
        val layout = LinearLayout(activity).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            )
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            isClickable = true
            isFocusable = true
            setBackgroundColor(ContextCompat.getColor(activity, R.color.aregoland_blue))
        }
        applyBarInsets(layout, dp(24))
        val title = TextView(activity).apply {
            text = pendingCallerName ?: NotifTextsStore.text(activity, R.string.call_incoming_title)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f)
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(8))
        }
        val sub = TextView(activity).apply {
            text = NotifTextsStore.text(activity, R.string.call_connecting)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            gravity = Gravity.CENTER
        }
        layout.addView(title)
        layout.addView(sub)
        return layout
    }

    /** Ablehnen/verpasst vom Sperrbildschirm: Deckblatt weg, Auflegen-Signal, zurueck zum Sperrbildschirm. */
    private fun declineFromLock(room: String, callType: String) {
        dismissLockCallOverlay()
        IncomingCallNotifier.cancel(activity.applicationContext)
        emitCall("callRejected", JSObject().put("room", room).put("callType", callType))
        moveToBackground()
    }

    /** 448ab: Mit Nachricht ablehnen vom Sperrbildschirm — Marker rejectMessage=true. */
    private fun declineWithMessageFromLock(room: String, callType: String) {
        dismissLockCallOverlay()
        IncomingCallNotifier.cancel(activity.applicationContext)
        emitCall(
            "callRejected",
            JSObject().put("room", room).put("callType", callType).put("rejectMessage", true),
        )
        moveToBackground()
    }

    /** Nur die Deckblatt-/Abdeckungs-View entfernen (Timeout + Refs), ohne das Sperr-Flag zu aendern. */
    private fun removeLockCallOverlayView() {
        lockCallTimeout?.let { mainHandler.removeCallbacks(it) }
        lockCallTimeout = null
        lockCallOverlay?.let { rootContainer()?.removeView(it) }
        lockCallOverlay = null
        lockCallTitle = null
    }

    /** Deckblatt entfernen und das Ueber-Sperrbildschirm-Flag zuruecknehmen (Abbruch VOR der Annahme). */
    private fun dismissLockCallOverlay() {
        removeLockCallOverlayView()
        pendingCallerName = null
        callOverLockscreen = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            activity.setShowWhenLocked(false)
            activity.setTurnScreenOn(false)
        }
    }

    /**
     * 440am: Nach dem Auflegen eines ueber dem Sperrbildschirm angenommenen Anrufs
     * wieder sperren — Rest-Abdeckung weg, Flag zurueck, App in den Hintergrund.
     * No-Op, wenn der Anruf nicht ueber dem Sperrbildschirm lief.
     */
    private fun relockAfterCall() {
        if (!callOverLockscreen) return
        // 558: Lief der Anruf ueber dem Sperrbildschirm und endet (Auflegen ODER der
        // 45s-Verbindungs-Timeout), den Vordergrunddienst sicher stoppen.
        CallForegroundService.stop(activity.applicationContext)
        removeLockCallOverlayView()
        pendingCallerName = null
        callOverLockscreen = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            activity.setShowWhenLocked(false)
            activity.setTurnScreenOn(false)
        }
        moveToBackground()
    }

    private fun dp(v: Int): Int =
        (v * activity.resources.displayMetrics.density).toInt()

    /** Activity-Sichtbarkeit prozessweit pflegen (FCM-Dienst liest isAppVisible). */
    private fun registerVisibilityTracking() {
        if (lifecycleCallbacks != null) return
        val app = activity.application
        val self = activity
        val cb = object : Application.ActivityLifecycleCallbacks {
            override fun onActivityResumed(a: Activity) {
                if (a !== self) return
                isAppVisible.set(true)
                unfreezeWebView("resumed")
                // Foto-Sicherung bei Teil-Zugriff (900): ändert der Nutzer seine
                // Foto-Freigabe in den Android-Einstellungen, kommt darüber KEINE
                // MediaStore-Inhalts-Meldung — ohne diesen Blick bei der Rückkehr
                // bliebe die frisch freigegebene Auswahl ungesichert liegen.
                // Bewusst NUR beim Teil-Zugriff: bei vollem Zugriff meldet der
                // ContentObserver jede neue Aufnahme ohnehin, ein Scan bei jeder
                // Rückkehr wäre nur Arbeit im Haupt-Thread ohne Gewinn.
                if (photoBackupLazy.isInitialized() &&
                    photoBackup.isRunning() &&
                    photoBackup.accessModeName() == "partial"
                ) {
                    photoBackup.refreshAccess()
                }
            }
            override fun onActivityPaused(a: Activity) { if (a === self) isAppVisible.set(false) }
            override fun onActivityCreated(a: Activity, s: Bundle?) {}
            override fun onActivityStarted(a: Activity) {}
            override fun onActivityStopped(a: Activity) {}
            override fun onActivitySaveInstanceState(a: Activity, s: Bundle) {}
            override fun onActivityDestroyed(a: Activity) {
                if (a === self) {
                    // 3536m: who ended the activity — finish, a config change, or the system.
                    CallDiagStore.log(
                        a.applicationContext,
                        "activity:destroy",
                        "finishing=${a.isFinishing} config=${a.isChangingConfigurations}",
                    )
                    isAppVisible.set(false)
                    unfreezeWebView("destroyed")
                    lifecycleCallbacks?.let { app.unregisterActivityLifecycleCallbacks(it) }
                    lifecycleCallbacks = null
                }
            }
        }
        lifecycleCallbacks = cb
        app.registerActivityLifecycleCallbacks(cb)
        // 739ac: Den AKTUELLEN Zustand übernehmen. Läuft load() (WebView-Setup)
        // erst NACH dem ersten onResume, hat der Callback dieses Resume verpasst —
        // isAppVisible bliebe fälschlich false, bis die App einmal pausiert und
        // zurückkehrt. Genau dann zeigte der FCM-Dienst die native Anruf-
        // Benachrichtigung TROTZ sichtbarer App (Aras: „Google-Toast sogar bei
        // geöffneter App"). Lifecycle-Zustand primär, Fenster-Fokus als Zusatz.
        val resumedNow = try {
            (activity as? androidx.lifecycle.LifecycleOwner)
                ?.lifecycle?.currentState
                ?.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED) == true
        } catch (_: Throwable) {
            false
        }
        if (resumedNow || activity.hasWindowFocus()) isAppVisible.set(true)
    }

    /**
     * 3536m: how the previous process of this app ended, as Android recorded it
     * (API 30+): ` ende=<reason>` — a closed set of words, no text of the app.
     * 3630h: plus ` stufe=<word>` (its importance then) and its memory in MB.
     * 4177: plus the crash cause from [CrashCause.exitDetail].
     * Empty below API 30 or when nothing is recorded.
     */
    private fun lastProcessExit(): String {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return ""
        return try {
            val am = activity.getSystemService(Context.ACTIVITY_SERVICE) as? android.app.ActivityManager ?: return ""
            val last = am.getHistoricalProcessExitReasons(activity.packageName, 0, 1).firstOrNull() ?: return ""
            val reason = when (last.reason) {
                android.app.ApplicationExitInfo.REASON_ANR -> "anr"
                android.app.ApplicationExitInfo.REASON_CRASH -> "absturz"
                android.app.ApplicationExitInfo.REASON_CRASH_NATIVE -> "absturz-nativ"
                android.app.ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "abhaengigkeit"
                android.app.ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "zu-viel-verbrauch"
                android.app.ApplicationExitInfo.REASON_EXIT_SELF -> "selbst"
                android.app.ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "startfehler"
                android.app.ApplicationExitInfo.REASON_LOW_MEMORY -> "speicher"
                android.app.ApplicationExitInfo.REASON_OTHER -> "anderes"
                android.app.ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "rechte"
                android.app.ApplicationExitInfo.REASON_SIGNALED -> "signal"
                android.app.ApplicationExitInfo.REASON_USER_REQUESTED -> "nutzer"
                android.app.ApplicationExitInfo.REASON_USER_STOPPED -> "gestoppt"
                else -> "unbekannt"
            }
            val ago = (System.currentTimeMillis() - last.timestamp) / 1000
            // 3630h: how much the process held and how far back it stood when it
            // ended. `ende=speicher` alone (#116, 22.10.) did not say whether the
            // app was big or a cached process Android evicts first anyway.
            val stufe = when {
                last.importance <= android.app.ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND -> "vorn"
                last.importance <= android.app.ActivityManager.RunningAppProcessInfo.IMPORTANCE_PERCEPTIBLE -> "sichtbar"
                last.importance <= android.app.ActivityManager.RunningAppProcessInfo.IMPORTANCE_SERVICE -> "dienst"
                last.importance < android.app.ActivityManager.RunningAppProcessInfo.IMPORTANCE_GONE -> "hintergrund"
                else -> "weg"
            }
            val mem = if (last.pss > 0 || last.rss > 0) " pss=${last.pss / 1024}MB rss=${last.rss / 1024}MB" else ""
            // 4177: for a crash, its cause in closed words (signal, library, class).
            " ende=$reason vor=${ago}s stufe=$stufe$mem${CrashCause.exitDetail(last)}"
        } catch (_: Throwable) {
            ""
        }
    }

    companion object {
        private const val TAG = "AregoNativePlugin"
        /** 3653d: the Keystore prefix and the page origin the switch's test world used (forgetTestWorld). */
        private const val TEST_WORLD_KEY_PREFIX = "testwelt-"
        private const val TEST_WORLD_ORIGIN = "https://dev.aregoland.eu"
        /** 3547: whether the notification dialog was ever shown (notificationPermissionState). */
        private const val NOTIF_ASK_PREFS = "aregoland_notif_ask"

        /** 3536m: has a WebView already loaded in this process? */
        @Volatile
        private var processStarted = false

        /** Permission-Alias für die Foto-Sicherung (Aufgabe 497ap). */
        const val MEDIA_PERMISSION_ALIAS = "media"

        /**
         * Zeitlimit für eine frische Standort-Messung (Deckblatt 1185). Kürzer
         * als der 15-s-Timeout im Web-Teil, damit der native Weg mit seinem
         * eigenen GRUND antwortet statt in den stummen Web-Timeout zu laufen —
         * ein „geht nicht" ohne Grund ist keine Antwort (P14).
         */
        const val LOCATION_TIMEOUT_MS = 12_000L
        const val GEOCODE_TIMEOUT_MS = 8_000L

        /**
         * Aufgabe 497s: Ist die Activity gerade sichtbar (resumed)? Der FCM-Dienst
         * ([AregolandFcmService]) liest das, um bei offener App KEINE native Anruf-/
         * Nachrichten-Benachrichtigung zu zeigen (dann greift das In-App-Banner).
         * Prozessweit, weil der Dienst ohne lebende WebView laufen kann. Der Wert
         * selbst liegt in [AppVisibility] (2711p: die Kotlin-Hülle teilt ihn).
         */
        val isAppVisible: AtomicBoolean = AppVisibility.visible

        /**
         * Hintergrund-Empfang: Länge des Auftau-Fensters nach einem stillen
         * Weckruf ([thawWebViewForWakeup]) — genug für Signaling-Reconnect +
         * P2P-Zustellung, kurz genug fürs Akku-Budget (Server drosselt Weckrufe
         * auf 60 s je Ziel, das Fenster überlappt also nie mehrfach).
         */
        const val WAKEUP_THAW_MS = 45_000L

        /** 7285: how long [wakeWindowProbe] keeps the window open, and the rest hidden after it. */
        private const val WAKE_PROBE_OPEN_MS = 8_000L
        private const val WAKE_PROBE_AFTER_MS = 1_000L
    }
}
