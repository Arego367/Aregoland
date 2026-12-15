/**
 * A deterministic, headless stand-in for the browser the app's crypto runs in
 * — only for the test-vector writer (Vision 1B.2A.3L sheet N3, cover 3500).
 *
 * The vectors must come out byte for byte the same on every machine and every
 * run, but the app's own functions draw randomness and time themselves. This
 * file replaces exactly those sources while one vector set is written, and puts
 * the originals back afterwards:
 *
 *   * `crypto.getRandomValues` / `crypto.randomUUID` / `Math.random` — a SHA-256 counter stream
 *     from a fixed seed (one seed per vector file, so adding a vector to one
 *     file never shifts another).
 *   * `crypto.subtle.generateKey` — AES/HMAC keys from the same stream; P-256
 *     key pairs from a scalar out of the stream (public point via node:crypto);
 *     Ed25519 and X25519 key pairs from a 32-byte seed out of the stream
 *     (3640h, for ts-mls).
 *   * `crypto.subtle.sign` with ECDSA — WebCrypto picks a random nonce, so the
 *     signature is computed here with a nonce derived from the key and the
 *     message. The result is a valid ECDSA P-256 signature that any verifier
 *     accepts; the Rust side VERIFIES these signatures, it cannot reproduce them.
 *   * `Date.now` — a fixed clock.
 *   * `localStorage`, `Storage`, `window`, `indexedDB` — in memory, so the app's
 *     key stores work without a browser.
 *
 * Nothing in `src/` is patched; the app code runs unchanged against these
 * stand-ins.
 */
import { createECDH, createHash, createHmac } from 'node:crypto';

export const FIXED_NOW = Date.UTC(2026, 9, 21, 12, 0, 0); // 2026-10-21T12:00:00Z

// ── Seeded stream ───────────────────────────────────────────────────────────

export class Stream {
  private counter = 0;
  private buffer = Buffer.alloc(0);
  constructor(private readonly seed: string) {}
  bytes(n: number): Uint8Array<ArrayBuffer> {
    while (this.buffer.length < n) {
      const block = createHash('sha256').update(`${this.seed}|${this.counter++}`).digest();
      this.buffer = Buffer.concat([this.buffer, block]);
    }
    const out = new Uint8Array(this.buffer.subarray(0, n));
    this.buffer = this.buffer.subarray(n);
    return out;
  }
}

// ── Encoding helpers for the vector files ───────────────────────────────────

export const hex = (b: Uint8Array | ArrayBuffer): string => Buffer.from(b instanceof ArrayBuffer ? new Uint8Array(b) : b).toString('hex');
export const unhex = (s: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(s, 'hex'));
export const b64 = (b: Uint8Array | ArrayBuffer): string => Buffer.from(b instanceof ArrayBuffer ? new Uint8Array(b) : b).toString('base64');
export const unb64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'base64'));
export const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
export const sha256hex = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const b64url = (b: Uint8Array): string => Buffer.from(b).toString('base64url');

/** A fixed byte pattern of any length: byte i = (i * 31 + salt) mod 251. */
export function pattern(length: number, salt = 0): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = (i * 31 + salt) % 251;
  return out;
}

// ── P-256 ───────────────────────────────────────────────────────────────────

const P256_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
const big = (b: Uint8Array): bigint => BigInt(`0x${Buffer.from(b).toString('hex') || '0'}`);
const toBytes32 = (n: bigint): Uint8Array => new Uint8Array(Buffer.from(n.toString(16).padStart(64, '0'), 'hex'));
const mod = (a: bigint, m: bigint): bigint => ((a % m) + m) % m;
function modInv(a: bigint, m: bigint): bigint {
  let [r0, r1] = [mod(a, m), m];
  let [s0, s1] = [1n, 0n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  return mod(s0, m);
}

/** A P-256 key pair as JWKs from a 32-byte scalar (taken mod n, never 0). */
export function p256FromScalar(seed: Uint8Array): { privateJwk: JsonWebKey; publicJwk: JsonWebKey } {
  const d = mod(big(seed), P256_N - 1n) + 1n;
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from(toBytes32(d)));
  const pub = ecdh.getPublicKey(); // 0x04 | X | Y
  const x = b64url(pub.subarray(1, 33));
  const y = b64url(pub.subarray(33, 65));
  return {
    privateJwk: { kty: 'EC', crv: 'P-256', x, y, d: b64url(toBytes32(d)), ext: true },
    publicJwk: { kty: 'EC', crv: 'P-256', x, y, ext: true },
  };
}

