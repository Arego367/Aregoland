// Weather through our own server (3025n).
// ─────────────────────────────────────────────────────────────────────────────
// Until 3025n every device asked Open-Meteo directly, so Open-Meteo saw each
// device's IP address and location — a service outside our hand (Leitbilder
// „In der EU betrieben", „Keine Werbung, kein Tracking"). Now the app asks
// this server and this server asks Open-Meteo:
//
//   GET /weather/<forecast|air-quality|marine|climate|geocoding>?<params>
//
// What Open-Meteo gets: a request from this server — no device IP, no header
// of the device, no identity; coordinates rounded to the grid of the weather
// model behind that endpoint (WEATHER_ENDPOINTS[*].step), so a place is one of
// many on the same cell. The app rounds the same way before it sends, so this
// server never sees the exact place either; rounding here again keeps an old
// or foreign client from passing exact coordinates on.
//
// What this server keeps: a short in-memory cache of Open-Meteo's answers,
// keyed by the (rounded) request — nothing about who asked. nginx passes no
// client address to this path (`location /weather/`), so the handler could
// not store one if it wanted to. Nothing is logged.
//
// The brake is on our side of the line, not per caller: at most
// UPSTREAM_PER_MINUTE / UPSTREAM_PER_HOUR calls go to Open-Meteo (its free
// tier allows 600/min, 5000/h); above that the app gets 429, which it already
// names as „zu viele Abrufe". Cache hits and joined in-flight requests do not
// count.

/** Per endpoint: upstream URL, how coarse a coordinate may be, how long an answer stays. */
export const WEATHER_ENDPOINTS = {
  // Forecast models over Europe run at 1–2 km (ICON-D2, AROME): 0.02° ≈ 2.2 km.
  forecast: { url: 'https://api.open-meteo.com/v1/forecast', step: 0.02, ttlMs: 10 * 60_000 },
  // CAMS Europe air quality runs at ~10 km.
  'air-quality': { url: 'https://air-quality-api.open-meteo.com/v1/air-quality', step: 0.1, ttlMs: 30 * 60_000 },
  // Marine models run at ~5 km and coarser.
  marine: { url: 'https://marine-api.open-meteo.com/v1/marine', step: 0.05, ttlMs: 30 * 60_000 },
  // Climate models (CMIP6 downscaled) run at ~10 km; the series does not change.
  climate: { url: 'https://climate-api.open-meteo.com/v1/climate', step: 0.1, ttlMs: 24 * 3_600_000, timeoutMs: 85_000 },
  // A place search carries no coordinate.
  geocoding: { url: 'https://geocoding-api.open-meteo.com/v1/search', step: null, ttlMs: 24 * 3_600_000 },
};

/** The parameters the app sends, and what each may hold. Anything else is refused. */
const PARAMS = {
  latitude: /^-?\d{1,3}(\.\d{1,8})?$/,
  longitude: /^-?\d{1,3}(\.\d{1,8})?$/,
  current: /^[A-Za-z0-9_,]{1,600}$/,
  hourly: /^[A-Za-z0-9_,]{1,600}$/,
  daily: /^[A-Za-z0-9_,]{1,600}$/,
  models: /^[A-Za-z0-9_,]{1,200}$/,
  forecast_days: /^\d{1,2}$/,
  timezone: /^(auto|[A-Za-z_]{1,30}(\/[A-Za-z_+-]{1,30}){0,2})$/,
  start_date: /^\d{4}-\d{2}-\d{2}$/,
  end_date: /^\d{4}-\d{2}-\d{2}$/,
  name: /^[^\u0000-\u001f]{1,100}$/u,
  count: /^\d{1,2}$/,
  language: /^[a-z]{2}$/,
  format: /^json$/,
};

const UPSTREAM_PER_MINUTE = 500;
const UPSTREAM_PER_HOUR = 4500;
const FETCH_TIMEOUT_MS = 12_000;
/** The climate answer is several MB; the cache holds a few dozen of them. */
const CACHE_MAX_BYTES = 96 * 1024 * 1024;

/** `step` 0.02 → 2 decimals; the rounded value printed without float noise. */
export function roundCoord(value, step) {
  const decimals = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
  const text = (Math.round(value / step) * step).toFixed(decimals);
  if (Number(text) === 0) return '0';
  return decimals > 0 ? text.replace(/\.?0+$/, '') : text;
}

class Refused extends Error {
  constructor(status, error) {
    super(error);
    this.status = status;
  }
}

/**
 * The proxy. `fetchImpl` and `now` are seams for the smoke; the server passes
 * nothing and gets the real ones.
 */
