/**
 * Which vault entries belong to the page (or app) asking — the TypeScript twin
 * of the Android autofill's `AutofillMatch.kt` (597j), for the browser
 * extension's window (597aw) and fill card (597ax). Same rules, same cases
 * (`tests/domain-match.smoke.mjs` holds the Kotlin check's list):
 *
 * - **A web page:** the registrable domain must be the same — `login.github.com`
 *   matches `github.com`, `github.com.evil.example` and `evilgithub.com` do not.
 * - **An app** (no web domain): the package name itself, or the package whose
 *   first labels are the entry's domain reversed (`de.sparkasse.app` for
 *   `sparkasse.de`).
 * - Nothing known → nothing matches.
 */

/** Second-level labels under which a registrable domain has three labels. */
const TWO_LABEL_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "org.au", "co.jp", "co.nz",
  "com.br", "com.tr", "co.at", "or.at", "com.mx", "co.in", "co.za",
]);

/** `https://Login.GitHub.com:443/x` → `login.github.com`; `null` when it is no host name. */
export function hostOf(value: string): string | null {
  let v = value.trim().toLowerCase();
  if (!v) return null;
  const scheme = v.indexOf("://");
  if (scheme >= 0) v = v.slice(scheme + 3);
  v = v.split("/")[0].split("?")[0].split("#")[0];
  v = v.slice(v.lastIndexOf("@") + 1).split(":")[0];
  v = v.replace(/\.+$/, "");
  if (v.startsWith("www.")) v = v.slice(4);
  if (!v.includes(".")) return null;
  if (!/^[\p{L}\p{N}.-]+$/u.test(v)) return null;
  return v;
}

/** `login.github.com` → `github.com`, `shop.example.co.uk` → `example.co.uk`. */
export function registrableDomain(host: string): string {
  const labels = host.split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const lastTwo = labels.slice(-2).join(".");
  return TWO_LABEL_SUFFIXES.has(lastTwo) ? labels.slice(-3).join(".") : lastTwo;
}

export function entryMatches(entryHint: string | null | undefined, webDomain: string | null | undefined, packageName?: string | null): boolean {
  const hint = (entryHint ?? "").trim();
  if (!hint) return false;
  if (webDomain && webDomain.trim()) {
    const page = hostOf(webDomain);
    const entry = hostOf(hint);
    if (!page || !entry) return false;
    return registrableDomain(page) === registrableDomain(entry);
  }
  const pkg = (packageName ?? "").trim();
  if (!pkg) return false;
  if (hint === pkg) return true;
  const entry = hostOf(hint);
  if (!entry) return false;
  const reversed = registrableDomain(entry).split(".").reverse().join(".");
  return pkg === reversed || pkg.startsWith(`${reversed}.`);
}