/** ECDSA P-256 / SHA-256, IEEE P1363 (r ‖ s) — the WebCrypto form. */
function ecdsaSign(dB64url: string, message: Uint8Array, hash: string): Uint8Array {
  const d = big(new Uint8Array(Buffer.from(dB64url, 'base64url')));
  const algo = hash.replace('-', '').toLowerCase();
  const z = big(createHash(algo).update(message).digest().subarray(0, 32));
  for (let i = 0; ; i++) {
    const k = mod(big(createHmac('sha256', Buffer.from(toBytes32(d))).update(message).update(String(i)).digest()), P256_N - 1n) + 1n;
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(Buffer.from(toBytes32(k)));
    const r = mod(big(ecdh.getPublicKey().subarray(1, 33)), P256_N);
    if (r === 0n) continue;
    const s = mod(modInv(k, P256_N) * (z + r * d), P256_N);
    if (s === 0n) continue;
    const out = new Uint8Array(64);
    out.set(toBytes32(r), 0);
    out.set(toBytes32(s), 32);
    return out;
  }
}

// ── Storage ─────────────────────────────────────────────────────────────────

/** A fresh `Storage` class per environment: the vault patches its prototype. */
function makeStorageClass() {
  const data = new WeakMap<object, Map<string, string>>();
  const mapOf = (s: object) => {
    let m = data.get(s);
    if (!m) { m = new Map(); data.set(s, m); }
    return m;
  };
  class Storage {
    getItem(key: string): string | null { const v = mapOf(this).get(String(key)); return v === undefined ? null : v; }
    setItem(key: string, value: string): void { mapOf(this).set(String(key), String(value)); }
    removeItem(key: string): void { mapOf(this).delete(String(key)); }
    clear(): void { mapOf(this).clear(); }
    key(i: number): string | null { return [...mapOf(this).keys()][i] ?? null; }
    get length(): number { return mapOf(this).size; }
  }
  return Storage;
}

// ── IndexedDB (in memory, scoped per database) ──────────────────────────────

type Row = Map<unknown, unknown>;
interface StoreDef { keyPath: string | null; rows: Row; indexes: Map<string, string> }

function later(fn: () => void): void {
  setTimeout(fn, 0);
}

