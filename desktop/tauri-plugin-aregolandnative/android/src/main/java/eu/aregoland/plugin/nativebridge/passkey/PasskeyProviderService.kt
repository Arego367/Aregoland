package eu.aregoland.plugin.nativebridge.passkey

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.CancellationSignal
import android.os.OutcomeReceiver
import androidx.annotation.RequiresApi
import androidx.credentials.exceptions.ClearCredentialException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.provider.BeginCreateCredentialRequest
import androidx.credentials.provider.BeginCreateCredentialResponse
import androidx.credentials.provider.BeginCreatePublicKeyCredentialRequest
import androidx.credentials.provider.BeginGetCredentialRequest
import androidx.credentials.provider.BeginGetCredentialResponse
import androidx.credentials.provider.BeginGetPublicKeyCredentialOption
import androidx.credentials.provider.CallingAppInfo
import androidx.credentials.provider.CreateEntry
import androidx.credentials.provider.CredentialEntry
import androidx.credentials.provider.CredentialProviderService
import androidx.credentials.provider.ProviderClearCredentialStateRequest
import androidx.credentials.provider.PublicKeyCredentialEntry
import eu.aregoland.plugin.nativebridge.NotifTextsStore
import eu.aregoland.plugin.nativebridge.R
import org.json.JSONObject

/**
 * Aregoland as Android's passkey provider (597cw, Android 14+, `13 Passwords
 * Module.md` 13.11): Android asks it when a page in the browser wants to make
 * or use a passkey — only once the person has chosen Aregoland under
 * „Passwörter, Passkeys und Konten".
 *
 * * **Sign in** (`onBeginGetCredentialRequest`): the passkeys of the copy
 *   ([PasskeyVault]) whose site may serve the page (the rpId rule of
 *   [PasskeyAuthenticator.rpIdAllowed]; if the page names passkeys, only
 *   those). Each becomes a row in Android's own sheet; picking one starts
 *   [PasskeyConfirmActivity], which asks for fingerprint, face or PIN and signs.
 * * **Make** (`onBeginCreateCredentialRequest`): one place „Tresor" to save
 *   into; the activity asks, makes the key and hands it to the vault.
 *
 * **Only browsers.** A web page's address comes from the browser, and only a
 * browser on Google's list of browsers allowed to name it (`res/raw/
 * passkey_browsers.json`, the release signatures of Google's public list) is
 * believed. Another app may only use a site's passkeys when the site vouches for
 * that app (its asset links) — checking that would mean asking the site, so
 * apps get nothing here and Android offers them its other providers.
 */
@RequiresApi(34)
class PasskeyProviderService : CredentialProviderService() {
    override fun onBeginGetCredentialRequest(
        request: BeginGetCredentialRequest,
        cancellationSignal: CancellationSignal,
        callback: OutcomeReceiver<BeginGetCredentialResponse, GetCredentialException>,
    ) {
        val entries = try {
            val host = PasskeyBrowsers.originHost(this, request.callingAppInfo)
            if (host == null) emptyList() else offers(this, host, request)
        } catch (_: Throwable) {
            emptyList()
        }
        callback.onResult(BeginGetCredentialResponse.Builder().setCredentialEntries(entries).build())
    }

    private fun offers(ctx: Context, host: String, request: BeginGetCredentialRequest): List<CredentialEntry> {
        val index = PasskeyVault.loadIndex(ctx)
        if (index.isEmpty()) return emptyList()
        val out = ArrayList<CredentialEntry>()
        for (option in request.beginGetCredentialOptions) {
            if (option !is BeginGetPublicKeyCredentialOption) continue
            val json = JSONObject(option.requestJson)
            val rpId = json.optString("rpId").ifEmpty { host }.lowercase()
            if (!PasskeyAuthenticator.rpIdAllowed(rpId, host)) continue
            val allow = json.optJSONArray("allowCredentials")
            val allowed = HashSet<String>()
            if (allow != null) for (i in 0 until allow.length()) allow.optJSONObject(i)?.optString("id")?.let { allowed.add(it) }
            for (item in index) {
                if (item.rpId != rpId) continue
                if (allowed.isNotEmpty() && item.id !in allowed) continue
                val intent = Intent(ctx, PasskeyConfirmActivity::class.java)
                    .putExtra(PasskeyConfirmActivity.EXTRA_MODE, PasskeyConfirmActivity.MODE_GET)
                    .putExtra(PasskeyConfirmActivity.EXTRA_ID, item.id)
                val pending = PendingIntent.getActivity(
                    ctx,
                    ("get" + item.id).hashCode(),
                    intent,
                    PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )
                out.add(
                    PublicKeyCredentialEntry.Builder(ctx, item.userName.ifEmpty { item.name.ifEmpty { rpId } }, pending, option)
                        .setDisplayName(item.name.ifEmpty { rpId })
                        .build(),
                )
            }
        }
        return out
    }

    override fun onBeginCreateCredentialRequest(
        request: BeginCreateCredentialRequest,
        cancellationSignal: CancellationSignal,
        callback: OutcomeReceiver<BeginCreateCredentialResponse, CreateCredentialException>,
    ) {
        val offer = request is BeginCreatePublicKeyCredentialRequest &&
            PasskeyVault.isDeviceSecure(this) &&
            try { PasskeyBrowsers.originHost(this, request.callingAppInfo) != null } catch (_: Throwable) { false }
        if (!offer) {
            callback.onResult(BeginCreateCredentialResponse())
            return
        }
        val intent = Intent(this, PasskeyConfirmActivity::class.java)
            .putExtra(PasskeyConfirmActivity.EXTRA_MODE, PasskeyConfirmActivity.MODE_CREATE)
        val pending = PendingIntent.getActivity(this, "create".hashCode(), intent, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val entry = CreateEntry.Builder(NotifTextsStore.text(this, R.string.passkey_account), pending)
            .setDescription(NotifTextsStore.text(this, R.string.passkey_create_description))
            .build()
        callback.onResult(BeginCreateCredentialResponse.Builder().addCreateEntry(entry).build())
    }

    override fun onClearCredentialStateRequest(
        request: ProviderClearCredentialStateRequest,
        cancellationSignal: CancellationSignal,
        callback: OutcomeReceiver<Void?, ClearCredentialException>,
    ) {
        // Nothing is kept per session — there is no state to clear.
        callback.onResult(null)
    }
}

/** Which caller is a browser whose page address may be believed (see [PasskeyProviderService]). */
object PasskeyBrowsers {
    @Volatile private var list: String? = null

    private fun allowlist(ctx: Context): String =
        list ?: ctx.resources.openRawResource(R.raw.passkey_browsers).bufferedReader().use { it.readText() }.also { list = it }

    /** The page's origin (`https://…`) when a listed browser asks, else null. */
    fun origin(ctx: Context, info: CallingAppInfo?): String? {
        if (info == null || !info.isOriginPopulated()) return null
        return try {
            info.getOrigin(allowlist(ctx))?.trimEnd('/')
        } catch (_: IllegalStateException) {
            null // names an origin, but is no listed browser
        }
    }

    fun originHost(ctx: Context, info: CallingAppInfo?): String? =
        origin(ctx, info)?.let { PasskeyAuthenticator.originHost(it) }
}
