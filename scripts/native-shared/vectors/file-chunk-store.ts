/**
 * What the incoming file store decides about a transfer (4933f;
 * `src/app/lib/file-chunk-store.ts`, 1858, 2943 I MED 4): whether an
 * announced size and chunk count are plausible, how many wire chunks a size
 * has, which announcements are refused before the store opens (invalid, above
 * 4 GiB), the resume point over a stored transfer that fits or not (size,
 * chunk count, name, type, a missing type on both sides) with the room it
 * asks for and its answer (room, none, the engine cannot say below and above
 * 256 MiB), every wire chunk of a running transfer (no index, a fraction,
 * before, inside and past the file, the wrong length, a double, one that
 * waits, the full waiting window, the next one draining those that waited,
 * a full part), the bytes a stored transfer holds, which parts are freed when
 * space is short (coldest first, running ones spared, a part that will not
 * go) and which transfers are swept as stale (kept and running ones spared).
 *
 * The functions are cut from the file and run as they are; IndexedDB, the
 * storage estimate and the running transfers stand in with each step's data
 * (`world`), and what was done to them is recorded (`calls`). Replayed by the
 * core in `core/tests/vectors_file_chunk_store.rs`; written from HEAD's web
 * file and through the adapter over the core, the same. The bytes, the store
 * and the reorder buffer stay on the web.
 */
import ts from 'typescript';
import { cut, drive } from '../kit/source-reader.mjs';
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
/** Keys sorted, deep — a record's own key order is no part of the rule. */
const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v;
const FILE = 'src/app/lib/file-chunk-store.ts';
const RAW = 10_500;
const PART = 400 * RAW;

/** A module constant's initializer, cut from the file and run (absent: undefined). */
function constant(name: string, scope: Record<string, unknown>): unknown {
  const c = cut(FILE, (n: import('typescript').Node) => {
    const p = n.parent;
    return !!p && ts.isVariableDeclaration(p) && p.initializer === n && p.name.getText() === name;
  });
  return c.node ? drive(c.text, scope, { strict: true, name: FILE }).value : undefined;
}

class IncomingRefusedError extends Error {
  constructor(readonly reason: string) {
    super(`incoming transfer refused: ${reason}`);
    this.name = 'IncomingRefusedError';
  }
}

type Meta = { tid: string; fileName?: unknown; fileMime?: unknown; size: unknown; totalChunks: unknown; partCount?: unknown; updatedAt?: unknown };

