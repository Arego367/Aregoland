package eu.aregoland.plugin.nativebridge.autofill

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.autofill.AutofillManager

/**
 * What the vault's settings card („Automatisch ausfüllen", 597j) asks the
 * phone, shared by both Android shells (the Tauri plugin and the Kotlin shell
 * answer the same three commands with these).
 */
object AutofillSettings {
    data class Status(val supported: Boolean, val enabled: Boolean, val screenLock: Boolean, val stored: Boolean)

    fun status(ctx: Context): Status {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return Status(false, false, false, false)
        val am = ctx.getSystemService(AutofillManager::class.java)
        // `isAutofillSupported` exists from Android 9; before that, a phone with the service class supports it.
        val supported = am != null && (Build.VERSION.SDK_INT < Build.VERSION_CODES.P || am.isAutofillSupported)
        // True only when THIS app is the chosen autofill service.
        val enabled = supported && am?.hasEnabledAutofillServices() == true
        return Status(supported, enabled, AutofillVault.isDeviceSecure(ctx), AutofillVault.hasCopy(ctx))
    }

    /** Opens Android's „Autofill-Dienst" choice with Aregoland preselected. */
    fun openSettings(activity: Activity): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
        return try {
            activity.startActivity(
                Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE).setData(Uri.parse("package:${activity.packageName}")),
            )
            true
        } catch (_: Throwable) {
            false
        }
    }

    /** Stores the app's list; returns `null` on success, else the error text the app reads. */
    fun save(ctx: Context, itemsJson: String): String? = try {
        AutofillVault.save(ctx, itemsJson)
        null
    } catch (t: Throwable) {
        t.message ?: t.javaClass.simpleName
    }
}
