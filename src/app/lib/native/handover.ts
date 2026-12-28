/**
 * The handover file (N4, cover 3501; Vision 1B.2A.3L Native apps 4.2, card
 * `0 App Module.md` 0.132).
 *
 * The old apps (Tauri Android/Windows/Linux, the Apple WKWebView app) keep
 * everything in the WebView's own storage — IndexedDB and localStorage — which
 * the native apps that replace them cannot read. This module writes ALL of it
 * that only lives on this device into the app's private file store
 * (`app-store/handover/`, card 0.11), sealed with the same OS key as the 0.13
 * mirror (`mirror_seal`), so that the native app's first start can import it
 * through the same key store entry. It is the 0.12/0.13 mirror extended from
 * „the three crypto stores" to „everything".
 *
 * The format is fixed HERE and written down in card 0.132; the native import
 * reads it from the card, not from this code. In short:
 *
 *   * `handover/index`     — the sealed index (JSON, {@link HandoverIndex}).
 *   * `handover/s/<id>`    — a sealed segment: UTF-8 NDJSON, one record per
 *                            line `{"k":<key>,"v":<value>}`, in key order.
 *   * `handover/p/<id>.<n>`— part n of a large value (blob, long binary or
 *                            string), sealed raw bytes.
 *
 * Every file is exactly the bytes `mirror_seal` returned for its plaintext —
 * no plaintext ever. A shell that cannot seal (`mirror_seal_unavailable`, or a
 * shell without the command) keeps NO handover and removes one left from
 * before (the 3406 rule of 0.13); a key store that refuses this time writes
 * nothing and keeps what lies there.
 *
 * Values travel in a lossless tagged JSON ({@link encodeHandoverValue}): every
 * structured-clone type IndexedDB can hold (binary, Blob/File, Date, Map, Set,
 * bigint, NaN/-0, undefined, extractable CryptoKey as JWK …) comes back as the
 * same bytes ({@link readHandover} — what the smoke holds).
 *
 * The stores whose records are sealed under the device's NON-extractable
 * at-rest key (`media-at-rest.ts` — chat/diary media, waiting files, saved
 * reports) are written OPENED: that key can never leave WebKit/Chromium, so a
 * sealed record would be lost to the native app. Their own modules open them
 * ({@link HANDOVER_OPENERS}); inside the handover they are sealed again by the
 * OS key.
 *
 * Refresh like the mirror: every write to any object store marks that store
 * (a hook on the IndexedDB prototypes, installed by {@link initHandover}), the
 * vault marks localStorage; a debounced flush rewrites what changed, and a
 * full pass runs after start. A store whose content did not change keeps its
 * segments; a large value keeps its parts. {@link clearHandover} removes it
 * for `wipeLocalAccount`, {@link dropHandoverDbs} with a profile.
 */

import { appStorageDelete, appStorageGet, appStorageList, appStoragePut, appStorageReadAt, isAppStorageAvailable } from './app-storage';
import { MIRROR_PLUGIN, clearMirrorFiles, isMirrorSealUnavailable, openExistingDb } from './idb-mirror';

// ── Format constants (card 0.132) ─────────────────────────────────────────────

export const HANDOVER_PREFIX = 'handover';
export const HANDOVER_INDEX_FILE = `${HANDOVER_PREFIX}/index`;
export const HANDOVER_FORMAT = 'aregoland-handover';
export const HANDOVER_VERSION = 1;

/** Plaintext bytes per segment before it is closed. */
const SEGMENT_BYTES = 1024 * 1024;
/** Plaintext bytes per part of a large value. */
const PART_BYTES = 2 * 1024 * 1024;
/** A binary/blob up to this size stays inline (base64); a string up to this many code units. */
export const HANDOVER_INLINE_MAX = 16 * 1024;
/** Opened lines kept for the session, in characters — beyond it they are opened again. */
const OPENED_LINES_MAX_CHARS = 32 * 1024 * 1024;
/** Records read per transaction. */
const BATCH = 50;
/** 3892ab: values read per transaction, in characters/bytes — at least one record. */
const BATCH_CHARS = 8 * 1024 * 1024;
const FLUSH_DEBOUNCE_MS = 3_000;
/**
 * 4518: a pass on its own timer starts at most this often. Each pass writes
 * its changed segment and the index through the store — two calls a file,
 * each holding an Android page until the shell took it — and kind changes
 * something about every second (the diagnostics log): after 4675's segment
 * reuse its page still held 21–48 s per 300 s in 250–420 handover calls. The
 * handover is read once, by the native app that replaces this one; what is
 * marked goes at once when the page is hidden or closes, so a minute of
 * changes is what a pass in between can miss, never the last state.
 */
export const HANDOVER_MIN_GAP_MS = 60_000;
const BOOT_FULL_PASS_DELAY_MS = 30_000;

export function handoverSegmentFile(id: string): string {
  return `${HANDOVER_PREFIX}/s/${id}`;
}

export function handoverPartFile(id: string, n: number): string {
  return `${HANDOVER_PREFIX}/p/${id}.${n}`;
}

/** The pseudo database name of the localStorage dump in dirty marks. */
const LOCAL_STORAGE = '\u0000localStorage';

/**
 * Databases left out — each derivable or held elsewhere, never the only copy
 * of anything (card 0.132 lists them with the same reasons).
 */
export const HANDOVER_SKIPPED_DBS: Readonly<Record<string, string>> = {
  'aregoland-at-rest-key':
    'The non-extractable at-rest key; it can never leave WebKit/Chromium. The stores it seals are handed over opened.',
  'aregoland-ws-session':
    'The kept session proof with its non-extractable session key (4117); it can never leave WebKit/Chromium. The new app signs its own.',
  'aregoland-local-shelf':
    'Values the full localStorage refused (2943); the localStorage dump already holds them.',
  'aregoland-vault-transit':
    'Sealed copies of localStorage values while they move; the localStorage dump already holds the result.',
  'aregoland-vault-large':
    'The chat texts of the device vault (7123), sealed; the localStorage dump holds them opened, as the vault answers for both homes.',
  'aregoland-cloud-file-cache': 'Cache of cloud files; the cloud holds them.',
  'aregoland-cloud-preview': 'Previews made on the device from the cloud originals.',
  'aregoland-nest-preview': 'Previews made on the device from Nest originals the holders keep.',
  'aregoland-nest-partials': 'Half-received Nest transfers; the sender offers them again.',
  'aregoland-relay-deposits': 'Sealed relay parcels not laid yet, under the at-rest key; their messages wait in the delivery queue.',
  'aregoland-link-safety': 'The downloaded link-safety lists; loaded again from the server.',
  'aregoland-i18n': 'Language bundles; every app ships them.',
};

/**
 * Stores written opened: `(primaryKey, stored record) → the record in its
 * opened form`, or `null` when it does not open (the at-rest key lost) — then
 * it is counted in `unopened` and left out. Imported only when a pass needs
 * it, so this module stays as light as the start code that loads it.
 */
export type HandoverOpener = (key: IDBValidKey, stored: unknown) => Promise<unknown | null>;

