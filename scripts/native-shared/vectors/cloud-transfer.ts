/**
 * Transfer engine vectors (N2, 3835ao, card 10): the resumable direct
 * transfer to a provider, written by the web app's own
 * `cloud-transfer-engine.ts`, seen from outside — every call it makes to a
 * recording stand-in adapter and the stored progress after each run:
 *
 *   * the chunk plan for sizes and chunk sizes;
 *   * uploads: a whole put (small, or an adapter without multipart), a fresh
 *     multipart upload, a resumed one (parts already up are skipped), stored
 *     progress for another size, a stale session (a part's hash changed:
 *     dropped at the provider, started over), a session the provider no
 *     longer knows (found at a part or only at the end), the de-duplicated
 *     paths (already there, another device first at the put or at the end),
 *     an abort before the start;
 *   * downloads: by range (a provider that ignores the range included), whole,
 *     with the integrity check passing and failing.
 *
 * Since 3835ao these rules are the core's (`core/src/cards/cloud/transfer.rs`);
 * the committed file is the web app's behaviour from before
 * (`core/tests/vectors_cloud_transfer.rs`). The hashes and the bytes stay the
 * platform's.
 */
import { installEnv } from './env';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

interface Script {
  exists?: boolean | 'throw';
  put?: number[];
  part?: number[];
  complete?: number[];
  range?: boolean;
  multipart?: boolean;
  getWhole?: Uint8Array;
  overlong?: boolean;
}

function adapter(calls: string[], s: Script, store: Uint8Array) {
  const fail = (list: number[] | undefined) => {
    const status = list?.shift();
    if (status) throw Object.assign(new Error(`status ${status}`), { status });
  };
  let n = 0;
  const a: Record<string, unknown> = {
    capabilities: { resumableUpload: s.multipart !== false, rangeDownload: !!s.range },
    exists: async (key: string) => { calls.push(`exists ${key}`); if (s.exists === 'throw') throw new Error('x'); return !!s.exists; },
    putWhole: async (key: string, body: Uint8Array, type: string, _sig: unknown, cond?: { ifNoneMatch?: boolean }) => { calls.push(`putWhole ${key} ${hex(body)} ${type} ${cond ? 'cond' : '-'}`); fail(s.put); },
    createMultipart: async (key: string, type: string) => { n += 1; calls.push(`create ${key} ${type} -> up${n}`); return { uploadId: `up${n}`, parts: [] }; },
    uploadPart: async (key: string, session: { uploadId: string }, partNumber: number, body: Uint8Array) => {
      calls.push(`part ${key} ${session.uploadId} ${partNumber} ${hex(body)}`); fail(s.part); return { etag: `e${partNumber}-${session.uploadId}` };
    },
    completeMultipart: async (key: string, session: { uploadId: string; parts: Array<{ partNumber: number; etag: string }> }, _sig: unknown, cond?: unknown) => {
      calls.push(`complete ${key} ${session.uploadId} ${JSON.stringify(session.parts)} ${cond ? 'cond' : '-'}`); fail(s.complete);
    },
    abortMultipart: async (key: string, session: { uploadId: string }) => { calls.push(`abort ${key} ${session.uploadId}`); },
    getRange: async (key: string, start: number, end: number) => {
      calls.push(`range ${key} ${start}-${end}`);
      return s.overlong ? store.slice(start) : store.slice(start, end + 1);
    },
    getWhole: async (key: string) => { calls.push(`getWhole ${key}`); return s.getWhole ?? store; },
  };
  if (s.multipart === false) { delete a.createMultipart; }
  return a;
}

