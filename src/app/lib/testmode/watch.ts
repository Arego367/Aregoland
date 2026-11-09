/**
 * The security view of a test device (3653ac, card 0.130; Aras 3653s: „wir
 * Codieren es und schauen nur das es irgendwie liefert … aber nicht ob es
 * sicher ist"). Only in the test app's bundle (started with the figures,
 * metrics.ts); the store bundle has none of it.
 *
 * What it watches, and what goes into the minute row:
 *   hosts    — every host the page talks to (fetch, XMLHttpRequest, WebSocket,
 *              EventSource, sendBeacon, the ICE servers of a peer connection,
 *              and the shell's native_http_request), with count and bytes out
 *              and in (`content-length` where the answer names it); CC judges
 *              them against the known list — anything else is an alarm;
 *   secrets  — every 10 minutes a scan of the page's own storage for what must
 *              never lie there in plaintext: a private key's JWK field, a PEM
 *              private key, a seed phrase. Only the key's NAME and the kind
 *              travel, never a value. With the vault open it reads the store as
 *              it lies on disk, not the page's decrypted view (3683: the view
 *              showed the sealed identity keys as plaintext);
 *   perm     — the permissions the page holds (camera, microphone, location,
 *              notifications);
 *   net      — requests in the minute, and how many of them while hidden.
 * The test accounts hold no person's data; nothing here reads a content.
 */

import { rawStoreView } from '@/app/lib/vault/local-vault';

/**
 * Who asked first for a host this minute (4621): `app` — a script of the
 * page's own origin; `extension` — a browser extension's script running in the
 * page; `foreign` — a script of another origin; `none` — no script frame to
 * read (an inline or native caller). Only the kind travels, never a path.
 */
export type Caller = 'app' | 'extension' | 'foreign' | 'none';
/** One host's minute; `v` names the first caller's kind (4621). */
export interface HostZeile { h: string; n: number; o: number; i: number; v?: Caller }

const EXTENSION_SCHEME = /^(?:chrome|moz|safari-web|ms-browser)-extension:$/;

/**
 * The kind of script that called a way out, read off a stack taken inside the
 * watch (Chrome's „    at f (url:l:c)", Firefox/Safari's „f@url:l:c"). The
 * leading frames carry the watch's own file; the first frame of another file is
 * the caller. All frames in that one file: the caller sits beside the watch in
 * the app's own bundle.
 */
export function callerKind(stack: string | undefined, origin: string | undefined): Caller {
  const urls: string[] = [];
  for (const line of (stack ?? '').split('\n')) {
    const m = /([a-z][a-z0-9+.-]*:\/\/[^\s()]+?)(?::\d+){1,2}\)?\s*$/i.exec(line.trim());
    if (m) urls.push(m[1]);
  }
  if (!urls.length) return 'none';
  const caller = urls.find((x) => x !== urls[0]) ?? urls[0];
  let u: URL;
  try { u = new URL(caller); } catch { return 'none'; }
  if (EXTENSION_SCHEME.test(u.protocol)) return 'extension';
  return origin && u.origin === origin ? 'app' : 'foreign';
}
export interface Fund { k: string; kind: 'jwk-private' | 'pem-private' | 'seed-words' }

/** The shell's own pseudo-hosts — the bridge, the bundle, the stream — are no traffic. */
const INTERN = /^(ipc|tauri|regal|asset)\.localhost$|^localhost$/;

export class NetBuch {
  private hosts = new Map<string, HostZeile>();
  n = 0;
  hidden = 0;

  note(url: string | URL, out: number, hiddenNow: boolean, base?: string, caller?: () => Caller): string | null {
    let host: string;
    try {
      const u = typeof url === 'string' ? new URL(url, base) : url;
      host = u.port ? `${u.hostname.toLowerCase()}:${u.port}` : u.hostname.toLowerCase();
    } catch {
      return null;
    }
    if (!host || INTERN.test(host.replace(/:\d+$/, ''))) return null;
    const z = this.hosts.get(host) ?? { h: host.slice(0, 100), n: 0, o: 0, i: 0, ...(caller ? { v: caller() } : {}) };
    z.n += 1;
    z.o += Math.max(0, out | 0);
    this.hosts.set(host, z);
    this.n += 1;
    if (hiddenNow) this.hidden += 1;
    return host;
  }

  received(host: string | null, bytes: number): void {
    if (!host) return;
    const z = this.hosts.get(host);
    if (z && Number.isFinite(bytes) && bytes > 0) z.i += Math.round(bytes);
  }

  /** The minute's hosts (the busiest 30) and counts; the next minute starts empty. */
  take(): { hosts: HostZeile[]; n: number; hidden: number } {
    const hosts = [...this.hosts.values()].sort((a, b) => b.n - a.n).slice(0, 30);
    const out = { hosts, n: this.n, hidden: this.hidden };
    this.hosts.clear();
    this.n = 0;
    this.hidden = 0;
    return out;
  }
}