export const HANDOVER_OPENERS: Readonly<Partial<Record<string, Readonly<Partial<Record<string, () => Promise<HandoverOpener>>>>>>> = {
  'aregoland-chat-media': {
    media: () => import('@/app/lib/chat-media').then((m) => m.openChatMediaForHandover),
  },
  'aregoland-diary-media': {
    media: () => import('@/app/lib/diary-media').then((m) => m.openDiaryMediaForHandover),
  },
  'aregoland-recipe-media': {
    media: () => import('@/app/lib/recipe-media').then((m) => m.openRecipeMediaForHandover),
  },
  'aregoland-pending-files': {
    files: () => import('@/app/lib/pending-file-store').then((m) => m.openPendingFilesForHandover),
  },
  'aregoland-saved-reports': {
    reports: () => import('@/app/lib/saved-reports').then((m) => m.openReportRowForHandover),
    media: () => import('@/app/lib/saved-reports').then((m) => m.openReportMediaForHandover),
  },
};

// ── Index ─────────────────────────────────────────────────────────────────────

export interface HandoverSegment {
  id: string;
  /** Records (lines) in it. */
  count: number;
  /** Plaintext bytes. */
  bytes: number;
  /** SHA-256 (hex) of the plaintext. */
  digest: string;
}

export interface HandoverStoreEntry {
  name: string;
  /** `null` = out-of-line keys. */
  keyPath: string | string[] | null;
  autoIncrement: boolean;
  indexes: Array<{ name: string; keyPath: string | string[]; unique: boolean; multiEntry: boolean }>;
  /** `stored` = the records as they lie; `opened` = through {@link HANDOVER_OPENERS}. */
  form: 'stored' | 'opened';
  count: number;
  /** Records that did not open (`opened` only) — not in the file. */
  unopened: number;
  /** Non-extractable CryptoKeys met — written as a marker without material. */
  keysWithoutMaterial: number;
  /** SHA-256 (hex) of all segment plaintexts in order. */
  digest: string;
  /** What decides „unchanged" (= `digest` for `stored`; over the stored form for `opened`). */
  sourceDigest: string;
  segments: HandoverSegment[];
  /** Part ids the records reference. */
  refs: string[];
}

export interface HandoverDbEntry {
  name: string;
  version: number;
  stores: HandoverStoreEntry[];
}

export interface HandoverPartEntry {
  size: number;
  /** SHA-256 (hex) of each part's plaintext. */
  parts: string[];
}

export interface HandoverIndex {
  format: typeof HANDOVER_FORMAT;
  version: typeof HANDOVER_VERSION;
  writtenAt: number;
  databases: HandoverDbEntry[];
  /** The localStorage dump (the app's view, with the catch-up shelf). */
  localStore: { count: number; digest: string; segments: HandoverSegment[] } | null;
  parts: Record<string, HandoverPartEntry>;
  skipped: Array<{ name: string; reason: string }>;
  /** Writer's reuse table (identity of a large value → part id); readers ignore it. */
  cache: Record<string, string>;
}

// ── Bytes, digests, ids ───────────────────────────────────────────────────────

function bytesToB64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function b64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  let hex = '';
  for (const b of d) hex += b.toString(16).padStart(2, '0');
  return hex;
}

function randomId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  let hex = '';
  for (const x of b) hex += x.toString(16).padStart(2, '0');
  return hex;
}

const utf8 = new TextEncoder();

/** A string as UTF-16LE code units — byte-exact, also for lone surrogates. */
function utf16le(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[2 * i] = c & 0xff;
    out[2 * i + 1] = c >> 8;
  }
  return out;
}

function fromUtf16le(b: Uint8Array): string {
  let s = '';
  const chunk = 0x4000;
  for (let i = 0; i < b.length; i += chunk * 2) {
    const codes: number[] = [];
    for (let j = i; j < Math.min(b.length, i + chunk * 2); j += 2) codes.push(b[j] | (b[j + 1] << 8));
    s += String.fromCharCode(...codes);
  }
  return s;
}

// ── Sealing (the 0.13 key) ────────────────────────────────────────────────────

/** Thrown when the shell has no key store: no handover at all. */
class Unsealable extends Error {
  constructor() { super('handover_unsealable'); }
}

/** Thrown when the key store refused this time: write nothing, keep the files. */
class SealRefused extends Error {
  constructor() { super('handover_seal_refused'); }
}

async function shellInvoke<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

/** The sealed bytes of `plain` — never `plain` itself. */
export async function sealHandoverBytes(plain: Uint8Array): Promise<Uint8Array> {
  let r: { dataB64?: string } | undefined;
  try {
    r = await shellInvoke<{ dataB64?: string }>(`plugin:${MIRROR_PLUGIN}|mirror_seal`, { dataB64: bytesToB64(plain) });
  } catch (err) {
    throw isMirrorSealUnavailable(err) ? new Unsealable() : new SealRefused();
  }
  if (typeof r?.dataB64 !== 'string' || !r.dataB64) throw new SealRefused();
  return b64ToBytes(r.dataB64);
}

async function openHandoverBytes(sealed: Uint8Array): Promise<Uint8Array> {
  const r = await shellInvoke<{ dataB64?: string }>(`plugin:${MIRROR_PLUGIN}|mirror_open`, { dataB64: bytesToB64(sealed) });
  if (typeof r?.dataB64 !== 'string') throw new Error('handover_open_failed');
  return b64ToBytes(r.dataB64);
}

async function putSealed(file: string, plain: Uint8Array): Promise<void> {
  await appStoragePut(file, await sealHandoverBytes(plain));
}

async function getOpened(file: string): Promise<Uint8Array | null> {
  const sealed = await appStorageGet(file);
  return sealed ? openHandoverBytes(sealed) : null;
}

// ── Value codec (card 0.132 „Values") ─────────────────────────────────────────

/** Reference to a large value's parts, as it stands in a record. */
export interface HandoverRef {
  id: string;
  size: number;
  parts: string[];
}

export interface EncodeContext {
  /** Hand large in-memory bytes to the part store. */
  bytes(bytes: Uint8Array): Promise<HandoverRef>;
  /** Hand a large blob to the part store; `identity` lets an unchanged one be reused without reading. */
  blob(blob: Blob, identity: string): Promise<HandoverRef>;
  /** Counted: CryptoKeys without material. */
  keysWithoutMaterial: number;
}

const TYPED_ARRAYS: Record<string, { new (b: ArrayBuffer): ArrayBufferView }> = {
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array,
  Float32Array, Float64Array, BigInt64Array, BigUint64Array, DataView,
};

function numberTag(n: number): unknown {
  if (Number.isNaN(n)) return { $num: 'NaN' };
  if (n === Infinity) return { $num: 'Infinity' };
  if (n === -Infinity) return { $num: '-Infinity' };
  if (n === 0 && 1 / n < 0) return { $num: '-0' };
  return n;
}

function viewName(v: ArrayBufferView): string {
  if (v instanceof DataView) return 'DataView';
  return v.constructor?.name && TYPED_ARRAYS[v.constructor.name] ? v.constructor.name : 'Uint8Array';
}

/**
 * One value in the handover's tagged JSON. `path` names where it sits in the
 * record (the identity of a blob that is reused without reading).
 */