export function createWeatherProxy({ fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  /** key → { status, body: Buffer, expires } — Map order is the eviction order. */
  const cache = new Map();
  let cacheBytes = 0;
  /** key → Promise<{ status, body }> of a call already on its way. */
  const inFlight = new Map();
  /** Times of the upstream calls in the last hour — only times, nothing else. */
  let calls = [];

  function upstreamUrl(endpoint, query) {
    const def = WEATHER_ENDPOINTS[endpoint];
    if (!def) throw new Refused(404, 'unknown weather endpoint');
    const out = new URL(def.url);
    for (const [k, v] of query) {
      const rule = PARAMS[k];
      if (!rule) throw new Refused(400, `parameter not allowed: ${k.slice(0, 40)}`);
      if (!rule.test(v)) throw new Refused(400, `parameter malformed: ${k}`);
      if (out.searchParams.has(k)) throw new Refused(400, `parameter twice: ${k}`);
      out.searchParams.set(k, v);
    }
    if (def.step === null) {
      if (out.searchParams.has('latitude') || out.searchParams.has('longitude')) throw new Refused(400, 'no coordinates here');
      if (!out.searchParams.has('name')) throw new Refused(400, 'name missing');
    } else {
      for (const [k, max] of [['latitude', 90], ['longitude', 180]]) {
        const v = Number(out.searchParams.get(k));
        if (!out.searchParams.has(k) || !Number.isFinite(v) || Math.abs(v) > max) throw new Refused(400, `${k} missing or out of range`);
        out.searchParams.set(k, roundCoord(v, def.step));
      }
    }
    // One order for one request, so the cache key does not depend on the caller's order.
    out.searchParams.sort();
    return out.toString();
  }

  function fromCache(key) {
    const hit = cache.get(key);
    if (!hit) return null;
    if (hit.expires <= now()) {
      cache.delete(key);
      cacheBytes -= hit.body.length;
      return null;
    }
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }

  function toCache(key, status, body, ttlMs) {
    if (body.length > CACHE_MAX_BYTES / 4) return;
    cache.set(key, { status, body, expires: now() + ttlMs });
    cacheBytes += body.length;
    for (const [k, v] of cache) {
      if (cacheBytes <= CACHE_MAX_BYTES) break;
      cache.delete(k);
      cacheBytes -= v.body.length;
    }
  }

  function takeBudget() {
    const t = now();
    calls = calls.filter((c) => c > t - 3_600_000);
    const lastMinute = calls.filter((c) => c > t - 60_000).length;
    if (lastMinute >= UPSTREAM_PER_MINUTE || calls.length >= UPSTREAM_PER_HOUR) return false;
    calls.push(t);
    return true;
  }

  async function ask(endpoint, key) {
    const def = WEATHER_ENDPOINTS[endpoint];
    if (!takeBudget()) return { status: 429, body: Buffer.from(JSON.stringify({ error: 'weather_rate_limited' })) };
    let res;
    try {
      // Only what the request needs — no header of the device travels on.
      res = await fetchImpl(key, {
        headers: { Accept: 'application/json', 'User-Agent': 'Aregoland-weather' },
        signal: AbortSignal.timeout(def.timeoutMs ?? FETCH_TIMEOUT_MS),
      });
    } catch {
      return { status: 502, body: Buffer.from(JSON.stringify({ error: 'weather_upstream_unreachable' })) };
    }
    const body = Buffer.from(await res.arrayBuffer());
    if (res.status === 200) {
      toCache(key, 200, body, def.ttlMs);
      return { status: 200, body };
    }
    // 400 carries Open-Meteo's reason (a field it does not know); 429 is its rate limit.
    if (res.status === 400 || res.status === 429) return { status: res.status, body };
    return { status: 502, body: Buffer.from(JSON.stringify({ error: 'weather_upstream_failed', status: res.status })) };
  }

  /** `true` when the request was a weather request (answered), `false` otherwise. */
  async function handle(req, res, url) {
    const m = url.pathname.match(/^\/weather\/([a-z-]{1,20})$/);
    if (!m) return false;
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(body);
    };
    if (req.method !== 'GET') {
      send(405, JSON.stringify({ error: 'GET only' }));
      return true;
    }
    let key;
    try {
      key = upstreamUrl(m[1], url.searchParams);
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      send(err.status, JSON.stringify({ error: err.message }));
      return true;
    }
    const hit = fromCache(key);
    if (hit) {
      send(hit.status, hit.body);
      return true;
    }
    let p = inFlight.get(key);
    if (!p) {
      p = ask(m[1], key).finally(() => inFlight.delete(key));
      inFlight.set(key, p);
    }
    const r = await p;
    send(r.status, r.body);
    return true;
  }

  return { handle, upstreamUrl, cacheSize: () => cache.size };
}
