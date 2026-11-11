/**
 * Test helper for `native-handover.spec.ts` (N4, cover 3501, card 0.132).
 * Served and transformed by the dev server like every `*.mount.ts`.
 *
 * A stand-in shell in the page — the app-private file store as a Map and
 * `mirror_seal`/`mirror_open` as AES-GCM under one key, like MirrorSealKey.kt —
 * then real IndexedDB databases full of every kind of value a store can hold,
 * a real chat medium through `putChatMedia` (sealed under the at-rest key), and
 * localStorage keys. `runHandover` writes the handover; `checkHandover` opens
 * it again with `readHandover` and compares every record with the live
 * database, byte by byte.
 */
import { checkHandover as boundedHandoverCheck, flushHandover, initHandover, readHandover, readBatchForTest, HANDOVER_BATCH_CHARS, HANDOVER_PREFIX } from '@/app/lib/native/handover';
import { putChatMedia, newChatMediaId } from '@/app/lib/chat-media';

type Mode = 'keystore' | 'none' | 'refuse';

const files = new Map<string, Uint8Array>();
let mode: Mode = 'keystore';
let key: CryptoKey | null = null;

const MARKER = 'HANDOVER-PLAINTEXT-MARKER';
const b64 = (u8: Uint8Array) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function shell(cmd: string, args: Record<string, unknown>): Promise<unknown> {
  switch (cmd) {
    case 'app_storage_write': {
      const k = args.storageKey as string;
      const add = unb64(args.dataB64 as string);
      const prev = args.append ? files.get(k) ?? new Uint8Array() : new Uint8Array();
      const out = new Uint8Array(prev.length + add.length); out.set(prev); out.set(add, prev.length);
      files.set(k, out);
      return null;
    }
    case 'app_storage_rename': {
      const v = files.get(args.fromKey as string);
      if (v) { files.set(args.toKey as string, v); files.delete(args.fromKey as string); }
      return null;
    }
    case 'app_storage_stat': return files.get(args.storageKey as string)?.length ?? null;
    case 'app_storage_read': {
      const v = files.get(args.storageKey as string);
      if (!v) return null;
      const off = args.offset as number;
      return b64(v.subarray(off, off + (args.maxLen as number)));
    }
    case 'app_storage_delete': files.delete(args.storageKey as string); return null;
    case 'app_storage_list': {
      const p = args.prefix as string;
      return [...files.keys()].filter((k) => !p || k === p || k.startsWith(`${p}/`)).sort();
    }
    case 'plugin:aregolandnative|mirror_seal': {
      if (mode === 'none') throw 'mirror_seal_unavailable';
      if (mode === 'refuse') throw 'KeyStoreException: keystore busy';
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key!, unb64(args.dataB64 as string)));
      const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
      return { dataB64: b64(out) };
    }
    case 'plugin:aregolandnative|mirror_open': {
      const blob = unb64(args.dataB64 as string);
      try {
        const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.subarray(0, 12) }, key!, blob.subarray(12));
        return { dataB64: b64(new Uint8Array(pt)) };
      } catch {
        throw 'mirror_key_gone';
      }
    }
    default: throw `command ${cmd} not found`;
  }
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}

function openDb(name: string, upgrade: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(name, 3);
    r.onupgradeneeded = () => upgrade(r.result);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
}

/** A long string with a lone surrogate — survives only a byte-exact path. */
function longString(): string {
  return `${MARKER}-${'ä€😀'.repeat(9000)}\ud800-${MARKER}`;
}

export const TEST_DBS = ['handover-test-a', 'handover-test-b'];
let chatMediaId = '';

