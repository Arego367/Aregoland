/**
 * Backup chunk vectors (N2, 3835bf, card 10): the rules of a large element
 * in parts, written by the web app's own `cloud-backup-chunks.ts`:
 *
 *   * the part size and count for sizes from 0 up to where the size doubles,
 *     odd part sizes included;
 *   * the parts' paths from a manifest path (and the paths that are none);
 *   * the object id from the path, a part's sealed head, and every way a part
 *     is refused (too small, foreign magic, another object, another number or
 *     total);
 *   * the manifest's checks (unreadable, version, parts, size, item, device,
 *     version time) and the manifest text an upload writes;
 *   * an upload and a download over a stand-in cloud (encryption the
 *     identity, so the bytes on the wire are the plaintext) — every object
 *     written and read, in order.
 *
 * Since 3835bf these rules are the core's
 * (`core/src/cards/cloud/backup_chunks.rs` on `formats::cloud`); the committed
 * file is the web app's behaviour from before
 * (`core/tests/vectors_cloud_backup_chunks.rs`). The encryption stays the
 * platform's (CEO 3835w).
 */
import { installEnv } from './env';

const MB = 1024 * 1024;
const SIZES = [0, 1, 8 * MB - 1, 8 * MB, 8 * MB + 1, 200_000 * 8 * MB, 200_000 * 8 * MB + 1, 200_000 * 16 * MB + 1, 200_000 * 64 * MB + 1, 2 ** 53 - 1];
const COUNTS: Array<[number, number]> = [[0, 8 * MB], [10, 3], [10, 0], [10, -4], [10, 2.5], [7, 7], [8, 7], [1, 1]];
const MANIFEST_KEYS = [
  'Aregoland-Dateien/Chats/chatMedia/photo/aXRlbQ.1792584000000.ZA.bcv1', 'a/b.bcv1', 'a/.bcv1', 'abc/.bcv1', 'a.bcv1/b.bcv1',
  '/x.bcv1', 'x.bcv1', 'a/b.bbv1', '', 'ä/ö ü.bcv1',
];
const KEY = 'Aregoland-Dateien/Tagebuch/diary/aXRlbQ.1792584000000.ZA.bcv1';
const META = { itemId: 'item', updatedAt: '2026-10-21T12:00:00.000Z', deviceId: 'AC-DEV' };

const hex = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString('hex');