export async function build() {
  const env = installEnv('cloud-transfer-vectors-3835');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const t = await import('../../../src/app/lib/cloud-transfer-engine');
    const ls = globalThis.localStorage;
    const caught = async (f: () => Promise<unknown>) => {
      try { const r = await f(); return { ok: JSON.stringify(r instanceof Uint8Array ? hex(r) : r ?? null) }; } catch (e) { return { throws: `${(e as Error).name}: ${(e as Error).message}` }; }
    };
    const plans = [[0, 4], [1, 4], [4, 4], [5, 4], [10, 3], [10, 0], [10, -2], [7, 2.5], [-1, 4]].map(([size, cs]) => ({ size, chunkSize: cs, ret: JSON.stringify(t.planChunks(size, cs)) }));

    const body = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const P = 'aregoland_cloud_transfer_';
    // The stored progress the engine writes for `body` in 4-byte parts (sha256 of each part).
    const sha = async (b: Uint8Array) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource)));
    const h = [await sha(body.subarray(0, 4)), await sha(body.subarray(4, 8)), await sha(body.subarray(8, 10))];
    const stored = (o: Record<string, unknown>) => JSON.stringify({ v: 1, key: 'k', size: 10, chunkSize: 4, uploadId: 'old', parts: [{ partNumber: 1, etag: 'e1-old', sha256: h[0] }], updatedAt: 1, ...o });

    const runs: Array<{ name: string; before: string | null; ret: unknown; calls: string[]; after: string | null; progress: number[][] }> = [];
    const up = async (name: string, script: Script, opts: Record<string, unknown>, before: string | null, data: Uint8Array = body) => {
      const calls: string[] = [];
      const id = (opts.transferId as string) ?? 'k';
      if (before === null) ls.removeItem(P + id); else ls.setItem(P + id, before);
      const progress: number[][] = [];
      const ret = await caught(() => t.uploadFile(adapter(calls, script, data) as never, 'k', data, { chunkSize: 4, onProgress: (a: number, b: number) => progress.push([a, b]), ...opts }));
      runs.push({ name, before, ret, calls, after: ls.getItem(P + id), progress });
    };
    await up('whole, small', {}, { chunkSize: 16 }, null);
    await up('whole, no multipart', { multipart: false }, {}, null);
    await up('whole, empty', {}, {}, null, new Uint8Array(0));
    await up('multipart, fresh', {}, {}, null);
    await up('multipart, own transfer id', {}, { transferId: 'T-1', contentType: 'image/jpeg' }, null);
    await up('resumed', {}, {}, stored({}));
    await up('resumed, all parts up', {}, {}, stored({ parts: [{ partNumber: 1, etag: 'a', sha256: h[0] }, { partNumber: 2, etag: 'b', sha256: h[1] }, { partNumber: 3, etag: 'c', sha256: h[2] }] }));
    await up('progress for another size', {}, {}, stored({ size: 11 }));
    await up('progress for another chunk size', {}, {}, stored({ chunkSize: 5 }));
    await up('progress without session', {}, {}, stored({ uploadId: '' }));
    await up('progress broken', {}, {}, 'kaputt');
    await up('stale part', {}, {}, stored({ parts: [{ partNumber: 1, etag: 'e1', sha256: 'not-the-hash' }] }));
    await up('part beyond the plan', {}, {}, stored({ parts: [{ partNumber: 9, etag: 'e9', sha256: h[0] }] }));
    await up('dead session at a part', { part: [404] }, {}, stored({}));
    await up('dead session at the end', { complete: [404] }, {}, stored({ parts: [{ partNumber: 1, etag: 'a', sha256: h[0] }, { partNumber: 2, etag: 'b', sha256: h[1] }, { partNumber: 3, etag: 'c', sha256: h[2] }] }));
    await up('404 on a fresh session', { part: [404] }, {}, null);
    await up('part fails', { part: [0, 500] }, {}, null);
    await up('conditional, already there', { exists: true }, { conditional: true }, null);
    await up('conditional, exists check fails', { exists: 'throw' }, { conditional: true, chunkSize: 16 }, null);
    await up('conditional, another device first at the put', { put: [412] }, { conditional: true, chunkSize: 16 }, stored({}));
    await up('conditional, another device first at the end', { complete: [412] }, { conditional: true }, null);
    await up('put fails', { put: [500] }, { chunkSize: 16 }, null);
    const aborted = new AbortController(); aborted.abort();
    await up('aborted', {}, { signal: aborted.signal }, stored({}));

    const downs: Array<{ name: string; ret: unknown; calls: string[]; progress: number[][] }> = [];
    const down = async (name: string, script: Script, opts: Record<string, unknown>) => {
      const calls: string[] = [];
      const progress: number[][] = [];
      const ret = await caught(() => t.downloadFile(adapter(calls, script, body) as never, 'k', { chunkSize: 4, onProgress: (a: number, b: number) => progress.push([a, b]), ...opts }));
      downs.push({ name, ret, calls, progress });
    };
    await down('range', { range: true }, { size: 10 });
    await down('range, provider ignores it', { range: true, overlong: true }, { size: 10 });
    await down('range, size not above a chunk', { range: true }, { size: 4 });
    await down('range, no size', { range: true }, {});
    await down('whole', {}, { size: 10 });
    await down('integrity ok', {}, { expectedSha256: await sha(body) });
    await down('integrity broken', {}, { expectedSha256: 'abc' });
    await down('range and integrity', { range: true }, { size: 10, expectedSha256: await sha(body) });
    await down('aborted', {}, { signal: aborted.signal });
    return { about: 'the resumable direct transfer, seen from outside (3835ao, card 10)', body: hex(body), hashes: h, plans, runs, downs };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const stale = doc.runs.find((r) => r.name === 'stale part');
  if (!stale?.calls.some((c) => c.startsWith('abort '))) bad.push('cloud-transfer: a stale session was not dropped');
  return bad;
}