function bodySize(body: unknown): number {
  if (body == null) return 0;
  if (typeof body === 'string') return body.length;
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return body.size;
  return 0;
}

const PEM = /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/;
const JWK_D = /"kty"\s*:\s*"(?:EC|RSA|OKP)"[^]*?"d"\s*:\s*"[A-Za-z0-9_-]{16,}"|"d"\s*:\s*"[A-Za-z0-9_-]{16,}"[^]*?"kty"\s*:\s*"(?:EC|RSA|OKP)"/;
const SEED = /(?:^|[^a-z])((?:[a-z]{3,8} ){11,23}[a-z]{3,8})(?:[^a-z]|$)/;

/** What a stored value must never be in plaintext — the kind, or null. */
export function secretKind(value: string): Fund['kind'] | null {
  if (PEM.test(value)) return 'pem-private';
  if (JWK_D.test(value)) return 'jwk-private';
  if (SEED.test(value)) return 'seed-words';
  return null;
}

/**
 * The page's own store scanned as it lies on disk: with the vault open its
 * sealed entries, not the decrypted view `localStorage` answers from (3683).
 */
export function scanOwnStorage(): Fund[] {
  return scanStorage(rawStoreView() ?? localStorage);
}

/** A store scanned: key names and kinds only (at most 20). */
export function scanStorage(store: Pick<Storage, 'length' | 'key' | 'getItem'>): Fund[] {
  const out: Fund[] = [];
  for (let i = 0; i < store.length && out.length < 20; i++) {
    const k = store.key(i);
    if (!k) continue;
    const v = store.getItem(k);
    if (!v) continue;
    const kind = secretKind(v);
    if (kind) out.push({ k: k.slice(0, 80), kind });
  }
  return out;
}

async function permissions(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const p = typeof navigator !== 'undefined' ? navigator.permissions : undefined;
  if (!p?.query) return out;
  for (const [name, key] of [['camera', 'camera'], ['microphone', 'mic'], ['geolocation', 'location'], ['notifications', 'notify']] as const) {
    // 3653bf: a query that never answers (a web view's own) must not hold the minute row back.
    const state = await Promise.race([
      p.query({ name: name as PermissionName }).then((r) => r.state as string, () => null),
      new Promise<null>((r) => setTimeout(() => r(null), 2_000)),
    ]);
    if (state) out[key] = state;
  }
  return out;
}

export const SCAN_EVERY_MS = 10 * 60_000;

let book: NetBuch | null = null;
let funde: Fund[] = [];
let funde_neu = false;

/**
 * 3653bo: one way out that cannot be wrapped (a shell's frozen object, a
 * read-only property) is left as it is — it must never stop the others, nor the
 * minute row: a throw here ended every shell's figures (only plain browsers kept
 * sending). What could not be laid is named in `unwatched`.
 */
const unwatched: string[] = [];
function lay(name: string, f: () => void): void {
  try { f(); } catch { unwatched.push(name); }
}

/** Sets `obj[key]` to `value` — by assignment, else by redefining it; false when neither holds. */
export function replaceProp(obj: object, key: string, value: unknown): boolean {
  const o = obj as Record<string, unknown>;
  try { o[key] = value; } catch { /* read-only: try to redefine it */ }
  if (o[key] === value) return true;
  try { Object.defineProperty(obj, key, { value, configurable: true, writable: true }); } catch { return false; }
  return o[key] === value;
}