export async function build() {
  const env = installEnv('file-chunk-store-4933f');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let calls: unknown[] = [];
    let world: Record<string, any> = {};
    const live = new Map<string, any>();
    const tick = () => new Promise<void>((r) => setTimeout(r, 0));

    /** An IndexedDB stand-in for the cursor walks over `world.metas` and part deletes. */
    const db = {
      transaction(_stores: unknown, _mode?: string) {
        const tx: any = {
          error: null, oncomplete: null, onerror: null, onabort: null,
          objectStore(_name: string) {
            return {
              openCursor() {
                const req: any = { result: null, onsuccess: null, onerror: null };
                const metas = (world.metas ?? []) as Meta[];
                let i = 0;
                const step = () => queueMicrotask(() => {
                  if (i < metas.length) {
                    const value = { ...metas[i] };
                    i++;
                    req.result = { value, continue: step };
                  } else {
                    req.result = null;
                  }
                  req.onsuccess?.();
                });
                step();
                return req;
              },
              delete(key: unknown) {
                calls.push(['deletePart', key]);
                const fails = ((world.failing ?? []) as string[]).includes(J(key)!);
                queueMicrotask(() => {
                  if (fails) { tx.error = new Error('refused'); tx.onerror?.(); tx.onabort?.(); }
                  else tx.oncomplete?.();
                });
              },
            };
          },
        };
        return tx;
      },
    };

    const scope: Record<string, unknown> = {
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      // 5988c: the adapter's rules (the sweep's take, the eviction's cut), named as the file imports them.
      ...(await import('../../../src/app/lib/chunk-store-rules')),
      Number, String, Math, JSON, Error, Object, Array, Map, Set, Promise, Uint8Array,
      Date: { now: () => FIXED_NOW },
      IncomingRefusedError,
      live,
      PARTS: 'parts', META: 'meta',
      openDb: async () => {
        calls.push(['openDb']);
        if (world.dbFails) throw new Error('no db');
        return db;
      },
      getMeta: async (_db: unknown, tid: string) => {
        calls.push(['getMeta', tid]);
        return world.prev ? { ...world.prev } : null;
      },
      putMeta: async (_db: unknown, m: unknown) => { calls.push(['putMeta', sorted(m)]); },
      deleteTransfer: async (_db: unknown, tid: string) => { calls.push(['delete', tid]); },
      roomFor: async (bytes: number) => { calls.push(['roomFor', bytes]); return world.room; },
      flushPart: (l: any) => { calls.push(['flush', l.buffer.length]); l.buffer = []; return Promise.resolve(); },
    };
    for (const name of ['WIRE_CHUNK_B64', 'WIRE_CHUNK_RAW', 'PART_CHUNKS', 'RESUME_MIN_BYTES', 'REORDER_WINDOW', 'STALE_MS', 'MAX_INCOMING_FILE_BYTES', 'NO_ESTIMATE_MAX_BYTES']) {
      const v = constant(name, scope);
      if (v !== undefined) scope[name] = v;
    }
    const fn = (name: string, need = true) => {
      const c = cut(FILE, name);
      if (!c.node) {
        if (need) throw new Error(`file-chunk-store vectors: ${name} is gone`);
        return undefined;
      }
      return drive(c.text, scope, { strict: true, name: FILE }).value as (...a: unknown[]) => any;
    };
    // HEAD's helpers, or the adapter's (each perhaps gone on the other side).
    for (const name of ['ask', 'isPlausibleIncoming', 'isStale']) {
      const f = fn(name, false);
      if (f) scope[name] = f;
    }
    const plausible = fn('isPlausibleIncoming');
    const count = fn('chunkCountForSize');
    const begin = fn('beginIncoming');
    const append = fn('appendIncomingChunk');
    const storedBytes = fn('incomingStoredBytes');
    const evict = fn('evictColdestIncomingParts');
    const sweep = fn('sweepStaleIncoming');

    const steps: Array<Record<string, unknown>> = [];
    const run = async (name: string, f: string, args: unknown[], w: Record<string, any>, call: () => unknown, after?: () => unknown) => {
      world = w;
      calls = [];
      let ret: string | null;
      try {
        const r = await call();
        ret = J(r === undefined ? null : r);
      } catch (e) {
        ret = e instanceof IncomingRefusedError || (e as { reason?: string }).reason ? `refused ${(e as { reason: string }).reason}` : `throws ${(e as Error).name}`;
      }
      await tick();
      steps.push({ name, fn: f, args: J(args), world: J(w), ret, calls: J(calls), ...(after ? { after: J(after()) } : {}) });
    };

    // ── plausible and count ──
    const sizes: unknown[] = [0, 1, RAW - 1, RAW, RAW + 1, 2 * RAW, PART, PART + 1, 300 * 1024 * 1024, 4 * 1024 ** 3, 4 * 1024 ** 3 + 1, 2 ** 53 - 1, 2 ** 53, -1, -RAW, 1.5, RAW + 0.5, NaN, Infinity, '10500', null, undefined, true];
    for (const size of sizes) {
      const right = typeof size === 'number' && Number.isFinite(size) ? Math.ceil(size / RAW) : 1;
      for (const total of [right, right - 1, right + 1, 0, 1, 1.5, NaN, String(right), null, undefined]) {
        await run(`plausible: size ${String(size)}, chunks ${String(total)}`, 'plausible', [size, total], {}, () => plausible(size, total));
      }
    }
    for (const size of [0, 1, RAW - 1, RAW, RAW + 1, PART, PART + 7, 4 * 1024 ** 3, 2 ** 53 - 1, 0.5, RAW * 2.5, -1, -RAW - 1]) {
      await run(`count: size ${size}`, 'count', [size], {}, () => count(size));
    }

    // ── begin ──
    const metas: Array<[string, Meta]> = [];
    for (const size of [0, 1, RAW, PART, PART + 1, 3 * PART + 5, 300 * 1024 * 1024, 4 * 1024 ** 3, 4 * 1024 ** 3 + 1]) {
      metas.push([`size ${size}`, { tid: 't1', fileName: 'a.bin', fileMime: 'application/x', size, totalChunks: Math.ceil(size / RAW) }]);
    }
    metas.push(['wrong chunk count', { tid: 't1', fileName: 'a.bin', fileMime: 'application/x', size: PART, totalChunks: 401 }]);
    metas.push(['negative size', { tid: 't1', fileName: 'a.bin', fileMime: 'application/x', size: -1, totalChunks: 0 }]);
    metas.push(['size as text', { tid: 't1', fileName: 'a.bin', fileMime: 'application/x', size: '10', totalChunks: 1 }]);
    metas.push(['a fraction', { tid: 't1', fileName: 'a.bin', fileMime: 'application/x', size: 10.5, totalChunks: 1 }]);
    metas.push(['no type', { tid: 't1', fileName: 'a.bin', size: 3 * PART + 5, totalChunks: Math.ceil((3 * PART + 5) / RAW) }]);
    for (const [mname, meta] of metas) {
      const prevs: Array<[string, Meta | null]> = [['nothing stored', null]];
      for (const partCount of [0, 1, 2, 5]) prevs.push([`fits with ${partCount} parts`, { ...meta, partCount, updatedAt: 5 }]);
      prevs.push(['other size', { ...meta, size: Number(meta.size) + 1, partCount: 1, updatedAt: 5 }]);
      prevs.push(['other chunk count', { ...meta, totalChunks: Number(meta.totalChunks) + 1, partCount: 1, updatedAt: 5 }]);
      prevs.push(['other name', { ...meta, fileName: 'b.bin', partCount: 1, updatedAt: 5 }]);
      prevs.push(['other type', { ...meta, fileMime: 'text/plain', partCount: 1, updatedAt: 5 }]);
      prevs.push(['type null', { ...meta, fileMime: null, partCount: 1, updatedAt: 5 }]);
      for (const [pname, prev] of prevs) {
        for (const room of [true, false, null]) {
          await run(`begin: ${mname}, ${pname}, room ${room}`, 'begin', [meta], { prev, room }, async () => {
            live.clear();
            return begin({ ...meta });
          }, () => {
            const l = live.get(meta.tid);
            return l ? { nextIdx: l.nextIdx, broken: l.broken, waiting: l.waiting.size, buffered: l.buffer.length, meta: sorted(l.meta) } : null;
          });
        }
      }
    }

    // ── chunks ──
    const expect = (size: number, idx: number) => Math.min(RAW, size - idx * RAW);
    for (const size of [0, 1, RAW, RAW + 1, PART, PART + 3 * RAW + 7]) {
      const total = Math.ceil(size / RAW);
      for (const next of [...new Set([0, Math.floor(total / 2), Math.max(0, total - 1), total])]) {
        const idxs = [...new Set([-1, 0, next - 1, next, next + 1, next + 2, total - 1, total])].filter((i) => i >= -1);
        const shapes: Array<[string, number[], number, boolean]> = [
          ['nothing waits', [], 0, false],
          ['two wait', [next + 1, next + 3], 0, false],
          ['a part almost full', [], 399, false],
          ['broken', [], 0, true],
        ];
        for (const [sname, waiting, buffered, broken] of shapes) {
          for (const idx of [...idxs, 1.5, NaN]) {
            const good = Number.isInteger(idx) && idx >= 0 ? expect(size, idx) : RAW;
            for (const len of [...new Set([good, good - 1, good + 1, 0])].filter((l) => l >= 0)) {
              const w = { live: { size, totalChunks: total, nextIdx: next, waiting, buffered, broken } };
              await run(`chunk: size ${size}, next ${next}, ${sname}, idx ${idx}, length ${len}`, 'chunk', [idx, len], w, () => {
                live.clear();
                live.set('t1', {
                  meta: { tid: 't1', fileName: 'a', fileMime: '', size, totalChunks: total, partCount: 0, updatedAt: 1 },
                  waiting: new Map(waiting.map((i) => [i, new Uint8Array(Math.max(0, expect(size, i)))])),
                  buffer: Array.from({ length: buffered }, () => new Uint8Array(1)),
                  nextIdx: next, broken, tail: Promise.resolve(),
                });
                return append('t1', idx, new Uint8Array(len));
              }, () => {
                const l = live.get('t1');
                return { nextIdx: l.nextIdx, broken: l.broken, waiting: [...l.waiting.keys()].sort((a: number, b: number) => a - b), buffered: l.buffer.length };
              });
            }
          }
        }
      }
    }
    {
      const size = 3 * PART;
      const total = 1200;
      for (const [wname, n] of [['511 wait', 511], ['512 wait', 512]] as Array<[string, number]>) {
        const waiting = Array.from({ length: n }, (_, i) => 700 + i);
        for (const idx of [10, 11, 600]) {
          const w = { live: { size, totalChunks: total, nextIdx: 10, waiting, buffered: 0, broken: false } };
          await run(`chunk: full window, ${wname}, idx ${idx}`, 'chunk', [idx, RAW], w, () => {
            live.clear();
            live.set('t1', { meta: { tid: 't1', size, totalChunks: total, partCount: 0 }, waiting: new Map(waiting.map((i) => [i, new Uint8Array(RAW)])), buffer: [], nextIdx: 10, broken: false, tail: Promise.resolve() });
            return append('t1', idx, new Uint8Array(RAW));
          }, () => {
            const l = live.get('t1');
            return { nextIdx: l.nextIdx, broken: l.broken, waiting: [...l.waiting.keys()].sort((a: number, b: number) => a - b), buffered: l.buffer.length };
          });
        }
      }
    }
    await run('chunk: no running transfer', 'chunk', [0, RAW], { live: null }, () => { live.clear(); return append('t1', 0, new Uint8Array(RAW)); });

    // ── stored bytes ──
    for (const size of [0, 1, PART, PART + 1, 3 * PART + 5, 1e9]) {
      for (const partCount of [0, 1, 2, 3, 1000]) {
        for (const expected of [size, size + 1]) {
          await run(`stored: size ${size}, ${partCount} parts, expected ${expected}`, 'stored', ['t1', expected], { prev: { tid: 't1', size, totalChunks: Math.ceil(size / RAW), partCount } }, () => storedBytes('t1', expected));
        }
      }
    }
    await run('stored: nothing stored', 'stored', ['t1', 5], { prev: null }, () => storedBytes('t1', 5));
    await run('stored: the store does not open', 'stored', ['t1', 5], { dbFails: true }, () => storedBytes('t1', 5));

    // ── evict ──
    const evictWorlds: Array<[string, Record<string, any>]> = [
      ['three transfers', { metas: [
        { tid: 'warm', size: 3 * PART + 5, totalChunks: 1201, partCount: 3, updatedAt: 300 },
        { tid: 'cold', size: 2 * PART, totalChunks: 800, partCount: 2, updatedAt: 100 },
        { tid: 'mid', size: PART + 9, totalChunks: 401, partCount: 1, updatedAt: 200 },
      ] }],
      ['equal ages keep their order', { metas: [
        { tid: 'b', size: PART, totalChunks: 400, partCount: 1, updatedAt: 7 },
        { tid: 'a', size: PART, totalChunks: 400, partCount: 1, updatedAt: 7 },
        { tid: 'c', size: PART, totalChunks: 400, partCount: 1 },
      ] }],
      ['empty and running ones spared', { metas: [
        { tid: 'empty', size: PART, totalChunks: 400, partCount: 0, updatedAt: 1 },
        { tid: 'run', size: PART, totalChunks: 400, partCount: 1, updatedAt: 2 },
        { tid: 'old', size: 2 * PART + 1, totalChunks: 801, partCount: 3, updatedAt: 3 },
      ], live: ['run'] }],
      ['a part that will not go', { metas: [
        { tid: 'stuck', size: 3 * PART, totalChunks: 1200, partCount: 3, updatedAt: 1 },
        { tid: 'next', size: 2 * PART, totalChunks: 800, partCount: 2, updatedAt: 2 },
      ], failing: [J(['stuck', 1])] }],
      ['parts past the size', { metas: [
        { tid: 'odd', size: PART + 1, totalChunks: 401, partCount: 4, updatedAt: 1 },
      ] }],
      ['nothing stored', { metas: [] }],
    ];
    for (const [ename, w] of evictWorlds) {
      for (const toFree of [-1, 0, 1, PART, PART + 1, 2 * PART + 3, 1e12]) {
        await run(`evict: ${ename}, ${toFree} to free`, 'evict', [toFree], w, () => {
          live.clear();
          for (const t of (w.live ?? []) as string[]) live.set(t, {});
          return evict(toFree);
        });
      }
    }
    await run('evict: the store does not open', 'evict', [5], { dbFails: true }, () => { live.clear(); return evict(5); });

    // ── sweep ──
    const DAY = 24 * 60 * 60 * 1000;
    const now = FIXED_NOW;
    const sweepMetas = [
      { tid: 'fresh', updatedAt: now - DAY },
      { tid: 'exact', updatedAt: now - 7 * DAY },
      { tid: 'just', updatedAt: now - 7 * DAY - 1 },
      { tid: 'old', updatedAt: now - 30 * DAY },
      { tid: 'none' },
      { tid: 'null', updatedAt: null },
      { tid: 'future', updatedAt: now + DAY },
    ];
    for (const [kname, keep] of [['none kept', undefined], ['old kept', ['old', 'none']]] as Array<[string, string[] | undefined]>) {
      for (const [lname, running] of [['none running', []], ['just running', ['just']]] as Array<[string, string[]]>) {
        await run(`sweep: ${kname}, ${lname}`, 'sweep', [now, keep], { metas: sweepMetas, live: running }, () => {
          live.clear();
          for (const t of running) live.set(t, {});
          return sweep(now, keep ? new Set(keep) : undefined);
        });
      }
    }
    await run('sweep: the store does not open', 'sweep', [now, null], { dbFails: true }, () => { live.clear(); return sweep(now); });
    live.clear();
    return { description: 'What the incoming file store decides about a transfer (4933f, card 0 0.134.8): file-chunk-store.ts.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ fn: string; ret: string | null; calls: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`file-chunk-store: no step where ${what}`); };
  for (const r of ['invalid', 'too_large', 'no_storage']) any(`an announcement was refused as ${r}`, steps.some((s) => s.ret === `refused ${r}`));
  any('a stored transfer was dropped', steps.some((s) => s.fn === 'begin' && s.calls.includes('"delete"')));
  any('a transfer resumed past chunk 0', steps.some((s) => s.fn === 'begin' && s.ret === '800'));
  any('a chunk was taken', steps.some((s) => s.fn === 'chunk' && s.calls.includes('"flush"')));
  any('a chunk broke the transfer', steps.some((s) => s.fn === 'chunk' && s.ret === 'false'));
  any('a part was freed', steps.some((s) => s.fn === 'evict' && s.calls.includes('"deletePart"')));
  any('a transfer was swept', steps.some((s) => s.fn === 'sweep' && s.calls.includes('"delete"')));
  if (steps.length < 1000) problems.push(`file-chunk-store: only ${steps.length} steps`);
  return problems;
}