export async function build() {
  const env = installEnv('cloud-backup-chunks-vectors-3835');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const c = await import('../../../src/app/lib/cloud-backup-chunks');
    const caught = async (f: () => unknown) => {
      try { return { ok: JSON.stringify(await f() ?? null) }; } catch (e) { return { throws: `${(e as Error).name}: ${(e as Error).message}` }; }
    };
    const sizes = SIZES.map((size) => ({ size, chunkSize: c.chunkSizeFor(size), parts: c.chunkPartCount(size, c.chunkSizeFor(size)) }));
    const counts = COUNTS.map(([size, chunkSize]) => ({ size, chunkSize, ret: c.chunkPartCount(size, chunkSize) }));
    const keys = [];
    for (const k of MANIFEST_KEYS) {
      keys.push({ key: k, part0: await caught(() => c.chunkPartKey(k, 0)), part12: await caught(() => c.chunkPartKey(k, 12)), big: await caught(() => c.chunkPartKey(k, 1_234_567_890)), all: await caught(() => c.chunkPartKeys(k, 3)), id: hex(await c.chunkObjectId(k)) });
    }
    const id = await c.chunkObjectId(KEY);
    const other = await c.chunkObjectId('a/b.bcv1');
    const payload = new Uint8Array([1, 2, 3, 4, 5]);
    const heads = [[0, 1], [3, 7], [4294967295, 4294967295], [4294967296, 1]].map(([i, t]) => ({ index: i, total: t, ret: hex(c.encodeChunkPart(id, i, t, payload.buffer)) }));
    const good = c.encodeChunkPart(id, 3, 7, payload.buffer);
    const tamper = (f: (b: Uint8Array) => Uint8Array) => f(new Uint8Array(good.slice(0)));
    const parts = [
      { name: 'good', plain: new Uint8Array(good), index: 3, total: 7 },
      { name: 'head only', plain: new Uint8Array(good.slice(0, 28)), index: 3, total: 7 },
      { name: 'too small', plain: new Uint8Array(good.slice(0, 27)), index: 3, total: 7 },
      { name: 'empty', plain: new Uint8Array(0), index: 3, total: 7 },
      { name: 'magic', plain: tamper((b) => { b[0] = 0x42; return b; }), index: 3, total: 7 },
      { name: 'last magic byte', plain: tamper((b) => { b[3] = 0x32; return b; }), index: 3, total: 7 },
      { name: 'object', plain: new Uint8Array(c.encodeChunkPart(other, 3, 7, payload.buffer)), index: 3, total: 7 },
      { name: 'index', plain: good, index: 2, total: 7, raw: true },
      { name: 'total', plain: good, index: 3, total: 8, raw: true },
      { name: 'both', plain: good, index: 0, total: 1, raw: true },
    ];
    const decodes = [];
    for (const p of parts) {
      const plain = p.plain instanceof Uint8Array ? p.plain : new Uint8Array(p.plain as ArrayBuffer);
      decodes.push({ name: p.name, plain: hex(plain), index: p.index, total: p.total, ret: await caught(() => hex(c.decodeChunkPart(id, p.index, p.total, plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength) as ArrayBuffer))) });
    }

    const enc = new TextEncoder();
    const identity = {
      encrypt: async (plain: ArrayBuffer) => new Blob([plain]),
      decrypt: async (blob: Blob) => blob.arrayBuffer(),
    };
    const manifestTexts = [
      JSON.stringify({ v: 1, ...META, size: 5, chunkSize: 8 * MB, parts: 1 }),
      'kaputt', '', 'null', '5', '"text"', '[1]',
      JSON.stringify({ v: 2, ...META, size: 5, chunkSize: 1, parts: 1 }),
      JSON.stringify({ v: '1', ...META, size: 5, parts: 1 }),
      JSON.stringify({ ...META, size: 5, parts: 1 }),
      JSON.stringify({ v: { a: 1 }, ...META, size: 5, parts: 1 }),
      JSON.stringify({ v: [1, [2]], ...META, size: 5, parts: 1 }),
      JSON.stringify({ v: null, ...META, size: 5, parts: 1 }),
      JSON.stringify({ v: 1.5, ...META, size: 5, parts: 1 }),
      JSON.stringify({ v: 1, ...META, size: 5, parts: 0 }),
      JSON.stringify({ v: 1, ...META, size: 5, parts: 1.5 }),
      JSON.stringify({ v: 1, ...META, size: 5, parts: '1' }),
      JSON.stringify({ v: 1, ...META, size: -1, parts: 1 }),
      JSON.stringify({ v: 1, ...META, size: 0.5, parts: 1 }),
      '{"v":1,"itemId":"item","updatedAt":"2026-10-21T12:00:00.000Z","deviceId":"AC-DEV","size":-0,"parts":1e300}',
      JSON.stringify({ v: 1, ...META, itemId: 'other', size: 5, parts: 1 }),
      JSON.stringify({ v: 1, ...META, deviceId: 'other', size: 5, parts: 1 }),
      JSON.stringify({ v: 1, ...META, updatedAt: '2026-10-21T12:00:00Z', size: 5, parts: 1, extra: true }),
      JSON.stringify({ v: 1, ...META, updatedAt: '2026-10-21T12:00:00.001Z', size: 5, parts: 1 }),
      JSON.stringify({ v: 1, ...META, updatedAt: 'kaputt', size: 5, parts: 1 }),
      JSON.stringify({ v: 1, ...META, updatedAt: '2026-10-21T14:00:00.000+02:00', size: 5, parts: 1 }),
    ];
    const manifests = [];
    for (const text of manifestTexts) {
      const deps = { ...identity, upload: async () => {}, download: async () => new Blob([enc.encode(text)]) };
      manifests.push({ text, ret: await caught(() => c.readChunkManifest(deps, KEY, META)) });
    }
    const expectedOdd = { ...META, updatedAt: 'kaputt' };
    manifests.push({ text: manifestTexts[22], expected: JSON.stringify(expectedOdd), ret: await caught(() => c.readChunkManifest({ ...identity, upload: async () => {}, download: async () => new Blob([enc.encode(manifestTexts[22])]) }, KEY, expectedOdd)) });

    // An upload and a download over a stand-in cloud.
    const cloud = new Map<string, Uint8Array>();
    const wire: string[] = [];
    const deps = {
      ...identity,
      upload: async (k: string, b: Blob) => { const bytes = new Uint8Array(await b.arrayBuffer()); cloud.set(k, bytes); wire.push(`put ${k} ${hex(bytes)}`); },
      download: async (k: string) => { wire.push(`get ${k}`); const b = cloud.get(k); if (!b) throw new Error(`missing ${k}`); return new Blob([b]); },
      remove: async (k: string) => { wire.push(`delete ${k}`); cloud.delete(k); },
    };
    const item = new Uint8Array(Array.from({ length: 300 }, (_, i) => (i * 7) & 255));
    const up = await caught(() => c.uploadChunkedBinary(deps, KEY, new Blob([item]), META, {}));
    const down = await caught(async () => hex(await (await c.downloadChunkedBinary(deps, KEY, META)).arrayBuffer()));
    const resumed = await caught(() => c.uploadChunkedBinary(deps, KEY, new Blob([item]), META, { startAt: 1 }));
    // A part swapped for another object's: refused on the way back.
    cloud.set(c.chunkPartKey(KEY, 0), new Uint8Array(c.encodeChunkPart(other, 0, 1, item.buffer)));
    const swapped = await caught(() => c.downloadChunkedBinary(deps, KEY, META));
    // A manifest that counts more bytes than its parts carry.
    cloud.set(c.chunkPartKey(KEY, 0), new Uint8Array(c.encodeChunkPart(id, 0, 1, item.slice(0, 299).buffer)));
    const short = await caught(() => c.downloadChunkedBinary(deps, KEY, META));
    // Last: a paused fresh start takes the old manifest down before it stops.
    const paused = await caught(() => c.uploadChunkedBinary(deps, KEY, new Blob([item]), META, { shouldPause: () => true }));
    return { about: 'a large backup element in parts: sizes, paths, heads, manifest checks, upload and download (3835bf, card 10)', sizes, counts, keys, objectId: hex(id), heads, decodes, manifests, transfer: { item: hex(item), up, down, resumed, paused, swapped, short, wire } };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.decodes.some((d) => 'throws' in d.ret && d.name === 'object')) bad.push('cloud-backup-chunks: a foreign part was taken');
  if (doc.transfer.down.ok !== JSON.stringify(doc.transfer.item)) bad.push('cloud-backup-chunks: the round trip changed the item');
  return bad;
}
