/**
 * Handover vectors (card 0.132, N4 cover 3501; core reader N2 3642k): a small
 * but complete handover as the old apps leave it for the native apps — the
 * OPENED bytes of `handover/index`, its segments `handover/s/<id>` and the
 * parts `handover/p/<id>.<n>` (the OS key-store seal around each file is the
 * shell's, not the core's; README → "the mirror file's seal").
 *
 * Values and keys come out of the app's own encoders (`encodeHandoverValue`
 * with an {@link EncodeContext} that collects the parts, `encodeHandoverKey`).
 * The index and segment bytes are built HERE, per card 0.132: the app's writer
 * (`flushHandover` → `dumpStore`/`writeSegments`/`PartWriter`) is not exported
 * and runs on a real IndexedDB through the shell's `mirror_seal`. The layout is
 * the same — NDJSON lines `{"k","v"}` in key order, SHA-256 hex digests over
 * the segment plaintexts, 2 MiB parts — with one deliberate difference: the
 * first store closes a segment after 1 KiB instead of 1 MiB, so that the
 * vector holds a store of several segments (the reader does not depend on
 * where a segment closes).
 *
 * `check` reads the files back with the app's own `readHandover()`, through a
 * stand-in shell that serves the files and opens them as they are, and
 * compares what it decodes with `expect` — which `build` describes from the
 * ORIGINAL values, so writer and reader are both held to lossless.
 *
 * Only the core reads a handover; there is no `handover-core.json`.
 */
import {
  HANDOVER_FORMAT, HANDOVER_INDEX_FILE, HANDOVER_SKIPPED_DBS, HANDOVER_VERSION,
  decodeHandoverValue, encodeHandoverKey, encodeHandoverValue, handoverPartFile, handoverSegmentFile, readHandover,
  type EncodeContext, type HandoverIndex, type HandoverRef, type HandoverSegment, type HandoverStoreEntry,
} from '../../../src/app/lib/native/handover';
import { FIXED_NOW, b64, hex, installEnv, pattern, sha256hex, unb64, utf8, type Env } from './env';

/** As handover.ts (not exported there). */
const PART_BYTES = 2 * 1024 * 1024;
/** The vector's own segment limit for the first store (see the module comment). */
const SMALL_SEGMENT_BYTES = 1024;
const SEGMENT_BYTES = 1024 * 1024;
const DB_NAME = 'aregoland-vectors-handover';
const DB_VERSION = 3;

/** A string over the inline limit (16 384 code units) with a lone high and a lone low surrogate. */
function longString(): string {
  let s = 'Lange Zeichenkette — Grüße 😀 ';
  while (s.length < 20_000) s += 'abcdefghij0123456789';
  return `${s.slice(0, 9_000)}\uD800${s.slice(9_000, 18_000)}\uDC00x`;
}

