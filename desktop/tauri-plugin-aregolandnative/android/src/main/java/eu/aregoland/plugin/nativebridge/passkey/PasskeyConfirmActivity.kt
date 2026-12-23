package eu.aregoland.plugin.nativebridge.passkey

import android.app.Activity
import android.content.Intent
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Bundle
import android.os.CancellationSignal
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.GetCredentialResponse
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.CreateCredentialUnknownException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialUnknownException
import androidx.credentials.exceptions.domerrors.InvalidStateError
import androidx.credentials.exceptions.domerrors.NotSupportedError
import androidx.credentials.exceptions.publickeycredential.CreatePublicKeyCredentialDomException
import androidx.credentials.provider.PendingIntentHandler
import eu.aregoland.plugin.nativebridge.NotifTextsStore
import eu.aregoland.plugin.nativebridge.R
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

/**
 * What happens after the person picked Aregoland in Android's passkey sheet
 * (597cw): first fingerprint, face or device PIN — the system's own prompt,
 * no screen of our own (translucent theme) — then
 *
 * * **sign in** ([MODE_GET]): the passkey's key is opened (it needs exactly
 *   this confirmation) and signs; Android hands the answer to the page;
 * * **make** ([MODE_CREATE]): a new key pair, the attestation „none", the
 *   passkey joins the copy at once and waits for the app to take it into the
 *   vault ([PasskeyVault.addNew]).
 *
 * The page's address is checked once more here, against the request Android
 * hands over — not the one the row was made for. Cancelled or failed → the
 * page gets the refusal a browser gives, nothing is stored.
 */
@RequiresApi(34)
class PasskeyConfirmActivity : Activity() {
    companion object {
        const val EXTRA_MODE = "aregoland.passkey.mode"
        const val EXTRA_ID = "aregoland.passkey.id"
        const val MODE_GET = "get"
        const val MODE_CREATE = "create"
        private const val TAG = "AregolandPasskey"
    }

