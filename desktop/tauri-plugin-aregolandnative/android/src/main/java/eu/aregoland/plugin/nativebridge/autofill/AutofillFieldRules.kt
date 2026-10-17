package eu.aregoland.plugin.nativebridge.autofill

/**
 * The decisions of the autofill service (597j) as pure Kotlin, so that
 * `AutofillLogicCheck` can hold them without a phone (3372c): which kind of
 * field a view is ([AutofillParser] reads the view and asks here), which field
 * takes the user name when none says so, and which rows the service offers
 * ([AregolandAutofillService]).
 *
 * No Android class is loaded here — the check runs on a plain JVM. The input
 * type values are those of `android.text.InputType` (fixed platform API).
 */
object AutofillFieldRules {
    enum class Kind { USER, PASSWORD, OTP, OTHER_TEXT }

    // android.text.InputType
    const val TYPE_MASK_CLASS = 0x0000000f
    const val TYPE_MASK_VARIATION = 0x00000ff0
    const val TYPE_CLASS_TEXT = 0x00000001
    const val TYPE_CLASS_NUMBER = 0x00000002
    const val TYPE_TEXT_VARIATION_EMAIL_ADDRESS = 0x00000020
    const val TYPE_TEXT_VARIATION_PASSWORD = 0x00000080
    const val TYPE_TEXT_VARIATION_VISIBLE_PASSWORD = 0x00000090
    const val TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS = 0x000000d0
    const val TYPE_TEXT_VARIATION_WEB_PASSWORD = 0x000000e0
    const val TYPE_NUMBER_VARIATION_PASSWORD = 0x00000010

    /** At most this many entries are offered per field — a list is no search. */
    const val MAX_ROWS = 5

    private val OTP_WORDS = listOf("otp", "one-time", "onetime", "2fa", "totp", "mfa", "verification", "authcode", "auth_code", "einmal")
    private val USER_WORDS = listOf("user", "login", "email", "e-mail", "benutzer", "account", "konto", "anmelde")
    private val PASSWORD_WORDS = listOf("password", "passwort", "passwd", "pwd", "kennwort")

    /**
     * The kind of one text field, or `null` for a web field of a type that is
     * no login at all (a checkbox, a date …). Signals, strongest first: the
     * autofill hints, the web page's `autocomplete` / `type`, the input type,
     * then the words of id, name and hint text.
     *
     * @param hints the view's autofill hints
     * @param attrs the web page's attributes, keys and values in lower case; `null` outside a web page
     * @param words id entry, name, id and hint text, joined
     */
    fun classify(hints: List<String>, attrs: Map<String, String>?, inputType: Int, words: String): Kind? {
        val h = hints.map { it.lowercase() }
        if (h.any { it.contains("otp") || it.contains("one-time") }) return Kind.OTP
        if (h.any { it.contains("password") }) return Kind.PASSWORD
        if (h.any { it == "username" || it.contains("email") }) return Kind.USER

        val a = attrs.orEmpty()
        val autocomplete = a["autocomplete"].orEmpty()
        val type = a["type"].orEmpty()
        if (autocomplete.contains("one-time-code")) return Kind.OTP
        if (type == "password" || autocomplete.contains("password")) return Kind.PASSWORD
        if (autocomplete.contains("username") || autocomplete == "email" || type == "email") return Kind.USER
        if (attrs != null && type.isNotEmpty() && type != "text" && type != "tel" && type != "number") return null

        val variation = inputType and TYPE_MASK_VARIATION
        val klass = inputType and TYPE_MASK_CLASS
        if (klass == TYPE_CLASS_TEXT && (variation == TYPE_TEXT_VARIATION_PASSWORD ||
                variation == TYPE_TEXT_VARIATION_WEB_PASSWORD ||
                variation == TYPE_TEXT_VARIATION_VISIBLE_PASSWORD)) return Kind.PASSWORD
        if (klass == TYPE_CLASS_NUMBER && (inputType and TYPE_NUMBER_VARIATION_PASSWORD) != 0) return Kind.PASSWORD

        val w = words.lowercase()
        if (OTP_WORDS.any { w.contains(it) }) return Kind.OTP
        if (PASSWORD_WORDS.any { w.contains(it) }) return Kind.PASSWORD
        if (klass == TYPE_CLASS_TEXT && (variation == TYPE_TEXT_VARIATION_EMAIL_ADDRESS ||
                variation == TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS)) return Kind.USER
        if (USER_WORDS.any { w.contains(it) }) return Kind.USER
        return Kind.OTHER_TEXT
    }

    data class Picked<T>(val username: T?, val password: T?, val otp: T?)

    /**
     * The fields of a form, in screen order → the first of each kind. A
     * password field with no recognised user field takes the plain text field
     * right before it as the user field — the usual login form.
     */
    fun <T> pick(found: List<Pair<Kind, T>>): Picked<T> {
        val pwAt = found.indexOfFirst { it.first == Kind.PASSWORD }
        val password = if (pwAt >= 0) found[pwAt].second else null
        var username = found.firstOrNull { it.first == Kind.USER }?.second
        if (username == null && pwAt >= 0) {
            username = found.subList(0, pwAt).lastOrNull { it.first == Kind.OTHER_TEXT }?.second
        }
        val otp = found.firstOrNull { it.first == Kind.OTP }?.second
        return Picked(username, password, otp)
    }

    /** Never offer anything inside Aregoland itself. */
    fun isOwnApp(asking: String, ownPackage: String): Boolean = asking.startsWith(ownPackage)

    /**
     * The rows offered for one matching entry: a login row when the form has a
     * login field and the entry has a password or a user name, a code row when
     * the form has a code field and the entry has a 2FA secret.
     */
    fun rowsFor(formHasLogin: Boolean, formHasOtp: Boolean, hasPassword: Boolean, user: String, hasOtp: Boolean): List<String> {
        val rows = mutableListOf<String>()
        if (formHasLogin && (hasPassword || user.isNotEmpty())) rows.add(ROW_LOGIN)
        if (formHasOtp && hasOtp) rows.add(ROW_OTP)
        return rows
    }

    const val ROW_LOGIN = "login"
    const val ROW_OTP = "otp"
}
