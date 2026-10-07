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
 */

const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;

/** Error codes the create functions throw for a refused URL. */
export const URL_BAD_SCHEME = 'url_bad_scheme';
export const URL_INSECURE_HTTP = 'url_insecure_http';

export type ProviderUrlProblem = typeof URL_BAD_SCHEME | typeof URL_INSECURE_HTTP;

/**
 * Adds a missing `https://`: `nbg1.your-objectstorage.com` →
 * `https://nbg1.your-objectstorage.com`. An http/https URL stays as typed (a
 * home server may well use http). Any other scheme also stays as typed — it is
 * not "fixed" into something else, `providerUrlProblem` refuses it.
 */
export function ensureUrlScheme(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  if (SCHEME_RE.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

/**
 * NextCloud server root from whatever was pasted: scheme added, everything from
 * `/index.php`, `/remote.php` or `/apps/` on dropped, query/hash dropped,
 * trailing slashes dropped. A sub-path install (`https://x.de/nextcloud`) keeps
 * its path.
 */
export function normalizeNextcloudUrl(value: string): string {
  const withScheme = ensureUrlScheme(value);
  if (!withScheme) return withScheme;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return withScheme.replace(/\/+$/, '');
  }
  let path = url.pathname;
  const cut = path.search(/\/(index\.php|remote\.php|apps)(\/|$)/i);
  if (cut >= 0) path = path.slice(0, cut);
  path = path.replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${path}`;
}

/** Host lives in the own home network (or on this device). */
export function isLocalNetworkHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home.arpa') || h.endsWith('.fritz.box')) return true;
  // Names only a home or private network resolves; `.ts.net` is a Tailscale
  // name, reached through the encrypted tunnel (2949aa).
  if (h.endsWith('.home') || h.endsWith('.internal') || h.endsWith('.ts.net')) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    // 3005g: 100.64.0.0/10 is NOT home network. It is Tailscale's range, but
    // also the carrier-grade NAT of internet providers, and the app cannot
    // tell the two apart — a password over plain http there could cross the
    // provider's network in clear. Tailscale stays reachable by its `.ts.net`
    // name (above) or over https.
    return false;
  }
  if (h.includes(':')) {
    // IPv6: loopback, unique local (fc00::/7), link local (fe80::/10).
    if (h === '::1') return true;
    return /^f[cd][0-9a-f]{0,2}:/.test(h) || /^fe[89ab][0-9a-f]?:/.test(h);
  }
  // A single-label name (`nas`, `raspberrypi`) only resolves inside the home network.
  return !h.includes('.');
}

/** Providers whose credential travels with every request (HTTP Basic auth). */
function sendsPasswordPerRequest(provider: string): boolean {
  return provider === 'webdav' || provider === 'nextcloud';
}

/**
 * What is wrong with this provider URL, or null. `provider` decides whether
 * plain http is refused (password providers) or only checked for the scheme.
 */
export function providerUrlProblem(provider: string, value: unknown): ProviderUrlProblem | null {
  if (typeof value !== 'string' || !value.trim()) return null; // "missing" is the form's job
  let url: URL;
  try {
    url = new URL(ensureUrlScheme(value));
  } catch {
    return URL_BAD_SCHEME;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return URL_BAD_SCHEME;
  if (url.protocol === 'http:' && sendsPasswordPerRequest(provider) && !isLocalNetworkHost(url.hostname)) {
    return URL_INSECURE_HTTP;
  }
  return null;
}

/** The URL field of a provider config (`endpoint` for S3, `url` otherwise). */
export function providerUrlField(provider: string): 'endpoint' | 'url' | null {
  if (provider === 'custom-s3') return 'endpoint';
  if (provider === 'webdav' || provider === 'nextcloud') return 'url';
  return null;
}

/** `providerUrlProblem` for a whole provider config. */
export function providerConfigUrlProblem(provider: string, config: Record<string, unknown>): ProviderUrlProblem | null {
  const field = providerUrlField(provider);
  return field ? providerUrlProblem(provider, config[field]) : null;
}