export async function setUp(): Promise<void> {
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
    invoke: (cmd: string, args: Record<string, unknown>) => shell(cmd, args ?? {}),
    transformCallback: () => 0,
  };
  for (const n of TEST_DBS) await req(indexedDB.deleteDatabase(n));

  const big = new Uint8Array(5 * 1024 * 1024 + 7);
  for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 0xff;
  const mid = new Uint8Array(100_000).map((_, i) => i % 251);
  const extractable = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(9), 'AES-GCM', true, ['encrypt']);
  const hidden = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 128 }, false, ['encrypt']);

  const a = await openDb('handover-test-a', (db) => {
    const s = db.createObjectStore('inline', { keyPath: 'id' });
    s.createIndex('byKind', 'kind', { unique: false });
    s.createIndex('tags', 'tags', { multiEntry: true });
    db.createObjectStore('outofline');
    db.createObjectStore('auto', { autoIncrement: true });
    db.createObjectStore('compound', { keyPath: ['a', 'b'] });
  });
  const tx = a.transaction(['inline', 'outofline', 'auto', 'compound'], 'readwrite');
  const inline = tx.objectStore('inline');
  inline.put({ id: 'zoo', kind: 'all', tags: ['x', 'y'], values: {
    n: 1.5, nan: NaN, inf: -Infinity, negZero: -0, big: 12345678901234567890n, undef: undefined, nul: null, t: true,
    date: new Date(1792565839698), bad: new Date(NaN), re: /a+b/gi,
    ab: new Uint8Array([1, 2, 3, 250]).buffer, u8: new Uint8Array([9, 8, 7]), i16: new Int16Array([-2, 300]),
    f64: new Float64Array([Math.PI]), dv: new DataView(new Uint8Array([4, 5, 6]).buffer),
    map: new Map<unknown, unknown>([['k', 1], [2, new Uint8Array([1])]]), set: new Set(['a', 3]),
    tagLike: { $bin: 'not a tag' }, deep: [[1, [2, { x: undefined }]], , 3],
    boxed: new String('box'), err: new Error('kept'),
  } });
  inline.put({ id: 'blobs', kind: 'media', tags: [], small: new Blob([`${MARKER} small`], { type: 'text/plain' }),
    large: new Blob([big], { type: 'video/mp4' }), file: new File([mid], 'a.bin', { type: 'application/x-test', lastModified: 1700000000000 }),
    bin: mid.buffer, text: longString() });
  inline.put({ id: 'keys', kind: 'crypto', tags: ['k'], extractable, hidden });
  const ool = tx.objectStore('outofline');
  ool.put(`${MARKER} by date`, new Date(5));
  ool.put('by binary', new Uint8Array([1, 2]).buffer);
  ool.put('by array', [1, 'two', [3]]);
  ool.put({ nested: true }, -0.5);
  const auto = tx.objectStore('auto');
  auto.put('first');
  auto.put('second');
  tx.objectStore('compound').put({ a: 1, b: 'x', v: MARKER });
  await done(tx);
  a.close();

  const b = await openDb('handover-test-b', (db) => { db.createObjectStore('empty'); db.createObjectStore('one'); });
  const tb = b.transaction('one', 'readwrite');
  tb.objectStore('one').put(MARKER, 'only');
  await done(tb);
  b.close();

  chatMediaId = newChatMediaId();
  await putChatMedia({ id: chatMediaId, kind: 'image', origin: 'chat', storedAt: new Date(1000).toISOString(),
    dataUrl: '', mime: 'image/png', blob: new Blob([big.subarray(0, 300_000)], { type: 'image/png' }) } as never);

  localStorage.setItem('handover-test-plain', `${MARKER} in localStorage`);
  localStorage.setItem('handover-test-unicode', 'ä€😀\ud800');
}

export function setMode(m: Mode): void { mode = m; }

export async function runHandover(): Promise<void> {
  initHandover(0);
  // The full pass is armed for 0 ms, then debounced; flush right away.
  await new Promise((r) => setTimeout(r, 10));
  await flushHandover();
}

export async function writeMore(): Promise<void> {
  const a = await openDb('handover-test-a', () => undefined);
  const tx = a.transaction('outofline', 'readwrite');
  tx.objectStore('outofline').put('added later', 'later');
  tx.objectStore('outofline').delete(-0.5);
  await done(tx);
  a.close();
  await req(indexedDB.deleteDatabase('handover-test-b'));
}

export function fileNames(): string[] {
  return [...files.keys()].filter((k) => k.startsWith(`${HANDOVER_PREFIX}/`)).sort();
}