/** The records of the first store (keyPath `id`), in key order. */
async function itemRecords(env: Env): Promise<Array<{ id: string } & Record<string, unknown>>> {
  const subtle = globalThis.crypto.subtle;
  const aesRaw = env.stream.bytes(32);
  const hmacRaw = env.stream.bytes(32);
  const extractable = await subtle.importKey('raw', aesRaw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
  const hmac = await subtle.importKey('raw', hmacRaw, { name: 'HMAC', hash: 'SHA-256' }, true, ['sign', 'verify']);
  const nonExtractable = await subtle.importKey('raw', env.stream.bytes(32), { name: 'AES-GCM' }, false, ['encrypt']);
  const backing = pattern(64, 30);
  const sparse: unknown[] = [1];
  sparse[3] = 'after a hole';
  const err = new TypeError('kaputt');
  return [
    {
      id: 'a-plain', kind: 'plain', n: 42, f: -1.5, big: 1e21, tiny: 5e-324, ok: true, no: false, none: null,
      text: 'Grüße 😀', empty: '', shortLone: 'x\uD83Dy', nested: { a: [1, { b: 'c' }], d: {} }, sparse,
      dollarMany: { $a: 1, b: 2 }, '1': 'integer key first', z: 'last',
    },
    {
      id: 'b-numbers', kind: 'numbers', nan: NaN, inf: Infinity, ninf: -Infinity, nzero: -0,
      bigPos: 12345678901234567890n, bigNeg: -42n, date: new Date(FIXED_NOW), badDate: new Date(NaN), undef: undefined,
    },
    {
      id: 'c-binary', kind: 'binary',
      ab: pattern(5, 1).slice().buffer,
      dv: new DataView(backing.buffer, 3, 7),
      i8: new Int8Array([-1, 2, -128]), u8: pattern(4, 2), u8c: new Uint8ClampedArray([0, 255]),
      i16: new Int16Array([-2, 300]), u16: new Uint16Array([65535]), i32: new Int32Array([-7]), u32: new Uint32Array([4000000000]),
      f32: new Float32Array([1.5, NaN]), f64: new Float64Array([-0, Math.PI]),
      bi64: new BigInt64Array([-5n]), bu64: new BigUint64Array([18446744073709551615n]),
      view: new Uint8Array(backing.buffer, 10, 6),
      longBin: pattern(20_000, 31),
      longView: new Uint16Array(pattern(40_000, 32).buffer, 2, 10_000),
    },
    {
      id: 'd-blobs', kind: 'blobs',
      small: new Blob([pattern(10, 33)], { type: 'image/png' }),
      empty: new Blob([]),
      file: new File([utf8('Hallo')], 'gruss.txt', { type: 'text/plain', lastModified: FIXED_NOW - 1000 }),
      large: new Blob([pattern(17_000, 34)], { type: 'video/mp4' }),
      largeFile: new File([pattern(16_385, 35)], 'gross.bin', { type: '', lastModified: FIXED_NOW }),
    },
    {
      id: 'e-keys', kind: 'keys', aes: extractable, hmac, sealed: nonExtractable,
    },
    {
      id: 'f-structures', kind: 'structures',
      map: new Map<unknown, unknown>([['a', 1], [2, new Set([1, 'x'])], [new Date(0), undefined]]),
      set: new Set<unknown>([NaN, 'b', [1, 2]]),
      re: /a+b\/c/giu,
      boxes: [Object(true), Object(-0), Object('box'), Object(7n)],
      err,
      dollarOne: { $undef: 1 },
      dollarNested: { $map: { $set: 'inner' } },
      longText: longString(),
      longAgain: longString(),
    },
  ];
}

/** The records of the second store (out-of-line keys, autoIncrement), in IndexedDB key order. */
function keyedRecords(): Array<{ key: IDBValidKey; value: unknown }> {
  return [
    { key: -0.5, value: 'number key' },
    { key: 7, value: { a: 1, b: 'x' } },
    { key: new Date(FIXED_NOW), value: 'date key' },
    { key: '', value: 'empty string key' },
    { key: 'z\uDBFF', value: ['lone surrogate in a key'] },
    { key: pattern(3, 40).slice().buffer, value: 'ArrayBuffer key' },
    { key: new Uint8Array([9, 8]), value: 'Uint8Array key' },
    { key: [1, 'a', [new Date(0)]], value: { $x: 'array key, $obj value' } },
  ];
}

const LOCAL_STORE: Record<string, string> = {
  'aregoland.lang': 'de',
  'aregoland.profile': JSON.stringify({ name: 'Ära', n: 1 }),
  'aregoland.vault.dense': 'ࠀ蟿\uD800 lone',
  'z-empty': '',
};

// ── The writer side (card 0.132), built from the app's exported encoders ────

class Files {
  readonly files = new Map<string, Uint8Array>();
  readonly parts: Record<string, { size: number; parts: string[] }> = {};
  readonly cache: Record<string, string> = {};
  constructor(private readonly env: Env) {}

  id(): string {
    return hex(this.env.stream.bytes(16));
  }

  /** Large bytes → parts of 2 MiB (an empty value has one empty part); reused by content digest. */
  part(bytes: Uint8Array): HandoverRef {
    const cacheKey = `c:${sha256hex(bytes)}`;
    const known = this.cache[cacheKey];
    if (known) return { id: known, size: this.parts[known].size, parts: this.parts[known].parts };
    const id = this.id();
    const parts: string[] = [];
    let n = 0;
    for (let off = 0; off < bytes.length || n === 0; off += PART_BYTES) {
      const chunk = bytes.slice(off, Math.min(bytes.length, off + PART_BYTES));
      parts.push(sha256hex(chunk));
      this.files.set(handoverPartFile(id, n++), chunk);
      if (bytes.length === 0) break;
    }
    this.parts[id] = { size: bytes.length, parts };
    this.cache[cacheKey] = id;
    return { id, size: bytes.length, parts };
  }

  /** Lines → segments that close before `limit` bytes. */
  segments(lines: string[], limit: number): { digest: string; segments: HandoverSegment[] } {
    const segments: HandoverSegment[] = [];
    let current: Uint8Array[] = [];
    let count = 0;
    const close = () => {
      if (count === 0) return;
      const plain = concat(current);
      const id = this.id();
      this.files.set(handoverSegmentFile(id), plain);
      segments.push({ id, count, bytes: plain.length, digest: sha256hex(plain) });
      current = [];
      count = 0;
    };
    let bytes = 0;
    for (const line of lines) {
      const b = utf8(`${line}\n`);
      if (bytes > 0 && bytes + b.length > limit) { close(); bytes = 0; }
      current.push(b);
      bytes += b.length;
      count++;
    }
    close();
    return { digest: sha256hex(utf8(lines.map((l) => `${l}\n`).join(''))), segments };
  }
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

async function storeEntry(
  files: Files, name: string, meta: Pick<HandoverStoreEntry, 'keyPath' | 'autoIncrement' | 'indexes'>,
  records: Array<{ key: IDBValidKey; value: unknown }>, segmentLimit: number,
): Promise<HandoverStoreEntry> {
  const lines: string[] = [];
  const refs = new Set<string>();
  let keysWithoutMaterial = 0;
  for (const { key, value } of records) {
    const ctx: EncodeContext = {
      bytes: async (b) => { const r = files.part(b); refs.add(r.id); return r; },
      blob: async (b) => { const r = files.part(new Uint8Array(await b.arrayBuffer())); refs.add(r.id); return r; },
      keysWithoutMaterial: 0,
    };
    lines.push(JSON.stringify({ k: encodeHandoverKey(key), v: await encodeHandoverValue(value, ctx, 'v') }));
    keysWithoutMaterial += ctx.keysWithoutMaterial;
  }
  const written = files.segments(lines, segmentLimit);
  return {
    name, ...meta, form: 'stored', count: lines.length, unopened: 0, keysWithoutMaterial,
    digest: written.digest, sourceDigest: written.digest, segments: written.segments, refs: [...refs],
  };
}

// ── A canonical description of values, the core's test compares against it ──

const DESCRIBE_INLINE = 256;

function describeNumber(n: number): unknown {
  if (Number.isNaN(n)) return { num: 'NaN' };
  if (n === Infinity) return { num: 'Infinity' };
  if (n === -Infinity) return { num: '-Infinity' };
  if (n === 0 && 1 / n < 0) return { num: '-0' };
  return n;
}

function utf16leOf(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) { out[2 * i] = s.charCodeAt(i) & 0xff; out[2 * i + 1] = s.charCodeAt(i) >> 8; }
  return out;
}

function describeString(s: string): unknown {
  if (s.isWellFormed() && s.length <= DESCRIBE_INLINE) return s;
  const b = utf16leOf(s);
  return s.length <= DESCRIBE_INLINE ? { utf16le: hex(b) } : { utf16leSha256: sha256hex(b), units: s.length };
}

function describeBytes(b: Uint8Array): Record<string, unknown> {
  return b.length <= DESCRIBE_INLINE ? { hex: hex(b) } : { sha256: sha256hex(b), size: b.length };
}

/**
 * `{undef}`, `{num}`, `{big}`, `{date}`, `{bin:{t,…bytes}}`, `{blob:{type,…bytes,file?}}`,
 * `{map}`, `{set}`, `{re}`, `{box}`, `{err}`, `{obj:[[k,v]…]}` (key order kept), arrays as arrays,
 * strings plain when well-formed and short (else UTF-16LE hex or its digest), bytes as hex (≤ 256)
 * or `{sha256,size}`. A CryptoKey is described as `readHandover` gives it back: the plain object
 * `{type, algorithm, usages, extractable, jwk}`.
 */
async function describe(v: unknown): Promise<unknown> {
  if (v === undefined) return { undef: true };
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return describeNumber(v);
  if (typeof v === 'bigint') return { big: v.toString() };
  if (typeof v === 'string') return describeString(v);
  if (v instanceof Date) return { date: describeNumber(v.getTime()) };
  if (v instanceof ArrayBuffer) return { bin: { t: 'ArrayBuffer', ...describeBytes(new Uint8Array(v)) } };
  if (ArrayBuffer.isView(v)) {
    const t = v instanceof DataView ? 'DataView' : v.constructor.name;
    return { bin: { t, ...describeBytes(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) } };
  }
  if (v instanceof Blob) {
    const out: Record<string, unknown> = { type: v.type, ...describeBytes(new Uint8Array(await v.arrayBuffer())) };
    if (v instanceof File) out.file = { name: v.name, lastModified: v.lastModified };
    return { blob: out };
  }
  if (v instanceof CryptoKey) {
    return describe({
      type: v.type, algorithm: v.algorithm, usages: [...v.usages], extractable: v.extractable,
      jwk: v.extractable ? await globalThis.crypto.subtle.exportKey('jwk', v) : undefined,
    });
  }
  if (v instanceof Map) {
    const out: unknown[] = [];
    for (const [k, x] of v) out.push([await describe(k), await describe(x)]);
    return { map: out };
  }
  if (v instanceof Set) {
    const out: unknown[] = [];
    for (const x of v) out.push(await describe(x));
    return { set: out };
  }
  if (v instanceof RegExp) return { re: [describeString(v.source), v.flags] };
  if (v instanceof Boolean || v instanceof Number || v instanceof String || v instanceof BigInt) return { box: await describe(v.valueOf()) };
  if (v instanceof Error) return { err: { name: v.name, message: describeString(v.message) } };
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    for (let i = 0; i < v.length; i++) out.push(await describe(v[i]));
    return out;
  }
  const out: unknown[] = [];
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) out.push([describeString(k), await describe(x)]);
  return { obj: out };
}

