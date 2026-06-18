package eu.aregoland.plugin.nativebridge

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.util.Log
import android.webkit.WebView
import android.widget.Toast
import androidx.localbroadcastmanager.content.LocalBroadcastManager
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.firebase.messaging.FirebaseMessaging
import eu.aregoland.plugin.nativebridge.weather.WeatherWidgetProvider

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
class QuietHoursArgs {
    var windowsJson: String? = null
}

@InvokeArg
class NotifPrefsArgs {
    var prefsJson: String? = null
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

@InvokeArg
class EnablePhotoBackupArgs {
    var includeExisting: Boolean? = null
}

@InvokeArg
class ReadMediaArgs {
    var uri: String? = null
}

@InvokeArg
class WeatherWidgetLocationArgs {
    var locationJson: String? = null
}

@TauriPlugin(
    permissions = [
        // Foto-Sicherung (Aufgabe 497ap): Lese-Permissions für Bilder/Videos.
        // READ_MEDIA_IMAGES/VIDEO ab Android 13, READ_EXTERNAL_STORAGE darunter.
        // requestPermissionForAlias("media", …) fragt alle an; das System ignoriert
        // die jeweils SDK-fremde Permission stumm (maxSdkVersion im Manifest).
        Permission(
            strings = [
                Manifest.permission.READ_MEDIA_IMAGES,
                Manifest.permission.READ_MEDIA_VIDEO,
                Manifest.permission.READ_EXTERNAL_STORAGE,
            ],
            // Literal statt der companion-Konstante: eine Klassen-Annotation
            // kann companion-Member nicht als bloßen Namen auflösen. Wert muss
            // == MEDIA_PERMISSION_ALIAS bleiben (im Klassenrumpf unten genutzt).
            alias = "media",
        )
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
                    // Inhaltsloses Routing-Payload (z.B. {_t,room}) 1:1 ins JS reichen.
                    trigger("pushWakeup", runCatching { JSObject(raw) }.getOrElse { JSObject() })
                }
            }
        }
    }

    // Einmal pro Prozess berechnetes Root-Signal (Aufgabe 497r). Der Check liest
    // Dateipfade/Build-Tags und ruft `which su` — nicht jedes Mal neu ausführen.
    private val rooted: Boolean by lazy { RootDetector.isDeviceRooted() }

    // Foto-Sicherung (Aufgabe 497ap). Lazy: der ContentObserver wird erst beim
    // ersten Enable registriert. Der emit-Callback feuert das Tauri-Plugin-Event
    // `photoBackupBatch` auf dem UI-Thread (trigger erreicht so sicher die WebView).
    private val photoBackup: PhotoBackupObserver by lazy {
        PhotoBackupObserver(activity.applicationContext) { batch ->
            activity.runOnUiThread { trigger("photoBackupBatch", batch) }
        }
    }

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
        if (rooted) {
            Log.w(TAG, "Root erkannt — native Hülle wird beendet, Browser-Fallback")
            try {
                Toast.makeText(
                    activity.applicationContext,
                    "Aregoland läuft auf gerooteten Geräten nur im Browser.",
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
        LocalBroadcastManager.getInstance(activity.applicationContext).registerReceiver(
            fcmReceiver,
            IntentFilter().apply {
                addAction(AregolandFcmService.ACTION_NEW_TOKEN)
                addAction(AregolandFcmService.ACTION_WAKEUP)
            }
        )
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

        val ret = JSObject()
        ret.put("platform", "android")
        ret.put("applicationId", pkgName)
        ret.put("versionName", versionName)
        ret.put("versionCode", versionCode)
        ret.put("fcmAvailable", true)
        ret.put("hardwareKeystore", true)
        ret.put("rootDetected", rooted)
        ret.put("certPinning", true)
        ret.put("playIntegrityAvailable", false)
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

    /** Ruhezeit-Fenster (JSON-Array) in app-private SharedPreferences spiegeln. */
    @Command
    fun setQuietHours(invoke: Invoke) {
        val args = invoke.parseArgs(QuietHoursArgs::class.java)
        QuietHoursStore.save(activity.applicationContext, args.windowsJson)
        invoke.resolve()
    }

    /** Master-Schalter (JSON-Objekt) in app-private SharedPreferences spiegeln. */
    @Command
    fun setNotifPrefs(invoke: Invoke) {
        val args = invoke.parseArgs(NotifPrefsArgs::class.java)
        NotifPrefsStore.save(activity.applicationContext, args.prefsJson)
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
     * liefert { publicKeyJwk, securityLevel, attestation? }.
     */
    @Command
    fun generateHardwareKey(invoke: Invoke) {
        val args = invoke.parseArgs(GenerateHardwareKeyArgs::class.java)
        try {
            val result = HardwareKeyStore.generate(args.alias ?: "", args.attestationChallengeB64 ?: "")
            val ret = JSObject()
            ret.put("publicKeyJwk", result.publicKeyJwk)
            ret.put("securityLevel", result.securityLevel)
            if (result.attestation != null) ret.put("attestation", result.attestation)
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
            invoke.reject(t.message ?: t.javaClass.simpleName)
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

    /** Sind die Lese-Permissions erteilt? { value: Boolean }. */
    @Command
    fun hasMediaPermissions(invoke: Invoke) {
        invoke.resolve(JSObject().put("value", photoBackup.hasPermissions()))
    }

    /**
     * Stößt die Laufzeit-Permission-Anfrage an. Sind die Permissions schon da,
     * direkt das Ergebnis-Event feuern; sonst über den Tauri-Permission-Mechanismus
     * (requestPermissionForAlias) anfragen — das Resultat liefert [onMediaPermissionResult].
     * Fire-and-forget für das Frontend: der invoke wird (vom Callback) aufgelöst,
     * das eigentliche Ergebnis kommt als Event.
     */
    @Command
    fun requestMediaPermissions(invoke: Invoke) {
        if (photoBackup.hasPermissions()) {
            trigger("photoBackupPermissionResult", JSObject().put("granted", true))
            invoke.resolve()
            return
        }
        requestPermissionForAlias(MEDIA_PERMISSION_ALIAS, invoke, "onMediaPermissionResult")
    }

    /** Callback nach der Permission-Anfrage: Ergebnis als Event feuern + invoke lösen. */
    @PermissionCallback
    fun onMediaPermissionResult(invoke: Invoke) {
        val granted = photoBackup.hasPermissions()
        trigger("photoBackupPermissionResult", JSObject().put("granted", granted))
        invoke.resolve()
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

    companion object {
        private const val TAG = "AregoNativePlugin"

        /** Permission-Alias für die Foto-Sicherung (Aufgabe 497ap). */
        const val MEDIA_PERMISSION_ALIAS = "media"
    }
}