function makeIndexedDB() {
  const dbs = new Map<string, { version: number; stores: Map<string, StoreDef> }>();

  const request = <T>(run: () => T) => {
    const req: Record<string, unknown> = { result: undefined, error: null, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      try {
        req.result = run();
        (req.onsuccess as ((e: unknown) => void) | null)?.({ target: req });
      } catch (e) {
        req.error = e;
        (req.onerror as ((e: unknown) => void) | null)?.({ target: req });
      }
    });
    return req;
  };

  const makeDb = (name: string) => {
    const entry = dbs.get(name)!;
    const db = {
      name,
      get version() { return entry.version; },
      objectStoreNames: {
        contains: (n: string) => entry.stores.has(n),
        get length() { return entry.stores.size; },
      },
      createObjectStore(n: string, opts?: { keyPath?: string }) {
        const def: StoreDef = { keyPath: opts?.keyPath ?? null, rows: new Map(), indexes: new Map() };
        entry.stores.set(n, def);
        return { indexNames: { contains: (name: string) => def.indexes.has(name) }, createIndex(name: string, keyPath: string) { def.indexes.set(name, keyPath); } };
      },
      deleteObjectStore(n: string) { entry.stores.delete(n); },
      close() { /* nothing to close */ },
      transaction(names: string | string[]) {
        const tx: Record<string, unknown> = { oncomplete: null, onerror: null, onabort: null, error: null };
        let pending = 0;
        let finished = false;
        const settle = () => {
          later(() => {
            if (finished || pending > 0) return;
            finished = true;
            (tx.oncomplete as (() => void) | null)?.();
          });
        };
        const wrap = <T>(run: () => T) => {
          pending++;
          const req = request(() => {
            try { return run(); } finally { pending--; settle(); }
          });
          return req;
        };
        tx.objectStore = (n: string) => {
          const def = entry.stores.get(n);
          if (!def) throw new Error(`fake-idb: no store ${n}`);
          const keyOf = (value: unknown, key?: unknown) =>
            key !== undefined ? key : def.keyPath ? (value as Record<string, unknown>)[def.keyPath] : undefined;
          return {
            get: (k: unknown) => wrap(() => def.rows.get(k)),
            getAll: () => wrap(() => [...def.rows.values()]),
            getAllKeys: () => wrap(() => [...def.rows.keys()]),
            getKey: (k: unknown) => wrap(() => (def.rows.has(k) ? k : undefined)),
            put: (v: unknown, k?: unknown) => wrap(() => { const key = keyOf(v, k); def.rows.set(key, v); return key; }),
            add: (v: unknown, k?: unknown) => wrap(() => {
              const key = keyOf(v, k);
              if (def.rows.has(key)) throw new Error('ConstraintError');
              def.rows.set(key, v);
              return key;
            }),
            delete: (k: unknown) => wrap(() => { def.rows.delete(k); }),
            clear: () => wrap(() => { def.rows.clear(); }),
            count: () => wrap(() => def.rows.size),
            // 3642q: a cursor over the rows in insertion order (the tile
            // images' sweep and full read walk the store with one).
            openCursor: () => {
              const keys = [...def.rows.keys()];
              let at = 0;
              const req: Record<string, unknown> = { result: null, error: null, onsuccess: null, onerror: null };
              const step = () => {
                pending++;
                queueMicrotask(() => {
                  try {
                    while (at < keys.length && !def.rows.has(keys[at])) at++;
                    if (at < keys.length) {
                      const key = keys[at++];
                      req.result = { key, value: def.rows.get(key), continue: step, delete: () => { def.rows.delete(key); } };
                    } else {
                      req.result = null;
                    }
                    (req.onsuccess as ((e: unknown) => void) | null)?.({ target: req });
                  } finally {
                    pending--;
                    settle();
                  }
                });
              };
              step();
              return req;
            },
            index: (name: string) => {
              const kp = def.indexes.get(name);
              if (!kp) throw new Error(`fake-idb: no index ${name}`);
              const match = (v: unknown, q: unknown) => q === undefined || (v as Record<string, unknown>)[kp] === q;
              return {
                getAll: (q?: unknown) => wrap(() => [...def.rows.values()].filter((v) => match(v, q))),
                getAllKeys: (q?: unknown) => wrap(() => [...def.rows.entries()].filter(([, v]) => match(v, q)).map(([k]) => k)),
                get: (q: unknown) => wrap(() => [...def.rows.values()].find((v) => match(v, q))),
              };
            },
          };
        };
        void names;
        settle();
        return tx;
      },
    };
    return db;
  };

  return {
    open(name: string, version = 1) {
      const req: Record<string, unknown> = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null };
      queueMicrotask(() => {
        // 4617: the catch-up shelf's disk copy is refused, as in
        // `scripts/native-shared/kit/fake-indexeddb.mjs`: it seals with fresh IVs, which
        // would land in the stream the core replays, and no vector reads it.
        if (name === 'aregoland-local-shelf') {
          req.error = new Error('blocked');
          (req.onerror as ((e: unknown) => void) | null)?.({ target: req });
          return;
        }
        let entry = dbs.get(name);
        const upgrade = !entry || entry.version < version;
        if (!entry) { entry = { version, stores: new Map() }; dbs.set(name, entry); }
        if (upgrade) entry.version = version;
        req.result = makeDb(name);
        if (upgrade) (req.onupgradeneeded as ((e: unknown) => void) | null)?.({ target: req, oldVersion: 0, newVersion: version });
        (req.onsuccess as ((e: unknown) => void) | null)?.({ target: req });
      });
      return req;
    },
    deleteDatabase(name: string) {
      return request(() => { dbs.delete(name); });
    },
    databases: async () => [...dbs.entries()].map(([name, e]) => ({ name, version: e.version })),
  };
}