interface Content {
  databases: Array<{
    name: string; version: number;
    stores: Array<Pick<HandoverStoreEntry, 'name' | 'keyPath' | 'autoIncrement' | 'indexes' | 'form' | 'count' | 'unopened' | 'keysWithoutMaterial'> & { records: Array<{ k: unknown; v: unknown }> }>;
  }>;
  localStore: Array<{ k: string; v: string }>;
}

async function describeContent(c: Content): Promise<unknown> {
  const databases = [];
  for (const db of c.databases) {
    const stores = [];
    for (const s of db.stores) {
      const records = [];
      for (const r of s.records) records.push({ k: await describe(r.k), v: await describe(r.v) });
      stores.push({
        name: s.name, keyPath: s.keyPath, autoIncrement: s.autoIncrement, indexes: s.indexes, form: s.form,
        count: s.count, unopened: s.unopened, keysWithoutMaterial: s.keysWithoutMaterial, records,
      });
    }
    databases.push({ name: db.name, version: db.version, stores });
  }
  return { databases, localStore: c.localStore.map((e) => ({ k: describeString(e.k), v: describeString(e.v) })) };
}

// ── build / check ────────────────────────────────────────────────────────────

export async function build() {
  const env = installEnv('handover');
  try {
    const files = new Files(env);
    const items = (await itemRecords(env)).map((value) => ({ key: value.id as IDBValidKey, value }));
    const keyed = keyedRecords();
    const stores = [
      await storeEntry(files, 'items', {
        keyPath: 'id', autoIncrement: false, indexes: [{ name: 'byKind', keyPath: 'kind', unique: false, multiEntry: false }],
      }, items, SMALL_SEGMENT_BYTES),
      await storeEntry(files, 'keyed', {
        keyPath: null, autoIncrement: true, indexes: [{ name: 'pair', keyPath: ['a', 'b'], unique: true, multiEntry: false }],
      }, keyed, SEGMENT_BYTES),
    ];
    const localNames = Object.keys(LOCAL_STORE).sort();
    const localLines = localNames.map((k) => JSON.stringify({ k, v: LOCAL_STORE[k] }));
    const local = files.segments(localLines, SEGMENT_BYTES);
    const index: HandoverIndex = {
      format: HANDOVER_FORMAT,
      version: HANDOVER_VERSION,
      writtenAt: FIXED_NOW,
      databases: [{ name: DB_NAME, version: DB_VERSION, stores }],
      localStore: { count: localLines.length, digest: local.digest, segments: local.segments },
      parts: files.parts,
      skipped: Object.entries(HANDOVER_SKIPPED_DBS).map(([name, reason]) => ({ name, reason })),
      cache: files.cache,
    };
    files.files.set(HANDOVER_INDEX_FILE, utf8(JSON.stringify(index)));
    const expect = await describeContent({
      databases: [{
        name: DB_NAME, version: DB_VERSION,
        stores: [
          { ...stores[0], records: items.map(({ key, value }) => ({ k: key, v: value })) },
          { ...stores[1], records: keyed.map(({ key, value }) => ({ k: key, v: value })) },
        ],
      }],
      localStore: localNames.map((k) => ({ k, v: LOCAL_STORE[k] })),
    });
    return {
      format: 'handover',
      sources: ['src/app/lib/native/handover.ts'],
      note: 'The OPENED plaintext of every handover file (card 0.132), base64 by file name: handover/index (UTF-8 JSON), handover/s/<id> (UTF-8 NDJSON segments) and handover/p/<id>.<n> (raw parts; $str parts are UTF-16LE). Values and keys by encodeHandoverValue/encodeHandoverKey; index and segments built by this writer per card 0.132 (the app\'s writer needs IndexedDB and the shell\'s seal). The store "items" closes a segment after 1 KiB (the app: 1 MiB) so that it has several. `expect` describes the ORIGINAL values (see describe() in scripts/native-shared/vectors/handover.ts); readHandover must give the same.',
      filesBase64: Object.fromEntries([...files.files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, b]) => [name, b64(b)])),
      expect,
    };
  } finally {
    env.restore();
  }
}

