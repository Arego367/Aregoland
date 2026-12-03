/**
 * Stand-in for `src/app/lib/passwords/domain-match.ts` in the extension (3724,
 * see README.md). Since 4460f the app module asks the core (card 13, part
 * `domain`, `core/src/cards/passwords/domain.rs`); the extension carries no
 * core. This is the same rule in plain TS — which vault entries belong to the
 * page asking, by the public suffix list with its private section — held
 * against the core's vectors (`native/shared/generated/vectors/domain-match.json`)
 * by `tests/extension-domain-match.smoke.mjs`. A change of the rule changes the
 * core first; this file follows until the vectors agree.
 */
import { PUBLIC_SUFFIX_RULES } from "@/app/lib/passwords/public-suffix-data";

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