export async function encodeHandoverValue(v: unknown, ctx: EncodeContext, path = ''): Promise<unknown> {
  if (v === undefined) return { $undef: 1 };
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return numberTag(v);
  if (typeof v === 'bigint') return { $big: v.toString() };
  if (typeof v === 'string') {
    if (v.length <= HANDOVER_INLINE_MAX) return v;
    return { $str: { ref: await ctx.bytes(utf16le(v)) } };
  }
  if (typeof v !== 'object') return { $undef: 1 }; // functions/symbols cannot be in IndexedDB
  if (v instanceof Date) return { $date: numberTag(v.getTime()) };
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) {
    const t = v instanceof ArrayBuffer ? 'ArrayBuffer' : viewName(v);
    const bytes = v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    if (bytes.length <= HANDOVER_INLINE_MAX) return { $bin: { t, b64: bytesToB64(bytes) } };
    return { $bin: { t, ref: await ctx.bytes(bytes) } };
  }
  if (typeof Blob !== 'undefined' && v instanceof Blob) {
    const out: Record<string, unknown> = { type: v.type };
    if (typeof File !== 'undefined' && v instanceof File) {
      out.file = { name: v.name, lastModified: v.lastModified };
    }
    if (v.size <= HANDOVER_INLINE_MAX) {
      out.b64 = bytesToB64(new Uint8Array(await v.arrayBuffer()));
    } else {
      const lm = typeof File !== 'undefined' && v instanceof File ? v.lastModified : '';
      out.ref = await ctx.blob(v, `${path}|${v.size}|${v.type}|${lm}`);
    }
    return { $blob: out };
  }
  if (typeof CryptoKey !== 'undefined' && v instanceof CryptoKey) {
    const out: Record<string, unknown> = {
      type: v.type,
      algorithm: await encodeHandoverValue(v.algorithm, ctx, `${path}.algorithm`),
      usages: [...v.usages],
      extractable: v.extractable,
    };
    if (v.extractable) out.jwk = await encodeHandoverValue(await crypto.subtle.exportKey('jwk', v), ctx, `${path}.jwk`);
    else ctx.keysWithoutMaterial++;
    return { $key: out };
  }
  if (v instanceof Map) {
    const out: unknown[] = [];
    let i = 0;
    for (const [k, val] of v) {
      out.push([await encodeHandoverValue(k, ctx, `${path}<${i}k`), await encodeHandoverValue(val, ctx, `${path}<${i}`)]);
      i++;
    }
    return { $map: out };
  }
  if (v instanceof Set) {
    const out: unknown[] = [];
    let i = 0;
    for (const val of v) out.push(await encodeHandoverValue(val, ctx, `${path}{${i++}`));
    return { $set: out };
  }
  if (v instanceof RegExp) return { $re: [v.source, v.flags] };
  if (v instanceof Boolean || v instanceof Number || v instanceof String || (typeof BigInt !== 'undefined' && v instanceof BigInt)) {
    return { $box: await encodeHandoverValue(v.valueOf(), ctx, path) };
  }
  if (v instanceof Error) return { $err: { name: v.name, message: v.message } };
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    for (let i = 0; i < v.length; i++) out.push(await encodeHandoverValue(v[i], ctx, `${path}[${i}`));
    return out;
  }
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    out[k] = await encodeHandoverValue(val, ctx, `${path}.${k}`);
  }
  // A plain object that could be read as a tag is wrapped (card 0.132).
  const keys = Object.keys(out);
  if (keys.length === 1 && keys[0].startsWith('$')) return { $obj: out };
  return out;
}

function numberFromTag(t: unknown): number {
  if (typeof t === 'number') return t;
  const s = (t as { $num?: string })?.$num;
  if (s === 'NaN') return NaN;
  if (s === 'Infinity') return Infinity;
  if (s === '-Infinity') return -Infinity;
  if (s === '-0') return -0;
  throw new Error('handover_bad_number');
}

/** Reads a part's bytes (and checks them) for {@link decodeHandoverValue}. */
export type PartLoader = (ref: HandoverRef) => Promise<Uint8Array>;

/** Counterpart of {@link encodeHandoverValue}. */
export async function decodeHandoverValue(v: unknown, load: PartLoader): Promise<unknown> {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    for (const x of v) out.push(await decodeHandoverValue(x, load));
    return out;
  }
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length === 1 && keys[0].startsWith('$')) {
    const tag = keys[0];
    const body = o[tag] as Record<string, unknown> & unknown[];
    switch (tag) {
      case '$undef': return undefined;
      case '$num': return numberFromTag(o);
      case '$big': return BigInt(body as unknown as string);
      case '$str': return fromUtf16le(await load((body as unknown as { ref: HandoverRef }).ref));
      case '$date': return new Date(numberFromTag(body));
      case '$bin': {
        const bytes = body.ref ? await load(body.ref as HandoverRef) : b64ToBytes(body.b64 as string);
        const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        if (body.t === 'ArrayBuffer') return buf;
        const Ctor = TYPED_ARRAYS[body.t as string];
        if (!Ctor) throw new Error('handover_bad_binary');
        return new Ctor(buf);
      }
      case '$blob': {
        const bytes = body.ref ? await load(body.ref as HandoverRef) : b64ToBytes(body.b64 as string);
        const file = body.file as { name: string; lastModified: number } | undefined;
        if (file && typeof File !== 'undefined') {
          return new File([bytes as Uint8Array<ArrayBuffer>], file.name, { type: body.type as string, lastModified: file.lastModified });
        }
        return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: body.type as string });
      }
      case '$key': return {
        type: body.type,
        algorithm: await decodeHandoverValue(body.algorithm, load),
        usages: body.usages,
        extractable: body.extractable,
        jwk: body.jwk === undefined ? undefined : await decodeHandoverValue(body.jwk, load),
      };
      case '$map': {
        const m = new Map();
        for (const [k, val] of body as unknown as Array<[unknown, unknown]>) m.set(await decodeHandoverValue(k, load), await decodeHandoverValue(val, load));
        return m;
      }
      case '$set': {
        const s = new Set();
        for (const val of body as unknown[]) s.add(await decodeHandoverValue(val, load));
        return s;
      }
      case '$re': return new RegExp((body as unknown as string[])[0], (body as unknown as string[])[1]);
      case '$box': return Object(await decodeHandoverValue(body, load));
      case '$err': {
        const e = new Error(body.message as string);
        e.name = body.name as string;
        return e;
      }
      case '$obj': {
        const out: Record<string, unknown> = {};
        for (const [k, val] of Object.entries(body as Record<string, unknown>)) out[k] = await decodeHandoverValue(val, load);
        return out;
      }
      default: throw new Error(`handover_unknown_tag ${tag}`);
    }
  }
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(o)) out[k] = await decodeHandoverValue(val, load);
  return out;
}

/**
 * A record key (number, string, Date, binary or an array of these — what
 * IndexedDB allows) in the same tags as a value, always inline.
 */
export function encodeHandoverKey(k: unknown): unknown {
  if (typeof k === 'number') return numberTag(k);
  if (typeof k === 'string') return k;
  if (k instanceof Date) return { $date: numberTag(k.getTime()) };
  if (k instanceof ArrayBuffer) return { $bin: { t: 'ArrayBuffer', b64: bytesToB64(new Uint8Array(k)) } };
  if (ArrayBuffer.isView(k)) return { $bin: { t: viewName(k), b64: bytesToB64(new Uint8Array(k.buffer, k.byteOffset, k.byteLength)) } };
  if (Array.isArray(k)) return k.map(encodeHandoverKey);
  throw new Error('handover_bad_key');
}

/**
 * The stored form of a record for „did it change" — cheap: binaries inline,
 * blobs by size and type only (a sealed blob is rewritten together with its
 * sealed head, whose random IV changes).
 */
