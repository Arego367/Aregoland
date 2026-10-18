package eu.aregoland.plugin.nativebridge.autofill

import eu.aregoland.plugin.nativebridge.autofill.AutofillFieldRules.Kind as K

/**
 * The checker of the autofill service's pure logic (597j) — against the REAL
 * [AutofillTotp] and [AutofillMatch], no framework (same reason as
 * `ReminderDueLogicCheck`: no JUnit, no new third-party dependency).
 *
 * * TOTP/HOTP against the RFC 4226 and RFC 6238 test vectors — the code the
 *   service fills must be the one the app shows (`tests/passwords-totp.smoke.mjs`
 *   holds the app's side to the same vectors).
 * * Which entry belongs to which page or app: the same registrable domain on a
 *   web page, the reversed domain or the exact package for an app, and NOTHING
 *   for look-alikes and unknowns.
 * * Which field is which (3372c, [AutofillFieldRules] — what `AutofillParser`
 *   asks for every view): hints before web attributes before input type
 *   before words; a web checkbox is no field; the text field before a lone
 *   password field is the user field. And which rows `AregolandAutofillService`
 *   offers: never inside Aregoland, a login row only with a password or user
 *   name, a code row only with a code field and a 2FA secret.
 *
 * Run: `./gradlew :tauri-plugin-aregolandnative:pruefeAusfuellLogik`
 * (called by the release build in `desktop/android-release.sh`).
 */
object AutofillLogicCheck {
    private var failed = 0

    private fun check(what: String, actual: Any?, expected: Any?) {
        if (actual == expected) {
            println("OK $what")
        } else {
            System.err.println("X $what\n  expected: $expected\n  got: $actual")
            failed++
        }
    }

