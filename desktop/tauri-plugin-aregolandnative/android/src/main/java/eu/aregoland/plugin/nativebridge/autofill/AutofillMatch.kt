package eu.aregoland.plugin.nativebridge.autofill

/**
 * Which vault entries belong to the app or web page asking (597j). Pure Kotlin,
 * checked by `AutofillLogicCheck`.
 *
 * The entry's „Webseite oder App" is the one hint: a web address
 * (`github.com`, `https://login.github.com/…`) or an app's package name
 * (`com.github.android`).
 *
 * * **A web page** (Chrome and other browsers report the page's domain): the
 *   registrable domain must be the same — `login.github.com` matches
 *   `github.com`, `github.com.evil.example` does not.
 * * **An app** (no web domain): the package name itself, or the package whose
 *   first labels are the entry's domain reversed — `com.github.android` for
 *   `github.com`, `de.sparkasse.app` for `sparkasse.de`. Anything looser would
 *   offer a bank's login to an app that merely carries the bank's name.
 *
 * Nothing matches when nothing is known: no domain and no package → nothing is
 * offered (the designer's rule „Unbekannte App: nichts").
 */
object AutofillMatch {
    /** Second-level labels under which a registrable domain has three labels. */
    private val TWO_LABEL_SUFFIXES = setOf(
        "co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "org.au", "co.jp", "co.nz",
        "com.br", "com.tr", "co.at", "or.at", "com.mx", "co.in", "co.za",
    )

    /** `https://Login.GitHub.com:443/x` → `login.github.com`; `null` when it is no host name. */
    fun host(value: String): String? {
        var v = value.trim().lowercase()
        if (v.isEmpty()) return null
        val scheme = v.indexOf("://")
        if (scheme >= 0) v = v.substring(scheme + 3)
        v = v.substringBefore('/').substringBefore('?').substringBefore('#')
        v = v.substringAfterLast('@').substringBefore(':')
        v = v.trimEnd('.')
        if (v.startsWith("www.")) v = v.substring(4)
        if (!v.contains('.')) return null
        if (!v.all { it.isLetterOrDigit() || it == '.' || it == '-' }) return null
        return v
    }

    /** `login.github.com` → `github.com`, `shop.example.co.uk` → `example.co.uk`. */
    fun registrable(host: String): String {
        val labels = host.split('.').filter { it.isNotEmpty() }
        if (labels.size <= 2) return labels.joinToString(".")
        val lastTwo = labels.takeLast(2).joinToString(".")
        return if (lastTwo in TWO_LABEL_SUFFIXES) labels.takeLast(3).joinToString(".") else lastTwo
    }

    fun matches(entryHint: String?, webDomain: String?, packageName: String?): Boolean {
        val hint = entryHint?.trim().orEmpty()
        if (hint.isEmpty()) return false
        if (!webDomain.isNullOrBlank()) {
            val page = host(webDomain) ?: return false
            val entry = host(hint) ?: return false
            return registrable(page) == registrable(entry)
        }
        val pkg = packageName?.trim().orEmpty()
        if (pkg.isEmpty()) return false
        if (hint == pkg) return true
        val entry = host(hint) ?: return false
        val domain = registrable(entry)
        val reversed = domain.split('.').reversed().joinToString(".")
        return pkg == reversed || pkg.startsWith("$reversed.")
    }
}
