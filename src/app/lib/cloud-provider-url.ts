/**
 * Aregoland — URL rules for the storage providers a person types in (2949h).
 *
 * One place for what the NextCloud form, the S3/WebDAV fields, the wallet create
 * functions and the native HTTP door all need to agree on:
 *
 *  - `ensureUrlScheme`: a bare host gets `https://`; only http/https count as a
 *    scheme at all (`ftp://x` or `file:///x` stay as typed and fail the check).
 *  - `normalizeNextcloudUrl`: the NextCloud adapter appends
 *    `/remote.php/dav/files/<user>` itself, so the stored URL must be the server
 *    root — people paste the address bar (`…/index.php/apps/files`) or the
 *    WebDAV link shown in NextCloud (`…/remote.php/dav/files/me/`).
 *  - `providerUrlProblem`: password-carrying providers (WebDAV, NextCloud send
 *    HTTP Basic auth = the password itself on every request) must not go over
 *    plain http to the internet. Plain http stays allowed for a server in the
 *    own home network (localhost, private IPv4/IPv6 ranges, `.local`/`.lan`
 *    names, single-label hosts) — a NAS or Raspberry Pi often has no
 *    certificate, and the traffic does not leave the home.
 *    S3 is not affected: SigV4 signs each request, the secret never travels.
 *
 * Since 3835h (card 10) the rules run in the core (`core/src/cards/cloud/
 * provider_url.rs`, cards module); this file is the adapter. The URL itself is
 * parsed here, by the browser's `new URL` — the core decides on its parts.
 * Callers run once the cards module stands; the native HTTP door's check,
 * which can come earlier, answers „not home network" while it loads (closed).
 */
import { queryCard, queryCardOr, CoreCard } from '@/app/lib/core/app-core';


/** Error codes the create functions throw for a refused URL. */
export const URL_BAD_SCHEME = 'url_bad_scheme';
export const URL_INSECURE_HTTP = 'url_insecure_http';

export type ProviderUrlProblem = typeof URL_BAD_SCHEME | typeof URL_INSECURE_HTTP;

/** The parts of a URL the core's rules read — the platform's parse. */
export interface ProviderUrlParts { protocol: string; host: string; hostname: string; pathname: string }

/** `new URL(text)`'s parts, or null where it throws. */
export function providerUrlParts(text: string): ProviderUrlParts | null {
  if (!text) return null;
  try {
    const u = new URL(text);
    return { protocol: u.protocol, host: u.host, hostname: u.hostname, pathname: u.pathname };
  } catch {
    return null;
  }
}

const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { url: q });

/**
 * Adds a missing `https://`: `nbg1.your-objectstorage.com` →
 * `https://nbg1.your-objectstorage.com`. An http/https URL stays as typed; any
 * other scheme also stays as typed — `providerUrlProblem` refuses it.
 */
export function ensureUrlScheme(value: string): string {
  return ask<string>({ q: 'scheme', value });
}

/**
 * NextCloud server root from whatever was pasted: scheme added, everything from
 * `/index.php`, `/remote.php` or `/apps/` on dropped, query/hash dropped,
 * trailing slashes dropped. A sub-path install keeps its path.
 */
export function normalizeNextcloudUrl(value: string): string {
  const withScheme = ensureUrlScheme(value);
  return ask<string>({ q: 'nextcloudRoot', value, parts: providerUrlParts(withScheme) });
}

/**
 * Host lives in the own home network (or on this device). While the cards
 * module loads the answer is „no" — the refusing side of every check.
 */
export function isLocalNetworkHost(hostname: string): boolean {
  return queryCardOr<boolean, boolean>(CoreCard.Cloud, { url: { q: 'local', hostname } }, false);
}

/**
 * What is wrong with this provider URL, or null. `provider` decides whether
 * plain http is refused (password providers) or only checked for the scheme.
 */
export function providerUrlProblem(provider: string, value: unknown): ProviderUrlProblem | null {
  const parts = typeof value === 'string' ? providerUrlParts(ensureUrlScheme(value)) : null;
  return ask<ProviderUrlProblem | null>({ q: 'problem', provider, value, parts });
}

/** The URL field of a provider config (`endpoint` for S3, `url` otherwise). */
export function providerUrlField(provider: string): 'endpoint' | 'url' | null {
  return ask<'endpoint' | 'url' | null>({ q: 'field', provider });
}

/** `providerUrlProblem` for a whole provider config. */
export function providerConfigUrlProblem(provider: string, config: Record<string, unknown>): ProviderUrlProblem | null {
  const field = providerUrlField(provider);
  return field ? providerUrlProblem(provider, config[field]) : null;
}

/** The parse of a provider config's URL field with its scheme (the wallet hands it to the core). */
export function providerConfigUrlParts(provider: string, config: Record<string, unknown> | null | undefined): ProviderUrlParts | null {
  const field = providerUrlField(provider);
  const v = field && config ? config[field] : undefined;
  return typeof v === 'string' ? providerUrlParts(ensureUrlScheme(v)) : null;
}