// ── Install / restore ───────────────────────────────────────────────────────

export interface Env {
  stream: Stream;
  storage: Storage;
  StorageClass: ReturnType<typeof makeStorageClass>;
  /** Every key `generateKey` handed out, in order (raw bytes or private JWK) — the vectors name them. */
  generated: Array<{ algorithm: string; raw?: string; privateJwk?: JsonWebKey; publicJwk?: JsonWebKey }>;
  restore(): void;
}

/**
 * Put the stand-ins in place for one vector set. Always pair with
 * `env.restore()` (in a `finally`).
 */
export function installEnv(seed: string): Env {
  const stream = new Stream(`aregoland-vectors|${seed}`);
  const g = globalThis as Record<string, unknown>;
  const saved: Array<() => void> = [];
  const setGlobal = (name: string, value: unknown) => {
    const had = Object.getOwnPropertyDescriptor(g, name);
    Object.defineProperty(g, name, { value, configurable: true, writable: true });
    saved.push(() => { if (had) Object.defineProperty(g, name, had); else delete g[name]; });
  };
  const setOn = (obj: object, name: string, value: unknown) => {
    const had = Object.getOwnPropertyDescriptor(obj, name);
    Object.defineProperty(obj, name, { value, configurable: true, writable: true });
    saved.push(() => { if (had) Object.defineProperty(obj, name, had); else delete (obj as Record<string, unknown>)[name]; });
  };

  const c = globalThis.crypto;
  const subtle = c.subtle;
  const origGenerate = subtle.generateKey.bind(subtle);
  const origImport = subtle.importKey.bind(subtle);
  const origSign = subtle.sign.bind(subtle);
  /** Private JWKs of the EC keys created or imported here — for the ECDSA nonce. */
  const ecPrivate = new WeakMap<CryptoKey, string>();
  const generated: Env['generated'] = [];

  setOn(c, 'getRandomValues', <T extends ArrayBufferView | null>(arr: T): T => {
    if (arr) {
      const view = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
      view.set(stream.bytes(view.length));
    }
    return arr;
  });
  // 3640h: ts-mls greases its capabilities with `Math.random` (grease.js).
  setOn(Math, 'random', () => {
    const b = stream.bytes(7);
    let v = 0;
    for (let i = 0; i < 7; i++) v = v * 256 + b[i];
    return (v % 2 ** 53) / 2 ** 53;
  });
  setOn(c, 'randomUUID', () => {
    const b = stream.bytes(16);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = hex(b);
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  });
  setOn(subtle, 'importKey', async (...args: Parameters<SubtleCrypto['importKey']>) => {
    const key = await (origImport as (...a: unknown[]) => Promise<CryptoKey>)(...args);
    const [format, data] = args as unknown as [KeyFormat, unknown];
    if (format === 'jwk' && (data as JsonWebKey).kty === 'EC' && (data as JsonWebKey).d) ecPrivate.set(key, (data as JsonWebKey).d!);
    return key;
  });
  setOn(subtle, 'generateKey', async (algorithm: AlgorithmIdentifier & { name: string; length?: number; namedCurve?: string; hash?: unknown }, extractable: boolean, usages: KeyUsage[]) => {
    const name = (typeof algorithm === 'string' ? algorithm : algorithm.name).toUpperCase();
    if (name === 'AES-GCM' || name === 'AES-CBC' || name === 'AES-CTR' || name === 'AES-KW') {
      const raw = stream.bytes((algorithm.length ?? 256) / 8);
      generated.push({ algorithm: name, raw: hex(raw) });
      return origImport('raw', raw, algorithm, extractable, usages);
    }
    if (name === 'HMAC') {
      const raw = stream.bytes(algorithm.length ? algorithm.length / 8 : 64);
      generated.push({ algorithm: name, raw: hex(raw) });
      return origImport('raw', raw, algorithm, extractable, usages);
    }
    if ((name === 'ECDH' || name === 'ECDSA') && algorithm.namedCurve === 'P-256') {
      const { privateJwk, publicJwk } = p256FromScalar(stream.bytes(32));
      generated.push({ algorithm: name, privateJwk, publicJwk });
      const privUsages = usages.filter((u) => u === 'sign' || u === 'deriveBits' || u === 'deriveKey');
      const pubUsages = usages.filter((u) => u === 'verify');
      const privateKey = await origImport('jwk', privateJwk, algorithm, extractable, privUsages);
      const publicKey = await origImport('jwk', publicJwk, algorithm, true, pubUsages);
      ecPrivate.set(privateKey, privateJwk.d!);
      return { privateKey, publicKey };
    }
    if (name === 'ED25519' || name === 'X25519') {
      // 3640h: ts-mls draws its MLS signature and HPKE keys here. The private
      // key is a 32-byte seed out of the stream, wrapped as PKCS#8 (RFC 8410);
      // the public half comes from it. Ed25519 signatures are deterministic
      // anyway, so `sign` needs no stand-in for them.
      const seed = stream.bytes(32);
      const prefix = name === 'ED25519' ? '302e020100300506032b657004220420' : '302e020100300506032b656e04220420';
      const pkcs8 = new Uint8Array(Buffer.concat([Buffer.from(prefix, 'hex'), Buffer.from(seed)]));
      generated.push({ algorithm: name, seed: hex(seed) });
      const privUsages = usages.filter((u) => u === 'sign' || u === 'deriveBits' || u === 'deriveKey');
      const pubUsages = usages.filter((u) => u === 'verify');
      const privateKey = await origImport('pkcs8', pkcs8, algorithm, true, privUsages);
      const jwk = await subtle.exportKey('jwk', privateKey);
      const publicKey = await origImport('jwk', { kty: jwk.kty, crv: jwk.crv, x: jwk.x }, algorithm, true, pubUsages);
      const priv = extractable ? privateKey : await origImport('pkcs8', pkcs8, algorithm, false, privUsages);
      return { privateKey: priv, publicKey };
    }
    // Anything else would be random — refuse instead of writing a vector that cannot repeat.
    void origGenerate;
    throw new Error(`vectors: generateKey(${name}) has no deterministic stand-in`);
  });
  setOn(subtle, 'sign', async (algorithm: AlgorithmIdentifier & { name: string; hash?: string | { name: string } }, key: CryptoKey, data: BufferSource) => {
    if (typeof algorithm !== 'string' && algorithm.name.toUpperCase() === 'ECDSA') {
      const d = ecPrivate.get(key);
      if (!d) throw new Error('vectors: ECDSA key unknown to the stand-in (import it as JWK inside the environment)');
      const hash = typeof algorithm.hash === 'string' ? algorithm.hash : algorithm.hash?.name ?? 'SHA-256';
      const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      return ecdsaSign(d, bytes, hash).buffer;
    }
    return origSign(algorithm, key, data);
  });

  const realNow = Date.now;
  Date.now = () => FIXED_NOW;
  saved.push(() => { Date.now = realNow; });

  const StorageClass = makeStorageClass();
  const storage = new StorageClass() as unknown as Storage;
  setGlobal('Storage', StorageClass);
  setGlobal('localStorage', storage);
  setGlobal('sessionStorage', new StorageClass());
  setGlobal('window', globalThis);
  if (typeof g.addEventListener !== 'function') {
    setGlobal('addEventListener', () => undefined);
    setGlobal('removeEventListener', () => undefined);
  }
  const idb = makeIndexedDB();
  setGlobal('indexedDB', idb);

  return {
    stream,
    storage,
    StorageClass,
    generated,
    restore() {
      while (saved.length) saved.pop()!();
    },
  };
}