/** Lays the watch around the page's ways out (once). */
export function startWatch(): NetBuch {
  if (book) return book;
  const b = new NetBuch();
  book = b;
  const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
  const base = typeof location !== 'undefined' ? location.href : undefined;
  const w = window as unknown as Record<string, unknown> & typeof globalThis;
  const origin = typeof location !== 'undefined' ? location.origin : undefined;
  // Read only when a host is new in the minute: the stack is taken here, inside the wrapper.
  const who = (): Caller => { try { return callerKind(new Error().stack, origin); } catch { return 'none'; } };

  lay('fetch', () => {
    const realFetch = w.fetch.bind(w);
    const watched = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input;
      const host = b.note(url as string | URL, bodySize(init?.body), hidden(), base, who);
      const res = await realFetch(input, init);
      b.received(host, Number(res.headers.get('content-length') ?? 0));
      return res;
    }) as typeof fetch;
    if (!replaceProp(w, 'fetch', watched)) throw new Error('fetch');
  });

  lay('xhr', () => {
    const XHR = w.XMLHttpRequest as typeof XMLHttpRequest | undefined;
    if (!XHR) return;
    const open = XHR.prototype.open;
    const send = XHR.prototype.send;
    XHR.prototype.open = function (this: XMLHttpRequest & { __h?: string | URL }, method: string, url: string | URL, ...rest: unknown[]) {
      this.__h = url;
      return (open as (...a: unknown[]) => void).call(this, method, url, ...rest);
    } as typeof XHR.prototype.open;
    XHR.prototype.send = function (this: XMLHttpRequest & { __h?: string | URL }, body?: Document | XMLHttpRequestBodyInit | null) {
      if (this.__h !== undefined) {
        const host = b.note(this.__h, bodySize(body), hidden(), base, who);
        this.addEventListener('loadend', () => b.received(host, Number(this.getResponseHeader('content-length') ?? 0)));
      }
      return send.call(this, body as XMLHttpRequestBodyInit | null | undefined);
    };
  });

  lay('websocket', () => {
    const WS = w.WebSocket as typeof WebSocket | undefined;
    if (!WS) return;
    const watched = new Proxy(WS, {
      construct(target, args: [string | URL, (string | string[])?]) {
        b.note(args[0], 0, hidden(), base, who);
        return new target(...args);
      },
    });
    if (!replaceProp(w, 'WebSocket', watched)) throw new Error('WebSocket');
  });
  lay('eventsource', () => {
    const ES = w.EventSource as typeof EventSource | undefined;
    if (!ES) return;
    const watched = new Proxy(ES, {
      construct(target, args: [string | URL, EventSourceInit?]) {
        b.note(args[0], 0, hidden(), base, who);
        return new target(...args);
      },
    });
    if (!replaceProp(w, 'EventSource', watched)) throw new Error('EventSource');
  });
  lay('beacon', () => {
    if (typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') return;
    const beacon = navigator.sendBeacon.bind(navigator);
    const watched = (url: string | URL, data?: BodyInit | null) => {
      b.note(url, bodySize(data), hidden(), base, who);
      return beacon(url, data);
    };
    if (!replaceProp(navigator, 'sendBeacon', watched)) throw new Error('sendBeacon');
  });
  lay('ice', () => {
    const PC = w.RTCPeerConnection as typeof RTCPeerConnection | undefined;
    if (!PC) return;
    const watched = new Proxy(PC, {
      construct(target, args: [RTCConfiguration?]) {
        for (const s of args[0]?.iceServers ?? []) {
          for (const u of Array.isArray(s.urls) ? s.urls : [s.urls]) {
            // stun:host:port / turn:host:port?transport=… — read as a URL with a scheme of its own
            const m = /^(?:stuns?|turns?):([^?;]+)/.exec(u);
            if (m) b.note(`https://${m[1]}`, 0, hidden(), undefined, who);
          }
        }
        return new target(...args);
      },
    });
    if (!replaceProp(w, 'RTCPeerConnection', watched)) throw new Error('RTCPeerConnection');
  });
  // The shell's native_http_request leaves the page without a fetch of its own.
  // Tauri's internals object may be frozen — then this one way stays unwatched.
  lay('native-http', () => {
    const internals = (w as { __TAURI_INTERNALS__?: { invoke?: (cmd: string, args?: unknown, opts?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    if (!internals?.invoke) return;
    const invoke = internals.invoke.bind(internals);
    const watched = (cmd: string, args?: unknown, opts?: unknown) => {
      if (cmd === 'native_http_request') {
        const r = (args as { request?: { url?: string; bodyB64?: string } } | undefined)?.request;
        if (r?.url) b.note(r.url, Math.floor(((r.bodyB64 ?? '').length * 3) / 4), hidden(), undefined, who);
      }
      return invoke(cmd, args, opts);
    };
    if (!replaceProp(internals, 'invoke', watched)) throw new Error('invoke');
  });

  const scan = () => {
    try {
      const neu = scanOwnStorage();
      if (JSON.stringify(neu) !== JSON.stringify(funde)) funde_neu = true;
      funde = neu;
    } catch { /* storage not readable */ }
  };
  lay('scan', () => { scan(); setInterval(scan, SCAN_EVERY_MS); });
  return b;
}

/** What the watch adds to the minute row (metrics.ts). Findings go along every time they change, and once an hour. */
export async function watchFigures(now: number): Promise<Record<string, unknown>> {
  if (!book) return {};
  const t = book.take();
  const secrets = funde_neu || now % 3_600_000 < 60_000 ? funde : undefined;
  funde_neu = false;
  return {
    hosts: t.hosts,
    net: { n: t.n, hidden: t.hidden },
    perm: await permissions(),
    ...(secrets ? { secrets } : {}),
    ...(unwatched.length ? { unwatched: unwatched.join(' ').slice(0, 40) } : {}),
  };
}