    private var cancel: CancellationSignal? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return
        try {
            if (intent.getStringExtra(EXTRA_MODE) == MODE_CREATE) startCreate() else startGet()
        } catch (t: Throwable) {
            Log.w(TAG, "passkey request refused", t)
            if (intent.getStringExtra(EXTRA_MODE) == MODE_CREATE) failCreate(CreateCredentialUnknownException())
            else failGet(GetCredentialUnknownException())
        }
    }

    override fun onDestroy() {
        cancel?.cancel()
        super.onDestroy()
    }

    // ── the prompt ────────────────────────────────────────────────────────

    private fun confirm(title: String, subtitle: String, onOk: () -> Unit, onNo: () -> Unit) {
        val signal = CancellationSignal().also { cancel = it }
        BiometricPrompt.Builder(this)
            .setTitle(title)
            .setSubtitle(subtitle)
            .setAllowedAuthenticators(
                BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL,
            )
            .build()
            .authenticate(signal, mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) = onOk()
                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) = onNo()
            })
    }

    // ── sign in ───────────────────────────────────────────────────────────

    private fun failGet(e: GetCredentialException) {
        val result = Intent()
        PendingIntentHandler.setGetCredentialException(result, e)
        setResult(RESULT_OK, result)
        finish()
    }

    private fun startGet() {
        val request = PendingIntentHandler.retrieveProviderGetCredentialRequest(intent) ?: return failGet(GetCredentialUnknownException())
        val origin = PasskeyBrowsers.origin(this, request.callingAppInfo) ?: return failGet(GetCredentialUnknownException())
        val host = PasskeyAuthenticator.originHost(origin) ?: return failGet(GetCredentialUnknownException())
        val option = request.credentialOptions.filterIsInstance<GetPublicKeyCredentialOption>().firstOrNull()
            ?: return failGet(GetCredentialUnknownException())
        val json = JSONObject(option.requestJson)
        val rpId = json.optString("rpId").ifEmpty { host }.lowercase()
        val id = intent.getStringExtra(EXTRA_ID).orEmpty()
        val item = PasskeyVault.loadIndex(this).firstOrNull { it.id == id && it.rpId == rpId }
        if (item == null || !PasskeyAuthenticator.rpIdAllowed(rpId, host)) return failGet(GetCredentialUnknownException())
        val challenge = json.getString("challenge")
        confirm(
            NotifTextsStore.text(this, R.string.passkey_get_title),
            getString(R.string.passkey_subtitle, rpId, item.userName.ifEmpty { item.name }),
            onOk = {
                try {
                    val key = PasskeyVault.openKey(this, item.id) ?: throw IllegalStateException("passkey not in the copy")
                    val clientData = PasskeyAuthenticator.clientDataJSON("webauthn.get", challenge, origin)
                    val hash = option.clientDataHash ?: PasskeyAuthenticator.sha256(clientData)
                    val (authData, signature) = PasskeyAuthenticator.assertion(rpId, key, hash, true)
                    val b = PasskeyAuthenticator::toB64url
                    val answer = JSONObject()
                        .put("id", item.id)
                        .put("rawId", item.id)
                        .put("type", "public-key")
                        .put("authenticatorAttachment", "platform")
                        .put(
                            "response",
                            JSONObject()
                                .put("clientDataJSON", b(clientData))
                                .put("authenticatorData", b(authData))
                                .put("signature", b(signature))
                                .put("userHandle", item.userHandle),
                        )
                        .put("clientExtensionResults", JSONObject())
                    val result = Intent()
                    PendingIntentHandler.setGetCredentialResponse(result, GetCredentialResponse(PublicKeyCredential(answer.toString())))
                    setResult(RESULT_OK, result)
                    finish()
                } catch (t: Throwable) {
                    Log.w(TAG, "signing failed", t)
                    failGet(GetCredentialUnknownException())
                }
            },
            onNo = { failGet(GetCredentialCancellationException()) },
        )
    }

    // ── make ──────────────────────────────────────────────────────────────

    private fun failCreate(e: CreateCredentialException) {
        val result = Intent()
        PendingIntentHandler.setCreateCredentialException(result, e)
        setResult(RESULT_OK, result)
        finish()
    }

    private fun startCreate() {
        val request = PendingIntentHandler.retrieveProviderCreateCredentialRequest(intent)
            ?: return failCreate(CreateCredentialUnknownException())
        val calling = request.callingRequest as? CreatePublicKeyCredentialRequest
            ?: return failCreate(CreateCredentialUnknownException())
        val origin = PasskeyBrowsers.origin(this, request.callingAppInfo) ?: return failCreate(CreateCredentialUnknownException())
        val host = PasskeyAuthenticator.originHost(origin) ?: return failCreate(CreateCredentialUnknownException())
        val json = JSONObject(calling.requestJson)
        val rp = json.optJSONObject("rp") ?: JSONObject()
        val rpId = rp.optString("id").ifEmpty { host }.lowercase()
        if (!PasskeyAuthenticator.rpIdAllowed(rpId, host)) return failCreate(CreateCredentialUnknownException())
        val user = json.getJSONObject("user")
        val userHandle = user.getString("id")
        PasskeyAuthenticator.fromB64url(userHandle) // a user handle that is no base64url is refused here
        val userName = user.optString("name").ifEmpty { user.optString("displayName") }
        val challenge = json.getString("challenge")
        val params = json.optJSONArray("pubKeyCredParams") ?: JSONArray()
        val es256 = params.length() == 0 || (0 until params.length()).any { params.optJSONObject(it)?.optInt("alg") == PasskeyAuthenticator.COSE_ES256 }
        if (!es256) return failCreate(CreatePublicKeyCredentialDomException(NotSupportedError()))
        val exclude = json.optJSONArray("excludeCredentials") ?: JSONArray()
        val excluded = (0 until exclude.length()).mapNotNull { exclude.optJSONObject(it)?.optString("id") }.toSet()
        if (PasskeyVault.loadIndex(this).any { it.rpId == rpId && it.id in excluded }) {
            return failCreate(CreatePublicKeyCredentialDomException(InvalidStateError()))
        }
        confirm(
            NotifTextsStore.text(this, R.string.passkey_create_title),
            getString(R.string.passkey_subtitle, rpId, userName),
            onOk = {
                try {
                    val key = PasskeyAuthenticator.newKey()
                    val credentialId = PasskeyAuthenticator.newCredentialId()
                    val (authData, attestation) = PasskeyAuthenticator.attestation(rpId, credentialId, key, true)
                    val clientData = PasskeyAuthenticator.clientDataJSON("webauthn.create", challenge, origin)
                    val b = PasskeyAuthenticator::toB64url
                    val id = b(credentialId)
                    PasskeyVault.addNew(
                        this,
                        JSONObject()
                            .put("id", id)
                            .put("rpId", rpId)
                            .put("userName", userName)
                            .put("userHandle", userHandle)
                            .put("name", rp.optString("name").ifEmpty { rpId })
                            .put("privateKey", JSONObject().put("kty", "EC").put("crv", "P-256").put("d", key.d).put("x", key.x).put("y", key.y))
                            .put("createdAt", Instant.now().toString()),
                    )
                    val answer = JSONObject()
                        .put("id", id)
                        .put("rawId", id)
                        .put("type", "public-key")
                        .put("authenticatorAttachment", "platform")
                        .put(
                            "response",
                            JSONObject()
                                .put("clientDataJSON", b(clientData))
                                .put("attestationObject", b(attestation))
                                .put("authenticatorData", b(authData))
                                .put("transports", JSONArray().put("internal").put("hybrid"))
                                .put("publicKey", b(PasskeyAuthenticator.publicKey(key.x, key.y).encoded))
                                .put("publicKeyAlgorithm", PasskeyAuthenticator.COSE_ES256),
                        )
                        .put("clientExtensionResults", JSONObject().put("credProps", JSONObject().put("rk", true)))
                    val result = Intent()
                    PendingIntentHandler.setCreateCredentialResponse(result, CreatePublicKeyCredentialResponse(answer.toString()))
                    setResult(RESULT_OK, result)
                    finish()
                } catch (t: Throwable) {
                    Log.w(TAG, "making the passkey failed", t)
                    failCreate(CreateCredentialUnknownException())
                }
            },
            onNo = { failCreate(CreateCredentialCancellationException()) },
        )
    }
}