/** Every file a sealed blob of the stand-in key — and no plaintext in any of them. */
export async function sealedOnly(): Promise<{ files: number; plaintext: string[]; unopenable: string[] }> {
  const plaintext: string[] = [];
  const unopenable: string[] = [];
  const needles = [new TextEncoder().encode(MARKER), Uint8Array.from(MARKER, (c) => c.charCodeAt(0)).reduce(
    (acc, c) => { acc.push(c, 0); return acc; }, [] as number[])].map((n) => Uint8Array.from(n));
  const hasNeedle = (hay: Uint8Array) => needles.some((n) => {
    outer: for (let i = 0; i + n.length <= hay.length; i++) {
      for (let j = 0; j < n.length; j++) if (hay[i + j] !== n[j]) continue outer;
      return true;
    }
    return false;
  });
  const names = fileNames();
  for (const f of names) {
    const v = files.get(f)!;
    if (hasNeedle(v)) plaintext.push(f);
    try {
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv: v.subarray(0, 12) }, key!, v.subarray(12));
    } catch {
      unopenable.push(f);
    }
  }
  return { files: names.length, plaintext, unopenable };
}

// ── Comparison ────────────────────────────────────────────────────────────────

async function bytesOf(v: Blob | ArrayBuffer | ArrayBufferView): Promise<Uint8Array> {
  if (v instanceof Blob) return new Uint8Array(await v.arrayBuffer());
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
}