function fingerprintValue(v: unknown): unknown {
  if (v === undefined) return { $undef: 1 };
  if (v === null || typeof v !== 'object') return typeof v === 'number' ? numberTag(v) : typeof v === 'bigint' ? { $big: String(v) } : v;
  if (v instanceof Date) return { $date: numberTag(v.getTime()) };
  if (v instanceof ArrayBuffer) return { $bin: bytesToB64(new Uint8Array(v)) };
  if (ArrayBuffer.isView(v)) return { $bin: bytesToB64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) };
  if (typeof Blob !== 'undefined' && v instanceof Blob) return { $blob: [v.size, v.type] };
  if (Array.isArray(v)) return v.map(fingerprintValue);
  if (v instanceof Map) return { $map: [...v].map(([k, x]) => [fingerprintValue(k), fingerprintValue(x)]) };
  if (v instanceof Set) return { $set: [...v].map(fingerprintValue) };
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = fingerprintValue(x);
  return out;
}

// ── Writer state ──────────────────────────────────────────────────────────────

let installed = false;
let silenced = false;
/** db name → store names to rewrite (`'*'` = all of it, or the db is gone). */
const dirty = new Map<string, Set<string>>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
/** When the armed timer fires (epoch ms). */
let flushDue = 0;
/** When the last pass began (epoch ms) — the timer keeps {@link HANDOVER_MIN_GAP_MS} from it. */
let lastPassAt = 0;
/** When the first change still waiting was marked (epoch ms), 0 when none waits. */
let pendingSince = 0;
let flushRunning: Promise<void> | null = null;
/** 6781: the full pass looks once per session at the files it would take over ({@link dropDamaged}). */
let filesUnchecked = false;
/** Lines of opened records by their stored fingerprint, for this session. */
const openedLines = new Map<string, { line: string; refs: string[]; keys: number }>();
let openedLinesChars = 0;

function markDirty(db: string, store: string): void {
  if (!installed || silenced) return;
  // The catch-up shelf is part of the localStorage dump, not a database of its own.
  if (db === 'aregoland-local-shelf') { db = LOCAL_STORAGE; store = '*'; }
  let set = dirty.get(db);
  if (!set) dirty.set(db, (set = new Set()));
  set.add(store);
  const now = Date.now();
  if (!pendingSince) pendingSince = now;
  // 4518: the quiet 3 s, but no sooner than a minute after the last pass and
  // no later than a minute after the first change waiting — a change every
  // second pushed the debounce on forever, so a busy page never wrote.
  const due = Math.max(Math.min(now + FLUSH_DEBOUNCE_MS, pendingSince + HANDOVER_MIN_GAP_MS), lastPassAt + HANDOVER_MIN_GAP_MS);
  if (flushTimer && flushDue === due) return;
  if (flushTimer) clearTimeout(flushTimer);
  flushDue = due;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushHandover();
  }, due - now);
}

/** 4518: the page leaves the screen or closes — what is marked goes now. */
function flushLeaving(ev?: Event): void {
  if (ev?.type !== 'pagehide' && typeof document !== 'undefined' && document.visibilityState === 'visible') return;
  if (silenced || dirty.size === 0) return;
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
  void flushHandover();
}

function emptyIndex(): HandoverIndex {
  return {
    format: HANDOVER_FORMAT,
    version: HANDOVER_VERSION,
    writtenAt: 0,
    databases: [],
    localStore: null,
    parts: {},
    skipped: [],
    cache: {},
  };
}

/** The index as it lies, or an empty one (missing, unreadable, other version). */
async function loadIndex(): Promise<HandoverIndex> {
  try {
    const plain = await getOpened(HANDOVER_INDEX_FILE);
    if (!plain) return emptyIndex();
    const idx = JSON.parse(new TextDecoder().decode(plain)) as HandoverIndex;
    if (idx?.format !== HANDOVER_FORMAT || idx.version !== HANDOVER_VERSION) return emptyIndex();
    return idx;
  } catch {
    // Not openable (key gone, half written): start again — the old files are
    // collected after the new index stands.
    return emptyIndex();
  }
}

// ── Reading IndexedDB ─────────────────────────────────────────────────────────

/** Every database of this origin; without `databases()` the ones the index knew. */
async function listDatabases(known: string[]): Promise<Array<{ name: string }>> {
  try {
    if (typeof indexedDB.databases === 'function') {
      const all = await indexedDB.databases();
      return all.filter((d): d is { name: string; version?: number } => typeof d.name === 'string');
    }
  } catch { /* fall back below */ }
  return known.map((name) => ({ name }));
}

interface StoreMeta {
  keyPath: string | string[] | null;
  autoIncrement: boolean;
  indexes: HandoverStoreEntry['indexes'];
}

function storeMeta(db: IDBDatabase, store: string): StoreMeta {
  const os = db.transaction(store, 'readonly').objectStore(store);
  const indexes: HandoverStoreEntry['indexes'] = [];
  for (const name of Array.from(os.indexNames)) {
    const ix = os.index(name);
    indexes.push({ name, keyPath: ix.keyPath as string | string[], unique: ix.unique, multiEntry: ix.multiEntry });
  }
  return { keyPath: os.keyPath as string | string[] | null, autoIncrement: os.autoIncrement, indexes };
}

/**
 * The next records after `after` (exclusive), keys and values from one
 * transaction — at most {@link BATCH} records, and 3892ab: at most about
 * {@link BATCH_CHARS} of their values, so a store of large values (moment
 * videos, 74 M characters each) is read one record at a time. Before, a batch
 * of 50 held every video of the store at once while its parts were sealed
 * over the shell — on the Galaxy 583 MB stayed alive after a 54 MB moment
 * video came in, the next one was an OOM. `done`: nothing comes after.
 */
function readBatch(db: IDBDatabase, store: string, after: IDBValidKey | undefined): Promise<{ keys: IDBValidKey[]; values: unknown[]; done: boolean }> {
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(store, 'readonly');
    } catch (err) {
      reject(err);
      return;
    }
    const os = tx.objectStore(store);
    const range = after === undefined ? undefined : IDBKeyRange.lowerBound(after, true);
    const keys: IDBValidKey[] = [];
    const values: unknown[] = [];
    let chars = 0;
    let done = false;
    const req = os.openCursor(range);
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { done = true; return; }
      keys.push(cur.primaryKey);
      values.push(cur.value);
      chars += approxChars(cur.value, 0);
      if (keys.length < BATCH && chars < BATCH_CHARS) cur.continue();
    };
    tx.oncomplete = () => resolve({ keys, values, done });
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('handover_tx_aborted'));
  });
}

/** 3892ab: about how many characters/bytes a value holds — for the batch bound, not exact. */
function approxChars(v: unknown, depth: number): number {
  if (typeof v === 'string') return v.length;
  if (v === null || typeof v !== 'object') return 8;
  if (v instanceof ArrayBuffer) return v.byteLength;
  if (ArrayBuffer.isView(v)) return v.byteLength;
  if (typeof Blob !== 'undefined' && v instanceof Blob) return v.size;
  if (depth >= 4) return 64;
  let n = 0;
  for (const x of Array.isArray(v) ? v : v instanceof Map ? [...v.values()] : v instanceof Set ? [...v] : Object.values(v as Record<string, unknown>)) n += approxChars(x, depth + 1);
  return n;
}

/** 3892ab: the batch reader, for the test only (`tests/native-handover.mount.ts`). */
export const readBatchForTest = (db: IDBDatabase, store: string, after: IDBValidKey | undefined) => readBatch(db, store, after);
export const HANDOVER_BATCH_CHARS = BATCH_CHARS;

