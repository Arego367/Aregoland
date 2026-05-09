package eu.aregoland.app

import android.content.Context
import android.content.Intent
import android.util.Log
import android.webkit.JavascriptInterface
import androidx.localbroadcastmanager.content.LocalBroadcastManager
import com.google.firebase.messaging.FirebaseMessaging
import org.json.JSONObject

/**
 * Bruecke vom WebView in den nativen Shell.
 *
 * Wird in [MainActivity] als "AregoNative" am WebView gehaengt — alle Methoden
 * sind aus JavaScript via window.AregoNative.<methode>() aufrufbar.
 *
 * Nur Strings/primitive Typen ueber die Grenze, JSON wird beidseitig serialisiert.
 */
class NativeBridge(private val ctx: Context) {

    /** Steckbriefkennung — JS prueft window.AregoNative?.getShellInfo() um den nativen Shell zu erkennen. */
    @JavascriptInterface
    fun getShellInfo(): String {
        val info = JSONObject()
        info.put("platform", "android")
        info.put("applicationId", BuildConfig.APPLICATION_ID)
        info.put("versionName", BuildConfig.VERSION_NAME)
        info.put("versionCode", BuildConfig.VERSION_CODE)
        info.put("fcmAvailable", BuildConfig.FCM_AVAILABLE)
        return info.toString()
    }

    /**
     * Liefert den zuletzt bekannten FCM-Token. Stoesst zugleich einen
     * Refresh ueber FirebaseMessaging.token an — ein neues Token kommt
     * asynchron als 'aregolandnative:fcm-token-changed'-Event in die WebView
     * (ueber MainActivity-Broadcast-Listener).
     *
     * Gibt einen leeren String zurueck wenn FCM nicht konfiguriert ist
     * (kein google-services.json) oder noch kein Token verfuegbar.
     */
    @JavascriptInterface
    fun getFcmToken(): String {
        if (!BuildConfig.FCM_AVAILABLE) return ""
        try {
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                if (task.isSuccessful) {
                    val token = task.result
                    if (!token.isNullOrEmpty() && token != PushTokenStore.getToken(ctx)) {
                        PushTokenStore.setToken(ctx, token)
                        val intent = Intent(AregolandFirebaseMessagingService.ACTION_NEW_TOKEN)
                            .putExtra(AregolandFirebaseMessagingService.EXTRA_TOKEN, token)
                        LocalBroadcastManager.getInstance(ctx).sendBroadcast(intent)
                    }
                } else {
                    Log.w(TAG, "FirebaseMessaging.token failed", task.exception)
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "FirebaseMessaging.token threw", t)
        }
        return PushTokenStore.getToken(ctx) ?: ""
    }

    companion object {
        private const val TAG = "AregoNativeBridge"
        const val NAME = "AregoNative"
    }
}