/** The path of the first difference between two JSON values (object key order aside), or null. */
function firstDifference(a: unknown, b: unknown, path: string): string | null {
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return path;
    for (let i = 0; i < a.length; i++) {
      const d = firstDifference(a[i], b[i], `${path}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    if (ka.join('\u0000') !== kb.join('\u0000')) return path;
    for (const k of ka) {
      const d = firstDifference((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (d) return d;
    }
    return null;
  }
  return Object.is(a, b) ? null : path;
}

/** A stand-in shell: the app-store files are `files`, `mirror_open` gives them back as they are. */
async function readWith(files: Map<string, Uint8Array>): Promise<Content & { index: HandoverIndex }> {
  const g = globalThis as Record<string, unknown>;
  const had = Object.getOwnPropertyDescriptor(g, '__TAURI_INTERNALS__');
  const invoke = async (cmd: string, args: Record<string, unknown>) => {
    switch (cmd) {
      case 'app_storage_stat': return files.get(args.storageKey as string)?.length ?? null;
      case 'app_storage_read': {
        const f = files.get(args.storageKey as string);
        if (!f) return null;
        const off = args.offset as number;
        return b64(f.subarray(off, off + (args.maxLen as number)));
      }
      case 'plugin:aregolandnative|mirror_open': return { dataB64: args.dataB64 };
      default: throw new Error(`stand-in shell: ${cmd}`);
    }
  };
  Object.defineProperty(g, '__TAURI_INTERNALS__', { value: { invoke }, configurable: true, writable: true });
  try {
    const got = await readHandover();
    if (!got) throw new Error('readHandover found no index');
    return got;
  } finally {
    if (had) Object.defineProperty(g, '__TAURI_INTERNALS__', had); else delete g.__TAURI_INTERNALS__;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const env = installEnv('handover|check');
  try {
    const files = new Map(Object.entries(doc.filesBase64).map(([n, b]) => [n, unb64(b)]));
    const got = await readWith(files);
    const where = firstDifference(await describeContent(got), doc.expect, 'expect');
    if (where) bad.push(`handover: readHandover does not give the original values back (${where})`);
    const index = got.index;
    // The app's reader refuses what the core refuses: a changed segment byte, a missing part.
    const seg = handoverSegmentFile(index.databases[0].stores[0].segments[1].id);
    const flipped = new Map(files);
    const b = files.get(seg)!.slice();
    b[5] ^= 1;
    flipped.set(seg, b);
    if (await readWith(flipped).then(() => true, () => false)) bad.push('handover: readHandover takes a changed segment byte');
    const partless = new Map(files);
    partless.delete(handoverPartFile(Object.keys(index.parts)[0], 0));
    if (await readWith(partless).then(() => true, () => false)) bad.push('handover: readHandover takes a missing part');
    // decodeHandoverValue on its own: a tag it does not know is refused.
    if (await decodeHandoverValue({ $nope: 1 }, async () => new Uint8Array()).then(() => true, () => false)) {
      bad.push('handover: decodeHandoverValue takes an unknown tag');
    }
  } finally {
    env.restore();
  }
  return bad;
}
