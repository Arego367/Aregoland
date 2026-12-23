package eu.aregoland.plugin.nativebridge.autofill

import android.annotation.TargetApi
import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.service.autofill.Dataset
import android.view.autofill.AutofillId
import android.view.autofill.AutofillManager
import android.view.autofill.AutofillValue
import android.widget.RemoteViews
import eu.aregoland.plugin.nativebridge.NotifTextsStore
import eu.aregoland.plugin.nativebridge.R

/**
 * The confirmation before every fill (597j): fingerprint, face or the device
 * PIN, then the values go to Android and the activity is gone. It has no
 * screen of its own (translucent theme) — what the person sees is the system's
 * own prompt with „Aregoland: Ausfüllen bestätigen".
 *
 * * Android 9 and newer: `BiometricPrompt`, from Android 10 with the device
 *   PIN as the other way.
 * * Android 8: the system's „confirm screen lock" screen.
 *
 * Cancelled or failed → nothing is filled. The 2FA code is computed at this
 * moment, so it is the one valid now.
 */
@TargetApi(Build.VERSION_CODES.O)
class AutofillAuthActivity : Activity() {
    companion object {
        const val EXTRA_ITEM = "aregoland.autofill.item"
        const val EXTRA_KIND = "aregoland.autofill.kind"
        const val EXTRA_TITLE = "aregoland.autofill.title"
        const val EXTRA_COLOR = "aregoland.autofill.color"
        const val EXTRA_USER_ID = "aregoland.autofill.userId"
        const val EXTRA_PASSWORD_ID = "aregoland.autofill.passwordId"
        const val EXTRA_OTP_ID = "aregoland.autofill.otpId"
        const val KIND_LOGIN = AutofillFieldRules.ROW_LOGIN
        const val KIND_OTP = AutofillFieldRules.ROW_OTP
        private const val REQUEST_CONFIRM = 597
    }

    private var cancel: CancellationSignal? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) askBiometric() else askScreenLock()
    }

    override fun onDestroy() {
        cancel?.cancel()
        super.onDestroy()
    }

    @TargetApi(Build.VERSION_CODES.P)
    private fun askBiometric() {
        val builder = BiometricPrompt.Builder(this)
            .setTitle(NotifTextsStore.text(this, R.string.autofill_confirm_title))
            .setSubtitle(intent.getStringExtra(EXTRA_TITLE) ?: "")
        when {
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.R -> {
                builder.setAllowedAuthenticators(
                    BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL,
                )
            }
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q -> {
                @Suppress("DEPRECATION")
                builder.setDeviceCredentialAllowed(true)
            }
            else -> {
                // Android 9: fingerprint only in this prompt — the second button leads to the screen lock instead.
                builder.setNegativeButton(NotifTextsStore.text(this, R.string.autofill_use_screen_lock), mainExecutor) { _, _ -> askScreenLock() }
            }
        }
        val signal = CancellationSignal().also { cancel = it }
        builder.build().authenticate(signal, mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) = deliver()
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                // No fingerprint enrolled on Android 9 → the screen lock is the way.
                val noBiometrics = errorCode == BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS ||
                    errorCode == BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && noBiometrics) askScreenLock() else finishEmpty()
            }
        })
    }

    private fun askScreenLock() {
        val km = getSystemService(KEYGUARD_SERVICE) as KeyguardManager
        @Suppress("DEPRECATION")
        val confirm = km.createConfirmDeviceCredentialIntent(
            NotifTextsStore.text(this, R.string.autofill_confirm_title),
            intent.getStringExtra(EXTRA_TITLE) ?: "",
        )
        if (confirm == null) finishEmpty() else startActivityForResult(confirm, REQUEST_CONFIRM)
    }

    @Deprecated("Activity result API of the framework")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQUEST_CONFIRM) {
            if (resultCode == RESULT_OK) deliver() else finishEmpty()
        }
    }

    private fun finishEmpty() {
        setResult(RESULT_CANCELED)
        finish()
    }

    private fun deliver() {
        val dataset = try {
            buildDataset()
        } catch (_: Throwable) {
            null
        }
        if (dataset == null) {
            finishEmpty()
            return
        }
        setResult(RESULT_OK, Intent().putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, dataset))
        finish()
    }

    @Suppress("DEPRECATION")
    private fun idExtra(name: String): AutofillId? = intent.getParcelableExtra(name)

    private fun buildDataset(): Dataset? {
        val id = intent.getStringExtra(EXTRA_ITEM) ?: return null
        val secret = AutofillVault.openSecret(this, id) ?: return null
        val title = intent.getStringExtra(EXTRA_TITLE) ?: ""
        val pres = RemoteViews(packageName, R.layout.autofill_item).apply {
            setTextViewText(R.id.autofill_item_title, title)
            setTextViewText(R.id.autofill_item_source, getString(R.string.autofill_source))
            setTextViewText(R.id.autofill_item_letter, title.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "?")
            setInt(R.id.autofill_item_letter, "setBackgroundColor", intent.getIntExtra(EXTRA_COLOR, 0xFF4F46E5.toInt()))
        }
        val b = Dataset.Builder(pres)
        var any = false
        if (intent.getStringExtra(EXTRA_KIND) == KIND_OTP) {
            val field = idExtra(EXTRA_OTP_ID) ?: return null
            val code = secret.otpSecret?.let {
                AutofillTotp.totp(it, System.currentTimeMillis(), secret.period, secret.digits, secret.algorithm)
            } ?: return null
            b.setValue(field, AutofillValue.forText(code))
            any = true
        } else {
            idExtra(EXTRA_USER_ID)?.let { if (secret.user.isNotEmpty()) { b.setValue(it, AutofillValue.forText(secret.user)); any = true } }
            idExtra(EXTRA_PASSWORD_ID)?.let { if (secret.password.isNotEmpty()) { b.setValue(it, AutofillValue.forText(secret.password)); any = true } }
        }
        return if (any) b.build() else null
    }
}
