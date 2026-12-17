/**
 * Nest seal vectors (N2 follow-up 4459h; card 10 „Nest — content sealed at
 * rest", 4307j/4307p, 4237/4238r): written by the web app's own
 * `nest-sync-seal.ts`, `nest-rest-secret.ts` and `folder-sync-runner.ts`.
 *
 * Recorded: a sync change sealed as the Nest keeps it (the carrier's clear
 * part, the sealed text as whether it opens) and changes the Nest answered,
 * opened (a row from before, one of another Nest, one moved to another row,
 * a removal, the carrier's try counts merged); a Nest's rest secret found by
 * devices against a stand-in Nest (made on a fresh Nest, read from the wrap
 * of the current or the previous account secret, carried over from the cache,
 * a cache of another Nest refused, waiting, a create race, a Nest that does
 * not answer, wraps of the wrong form) with the wraps it keeps, the requests
 * asked and the cache after; the retry waits after unfinished folder rounds
 * and a folder added under a stand-in desktop shell. Secrets as role names
 * (fresh ones per run). Since 4459h the files are adapters over the core
 * (card 10 part `nestSeal`), so writing this file runs the core — the
 * committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_nest_seal.rs`).
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { doorPieceKey, sealedDoor } from './nest-sealed-door';
import { type Scenario, type Step, MIN, T0, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = k === 'now' ? v : j(v);
  return out;
};

const R_FIXED = 'ab'.repeat(32);
const R_OTHER = 'cd'.repeat(32);
const S = (n: number) => String(n).repeat(64).slice(0, 64);

const SEAL: Scenario = {
  name: 'a sync change sealed for the Nest',
  steps: [
    step('seal', { c: { pot: 'calendar', id: 'e1', op: 'upsert', updatedAt: '2026-11-20T10:00:00.000Z', origin: 'Laptop', item: { title: 'Arzt', at: 5 } } }),
    step('seal', { c: { pot: 'calendar', id: 'e2', op: 'upsert', updatedAt: '2026-11-20T10:00:00.000Z', item: { title: 'x' } } }),
    step('seal', { c: { pot: 'calendar', id: 'e1', op: 'remove', updatedAt: '2026-11-20T11:00:00.000Z', deletedAt: 1792584000000, origin: 'Laptop' } }),
    step('seal', { c: { pot: 'delivery_order', id: 'o1', op: 'upsert', updatedAt: '2026-11-20T10:00:00.000Z', item: { target: 'AC-T', carry: { sealed: 'x' }, triesUntil: 99, attemptsBy: { a: 1 }, receipt: 'r', extra: true } } }),
    step('seal', { c: { pot: 'delivery_order', id: 'o2', op: 'upsert', updatedAt: '2026-11-20T10:00:00.000Z', item: { receipt: 'r' } } }),
    step('seal', { c: { pot: 'delivery_order', id: 'o3', op: 'upsert', updatedAt: '2026-11-20T10:00:00.000Z', item: null } }),
    step('seal', { c: { pot: 'delivery_order', id: 'o1', op: 'remove', updatedAt: '2026-11-20T12:00:00.000Z', deletedAt: 7 } }),
    step('seal', { c: { pot: 'delivery_order', id: 'o4', op: 'upsert', updatedAt: '2026-11-20T10:00:00.000Z', item: 'text' } }),
    ...[{ v: 2, s: 'x' }, { v: 2, s: 5 }, { v: 1, s: 'x' }, null, 'x', { s: 'x' }, { v: 2, s: '' }].map((item) => step('isSealed', { item })),
  ],
};

const OPEN: Scenario = {
  name: 'changes the Nest answered, opened',
  steps: [
    step('open', { kind: 'roundTrip', c: { pot: 'calendar', id: 'e1', op: 'upsert', updatedAt: 'u', origin: 'Laptop', item: { title: 'Arzt' } } }),
    step('open', { kind: 'roundTrip', c: { pot: 'calendar', id: 'e1', op: 'remove', updatedAt: 'u', deletedAt: 9 } }),
    step('open', { kind: 'roundTrip', c: { pot: 'calendar', id: 'e1', op: 'remove', updatedAt: 'u' } }),
    step('open', { kind: 'otherKeys', c: { pot: 'calendar', id: 'e1', op: 'upsert', updatedAt: 'u', item: 1 } }),
    step('open', { kind: 'moved', c: { pot: 'calendar', id: 'e1', op: 'upsert', updatedAt: 'u', item: 1 } }),
    step('open', { kind: 'innerPot', inner: { pot: 5, id: 'e1' } }),
    step('open', { kind: 'innerPot', inner: { pot: 'calendar', id: 'e9' } }),
    step('open', { kind: 'plain', c: { pot: 'calendar', id: 'e1', op: 'upsert', updatedAt: 'u', item: { title: 'alt' } } }),
    step('open', { kind: 'plain', c: { pot: 'ab'.repeat(32), id: 'e1', op: 'upsert', updatedAt: 'u', item: { title: 'alt' } } }),
    step('open', { kind: 'plain', c: { pot: 5, id: 'e1', op: 'upsert', updatedAt: 'u' } }),
    step('open', { kind: 'plain', c: null }),
    step('open', { kind: 'carrier', item: { target: 'AC-T', attemptsBy: { a: 1, b: 5 } }, carrier: { attemptsBy: { a: 3, c: 2, d: 'x', e: null } } }),
    step('open', { kind: 'carrier', item: { target: 'AC-T' }, carrier: { attemptsBy: { a: 2 } } }),
    step('open', { kind: 'carrier', item: { target: 'AC-T', attemptsBy: { a: 1 } }, carrier: {} }),
    step('open', { kind: 'carrier', item: { target: 'AC-T', attemptsBy: { a: 'x' } }, carrier: { attemptsBy: [] } }),
    step('open', { kind: 'carrier', item: { target: 'AC-T' } }),
    step('open', { kind: 'carrier', item: null, carrier: { attemptsBy: { a: 2 } } }),
    step('open', { kind: 'carrier', item: { target: 'AC-T', attemptsBy: { a: -4, b: 0 } }, carrier: { attemptsBy: { a: -9 } } }),
    // 5128b: op and stamp sealed with the entry — the clear ones changed by the host.
    step('open', { kind: 'tamper', c: { pot: 'calendar', id: 'e1', op: 'upsert', updatedAt: 'u', item: 1 }, set: { op: 'remove', deletedAt: 5 } }),
    step('open', { kind: 'tamper', c: { pot: 'calendar', id: 'e1', op: 'upsert', updatedAt: 'u', item: 1 }, set: { updatedAt: 'v' } }),
    step('open', { kind: 'tamper', c: { pot: 'calendar', id: 'e1', op: 'remove', updatedAt: 'u', deletedAt: 9 }, set: { deletedAt: 8 } }),
    step('open', { kind: 'tamper', c: { pot: 'calendar', id: 'e1', op: 'remove', updatedAt: 'u', deletedAt: 9 }, set: { deletedAt: 10 } }),
    step('open', { kind: 'tamper', c: { pot: 'calendar', id: 'e1', op: 'remove', updatedAt: 'u', deletedAt: 9 }, set: { op: 'upsert' } }),
    step('open', { kind: 'tamper', c: { pot: 'delivery_order', id: 'o1', op: 'upsert', updatedAt: 'u', item: { target: 'AC-T' } }, set: { updatedAt: 'later' } }),
    step('open', { kind: 'tamper', c: { pot: 'delivery_order', id: 'o1', op: 'upsert', updatedAt: 'u', item: { target: 'AC-T' } }, set: { op: 'remove', deletedAt: 5 } }),
    // The old form (sealed before 5128b, op and stamp not inside).
    step('open', { kind: 'old', inner: { pot: 'calendar', id: 'e1', item: 1 }, rowOp: 'upsert' }),
    step('open', { kind: 'old', inner: { pot: 'calendar', id: 'e1', item: 1 }, rowOp: 'upsert', oldOk: true }),
    step('open', { kind: 'old', inner: { pot: 'calendar', id: 'e1' }, rowOp: 'remove', oldOk: true }),
    step('open', { kind: 'old', inner: { pot: 'delivery_order', id: 'o1', item: { target: 'AC-T' } }, rowOp: 'remove' }),
  ],
};

// `dev` names a device (its cache), `secret`/`prev` account secrets by number.
const REST: Scenario = {
  name: "a Nest's rest secret",
  steps: [
    step('rest', { nest: 'n1', dev: 'A', secret: 1 }),
    step('rest', { nest: 'n1', dev: 'A', secret: 1, memo: true }),
    step('rest', { nest: 'n1', dev: 'B', secret: 1 }),
    step('rest', { nest: 'n1', dev: 'B', secret: 2, prev: 1 }),
    step('rest', { nest: 'n1', dev: 'C', secret: 2 }),
    step('rest', { nest: 'n1', dev: 'D', secret: 3 }),
    step('rest', { nest: 'n1', dev: 'A', secret: 3 }),
    step('rest', { nest: 'n1', dev: 'E', secret: 4, cache: 'other', objects: true }),
    step('rest', { nest: 'n1', dev: 'A', secret: 4, objects: true }),
    step('rest', { nest: 'n1', dev: 'G', secret: 5, cache: 'nothex' }),
    step('rest', { nest: 'n1', dev: 'A', secret: 4, memo: true, now: T0 + 30 * MIN }),
    step('rest', { nest: 'n1', dev: 'A', secret: 4, memo: true, now: T0 + 35 * MIN }),
    step('rest', { nest: 'n1', dev: 'B', secret: 4, twice: true }),
  ],
};

const REST_FAULTS: Scenario = {
  name: "a Nest's rest secret when things go wrong",
  steps: [
    step('rest', { nest: 'race', dev: 'A', secret: 1, race: true }),
    step('rest', { nest: 'down', dev: 'A', secret: 1, wrapsStatus: 500 }),
    step('rest', { nest: 'notList', dev: 'A', secret: 1, wrapsBody: { wraps: 'x' } }),
    step('rest', { nest: 'sealedWrong', dev: 'A', secret: 1, wrongSeal: true }),
    step('rest', { nest: 'badForm', dev: 'A', secret: 1, wrapsBody: { wraps: [{ kid: 5, wrapped: 'x' }, null, { kid: 'k' }] } }),
    step('rest', { nest: 'refuse', dev: 'A', secret: 1, postStatus: 500 }),
    step('rest', { nest: 'rewrapRefused', dev: 'A', secret: 2, prev: 1, plant: 1, postStatus: 500 }),
    step('rest', { nest: 'rewrapRefused', dev: 'A', secret: 2, prev: 1 }),
    step('rest', { url: 'not a url', dev: 'A', secret: 1 }),
    step('rest', { nest: 'objectsDown', dev: 'H', secret: 6, plant: 1, cache: 'fixed', objectsStatus: 500 }),
  ],
};

const FOLDER: Scenario = {
  name: 'folder rounds and an added folder',
  steps: [
    ...[false, false, false, false, false, false, true, false, true, true].map((ok) => step('round', { id: 'f1', ok })),
    step('round', { id: 'f2', ok: false }),
    step('round', { id: 'f1', ok: false }),
    step('add', { pick: null }),
    step('add', { pick: { root: '/home/a/Bilder', name: 'Bilder' } }),
    step('add', { pick: { root: '/home/a/Bilder', name: 'Bilder' } }),
    step('add', { pick: { root: '/home/a/Bilder/2026', name: '2026' } }),
    step('add', { pick: { root: '/home/a', name: 'a' } }),
    step('add', { pick: { root: '/home/a/Bilderbuch', name: 'Bilderbuch' } }),
    step('add', { pick: { root: 'C:\\Users\\a\\Docs', name: 'Docs' } }),
    step('add', { pick: { root: 'C:\\Users\\a\\Docs\\x', name: 'x' } }),
    step('add', { throws: 'path_not_a_directory: /x' }),
    step('add', { throws: 'Pick-Panicked' }),
    step('add', { throws: 'a_very_long_error_code_that_goes_on_and_on_and_on_beyond_forty' }),
    step('add', { throwsText: 'pick_cancelled_by_shell' }),
    step('add', { throwsText: '' }),
  ],
};

export const SCENARIOS = [SEAL, OPEN, REST, REST_FAULTS, FOLDER];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

interface Nest {
  url: string;
  wraps: { kid: unknown; wrapped: unknown }[];
  objects: { addr: string; meta: string }[];
  asked: string[];
  close: () => void;
  set: (o: Record<string, unknown>) => void;
}

async function rigOps() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const crypto2 = await import('../../../src/app/lib/nest/nest-rest-crypto');
  const { sealPiece, openPiece } = await import('../../../src/app/lib/nest/nest-byte-crypto');
  const SS = await import('../../../src/app/lib/nest/nest-sync-seal');
  const RS = await import('../../../src/app/lib/nest/nest-rest-secret');
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  const keysFixed = await crypto2.nestRestKeys(R_FIXED);
  const keysOther = await crypto2.nestRestKeys(R_OTHER);
  const tag = async (k: Awaited<ReturnType<typeof crypto2.nestRestKeys>>) => crypto2.nestRestSyncPot(k, 'name-probe');

  // Account secrets and rest secrets as role names.
  const secrets = new Map<number, string>();
  const secretOf = (n: number) => {
    if (!secrets.has(n)) secrets.set(n, S(n));
    return secrets.get(n)!;
  };
  const rNames = new Map<string, string>([[R_FIXED, 'R-fixed'], [R_OTHER, 'R-other']]);
  const tagNames = new Map<string, string>([[await tag(keysFixed), 'R-fixed'], [await tag(keysOther), 'R-other']]);
  const nameR = async (r: string) => {
    if (!rNames.has(r)) {
      const n = `R${rNames.size - 1}`;
      rNames.set(r, n);
      tagNames.set(await tag(await crypto2.nestRestKeys(r)), n);
    }
    return rNames.get(r)!;
  };
  const kidNames = new Map<string, string>();
  for (let n = 1; n <= 9; n++) kidNames.set(await crypto2.nestRestWrapKid(secretOf(n)), `S${n}`);

  const mat = { key: new Uint8Array(32).map((_, i) => i + 1), authToken: 'token' };
  doorPieceKey(mat.key);
  const wrongMat = { key: new Uint8Array(32).map((_, i) => 200 - i), authToken: 'token' };

  // A stand-in Nest: its wraps, its listed objects, and how it answers.
  const nests = new Map<string, Nest>();
  const nestOf = async (name: string): Promise<Nest> => {
    const had = nests.get(name);
    if (had) return had;
    let o: Record<string, unknown> = {};
    const n: Nest = { url: '', wraps: [], objects: [], asked: [], close: () => {}, set: (x) => { o = x; } };
    const body = (req: IncomingMessage) => new Promise<Buffer>((res) => { const parts: Buffer[] = []; req.on('data', (d) => parts.push(d)); req.on('end', () => res(Buffer.concat(parts))); });
    const sealed = async (res: ServerResponse, v: unknown) => {
      const wire = await sealPiece(o.wrongSeal ? wrongMat.key : mat.key, enc.encode(JSON.stringify(v)));
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(Buffer.from(wire));
    };
    const server = createServer(async (req, res) => {
      const path = (req.url ?? '').split('?')[0];
      n.asked.push(`${req.method} ${path}`);
      if (path === '/nest/rest-wraps') {
        if (o.wrapsStatus) { res.writeHead(o.wrapsStatus as number); res.end(); return; }
        return sealed(res, o.wrapsBody ?? { wraps: n.wraps });
      }
      if (path === '/nest/objects') {
        if (o.objectsStatus) { res.writeHead(o.objectsStatus as number); res.end(); return; }
        return sealed(res, { objects: n.objects });
      }
      if (path === '/nest/rest-wrap' && req.method === 'POST') {
        const plain = await openPiece(mat.key, new Uint8Array(await body(req)));
        const w = plain ? JSON.parse(dec.decode(plain)) as { kid: string; wrapped: string; create: boolean } : null;
        if (o.race && w?.create) {
          // Another device was first: its wrap lies there now.
          n.wraps.push(await crypto2.nestRestWrap(secretOf(1), R_OTHER));
          o = { ...o, race: false };
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'exists' }));
          return;
        }
        if (o.postStatus) { res.writeHead(o.postStatus as number); res.end(); return; }
        if (!w) { res.writeHead(400); res.end(); return; }
        if (w.create && n.wraps.length) { res.writeHead(409, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'exists' })); return; }
        n.wraps.push({ kid: w.kid, wrapped: w.wrapped });
        res.writeHead(200);
        res.end('{}');
        return;
      }
      res.writeHead(404);
      res.end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as { port: number }).port;
    n.url = `http://127.0.0.1:${port}`;
    n.close = () => { server.closeAllConnections?.(); server.close(); };
    nests.set(name, n);
    return n;
  };

  const CACHE = 'aregoland_nest_rest_secrets';
  const devices = new Map<string, string | null>();
  const cacheNamed = async () => {
    const v = JSON.parse(localStorage.getItem(CACHE) ?? 'null') as Record<string, string> | null;
    if (!v) return null;
    const out: Record<string, string> = {};
    for (const [origin, r] of Object.entries(v)) {
      const nest = [...nests.entries()].find(([, n]) => n.url === origin)?.[0] ?? origin;
      out[nest] = /^[0-9a-f]{64}$/.test(r) ? await nameR(r) : r;
    }
    return out;
  };

  // The folder runner under a stand-in desktop shell.
  const w = globalThis as unknown as Record<string, unknown>;
  let pick: () => unknown = () => null;
  w.__TAURI_INTERNALS__ = {
    invoke: async (cmd: string) => {
      if (cmd === 'folder_roots') return [];
      if (cmd === 'folder_pick') return pick();
      throw new Error(`no_command_${cmd}`);
    },
    transformCallback: () => 0,
  };
  const FR = await import('../../../src/app/lib/nest/folder-sync-runner');
  const { loadFolders } = await import('../../../src/app/lib/nest/folder-sync');
  const realSetTimeout = globalThis.setTimeout;
  const realSetInterval = globalThis.setInterval;
  // Retries and the live measure would keep the writer running: long timers are not laid.
  (globalThis as { setTimeout: unknown }).setTimeout = ((fn: () => void, ms?: number, ...a: unknown[]) => ((ms ?? 0) >= 4_000 ? (0 as never) : realSetTimeout(fn, ms, ...a))) as never;
  (globalThis as { setInterval: unknown }).setInterval = ((fn: () => void, ms?: number) => ((ms ?? 0) >= 4_000 ? (0 as never) : realSetInterval(fn, ms))) as never;

  const changeOf = (a: Record<string, unknown>) => val(a.c) as Parameters<typeof SS.sealSyncChange>[1];
  const sealedShown = async (sealedC: Awaited<ReturnType<typeof SS.sealSyncChange>>, keys: typeof keysFixed, plain?: { pot: string; id: string }) => {
    const item = sealedC.item as { v: number; s: string; carrier?: unknown };
    const opened = plain ? await crypto2.nestRestSyncOpen(keys, sealedC.pot, sealedC.id, item.s) : undefined;
    return { ...sealedC, item: { ...item, s: opened === undefined ? '<sealed>' : opened } };
  };

  const run = async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    switch (st.op) {
      case 'seal': {
        const c = changeOf(a);
        const out = await SS.sealSyncChange(keysFixed, c);
        return { ret: text(await sealedShown(out, keysFixed, c)) };
      }
      case 'isSealed': return { ret: text(SS.isSealedSyncItem(val(a.item))) };
      case 'open': {
        const kind = val(a.kind) as string;
        let c: Parameters<typeof SS.openSyncChange>[1];
        let keys = keysFixed;
        if (kind === 'plain') c = changeOf(a);
        else if (kind === 'innerPot') {
          const inner = val(a.inner) as { pot: unknown; id: unknown };
          const potF = await crypto2.nestRestSyncPot(keysFixed, 'calendar');
          const idF = await crypto2.nestRestSyncId(keysFixed, 'calendar', 'e1');
          c = { pot: potF, id: idF, op: 'upsert', updatedAt: 'u', item: { v: 2, s: await crypto2.nestRestSyncSeal(keysFixed, potF, idF, inner) } };
        } else if (kind === 'carrier') {
          const base = { pot: 'delivery_order', id: 'o1', op: 'upsert' as const, updatedAt: 'u', item: val(a.item) };
          const sealed = await SS.sealSyncChange(keysFixed, base);
          const carrier = val(a.carrier) as Record<string, unknown> | undefined;
          const it = { ...(sealed.item as Record<string, unknown>) };
          if (carrier === undefined) delete it.carrier; else it.carrier = carrier;
          c = { ...sealed, item: it };
        } else if (kind === 'tamper') {
          const sealed = await SS.sealSyncChange(keysFixed, changeOf(a));
          c = { ...sealed, ...(val(a.set) as Record<string, unknown>) } as typeof sealed;
        } else if (kind === 'old') {
          const inner = val(a.inner) as { pot: string; id: string };
          const potF = inner.pot === SS.CARRIER_POT ? inner.pot : await crypto2.nestRestSyncPot(keysFixed, inner.pot);
          const idF = await crypto2.nestRestSyncId(keysFixed, inner.pot, inner.id);
          const op = val(a.rowOp) as 'upsert' | 'remove';
          c = { pot: potF, id: idF, op, updatedAt: 'u', ...(op === 'remove' ? { deletedAt: 5 } : {}), item: { v: 2, s: await crypto2.nestRestSyncSeal(keysFixed, potF, idF, inner) } };
        } else {
          const plain = changeOf(a);
          const sealed = await SS.sealSyncChange(keysFixed, plain);
          c = sealed;
          if (kind === 'otherKeys') keys = keysOther;
          if (kind === 'moved') c = { ...sealed, id: await crypto2.nestRestSyncId(keysFixed, 'calendar', 'e2') };
        }
        return { ret: text(await SS.openSyncChange(keys, c, { oldOk: a.oldOk !== undefined && val(a.oldOk) === true })) };
      }
      case 'rest': {
        const n = a.nest !== undefined ? await nestOf(val(a.nest) as string) : null;
        if (n) {
          n.asked.length = 0;
          n.set({ wrapsStatus: val(a.wrapsStatus), wrapsBody: val(a.wrapsBody), postStatus: val(a.postStatus), race: val(a.race), wrongSeal: val(a.wrongSeal), objectsStatus: val(a.objectsStatus) });
          if (a.plant !== undefined && !n.wraps.length) n.wraps.push(await crypto2.nestRestWrap(secretOf(val(a.plant) as number), R_FIXED));
          if (a.objects !== undefined && !n.objects.length) {
            // Sealed under the R this Nest's first device made (device A's cache).
            const r = (JSON.parse(devices.get('A') ?? '{}') as Record<string, string>)[n.url];
            n.objects.push({ addr: 'a1', meta: await crypto2.nestRestSealMeta(await crypto2.nestRestKeys(r), { name: 'x' }) });
          }
        }
        const dev = val(a.dev) as string;
        if (a.memo === undefined) RS.resetNestRestSecretMemo();
        const planted = val(a.cache) as string | undefined;
        const stored = planted === 'other' ? JSON.stringify({ [n!.url]: R_OTHER }) : planted === 'fixed' ? JSON.stringify({ [n!.url]: R_FIXED }) : planted === 'nothex' ? JSON.stringify({ [n!.url]: 'nothex' }) : devices.get(dev) ?? null;
        if (stored === null) localStorage.removeItem(CACHE); else localStorage.setItem(CACHE, stored);
        const url = n ? n.url : (val(a.url) as string);
        const prev = a.prev !== undefined ? secretOf(val(a.prev) as number) : null;
        const call = () => RS.nestRestKeysFor(url, mat, secretOf(val(a.secret) as number), prev);
        const got = a.twice !== undefined ? await Promise.all([call(), call()]) : [await call()];
        devices.set(dev, localStorage.getItem(CACHE));
        const keyName = async (k: typeof keysFixed | null) => (k ? tagNames.get(await tag(k)) ?? 'unknown' : null);
        const cache = await cacheNamed(); // names a new R before its keys are named
        return {
          ret: text({
            keys: await Promise.all(got.map(keyName)),
            same: got.length === 2 ? got[0] === got[1] : undefined,
            wraps: n ? n.wraps.map((x) => (typeof x.kid === 'string' ? kidNames.get(x.kid) ?? 'other' : x.kid)) : null,
            asked: n ? [...n.asked] : null,
            cache,
          }),
        };
      }
      case 'round': {
        const waits: unknown[] = [];
        const r = FR.afterRound(val(a.id) as string, val(a.ok) as boolean, (ms) => { waits.push(ms); return 0 as never; });
        return { ret: text({ wait: r, laid: waits }) };
      }
      case 'add': {
        const p = val(a.pick);
        const t = val(a.throws) as string | undefined;
        const tt = val(a.throwsText) as string | undefined;
        pick = () => {
          if (t !== undefined) throw new Error(t);
          if (tt !== undefined) throw tt;
          return p;
        };
        const r = await FR.addFolder('http://nest.example:8765');
        await new Promise((res) => realSetTimeout(res, 0));
        const masked = (f: { id?: string }) => ({ ...f, id: f.id ? 'id' : f.id });
        const shown = r.kind === 'added' ? { ...r, folder: masked(r.folder) } : r;
        return { ret: text({ result: shown, folders: loadFolders().map(masked) }) };
      }
      default: throw new Error(`nest-seal vectors: no op ${st.op}`);
    }
  };
  const close = () => {
    for (const n of nests.values()) n.close();
    globalThis.setTimeout = realSetTimeout;
    globalThis.setInterval = realSetInterval;
    delete w.__TAURI_INTERNALS__;
  };
  return { run, close };
}

export async function build() {
  return withRig('nest-seal-4459h', [], async (rig) => {
    const { run, close } = await rigOps();
    let played;
    // 5130: every Nest request goes sealed — the stand-in Nests sit behind the Nest's door.
    const realFetch = globalThis.fetch;
    globalThis.fetch = sealedDoor('token', realFetch);
    try { played = await play(rig, SCENARIOS, () => false, run); } finally { close(); globalThis.fetch = realFetch; }
    return {
      note: "Card 10 Nest seal (4459h): sync changes sealed for the Nest and opened from its answer, a Nest's rest secret found against a stand-in Nest (its wraps, the requests asked, the cache after), the retry waits after unfinished folder rounds and a folder added under a stand-in desktop shell; secrets as role names (fresh per run).",
      sources: ['src/app/lib/nest/nest-sync-seal.ts', 'src/app/lib/nest/nest-rest-secret.ts', 'src/app/lib/nest/folder-sync-runner.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'nest-seal', [
    ['no rest secret was made', (s) => s.op === 'rest' && typeof s.ret === 'string' && s.ret.includes('POST /nest/rest-wrap')],
    ['no change opened', (s) => s.op === 'open' && typeof s.ret === 'string' && s.ret.includes('"op":"upsert"')],
    ['no folder was added', (s) => s.op === 'add' && typeof s.ret === 'string' && s.ret.includes('"kind":"added"')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