    @JvmStatic
    fun main(args: Array<String>) {
        // ── RFC 4226 Appendix D ─────────────────────────────────────────────
        val hotpVectors = listOf("755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489")
        val rfcKey = "12345678901234567890".toByteArray()
        hotpVectors.forEachIndexed { c, want -> check("HOTP counter $c", AutofillTotp.hotp(rfcKey, c.toLong(), 6, "SHA1"), want) }

        // ── RFC 6238 Appendix B (8 digits) ──────────────────────────────────
        val keys = mapOf(
            "SHA1" to "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
            "SHA256" to "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA",
            "SHA512" to "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA",
        )
        val totpVectors = listOf(
            Triple(59L, "SHA1", "94287082"), Triple(59L, "SHA256", "46119246"), Triple(59L, "SHA512", "90693936"),
            Triple(1111111109L, "SHA1", "07081804"), Triple(1111111109L, "SHA256", "68084774"), Triple(1111111109L, "SHA512", "25091201"),
            Triple(1234567890L, "SHA1", "89005924"), Triple(1234567890L, "SHA256", "91819424"), Triple(1234567890L, "SHA512", "93441116"),
            Triple(20000000000L, "SHA1", "65353130"), Triple(20000000000L, "SHA256", "77737706"), Triple(20000000000L, "SHA512", "47863826"),
        )
        for ((t, alg, want) in totpVectors) {
            check("TOTP $alg t=$t", AutofillTotp.totp(keys.getValue(alg), t * 1000, 30, 8, alg), want)
        }
        check("base32 with spaces and lower case", AutofillTotp.base32Decode("gezd gnbv")?.toList(), AutofillTotp.base32Decode("GEZDGNBV")?.toList())
        check("base32 refuses a 1", AutofillTotp.base32Decode("GEZD1NBV"), null)

        // ── Web pages: the registrable domain ───────────────────────────────
        check("subdomain of the entry's site", AutofillMatch.matches("github.com", "login.github.com", "com.android.chrome"), true)
        check("entry with scheme and path", AutofillMatch.matches("https://www.github.com/login", "github.com", "com.android.chrome"), true)
        check("look-alike suffix", AutofillMatch.matches("github.com", "github.com.evil.example", "com.android.chrome"), false)
        check("look-alike prefix", AutofillMatch.matches("github.com", "evilgithub.com", "com.android.chrome"), false)
        check("two-label suffix", AutofillMatch.matches("example.co.uk", "shop.example.co.uk", "com.android.chrome"), true)
        check("other site under the same two-label suffix", AutofillMatch.matches("example.co.uk", "other.co.uk", "com.android.chrome"), false)
        // 3005aa: the public suffix list incl. its private section (shared hosts).
        check("shared host: another person's site", AutofillMatch.matches("alice.github.io", "mallory.github.io", "com.android.chrome"), false)
        check("shared host: same site with www", AutofillMatch.matches("foo.github.io", "www.foo.github.io", "com.android.chrome"), true)
        check("shared host pages.dev", AutofillMatch.matches("alice.pages.dev", "mallory.pages.dev", "com.android.chrome"), false)
        check("two-label suffix: same site under b.co.uk", AutofillMatch.matches("a.b.co.uk", "c.b.co.uk", "com.android.chrome"), true)
        check("wildcard rule *.ck", AutofillMatch.registrable("www.shop.co.ck"), "shop.co.ck")
        check("exception rule !www.ck", AutofillMatch.registrable("a.www.ck"), "www.ck")
        for (shared in listOf("herokuapp.com", "vercel.app", "netlify.app", "blogspot.com")) {
            check("shared host $shared", AutofillMatch.matches("alice.$shared", "evil.$shared", "com.android.chrome"), false)
        }
        check("foo.com.cn does not collapse to com.cn", AutofillMatch.registrable("shop.foo.com.cn"), "foo.com.cn")
        check("co.kr", AutofillMatch.registrable("www.naver.co.kr"), "naver.co.kr")
        check("an app name never matches a web page", AutofillMatch.matches("com.github.android", "evil.example", "com.android.chrome"), false)

        // ── Apps: exact package or the reversed domain ──────────────────────
        check("reversed domain", AutofillMatch.matches("github.com", null, "com.github.android"), true)
        check("reversed domain, German bank", AutofillMatch.matches("sparkasse.de", null, "de.sparkasse.app"), true)
        check("exact package in the entry", AutofillMatch.matches("com.example.bank", null, "com.example.bank"), true)
        check("an app merely carrying the name", AutofillMatch.matches("sparkasse.de", null, "com.fake.sparkasse"), false)
        check("package prefix without a dot boundary", AutofillMatch.matches("github.com", null, "com.githubfake.android"), false)

        // ── Nothing known → nothing offered ─────────────────────────────────
        check("empty entry", AutofillMatch.matches("", "github.com", "x"), false)
        check("no domain, no package", AutofillMatch.matches("github.com", null, null), false)
        check("a plain word is no address", AutofillMatch.matches("WLAN Zuhause", "wlan.example", null), false)

        // ── Fields: which kind is a view (AutofillParser → AutofillFieldRules) ──
        val R = AutofillFieldRules
        val text = R.TYPE_CLASS_TEXT
        check("hint smsOTPCode → code", R.classify(listOf("smsOTPCode"), null, text, ""), K.OTP)
        check("hint password beats an e-mail input type", R.classify(listOf("password"), null, text or R.TYPE_TEXT_VARIATION_EMAIL_ADDRESS, ""), K.PASSWORD)
        check("hint username", R.classify(listOf("username"), null, text, ""), K.USER)
        check("hint emailAddress", R.classify(listOf("emailAddress"), null, text, ""), K.USER)
        check("web autocomplete one-time-code", R.classify(emptyList(), mapOf("autocomplete" to "one-time-code"), text, ""), K.OTP)
        check("web type password", R.classify(emptyList(), mapOf("type" to "password"), text, ""), K.PASSWORD)
        check("web autocomplete current-password", R.classify(emptyList(), mapOf("autocomplete" to "current-password"), text, ""), K.PASSWORD)
        check("web type email", R.classify(emptyList(), mapOf("type" to "email"), text, ""), K.USER)
        check("web autocomplete username", R.classify(emptyList(), mapOf("autocomplete" to "username"), text, ""), K.USER)
        check("web checkbox is no field", R.classify(emptyList(), mapOf("type" to "checkbox"), text, "password"), null)
        check("web search field is no field", R.classify(emptyList(), mapOf("type" to "search"), text, "login"), null)
        check("web tel field is read by its words", R.classify(emptyList(), mapOf("type" to "tel", "name" to "otp"), text, "otp"), K.OTP)
        check("input type text password", R.classify(emptyList(), null, text or R.TYPE_TEXT_VARIATION_PASSWORD, ""), K.PASSWORD)
        check("input type web password", R.classify(emptyList(), null, text or R.TYPE_TEXT_VARIATION_WEB_PASSWORD, ""), K.PASSWORD)
        check("input type visible password", R.classify(emptyList(), null, text or R.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD, ""), K.PASSWORD)
        check("numeric PIN password", R.classify(emptyList(), null, R.TYPE_CLASS_NUMBER or R.TYPE_NUMBER_VARIATION_PASSWORD, ""), K.PASSWORD)
        check("plain number field", R.classify(emptyList(), null, R.TYPE_CLASS_NUMBER, ""), K.OTHER_TEXT)
        check("words: verification code", R.classify(emptyList(), null, text, "verification_code"), K.OTP)
        check("words: Kennwort", R.classify(emptyList(), null, text, "Kennwort eingeben"), K.PASSWORD)
        check("words beat the e-mail input type for a code", R.classify(emptyList(), null, text or R.TYPE_TEXT_VARIATION_EMAIL_ADDRESS, "2fa"), K.OTP)
        check("input type e-mail", R.classify(emptyList(), null, text or R.TYPE_TEXT_VARIATION_EMAIL_ADDRESS, ""), K.USER)
        check("input type web e-mail", R.classify(emptyList(), null, text or R.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS, ""), K.USER)
        check("words: Benutzername", R.classify(emptyList(), null, text, "Benutzername"), K.USER)
        check("an unnamed text field", R.classify(emptyList(), null, text, "street"), K.OTHER_TEXT)

        // ── Forms: which field takes what ───────────────────────────────────
        check("user + password", R.pick(listOf(K.USER to "u", K.PASSWORD to "p")), AutofillFieldRules.Picked("u", "p", null))
        check("text field before a lone password is the user field",
            R.pick(listOf(K.OTHER_TEXT to "search", K.OTHER_TEXT to "name", K.PASSWORD to "p", K.OTHER_TEXT to "after")),
            AutofillFieldRules.Picked("name", "p", null))
        check("no text field before the password → no user field", R.pick(listOf(K.PASSWORD to "p", K.OTHER_TEXT to "after")), AutofillFieldRules.Picked(null, "p", null))
        check("a named user field wins over the field before the password",
            R.pick(listOf(K.OTHER_TEXT to "x", K.PASSWORD to "p", K.USER to "u")), AutofillFieldRules.Picked("u", "p", null))
        check("first of each kind", R.pick(listOf(K.OTP to "o1", K.OTP to "o2", K.PASSWORD to "p1", K.PASSWORD to "p2")), AutofillFieldRules.Picked(null, "p1", "o1"))
        check("only text fields → nothing", R.pick(listOf(K.OTHER_TEXT to "a", K.OTHER_TEXT to "b")), AutofillFieldRules.Picked<String>(null, null, null))

        // ── Rows: what AregolandAutofillService offers ──────────────────────
        check("never inside Aregoland", R.isOwnApp("eu.aregoland.app", "eu.aregoland.app"), true)
        check("never inside an Aregoland sub-process", R.isOwnApp("eu.aregoland.app.debug", "eu.aregoland.app"), true)
        check("another app is offered", R.isOwnApp("com.github.android", "eu.aregoland.app"), false)
        check("at most five entries", R.MAX_ROWS, 5)
        check("login form, entry with password", R.rowsFor(true, false, true, "", false), listOf(R.ROW_LOGIN))
        check("login form, entry with only a user name", R.rowsFor(true, false, false, "mia", false), listOf(R.ROW_LOGIN))
        check("login form, entry with neither", R.rowsFor(true, false, false, "", true), emptyList<String>())
        check("code form, entry with a 2FA secret", R.rowsFor(false, true, true, "mia", true), listOf(R.ROW_OTP))
        check("code form, entry without one", R.rowsFor(false, true, true, "mia", false), emptyList<String>())
        check("both fields, full entry → both rows, login first", R.rowsFor(true, true, true, "mia", true), listOf(R.ROW_LOGIN, R.ROW_OTP))

        if (failed > 0) {
            System.err.println("$failed autofill check(s) failed")
            kotlin.system.exitProcess(1)
        }
        println("autofill logic: all green")
    }
}
