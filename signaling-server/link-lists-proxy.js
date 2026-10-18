// The two danger lists of „Links auf Gefahren prüfen" through our own server (3410).
// ─────────────────────────────────────────────────────────────────────────────
// Until 3410 a device with the switch on fetched both lists straight from
// GitHub (raw.githubusercontent.com) and GitLab Pages (malware-filter.gitlab.io)
// — both outside the EU, both saw the device's IP, user agent and time, once on
// switching on and again on every refresh. The sources stay as Aras approved
// them (838k); only the way changes:
//
//   GET /lists/<phishing-database|urlhaus>
//
// What the providers get: a request from this server — no device IP, no header
// of the device, no identity. They see one caller, not who uses the switch.
//
// What this server keeps: the newest copy of each list in memory (plain and
// gzip), nothing about who asked. nginx passes no client address to this path
// and writes no access log for it (`location /lists/`), so the handler could not
// store one if it wanted to. Nothing is logged.
//
// One upstream call per list per TTL, whatever the number of devices; callers
// meanwhile join the call on its way. When the provider fails, the last good
// copy is served on — an old list still checks, the app shows its date.

/** Per list: upstream URL, how long a copy stays. The ids are LINK_SAFETY_SOURCES[*].id in the app — change both. */
export const LINK_LISTS = {
  'phishing-database': {
    url: 'https://raw.githubusercontent.com/mitchellkrogza/Phishing.Database/master/phishing-domains-ACTIVE.txt',
    ttlMs: 6 * 3_600_000,
  },
  // The mirror refreshes every 12 hours.
  urlhaus: {
    url: 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-domains-online.txt',
    ttlMs: 6 * 3_600_000,
  },
};

const FETCH_TIMEOUT_MS = 120_000;
/** Same bound as LINK_SAFETY_MAX_LIST_BYTES in the app: a list above it is not a list. */
const MAX_LIST_BYTES = 64 * 1024 * 1024;

/**
 * The mirror. `fetchImpl`, `now` and `gzip` are seams for the smoke; the server
 * passes nothing and gets the real ones.
 */
export function createLinkListsProxy({ fetchImpl = globalThis.fetch, now = () => Date.now(), gzip } = {}) {
  /** id → { plain: Buffer, gz: Buffer, expires } */
  const copies = new Map();
  /** id → Promise of a refresh already on its way. */
  const inFlight = new Map();

  async function compress(buf) {
    if (gzip) return gzip(buf);
    const { gzip: zgzip } = await import('node:zlib');
    return new Promise((resolve, reject) => zgzip(buf, { level: 9 }, (err, out) => (err ? reject(err) : resolve(out))));
  }

  /** Fetches one list; resolves to the fresh copy or `null` when the provider failed. */
  async function refresh(id) {
    const def = LINK_LISTS[id];
    try {
      // Only what the request needs — no header of the device travels on.
      const res = await fetchImpl(def.url, {
        headers: { Accept: 'text/plain', 'User-Agent': 'Aregoland-lists' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (res.status !== 200) {
        console.warn(`[link-lists] ${id}: upstream answered ${res.status}`);
        return null;
      }
      const declared = Number(res.headers.get('content-length') ?? '');
      if (Number.isFinite(declared) && declared > MAX_LIST_BYTES) {
        console.warn(`[link-lists] ${id}: upstream list too large (${declared} B)`);
        return null;
      }
      const plain = Buffer.from(await res.arrayBuffer());
      if (plain.length > MAX_LIST_BYTES) {
        console.warn(`[link-lists] ${id}: upstream list too large (${plain.length} B)`);
        return null;
      }
      const copy = { plain, gz: await compress(plain), expires: now() + def.ttlMs };
      copies.set(id, copy);
      return copy;
    } catch (err) {
      console.warn(`[link-lists] ${id}: upstream unreachable (${err?.name ?? 'error'})`);
      return null;
    }
  }

  /** The copy to serve: fresh from memory, else refreshed, else the last good one. */
  async function copyOf(id) {
    const held = copies.get(id);
    if (held && held.expires > now()) return held;
    let p = inFlight.get(id);
    if (!p) {
      p = refresh(id).finally(() => inFlight.delete(id));
      inFlight.set(id, p);
    }
    return (await p) ?? held ?? null;
  }

  /** `true` when the request was a list request (answered), `false` otherwise. */
  async function handle(req, res, url) {
    const m = url.pathname.match(/^\/lists\/([a-z-]{1,40})$/);
    if (!m) return false;
    const fail = (status, error) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error }));
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      fail(405, 'GET only');
      return true;
    }
    if (!Object.hasOwn(LINK_LISTS, m[1])) {
      fail(404, 'unknown list');
      return true;
    }
    const copy = await copyOf(m[1]);
    if (!copy) {
      fail(502, 'link_list_upstream_failed');
      return true;
    }
    // Content-Length is what the device's data plan pays — the app reads it as
    // the transfer size, so the compressed copy goes whenever the caller takes it.
    const gz = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
    const body = gz ? copy.gz : copy.plain;
    const headers = {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': String(body.length),
      'Cache-Control': 'no-store',
      Vary: 'Accept-Encoding',
    };
    if (gz) headers['Content-Encoding'] = 'gzip';
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  }

  return { handle, copyOf };
}
