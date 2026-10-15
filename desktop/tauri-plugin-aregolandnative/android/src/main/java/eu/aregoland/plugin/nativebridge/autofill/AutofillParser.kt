package eu.aregoland.plugin.nativebridge.autofill

import android.app.assist.AssistStructure
import android.os.Build
import android.text.InputType
import android.view.View
import android.view.autofill.AutofillId
import android.annotation.TargetApi

/**
 * Reads what Android shows the service (597j): the fields that take a user
 * name, a password or a one-time code, and who is asking — the page's domain
 * in a browser, else the app's package.
 *
 * Signals, strongest first: the field's autofill hints (`username`,
 * `password`, `smsOTPCode`, …), the web page's `autocomplete` / `type`
 * attributes, the input type (password, e-mail), then the field's id, name and
 * hint text. A password field with no recognised user field takes the text
 * field right before it as the user field — the usual login form.
 */
@TargetApi(Build.VERSION_CODES.O)
object AutofillParser {
    data class Parsed(
        val webDomain: String?,
        val packageName: String,
        val username: AutofillId?,
        val password: AutofillId?,
        val otp: AutofillId?,
    ) {
        val hasLogin get() = username != null || password != null
        val isEmpty get() = !hasLogin && otp == null
    }

    private enum class Kind { USER, PASSWORD, OTP, OTHER_TEXT }

    private val OTP_WORDS = listOf("otp", "one-time", "onetime", "2fa", "totp", "mfa", "verification", "authcode", "auth_code", "einmal")
    private val USER_WORDS = listOf("user", "login", "email", "e-mail", "benutzer", "account", "konto", "anmelde")
    private val PASSWORD_WORDS = listOf("password", "passwort", "passwd", "pwd", "kennwort")

    private fun classify(node: AssistStructure.ViewNode): Kind? {
        if (node.autofillId == null || node.autofillType != View.AUTOFILL_TYPE_TEXT) return null
        val hints = node.autofillHints?.map { it.lowercase() }.orEmpty()
        if (hints.any { it.contains("otp") || it.contains("one-time") }) return Kind.OTP
        if (hints.any { it.contains("password") }) return Kind.PASSWORD
        if (hints.any { it == "username" || it.contains("email") }) return Kind.USER

        val attrs = node.htmlInfo?.attributes?.associate { (it.first ?: "").lowercase() to (it.second ?: "").lowercase() }.orEmpty()
        val autocomplete = attrs["autocomplete"].orEmpty()
        val type = attrs["type"].orEmpty()
        if (autocomplete.contains("one-time-code")) return Kind.OTP
        if (type == "password" || autocomplete.contains("password")) return Kind.PASSWORD
        if (autocomplete.contains("username") || autocomplete == "email" || type == "email") return Kind.USER
        if (node.htmlInfo != null && type.isNotEmpty() && type != "text" && type != "tel" && type != "number") return null

        val variation = node.inputType and InputType.TYPE_MASK_VARIATION
        val klass = node.inputType and InputType.TYPE_MASK_CLASS
        if (klass == InputType.TYPE_CLASS_TEXT && (variation == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
                variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD ||
                variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD)) return Kind.PASSWORD
        if (klass == InputType.TYPE_CLASS_NUMBER && (node.inputType and InputType.TYPE_NUMBER_VARIATION_PASSWORD) != 0) return Kind.PASSWORD

        val words = listOfNotNull(node.idEntry, attrs["name"], attrs["id"], node.hint?.toString()).joinToString(" ").lowercase()
        if (OTP_WORDS.any { words.contains(it) }) return Kind.OTP
        if (PASSWORD_WORDS.any { words.contains(it) }) return Kind.PASSWORD
        if (klass == InputType.TYPE_CLASS_TEXT && (variation == InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS ||
                variation == InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS)) return Kind.USER
        if (USER_WORDS.any { words.contains(it) }) return Kind.USER
        return Kind.OTHER_TEXT
    }

    fun parse(structure: AssistStructure): Parsed {
        var webDomain: String? = null
        val found = mutableListOf<Pair<Kind, AutofillId>>()
        fun walk(node: AssistStructure.ViewNode) {
            if (webDomain == null && !node.webDomain.isNullOrBlank()) webDomain = node.webDomain
            classify(node)?.let { kind -> node.autofillId?.let { found.add(kind to it) } }
            for (i in 0 until node.childCount) walk(node.getChildAt(i))
        }
        for (i in 0 until structure.windowNodeCount) walk(structure.getWindowNodeAt(i).rootViewNode)

        val password = found.firstOrNull { it.first == Kind.PASSWORD }?.second
        var username = found.firstOrNull { it.first == Kind.USER }?.second
        if (username == null && password != null) {
            val at = found.indexOfFirst { it.second == password }
            username = found.subList(0, at).lastOrNull { it.first == Kind.OTHER_TEXT }?.second
        }
        val otp = found.firstOrNull { it.first == Kind.OTP }?.second
        return Parsed(webDomain, structure.activityComponent.packageName, username, password, otp)
    }
}
