package eu.aregoland.plugin.nativebridge

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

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

@TauriPlugin
class AregolandNativePlugin(private val activity: Activity) : Plugin(activity) {

    /**
     * Steckbrief der Hülle. applicationId/versionName/versionCode kommen aus dem
     * PackageManager der WIRKLICH installierten App (eu.aregoland.app) — NICHT
     * aus der BuildConfig dieses Plugin-Moduls (die trägt die Plugin-Version,
     * nicht die App-Version). versionCode ist numerisch (version-sync.ts).
     *
     * Es wird NUR gemeldet, was in dieser Runde wirklich implementiert ist:
     * fcmAvailable/hardwareKeystore/playIntegrityAvailable/certPinning/
     * rootDetected stehen auf false und werden in 497o/497p/497r echt geschaltet.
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
        ret.put("fcmAvailable", false)
        ret.put("hardwareKeystore", false)
        ret.put("rootDetected", false)
        ret.put("certPinning", false)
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

    companion object {
        private const val TAG = "AregoNativePlugin"
    }
}
