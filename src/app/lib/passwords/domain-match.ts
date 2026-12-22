/**
 * Which vault entries belong to the page (or app) asking — the TypeScript side
 * of the Android autofill's `AutofillMatch.kt` (597j), for the passkeys
 * (`passkey-sync.ts`, `webauthn.ts`) and the browser extension's window (597aw)
 * and fill card (597ax):
 *
 * - **A web page:** the registrable domain must be the same — `login.github.com`
 *   matches `github.com`, `github.com.evil.example` and `evilgithub.com` do not.
 * - **An app** (no web domain): the package name itself, or the package whose
 *   first labels are the entry's domain reversed (`de.sparkasse.app` for
 *   `sparkasse.de`).
 * - Nothing known → nothing matches.
 *
 * 3005aa: the registrable domain comes from the public suffix list INCLUDING its
 * private section — `alice.github.io` and `mallory.github.io` are two sites, and
 * a host that IS a public suffix only matches itself.
 *
 * Since 4460f the rules are card 13's in the core (part `domain`,
 * `core/src/cards/passwords/domain.rs`, with its copy of the list); this file is
 * the adapter. The browser extension carries no core: its build puts
 * `extension/src/stand-ins/domain-match.ts` in this file's place: a
 * change to the rule changes both.
 */
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/** One question of part `domain`: arguments as JSON text, the answer as JSON text. */
function ask<T>(q: string, args: Record<string, unknown>): T {
  const body: Record<string, unknown> = { q };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) body[k] = JSON.stringify(v);
  let text: string;
  try {
    text = queryCard<string>(CoreCard.Passwords, { domain: body });
  } catch (err) {
    // A value that is no text where the web called a string method on it.
    const msg = err instanceof Error ? err.message : String(err);
    const at = msg.indexOf("TypeError: ");
    if (at >= 0) throw new TypeError(msg.slice(at + "TypeError: ".length));
    throw err;
  }
  return JSON.parse(text) as T;
}

/** The registrable domain, or `null` when the host is itself a public suffix. */
export function registrableDomainOrNull(host: string): string | null {
  return ask<string | null>("registrableOrNull", { host });
}

/** `https://Login.GitHub.com:443/x` → `login.github.com`; `null` when it is no host name. */
export function hostOf(value: string): string | null {
  return ask<string | null>("host", { value });
}

/**
 * `login.github.com` → `github.com`, `shop.example.co.uk` → `example.co.uk`,
 * `alice.github.io` → `alice.github.io`. A host that is itself a public suffix
 * stands for itself (`github.io` → `github.io`), so it matches only itself.
 */
export function registrableDomain(host: string): string {
  return ask<string>("registrable", { host });
}

export function entryMatches(entryHint: string | null | undefined, webDomain: string | null | undefined, packageName?: string | null): boolean {
  return ask<boolean>("matches", { hint: entryHint, web: webDomain, pkg: packageName });
}
