package eu.aregoland.plugin.nativebridge.passkey

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build

/**
 * What the vault's settings card „Passkeys" (597cw) asks the phone, shared by
 * both Android shells (the Tauri plugin and the Kotlin shell answer the same
 * four commands with these).
 */
object PasskeySettings {
    /** `Settings.ACTION_CREDENTIAL_PROVIDER` (Android 14). */
    private const val CREDENTIAL_PROVIDER = "android.settings.CREDENTIAL_PROVIDER"

    data class Status(val supported: Boolean, val enabled: Boolean, val screenLock: Boolean, val stored: Boolean)

    fun status(ctx: Context): Status {
        // Android takes other passkey providers from Android 14 on.
        if (Build.VERSION.SDK_INT < 34) return Status(false, false, PasskeyVault.isDeviceSecure(ctx), false)
        val cm = ctx.getSystemService(android.credentials.CredentialManager::class.java)
        val enabled = try {
            cm?.isEnabledCredentialProviderService(ComponentName(ctx, PasskeyProviderService::class.java)) == true
        } catch (_: Throwable) {
            false
        }
        return Status(cm != null, enabled, PasskeyVault.isDeviceSecure(ctx), PasskeyVault.hasCopy(ctx))
    }

    /** Opens Android's choice of passkey providers („Passwörter, Passkeys und Konten"). */
    fun openSettings(activity: Activity): Boolean {
        if (Build.VERSION.SDK_INT < 34) return false
        return try {
            activity.startActivity(Intent(CREDENTIAL_PROVIDER).setData(Uri.parse("package:${activity.packageName}")))
            true
        } catch (_: Throwable) {
            try {
                activity.startActivity(Intent(CREDENTIAL_PROVIDER))
                true
            } catch (_: Throwable) {
                false
            }
        }
    }

    /** Stores the app's list (or wipes all); `null` on success, else the error text the app reads. */
    fun save(ctx: Context, itemsJson: String, wipe: Boolean): String? = try {
        if (wipe) PasskeyVault.wipe(ctx) else PasskeyVault.save(ctx, itemsJson)
        null
    } catch (t: Throwable) {
        t.message ?: t.javaClass.simpleName
    }
}