/**
 * Every record of a store in key order, one after the other: the next one only
 * once `each` is done with this one.
 *
 * 6683: a plain awaited loop, NOT an async generator. This walk is hot (every
 * record of every changed store, each pass), and WebKit's JIT crashed the Mac
 * shell's web process while optimising a hot async generator (SIGSEGV in
 * JSC::ScriptExecutable::newReplacementCodeBlockFor under
 * operationEnqueueAsyncGeneratorDriver, 16., 19. and 20.12.2026) — the page
 * started anew under the person's hands. This was the app's only one.
 */
async function eachRecord(db: IDBDatabase, store: string, each: (key: IDBValidKey, value: unknown) => Promise<void>): Promise<void> {
  let after: IDBValidKey | undefined;
  for (;;) {
    const batch = await readBatch(db, store, after);
    const { keys, done } = batch;
    // Handed out one by one and let go behind: a value is alive only while its record is worked on.
    for (let i = 0; i < keys.length; i++) {
      const value = batch.values[i];
      batch.values[i] = undefined;
      await each(keys[i], value);
    }
    if (done || keys.length === 0) return;
    after = keys[keys.length - 1];
  }
}

// ── Writing ───────────────────────────────────────────────────────────────────

/** One flush's view of the part store: reuse by identity, collect what is referenced. */
class PartWriter {
  constructor(private index: HandoverIndex) {}

  private async write(id: string, read: (from: number, to: number) => Promise<Uint8Array>, size: number): Promise<HandoverRef> {
    const parts: string[] = [];
    let n = 0;
    for (let off = 0; off < size || (size === 0 && n === 0); off += PART_BYTES) {
      const chunk = await read(off, Math.min(size, off + PART_BYTES));
      parts.push(await sha256Hex(chunk));
      await putSealed(handoverPartFile(id, n++), chunk);
      if (size === 0) break;
    }
    this.index.parts[id] = { size, parts };
    return { id, size, parts };
  }

  private known(cacheKey: string): HandoverRef | null {
    const id = this.index.cache[cacheKey];
    const entry = id ? this.index.parts[id] : undefined;
    return id && entry ? { id, size: entry.size, parts: entry.parts } : null;
  }

  async bytes(bytes: Uint8Array): Promise<HandoverRef> {
    const cacheKey = `c:${await sha256Hex(bytes)}`;
    const hit = this.known(cacheKey);
    if (hit) return hit;
    const ref = await this.write(randomId(), async (a, b) => bytes.subarray(a, b), bytes.length);
    this.index.cache[cacheKey] = ref.id;
    return ref;
  }

  has(id: string): boolean {
    return !!this.index.parts[id];
  }

  async blob(blob: Blob, identity: string, fresh = false): Promise<HandoverRef> {
    const cacheKey = `b:${identity}`;
    const hit = fresh ? null : this.known(cacheKey);
    if (hit) return hit;
    const ref = await this.write(randomId(), async (a, b) => new Uint8Array(await blob.slice(a, b).arrayBuffer()), blob.size);
    this.index.cache[cacheKey] = ref.id;
    return ref;
  }
}

/**
 * 4675: a segment ends after a line whose key picks it (about one line in
 * {@link SEGMENT_CUT_EVERY}), or before one that would carry it past
 * {@link SEGMENT_BYTES}. The cut hangs on the lines, not on the pass, so a
 * pass that changed one record cuts the others into the segments it cut
 * before — and those are not sealed and written again ({@link writeSegments}).
 * On the kind Galaxy every write of the diagnostics log (~25 KB, about once a
 * second) wrote the whole localStorage dump anew (1.8 million characters,
 * ~37 MB through the store in 5 min) and held the page there.
 */
const SEGMENT_CUT_EVERY = 16;