function sameBytes(x: Uint8Array, y: Uint8Array): boolean {
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

/** `null` when equal, else where it differs. */
async function diff(live: unknown, back: unknown, at: string): Promise<string | null> {
  if (typeof live !== 'object' || live === null) {
    return Object.is(live, back) ? null : `${at}: ${String(live)} ≠ ${String(back)}`;
  }
  if (typeof CryptoKey !== 'undefined' && live instanceof CryptoKey) {
    const k = back as { type: string; extractable: boolean; usages: string[]; jwk?: JsonWebKey };
    if (k.type !== live.type || k.extractable !== live.extractable || JSON.stringify(k.usages) !== JSON.stringify(live.usages)) return `${at}: key head`;
    if (!live.extractable) return k.jwk === undefined ? null : `${at}: material of a non-extractable key`;
    return JSON.stringify(await crypto.subtle.exportKey('jwk', live)) === JSON.stringify(k.jwk) ? null : `${at}: key material`;
  }
  if (live instanceof Blob || live instanceof ArrayBuffer || ArrayBuffer.isView(live)) {
    if (!(back instanceof Blob || back instanceof ArrayBuffer || ArrayBuffer.isView(back))) return `${at}: not binary`;
    if (Object.getPrototypeOf(live) !== Object.getPrototypeOf(back)) return `${at}: type ${live.constructor.name} ≠ ${(back as object).constructor.name}`;
    if (live instanceof Blob && (live.type !== (back as Blob).type)) return `${at}: blob type`;
    if (live instanceof File && (live.name !== (back as File).name || live.lastModified !== (back as File).lastModified)) return `${at}: file head`;
    return sameBytes(await bytesOf(live), await bytesOf(back as Blob)) ? null : `${at}: bytes`;
  }
  if (live instanceof Date) return back instanceof Date && Object.is(live.getTime(), back.getTime()) ? null : `${at}: date`;
  if (live instanceof RegExp) return back instanceof RegExp && String(live) === String(back) ? null : `${at}: regexp`;
  if (live instanceof Error) return back instanceof Error && live.message === back.message && live.name === back.name ? null : `${at}: error`;
  if (live instanceof Map) {
    if (!(back instanceof Map) || live.size !== back.size) return `${at}: map`;
    const lv = [...live]; const bv = [...back];
    for (let i = 0; i < lv.length; i++) {
      const d = (await diff(lv[i][0], bv[i][0], `${at}<k${i}`)) ?? (await diff(lv[i][1], bv[i][1], `${at}<${i}`));
      if (d) return d;
    }
    return null;
  }
  if (live instanceof Set) {
    if (!(back instanceof Set) || live.size !== back.size) return `${at}: set`;
    const lv = [...live]; const bv = [...back];
    for (let i = 0; i < lv.length; i++) { const d = await diff(lv[i], bv[i], `${at}{${i}`); if (d) return d; }
    return null;
  }
  if (live instanceof String || live instanceof Number || live instanceof Boolean) {
    return back instanceof Object && Object.is(live.valueOf(), (back as String).valueOf()) && Object.getPrototypeOf(live) === Object.getPrototypeOf(back) ? null : `${at}: boxed`;
  }
  if (Array.isArray(live)) {
    if (!Array.isArray(back) || live.length !== back.length) return `${at}: array length`;
    for (let i = 0; i < live.length; i++) { const d = await diff(live[i], back[i], `${at}[${i}`); if (d) return d; }
    return null;
  }
  if (typeof back !== 'object' || back === null) return `${at}: not an object`;
  const lk = Object.keys(live); const bk = Object.keys(back);
  if (JSON.stringify(lk) !== JSON.stringify(bk)) return `${at}: keys ${lk} ≠ ${bk}`;
  for (const k of lk) {
    const d = await diff((live as Record<string, unknown>)[k], (back as Record<string, unknown>)[k], `${at}.${k}`);
    if (d) return d;
  }
  return null;
}

async function liveRecords(name: string): Promise<Array<{ store: string; keyPath: unknown; autoIncrement: boolean; indexes: string[]; recs: Array<{ k: unknown; v: unknown }> }>> {
  const db = await openDb(name, () => undefined);
  const out = [];
  for (const store of Array.from(db.objectStoreNames)) {
    const tx = db.transaction(store, 'readonly');
    const os = tx.objectStore(store);
    const [keys, vals] = await Promise.all([req(os.getAllKeys()), req(os.getAll())]);
    out.push({ store, keyPath: os.keyPath, autoIncrement: os.autoIncrement, indexes: Array.from(os.indexNames),
      recs: keys.map((k, i) => ({ k, v: vals[i] })) });
  }
  db.close();
  return out;
}

export interface CheckResult {
  problems: string[];
  databases: string[];
  records: number;
  chatMediaOpened: boolean;
  localStore: Record<string, string>;
  parts: number;
}

export async function checkHandover(): Promise<CheckResult> {
  const back = await readHandover();
  if (!back) return { problems: ['no handover'], databases: [], records: 0, chatMediaOpened: false, localStore: {}, parts: 0 };
  const problems: string[] = [];
  let records = 0;
  for (const name of TEST_DBS) {
    const db = back.databases.find((d) => d.name === name);
    let live: Awaited<ReturnType<typeof liveRecords>> = [];
    const exists = (await indexedDB.databases()).some((d) => d.name === name);
    if (exists) live = await liveRecords(name);
    if (!exists) { if (db) problems.push(`${name}: still in the handover after it was deleted`); continue; }
    if (!db) { problems.push(`${name}: missing`); continue; }
    for (const ls of live) {
      const hs = db.stores.find((s) => s.name === ls.store);
      if (!hs) { problems.push(`${name}/${ls.store}: missing`); continue; }
      if (JSON.stringify(hs.keyPath) !== JSON.stringify(ls.keyPath) || hs.autoIncrement !== ls.autoIncrement
        || JSON.stringify(hs.indexes.map((i) => i.name)) !== JSON.stringify(ls.indexes)) problems.push(`${name}/${ls.store}: schema`);
      if (hs.records.length !== ls.recs.length || hs.count !== ls.recs.length) { problems.push(`${name}/${ls.store}: count`); continue; }
      for (let i = 0; i < ls.recs.length; i++) {
        const d = (await diff(ls.recs[i].k, hs.records[i].k, `${name}/${ls.store}#${i}.k`))
          ?? (await diff(ls.recs[i].v, hs.records[i].v, `${name}/${ls.store}#${i}.v`));
        if (d) problems.push(d);
        records++;
      }
    }
  }
  const media = back.databases.find((d) => d.name === 'aregoland-chat-media')?.stores.find((s) => s.name === 'media');
  const rec = media?.records.find((r) => r.k === chatMediaId)?.v as { blob?: Blob; sealed?: unknown } | undefined;
  let chatMediaOpened = false;
  if (media?.form === 'opened' && rec?.blob && !rec.sealed) {
    const want = new Uint8Array(5 * 1024 * 1024 + 7).map((_, i) => (i * 31 + 7) & 0xff).subarray(0, 300_000);
    chatMediaOpened = sameBytes(await bytesOf(rec.blob), want);
  }
  const localStore: Record<string, string> = {};
  for (const { k, v } of back.localStore) if (k.startsWith('handover-test-')) localStore[k] = v;
  return { problems, databases: back.databases.map((d) => d.name), records, chatMediaOpened, localStore, parts: Object.keys(back.index.parts).length };
}

/** The test run's bounded check (3707) with `budget` part bytes; the error text when it refuses. */
export async function boundedCheck(budget: number): Promise<{ parts: number; partsOpened: number; records: number } | string> {
  try {
    const c = await boundedHandoverCheck(budget);
    return c ? { parts: c.parts, partsOpened: c.partsOpened, records: c.records } : 'no handover';
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** Takes the largest part file away (`'drop'`) or seals other bytes into the smallest (`'flip'`); `'restore'` puts it back. */
let restorePart: (() => void) | null = null;
export async function breakPart(how: 'drop' | 'flip' | 'restore'): Promise<void> {
  if (how === 'restore') { restorePart?.(); restorePart = null; return; }
  const parts = [...files.entries()].filter(([k]) => k.startsWith(`${HANDOVER_PREFIX}/p/`)).sort((a, b) => a[1].length - b[1].length);
  const [key, bytes] = how === 'drop' ? parts[parts.length - 1] : parts[0];
  restorePart = () => files.set(key, bytes);
  if (how === 'drop') files.delete(key);
  else {
    const other = await shell('plugin:aregolandnative|mirror_seal', { dataB64: b64(new Uint8Array([1, 2, 3])) }) as { dataB64: string };
    files.set(key, unb64(other.dataB64));
  }
}

/**
 * 3892ab: a store of large values is read in batches bounded by size — three
 * 9-M-character videos (each over the bound, like a real one) and 30 small records: no batch holds more than one
 * large value beyond the bound, every record comes once, in key order.
 */
export async function batchBound(): Promise<{ batches: number[][]; seen: string[]; overBound: number; bound: number }> {
  const name = 'handover-test-big';
  await new Promise<void>((resolve) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('media'); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const big = 'A'.repeat(9_000_000);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('media', 'readwrite');
    const os = tx.objectStore('media');
    for (let i = 0; i < 33; i++) {
      const k = `m${String(i).padStart(2, '0')}`;
      os.put(i % 11 === 5 ? { id: k, dataUrl: `data:video/webm;base64,${big}` } : { id: k, dataUrl: 'data:image/jpeg;base64,AAAA' }, k);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  const batches: number[][] = [];
  const seen: string[] = [];
  let overBound = 0;
  let after: IDBValidKey | undefined;
  for (let guard = 0; guard < 100; guard++) {
    const { keys, values, done } = await readBatchForTest(db, 'media', after);
    const sizes = values.map((v) => ((v as { dataUrl: string }).dataUrl).length);
    batches.push(sizes);
    // Over the bound only by its last record — that one is the record that crossed it.
    if (sizes.slice(0, -1).reduce((a, b) => a + b, 0) >= HANDOVER_BATCH_CHARS) overBound++;
    seen.push(...keys.map(String));
    if (done || keys.length === 0) break;
    after = keys[keys.length - 1];
  }
  db.close();
  await new Promise<void>((resolve) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
  return { batches, seen, overBound, bound: HANDOVER_BATCH_CHARS };
}

/**
 * 4675: one changed key writes only the segment it lies in — the others are
 * taken over unchanged. 300 keys of ~6 KB (about 1.8 MB, as on the kind
 * Galaxy); one of them changes; a second pass. Returns the segment files of
 * the localStorage dump before and after, and whether the dump still opens.
 */
export async function segmentReuse(): Promise<{ before: string[]; after: string[]; problems: string[]; changedBack: boolean }> {
  for (let i = 0; i < 300; i++) localStorage.setItem(`handover-reuse-${String(i).padStart(3, '0')}`, `${i}:${'x'.repeat(6000)}`);
  await runHandover();
  const segs = async () => {
    const r = await readHandover();
    return r?.index.localStore?.segments.map((s) => s.id) ?? [];
  };
  const before = await segs();
  localStorage.setItem('handover-reuse-150', `changed:${'y'.repeat(6100)}`);
  await new Promise((r) => setTimeout(r, 10));
  await flushHandover();
  const after = await segs();
  const check = await checkHandover();
  const back = await readHandover();
  const changedBack = back?.localStore.find((e) => e.k === 'handover-reuse-150')?.v.startsWith('changed:') ?? false;
  for (let i = 0; i < 300; i++) localStorage.removeItem(`handover-reuse-${String(i).padStart(3, '0')}`);
  return { before, after, problems: check.problems, changedBack };
}
