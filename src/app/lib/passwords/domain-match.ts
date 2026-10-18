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
 *
 * 3005aa: the registrable domain comes from the public suffix list (vendored,
 * `public-suffix-data.ts`, refreshed by `scripts/update-public-suffix-list.mjs`)
 * INCLUDING its private section. A hand list of two-label endings treated
 * shared hosts as one site — a password saved for `alice.github.io` was offered
 * on `mallory.github.io`. Now each of them is a site of its own, and a host
 * that IS a public suffix only matches itself.
 */
import { PUBLIC_SUFFIX_RULES } from "./public-suffix-data";

type SuffixRules = { normal: Set<string>; wildcard: Set<string>; exception: Set<string> };
let rules: SuffixRules | null = null;

/** The list, parsed once on first use. */
function suffixRules(): SuffixRules {
  if (rules) return rules;
  const parsed: SuffixRules = { normal: new Set(), wildcard: new Set(), exception: new Set() };
  for (const rule of PUBLIC_SUFFIX_RULES.split("\n")) {
    if (rule.startsWith("!")) parsed.exception.add(rule.slice(1));
    else if (rule.startsWith("*.")) parsed.wildcard.add(rule.slice(2));
    else if (rule) parsed.normal.add(rule);
  }
  rules = parsed;
  return parsed;
}

/** How many trailing labels form the public suffix (the list's algorithm; default rule `*`). */
function publicSuffixLabelCount(labels: string[]): number {
  const { normal, wildcard, exception } = suffixRules();
  const n = labels.length;
  // An exception rule prevails: its public suffix is the rule minus its first label.
  for (let i = 0; i < n; i++) {
    if (exception.has(labels.slice(i).join("."))) return n - i - 1;
  }
  let best = 1;
  for (let i = 0; i < n; i++) {
    const candidate = labels.slice(i).join(".");
    if (normal.has(candidate)) best = Math.max(best, n - i);
    if (i > 0 && wildcard.has(candidate)) best = Math.max(best, n - i + 1);
  }
  return best;
}

/** The registrable domain, or `null` when the host is itself a public suffix. */
export function registrableDomainOrNull(host: string): string | null {
  const labels = host.toLowerCase().split(".").filter(Boolean);
  const suffix = publicSuffixLabelCount(labels);
  return labels.length > suffix ? labels.slice(-(suffix + 1)).join(".") : null;
}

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

/**
 * `login.github.com` → `github.com`, `shop.example.co.uk` → `example.co.uk`,
 * `alice.github.io` → `alice.github.io`. A host that is itself a public suffix
 * stands for itself (`github.io` → `github.io`), so it matches only itself.
 */
export function registrableDomain(host: string): string {
  return registrableDomainOrNull(host) ?? host.toLowerCase().split(".").filter(Boolean).join(".");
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