/** The key part of a line (`{"k":…,"v":…}`) — what the cut is decided by. */
function lineCutsAfter(line: string): boolean {
  const at = line.indexOf(',"v":');
  const head = at > 0 ? line.slice(0, at) : line.slice(0, 256);
  let h = 0x811c9dc5;
  for (let i = 0; i < head.length; i++) {
    h ^= head.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % SEGMENT_CUT_EVERY === 0;
}

/**
 * Lines → sealed segments. A segment of the same bytes the last pass wrote
 * (`before`, same digest, size and count) is taken over as it stands — its
 * file is still there (the sweep keeps every segment the new index names).
 */
async function writeSegments(
  lines: string[],
  before: readonly HandoverSegment[] = [],
): Promise<{ digest: string; segments: HandoverSegment[] }> {
  const known = new Map<string, HandoverSegment>();
  for (const seg of before) known.set(`${seg.digest}|${seg.bytes}|${seg.count}`, seg);
  const segments: HandoverSegment[] = [];
  let current: Uint8Array[] = [];
  let currentBytes = 0;
  let currentCount = 0;
  const close = async () => {
    if (currentCount === 0) return;
    const plain = new Uint8Array(currentBytes);
    let off = 0;
    for (const c of current) { plain.set(c, off); off += c.length; }
    const digest = await sha256Hex(plain);
    const same = known.get(`${digest}|${plain.length}|${currentCount}`);
    if (same) {
      known.delete(`${digest}|${plain.length}|${currentCount}`);
      segments.push(same);
    } else {
      const id = randomId();
      await putSealed(handoverSegmentFile(id), plain);
      segments.push({ id, count: currentCount, bytes: plain.length, digest });
    }
    current = [];
    currentBytes = 0;
    currentCount = 0;
  };
  for (const line of lines) {
    const b = utf8.encode(`${line}\n`);
    if (currentBytes > 0 && currentBytes + b.length > SEGMENT_BYTES) await close();
    current.push(b);
    currentBytes += b.length;
    currentCount++;
    if (lineCutsAfter(line)) await close();
  }
  await close();
  return { digest: await digestOfLines(lines), segments };
}

async function digestOfLines(lines: string[]): Promise<string> {
  return sha256Hex(utf8.encode(lines.map((l) => `${l}\n`).join('')));
}

/** Records of this db/store whose key was written since its last pass — no reuse by identity for them. */
const rewrittenKeys = new Set<string>();

async function dumpStore(
  dbName: string,
  db: IDBDatabase,
  store: string,
  old: HandoverStoreEntry | undefined,
  parts: PartWriter,
): Promise<HandoverStoreEntry> {
  const meta = storeMeta(db, store);
  const openerLoad = HANDOVER_OPENERS[dbName]?.[store];
  const form: HandoverStoreEntry['form'] = openerLoad ? 'opened' : 'stored';
  const sameMeta = (e: HandoverStoreEntry) => e.form === form
    && JSON.stringify([e.keyPath, e.autoIncrement, e.indexes]) === JSON.stringify([meta.keyPath, meta.autoIncrement, meta.indexes]);

  // The stored form of a record: what „unchanged" is decided by, and the
  // identity under which a large blob of it is reused without being read (a
  // replaced blob comes with a changed record — and a key written in this
  // session is never reused at all).
  const fingerprint = async (key: IDBValidKey, value: unknown) =>
    sha256Hex(utf8.encode(JSON.stringify([encodeHandoverKey(key), fingerprintValue(value)])));
  if (openerLoad && old && sameMeta(old)) {
    // Opening is the dear part: an opened store whose stored form did not change is not opened at all.
    const fps: string[] = [];
    await eachRecord(db, store, async (key, value) => { fps.push(await fingerprint(key, value)); });
    if (old.sourceDigest === (await sha256Hex(utf8.encode(fps.join(''))))) return old;
  }

  const opener = openerLoad ? await openerLoad() : null;
  const fps: string[] = [];
  const lines: string[] = [];
  const refs = new Set<string>();
  let unopened = 0;
  let keysWithoutMaterial = 0;
  await eachRecord(db, store, async (key, value) => {
    const fp = await fingerprint(key, value);
    fps.push(fp);
    const k = encodeHandoverKey(key);
    const fresh = rewrittenKeys.has(`${dbName}\u0000${store}\u0000${JSON.stringify(k)}`);
    const lineKey = `${dbName}\u0000${store}\u0000${fp}`;
    let cached = fresh ? undefined : openedLines.get(lineKey);
    if (cached && !cached.refs.every((id) => parts.has(id))) cached = undefined;
    if (!cached) {
      const subject = opener ? await opener(key, value) : value;
      if (subject === null && opener) { unopened++; return; }
      const lineRefs = new Set<string>();
      const ctx: EncodeContext = {
        bytes: async (b) => { const r = await parts.bytes(b); lineRefs.add(r.id); return r; },
        blob: async (b, path) => { const r = await parts.blob(b, `${dbName}|${store}|${fp}|${path}`, fresh); lineRefs.add(r.id); return r; },
        keysWithoutMaterial: 0,
      };
      const line = JSON.stringify({ k, v: await encodeHandoverValue(subject, ctx, 'v') });
      cached = { line, refs: [...lineRefs], keys: ctx.keysWithoutMaterial };
      // Opening is the dear part; a stored record encodes again cheaply.
      if (opener && openedLinesChars + line.length <= OPENED_LINES_MAX_CHARS) {
        openedLines.set(lineKey, cached);
        openedLinesChars += line.length;
      }
    }
    lines.push(cached.line);
    for (const id of cached.refs) refs.add(id);
    keysWithoutMaterial += cached.keys;
  });
  const sourceDigest = await sha256Hex(utf8.encode(fps.join('')));
  for (const rk of [...rewrittenKeys]) if (rk.startsWith(`${dbName}\u0000${store}\u0000`)) rewrittenKeys.delete(rk);
  const digest = await digestOfLines(lines);
  if (old && sameMeta(old) && old.digest === digest) return { ...old, sourceDigest, unopened, keysWithoutMaterial };
  const written = await writeSegments(lines, old?.segments);
  return {
    name: store, ...meta, form, count: lines.length, unopened, keysWithoutMaterial,
    digest: written.digest, sourceDigest: opener ? sourceDigest : written.digest,
    segments: written.segments, refs: [...refs],
  };
}

async function dumpDatabase(name: string, stores: Set<string>, index: HandoverIndex, parts: PartWriter): Promise<void> {
  const at = index.databases.findIndex((d) => d.name === name);
  const old = at >= 0 ? index.databases[at] : undefined;
  const db = await openExistingDb(name);
  if (!db) {
    // Gone (deleted, a dropped profile): it leaves the handover.
    if (at >= 0) index.databases.splice(at, 1);
    return;
  }
  // Never stand in the way of the app's own upgrade of this database.
  db.onversionchange = () => db.close();
  try {
    const entry: HandoverDbEntry = { name, version: db.version, stores: [] };
    for (const store of Array.from(db.objectStoreNames)) {
      const prev = old?.stores.find((s) => s.name === store);
      if (prev && !stores.has('*') && !stores.has(store) && old?.version === db.version) {
        entry.stores.push(prev);
        continue;
      }
      entry.stores.push(await dumpStore(name, db, store, prev, parts));
    }
    if (at >= 0) index.databases[at] = entry;
    else index.databases.push(entry);
    index.databases.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  } finally {
    db.close();
  }
}

/**
 * The whole localStorage as the app sees it — the vault's opened view (0.88)
 * plus a value the full store refused and the catch-up shelf holds (2943) —,
 * by key. Read through local-store's own readers, loaded only here.
 */
async function dumpLocalStore(index: HandoverIndex): Promise<void> {
  const { listLocalKeys, readLocal } = await import('@/app/lib/local-store');
  const keys = listLocalKeys('').sort();
  const lines: string[] = [];
  for (const k of keys) {
    const v = readLocal(k);
    if (v !== null) lines.push(JSON.stringify({ k, v }));
  }
  const digest = await digestOfLines(lines);
  if (index.localStore?.digest === digest) return;
  const written = await writeSegments(lines, index.localStore?.segments);
  index.localStore = { count: lines.length, digest: written.digest, segments: written.segments };
}

/** Longest look past the plaintext's length: every seal adds 28 bytes or more (DPAPI some 200). */
const SEAL_TAIL_BYTES = 256;

/**
 * 6781: does the file hold a whole seal of `bytes` plaintext bytes? Looks only
 * at what lies past that length — a cut-off file ends before it, a tail the
 * disk never got is zeros, and an intact seal ends in its random-looking tag.
 */
async function isWhole(file: string, bytes: number): Promise<boolean> {
  const tail = await appStorageReadAt(file, bytes, SEAL_TAIL_BYTES);
  return tail !== null && tail.length > 0 && tail.some((b) => b !== 0);
}

/**
 * 6781: a phone that lost power can keep a file's name without its bytes. The
 * index named such a segment for ever, because an unchanged one is taken over
 * unread, so the handover never opened again (kind, 22.12.2026). What is
 * damaged leaves the index here, and its stores join `work` to be written anew.
 */
async function dropDamaged(index: HandoverIndex, work: Map<string, Set<string>>): Promise<void> {
  const again = (db: string, store: string) => {
    const set = work.get(db);
    if (set) set.add(store);
    else work.set(db, new Set([store]));
  };
  const wholeOf = async (segments: HandoverSegment[]) => {
    const whole: HandoverSegment[] = [];
    for (const seg of segments) if (await isWhole(handoverSegmentFile(seg.id), seg.bytes)) whole.push(seg);
    return whole;
  };
  for (const [id, entry] of Object.entries(index.parts)) {
    for (let n = 0; n < entry.parts.length; n++) {
      if (await isWhole(handoverPartFile(id, n), Math.min(PART_BYTES, entry.size - n * PART_BYTES))) continue;
      delete index.parts[id];
      break;
    }
  }
  let damaged = 0;
  for (const db of index.databases) {
    for (const s of db.stores) {
      const whole = await wholeOf(s.segments);
      if (whole.length === s.segments.length && s.refs.every((id) => index.parts[id])) continue;
      damaged++;
      s.segments = whole;
      s.digest = '';
      s.sourceDigest = '';
      again(db.name, s.name);
    }
  }
  if (index.localStore) {
    const whole = await wholeOf(index.localStore.segments);
    if (whole.length !== index.localStore.segments.length) {
      damaged++;
      index.localStore.segments = whole;
      index.localStore.digest = '';
      again(LOCAL_STORAGE, '*');
    }
  }
  if (damaged) console.warn('[handover] damaged files, written anew', damaged);
}

async function writeIndexAndSweep(index: HandoverIndex): Promise<void> {
  // Parts nobody references leave the table before the index is written …
  const liveParts = new Set<string>();
  for (const db of index.databases) for (const s of db.stores) for (const id of s.refs) liveParts.add(id);
  for (const id of Object.keys(index.parts)) if (!liveParts.has(id)) delete index.parts[id];
  for (const [k, id] of Object.entries(index.cache)) if (!index.parts[id]) delete index.cache[k];
  index.writtenAt = Date.now();
  index.skipped = Object.entries(HANDOVER_SKIPPED_DBS).map(([name, reason]) => ({ name, reason }));
  await putSealed(HANDOVER_INDEX_FILE, utf8.encode(JSON.stringify(index)));
  // … and their files (and every segment the new index no longer names) after.
  const keep = new Set<string>([HANDOVER_INDEX_FILE]);
  for (const db of index.databases) for (const s of db.stores) for (const seg of s.segments) keep.add(handoverSegmentFile(seg.id));
  for (const seg of index.localStore?.segments ?? []) keep.add(handoverSegmentFile(seg.id));
  for (const [id, p] of Object.entries(index.parts)) for (let n = 0; n < p.parts.length; n++) keep.add(handoverPartFile(id, n));
  let files: string[] = [];
  try { files = await appStorageList(HANDOVER_PREFIX); } catch { return; }
  for (const f of files) {
    if (keep.has(f)) continue;
    try { await appStorageDelete(f); } catch { /* the next sweep */ }
  }
}

/**
 * Write what is marked. Serialised; a shell that cannot seal removes the
 * handover and stops for the session; a refusal keeps everything and marks
 * the work again.
 */
export async function flushHandover(): Promise<void> {
  while (flushRunning) await flushRunning.catch(() => undefined);
  if (silenced || dirty.size === 0) return;
  const work = new Map(dirty);
  dirty.clear();
  lastPassAt = Date.now();
  pendingSince = 0;
  const run = (async () => {
    const index = await loadIndex();
    const parts = new PartWriter(index);
    try {
      if (work.has('*')) {
        // The full pass: every database there is, and every one the index still names.
        work.delete('*');
        const names = new Set((await listDatabases(index.databases.map((d) => d.name))).map((d) => d.name));
        for (const d of index.databases) names.add(d.name);
        for (const n of names) work.set(n, new Set(['*']));
        work.set(LOCAL_STORAGE, new Set(['*']));
        filesUnchecked = true;
      }
      const checking = filesUnchecked;
      if (checking) await dropDamaged(index, work);
      for (const [name, stores] of work) {
        if (silenced) return;
        if (name === LOCAL_STORAGE) { await dumpLocalStore(index); continue; }
        if (HANDOVER_SKIPPED_DBS[name] !== undefined) continue;
        await dumpDatabase(name, stores, index, parts);
      }
      if (silenced) return;
      await writeIndexAndSweep(index);
      if (checking) filesUnchecked = false;
      console.info('[handover] written', {
        databases: index.databases.length,
        records: index.databases.reduce((n, d) => n + d.stores.reduce((m, s) => m + s.count, 0), 0),
        localStore: index.localStore?.count ?? 0,
        parts: Object.keys(index.parts).length,
      });
    } catch (err) {
      if (err instanceof Unsealable) {
        // 3406 for the handover: no key store, no file — and none from before.
        silenced = true;
        dirty.clear();
        await clearMirrorFiles(HANDOVER_PREFIX);
        return;
      }
      // Not now (refused, IPC hiccup, a store in an upgrade): try again later.
      for (const [name, stores] of work) {
        let set = dirty.get(name);
        if (!set) dirty.set(name, (set = new Set()));
        for (const s of stores) set.add(s);
      }
      console.warn('[handover] not written this time', err instanceof Error ? err.message : err);
    }
  })();
  flushRunning = run;
  try {
    await run;
  } finally {
    flushRunning = null;
  }
}

// ── Write hook ────────────────────────────────────────────────────────────────

type AnyFn = (...args: unknown[]) => unknown;

function keyAt(value: unknown, keyPath: string | string[]): unknown {
  if (Array.isArray(keyPath)) return keyPath.map((p) => keyAt(value, p));
  let cur: unknown = value;
  for (const part of keyPath ? keyPath.split('.') : []) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/** Mark the store of every write — the app's code needs no call of its own. */
function hookIndexedDbWrites(): void {
  const storeOf = (os: IDBObjectStore) => {
    try { markDirty(os.transaction.db.name, os.name); } catch { /* never break a write */ }
  };
  // The key a put/add wrote: a large blob under it is read again, never reused.
  const keyWritten = (os: IDBObjectStore, value: unknown, key: unknown) => {
    try {
      const k = os.keyPath === null ? key : keyAt(value, os.keyPath);
      if (k === undefined) return;
      rewrittenKeys.add(`${os.transaction.db.name}\u0000${os.name}\u0000${JSON.stringify(encodeHandoverKey(k))}`);
    } catch { /* never break a write */ }
  };
  const osProto = IDBObjectStore.prototype as unknown as Record<string, AnyFn>;
  for (const m of ['put', 'add', 'delete', 'clear']) {
    const orig = osProto[m];
    if (typeof orig !== 'function') continue;
    osProto[m] = function (this: IDBObjectStore, ...args: unknown[]) {
      const r = orig.apply(this, args);
      if (m === 'put' || m === 'add') keyWritten(this, args[0], args[1]);
      storeOf(this);
      return r;
    };
  }
  if (typeof IDBCursor !== 'undefined') {
    const curProto = IDBCursor.prototype as unknown as Record<string, AnyFn>;
    for (const m of ['update', 'delete']) {
      const orig = curProto[m];
      if (typeof orig !== 'function') continue;
      curProto[m] = function (this: IDBCursor, ...args: unknown[]) {
        const r = orig.apply(this, args);
        const src = this.source;
        const os = src instanceof IDBIndex ? src.objectStore : (src as IDBObjectStore);
        if (m === 'update') keyWritten(os, args[0], this.primaryKey);
        storeOf(os);
        return r;
      };
    }
  }
  // localStorage: whatever answers `Storage.prototype` now (the vault's view, 0.88).
  if (typeof Storage !== 'undefined') {
    const stProto = Storage.prototype as unknown as Record<string, AnyFn>;
    for (const m of ['setItem', 'removeItem', 'clear']) {
      const orig = stProto[m];
      if (typeof orig !== 'function') continue;
      stProto[m] = function (this: Storage, ...args: unknown[]) {
        const r = orig.apply(this, args);
        try { if (this === globalThis.localStorage) markDirty(LOCAL_STORAGE, '*'); } catch { /* never break a write */ }
        return r;
      };
    }
  }
  const factory = IDBFactory.prototype as unknown as Record<string, AnyFn>;
  const origDelete = factory.deleteDatabase;
  factory.deleteDatabase = function (this: IDBFactory, ...args: unknown[]) {
    const r = origDelete.apply(this, args);
    if (typeof args[0] === 'string') markDirty(args[0], '*');
    return r;
  };
}

/**
 * Once early in the start (main-app.tsx), only in a shell. Writes nothing
 * after a failed restore of the mirror (the state then is a replacement; the
 * handover from before is worth more), like the mirror itself.
 */
export function initHandover(fullPassDelayMs = BOOT_FULL_PASS_DELAY_MS): void {
  if (installed || !isAppStorageAvailable()) return;
  if (typeof indexedDB === 'undefined' || typeof window === 'undefined') return;
  installed = true;
  if (window.__aregolandRestoreFailed || window.__aregolandIdbRestoreFailed) {
    silenced = true;
    return;
  }
  try {
    hookIndexedDbWrites();
  } catch {
    // A prototype that does not take the hook: the full pass after each start still runs.
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', flushLeaving);
  window.addEventListener('pagehide', flushLeaving);
  setTimeout(() => {
    markDirty('*', '*');
  }, fullPassDelayMs);
}

/**
 * The handover files of these databases go now (a profile left this device):
 * they leave the index, and their segments and parts are swept. `true` when
 * the handover no longer holds them (or there is none here).
 */
export async function dropHandoverDbs(names: string[]): Promise<boolean> {
  if (!isAppStorageAvailable() || !installed || silenced) return true;
  // A database that is gone leaves the index in the pass (dumpDatabase); one
  // still there (its delete was blocked) stays until it is gone.
  for (const n of names) markDirty(n, '*');
  await flushHandover();
  if (silenced) return true;
  const index = await loadIndex();
  return !index.databases.some((d) => names.includes(d.name));
}

/**
 * Remove the handover and stay silent for the session — `wipeLocalAccount()`
 * waits for it. `true` only when no file of it lies there afterwards.
 */
export async function clearHandover(): Promise<boolean> {
  if (!isAppStorageAvailable()) return true;
  silenced = true;
  dirty.clear();
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (flushRunning) await flushRunning.catch(() => undefined);
  return clearMirrorFiles(HANDOVER_PREFIX);
}

// ── Reader (the smoke's „reopen"; the native import does the same from 0.132) ──

export interface HandoverContent {
  index: HandoverIndex;
  databases: Array<{
    name: string;
    version: number;
    stores: Array<HandoverStoreEntry & { records: Array<{ k: unknown; v: unknown }> }>;
  }>;
  localStore: Array<{ k: string; v: string }>;
}

async function readSegments(segments: HandoverSegment[], digest: string, count: number): Promise<string[]> {
  const lines: string[] = [];
  const all: string[] = [];
  for (const seg of segments) {
    const plain = await getOpened(handoverSegmentFile(seg.id));
    if (!plain) throw new Error(`handover_segment_missing ${seg.id}`);
    if (plain.length !== seg.bytes || (await sha256Hex(plain)) !== seg.digest) throw new Error(`handover_segment_digest ${seg.id}`);
    const text = new TextDecoder().decode(plain);
    all.push(text);
    const segLines = text.split('\n');
    if (segLines.pop() !== '') throw new Error(`handover_segment_end ${seg.id}`);
    if (segLines.length !== seg.count) throw new Error(`handover_segment_count ${seg.id}`);
    lines.push(...segLines);
  }
  if (lines.length !== count) throw new Error('handover_count');
  if ((await sha256Hex(utf8.encode(all.join('')))) !== digest) throw new Error('handover_digest');
  return lines;
}

/** Open and check the whole handover: every count and digest against the index. */
export async function readHandover(): Promise<HandoverContent | null> {
  const plain = await getOpened(HANDOVER_INDEX_FILE);
  if (!plain) return null;
  const index = JSON.parse(new TextDecoder().decode(plain)) as HandoverIndex;
  if (index.format !== HANDOVER_FORMAT || index.version !== HANDOVER_VERSION) throw new Error('handover_version');
  const load: PartLoader = async (ref) => {
    const entry = index.parts[ref.id];
    if (!entry || entry.size !== ref.size) throw new Error(`handover_part_unknown ${ref.id}`);
    const out = new Uint8Array(entry.size);
    let off = 0;
    for (let n = 0; n < entry.parts.length; n++) {
      const chunk = await getOpened(handoverPartFile(ref.id, n));
      if (!chunk || (await sha256Hex(chunk)) !== entry.parts[n]) throw new Error(`handover_part_digest ${ref.id}.${n}`);
      out.set(chunk, off);
      off += chunk.length;
    }
    if (off !== entry.size) throw new Error(`handover_part_size ${ref.id}`);
    return out;
  };
  const databases: HandoverContent['databases'] = [];
  for (const db of index.databases) {
    const stores: HandoverContent['databases'][number]['stores'] = [];
    for (const s of db.stores) {
      const lines = await readSegments(s.segments, s.digest, s.count);
      const recs: Array<{ k: unknown; v: unknown }> = [];
      for (const line of lines) {
        const r = JSON.parse(line) as { k: unknown; v: unknown };
        recs.push({ k: await decodeHandoverValue(r.k, load), v: await decodeHandoverValue(r.v, load) });
      }
      stores.push({ ...s, records: recs });
    }
    databases.push({ name: db.name, version: db.version, stores });
  }
  const ls = index.localStore
    ? (await readSegments(index.localStore.segments, index.localStore.digest, index.localStore.count))
      .map((l) => JSON.parse(l) as { k: string; v: string })
    : [];
  return { index, databases, localStore: ls };
}

export interface HandoverCheck {
  databases: number;
  records: number;
  localStore: number;
  parts: number;
  /** Parts opened and digest-checked within the byte budget (the others: their files are there). */
  partsOpened: number;
}

/**
 * The test run's check (3707): what {@link readHandover} checks, but bounded —
 * every segment with its count and digest and every line parsed; every part
 * the stores name is in the index and every part file is there; of the parts
 * only as many are opened and digest-checked as `partBytes` allows, smallest
 * first. On a device that keeps much media the full read takes minutes.
 */
export async function checkHandover(partBytes: number): Promise<HandoverCheck | null> {
  const plain = await getOpened(HANDOVER_INDEX_FILE);
  if (!plain) return null;
  const index = JSON.parse(new TextDecoder().decode(plain)) as HandoverIndex;
  if (index.format !== HANDOVER_FORMAT || index.version !== HANDOVER_VERSION) throw new Error('handover_version');
  let records = 0;
  for (const db of index.databases) {
    for (const s of db.stores) {
      for (const line of await readSegments(s.segments, s.digest, s.count)) JSON.parse(line);
      for (const id of s.refs) if (!index.parts[id]) throw new Error(`handover_part_unknown ${id}`);
      records += s.count;
    }
  }
  const ls = index.localStore ? await readSegments(index.localStore.segments, index.localStore.digest, index.localStore.count) : [];
  for (const line of ls) JSON.parse(line);
  const files = new Set(await appStorageList(HANDOVER_PREFIX));
  const chunks: Array<{ file: string; digest: string; size: number }> = [];
  for (const [id, entry] of Object.entries(index.parts)) {
    for (let n = 0; n < entry.parts.length; n++) {
      const file = handoverPartFile(id, n);
      if (!files.has(file)) throw new Error(`handover_part_missing ${id}.${n}`);
      chunks.push({ file, digest: entry.parts[n], size: Math.min(PART_BYTES, entry.size - n * PART_BYTES) });
    }
  }
  chunks.sort((a, b) => a.size - b.size);
  let budget = partBytes;
  let partsOpened = 0;
  for (const c of chunks) {
    if (partsOpened > 0 && c.size > budget) break;
    const chunk = await getOpened(c.file);
    if (!chunk || (await sha256Hex(chunk)) !== c.digest) throw new Error(`handover_part_digest ${c.file}`);
    budget -= chunk.length;
    partsOpened++;
  }
  return { databases: index.databases.length, records, localStore: ls.length, parts: chunks.length, partsOpened };
}

declare global {
  interface Window {
    __aregolandRestoreFailed?: boolean;
    __aregolandIdbRestoreFailed?: boolean;
  }
}
