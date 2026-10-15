package eu.aregoland.plugin.nativebridge.autofill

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

        if (failed > 0) {
            System.err.println("$failed autofill check(s) failed")
            kotlin.system.exitProcess(1)
        }
        println("autofill logic: all green")
    }
}
