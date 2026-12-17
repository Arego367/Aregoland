/**
 * Nest reseal round vectors (N2 follow-up 5200o; card 10 10.64 „Resealing",
 * 4307i, 4307s): written by the web app's own `nest-byte-transport.ts`
 * (`kickReseal`, `resealRound`, `resealOne`).
 *
 * Recorded: reseal rounds against the REAL byte server on a temp folder laid
 * in the old form (plain object rows, plain bytes under the plain hash,
 * plain folder lists) — another device holding the lease, mobile data, a
 * content whose held proof does not come back (it stays plain), the next
 * round finishing and the empty plain folders going, a content kept on its
 * own and as a folder file (its own row wins: area, name, type, kept), a
 * round bounded at 40 contents, a folder file's name from its path — each
 * with the round's answer, what is left plain after it and the requests;
 * and when a round is started again (the two-minute gap, one at a time, the
 * next round when it moved something and more is left).
 *
 * Since 5200o the file is an adapter over the core (card 10 part
 * `nestTransport`), so writing this file runs the core — the committed file
 * is the web app's behaviour from before the switch
 * (`core/tests/vectors_nest_reseal_round.rs`).
 */
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { listenOnFreePort } from './byte-server-port';
import { notingThrows, scratchDir, scratchFree } from './scratch-dir';
import { installEnv, pattern } from './env';

const SECRET = 'secret-nest-reseal-5200o';
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

export async function build() {
  const savedDate = Date;
  const env = installEnv('nest-reseal-round-vectors-5200o');
  const realFetch = globalThis.fetch;
  const realSetTimeout = globalThis.setTimeout;
  const dirs: string[] = [];
  const handles: Array<{ close: () => void }> = [];
  // 6006: what the rounds met (server lines, refused requests, each round's answer) — only for the error below.
  const trace: string[] = [];
  const note = (line: string) => { trace.push(line); if (trace.length > 400) trace.shift(); };
  try {
    // A clock that moves one millisecond per reading: two signed requests never
    // share a stamp (the Nest refuses a replay), and every run reads the same times.
    const RealDate = Date;
    let tick = 0;
    const base = RealDate.now();
    class StepDate extends RealDate {
      constructor(...args: unknown[]) { if (args.length === 0) super(base + tick++); else super(...(args as [number])); }
      static now(): number { return base + tick++; }
    }
    (globalThis as { Date: DateConstructor }).Date = StepDate as unknown as DateConstructor;
    localStorage.setItem('aregoland_eudi_hash', 'e'.repeat(64));
    localStorage.setItem('aregoland_account_secret', SECRET);
    (await import('node:module')).register(new URL('./sqlite-hook.mjs', import.meta.url));
    const { createFsStorage } = await import('../../../daemon/nest/fs-storage.js');
    const { openNestStore } = await import('../../../daemon/nest/account-store.js');
    const { createNestStorage } = await import('../../../daemon/nest/nest-storage.js');
    const { createFolderStore } = await import('../../../daemon/nest/folder-store.js');
    const { startByteServer } = await import('../../../daemon/nest/byte-server.js');
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { getNestByteTransport } = await import('../../../src/app/lib/nest/nest-byte-transport');
    const { nestRestAddress } = await import('../../../src/app/lib/nest/nest-rest-crypto');
    const auth = await import('../../../src/app/lib/nest/nest-auth');
    const T = getNestByteTransport();
    const t = T as unknown as { [k: string]: any };

    // 6116bo: the Nest takes only the envelope v2, sealed to its own key —
    // the device takes that key only for a Nest its device list holds as
    // storage device: an identity here, the Nest's own, and the server's
    // `/identity/list` stood in naming both.
    const { createIdentity } = await import('../../../src/app/auth/identity');
    const me = await createIdentity('Ich');
    (await import('../../../src/app/auth/session-token')).setSessionToken('session-5200o');
    const daemonIdentity = await import('../../../daemon/identity.js');
    const idDir = scratchDir('nest-reseal-round-id-');
    dirs.push(idDir);
    const nestKeys = await daemonIdentity.loadOrCreateIdentity(idDir);
    const nestId: string = await (await import('../../../daemon/nest/account-crypto.js')).deriveDeviceIdFromJwk(nestKeys.publicKeyJwk);
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if ((typeof input === 'string' ? input : input instanceof URL ? input.href : input.url) === '/identity/list') {
        return new Response(JSON.stringify({ linked_identities: [
          { device_id: me.deviceId, created_at: '2026-01-01T00:00:00Z', last_seen_at: '2026-11-20T00:00:00Z' },
          { device_id: nestId, is_storage_device: true, created_at: '2026-01-01T00:00:00Z', last_seen_at: '2026-11-20T00:00:00Z' },
        ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return realFetch(input as string, init);
    }) as typeof fetch;

    // A fresh Nest in the old form for each case.
    const nestWith = async (lay: (h: { storage: any; folders: any; store: any; backend: any }) => Promise<void>) => {
      const dir = scratchDir('nest-reseal-round-'); // 6006: off the host's root disk (scratch-dir.ts)
      dirs.push(dir);
      const store = openNestStore(dir);
      const backend = createFsStorage(dir);
      const storage = createNestStorage({ backend, store, limitBytes: null });
      const folders = createFolderStore(store.db);
      await lay({ storage, folders, store, backend });
      // 6006: a kernel-given port, not smokePort's shared start (byte-server-port.ts).
      const { handle, port } = await listenOnFreePort((bytePort) => startByteServer({
        cfg: { bytePort, byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(dir, 'data') },
        // 6006: the server swallows its handler's errors into a 500 — note them here.
        nestStorage: notingThrows(storage, 'storage', note), accountSecret: SECRET, store: notingThrows(store, 'store', note), account: { deviceId: nestId, deviceName: 'Nest' }, identity: nestKeys,
        log: (line: string) => note(`server ${line}`),
      }));
      handle.server.prependListener('request', (req: IncomingMessage, res: ServerResponse) => {
        res.on('finish', () => { if (res.statusCode !== 200) note(`${req.method} ${req.url} → ${res.statusCode}`); });
      });
      handles.push({ close: () => { handle.close(); store.close(); } });
      const url = `http://127.0.0.1:${port}`;
      note(`case on ${url}`);
      T.setEndpoints([{ url, deviceId: nestId }] as never);
      t.ownDeviceId = 'device a/ü';
      t.stopped = false;
      auth.resetNestReachability();
      return { url, store, storage };
    };
    const file = (n: number, size = 3000) => pattern(size, n);
    const counts = (store: any) => store.legacyCounts();

    const rounds = [];
    const roundCase = async (name: string, lay: Parameters<typeof nestWith>[0], opts: { otherLease?: boolean; cellular?: boolean; refuse?: number[]; twice?: boolean } = {}) => {
      const n = await nestWith(lay);
      if (opts.otherLease) n.store.takeLegacyLease('device-b', 60_000);
      Object.defineProperty(navigator, 'connection', { value: { type: opts.cellular ? 'cellular' : 'wifi' }, configurable: true });
      const mat = await t.matFor(n.url);
      const refuse = new Set<string>();
      for (const k of opts.refuse ?? []) refuse.add(await nestRestAddress(mat.rest, sha(file(k))));
      const real = n.storage.restHeldIntact.bind(n.storage);
      n.storage.restHeldIntact = async (a: string) => (refuse.has(a) ? false : real(a));
      const out = [];
      for (let i = 0; i < (opts.twice ? 2 : 1); i++) {
        if (i === 1) n.storage.restHeldIntact = real;
        const r = await T.resealRound(n.url);
        note(`${name} round ${i + 1}: ${JSON.stringify(r)}${auth.nestUnreachable(n.url) ? ' (Nest held unreachable)' : ''}`);
        out.push({ ret: r, left: counts(n.store) });
      }
      // What lies sealed now, as this device reads it back.
      const listed = (await T.listNestObjects()).map((o: { area: string; name: string; mime: string; sizeBytes: number }) => ({ area: o.area, name: o.name, mime: o.mime, size: o.sizeBytes })).sort((a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1));
      rounds.push({ name, rounds: out, listed });
    };
    await roundCase('another device holds the lease', async ({ storage }) => { await storage.accept(sha(file(1)), 'photos', file(1), { name: 'a.jpg', mime: 'image/jpeg' }); }, { otherLease: true });
    await roundCase('mobile data', async ({ storage }) => { await storage.accept(sha(file(1)), 'photos', file(1), { name: 'a.jpg', mime: 'image/jpeg' }); }, { cellular: true });
    await roundCase('one proof refused, then the next round', async ({ storage, folders }) => {
      await storage.accept(sha(file(1)), 'photos', file(1), { name: 'a.jpg', mime: 'image/jpeg' });
      await storage.accept(sha(file(2)), 'documents', file(2), { name: 'b.pdf', mime: 'application/pdf' });
      await storage.accept(sha(file(3)), 'folders', file(3), {});
      folders.change('plain-folder-1', { name: 'Urlaub', device: 'PC', put: [{ path: 'Kreta/Hafen.jpg', hash: sha(file(3)), size: 3000, mtime: 11 }] }, () => true);
    }, { refuse: [2], twice: true });
    await roundCase('kept on its own and as a folder file', async ({ storage, folders }) => {
      await storage.accept(sha(file(4)), 'documents', file(4), { name: 'Vertrag.pdf', mime: 'application/pdf' });
      folders.change('plain-folder-2', { name: 'Docs', device: 'PC', put: [{ path: 'Miete/Vertrag.pdf', hash: sha(file(4)), size: 3000, mtime: 22 }] }, () => true);
    });
    await roundCase('an area of another kind and no name', async ({ storage }) => {
      await storage.accept(sha(file(5)), 'music', file(5), { mime: '' });
    });
    await roundCase('a folder file names itself by its path', async ({ storage, folders }) => {
      await storage.accept(sha(file(6)), 'folders', file(6), {});
      folders.change('plain-folder-3', { name: null, device: null, put: [{ path: 'a/b/Bild 1.png', hash: sha(file(6)), size: 3000, mtime: 1 }] }, () => true);
    });
    await roundCase('a round holds at most 40 contents', async ({ storage }) => {
      for (let k = 100; k < 143; k++) await storage.accept(sha(file(k, 500)), 'documents', file(k, 500), { name: `d${k}.pdf`, mime: 'application/pdf' });
    });

    // 6006: a gate under load once wrote every round with nothing moved — the
    // committed file and check() both say so, but not why. Fail here with
    // what the rounds met, so the next such run names its cause.
    if (!rounds.some((r) => r.rounds.some((x) => (x.ret as { moved: number }).moved > 0))) {
      throw new Error(`nest-reseal-round: no round moved anything — what the rounds met:\n  ${[...trace.slice(-80), scratchFree()].join('\n  ')}`);
    }

    // When a round is started again: kickReseal with the round stood in.
    const kicks = [];
    {
      const waits: number[] = [];
      let started: string[] = [];
      let answer = { moved: 0, failed: 0, left: 0, lease: true };
      let release: (() => void) | null = null;
      t.resealRound = (url: string) => { started.push(url.slice(-5)); return new Promise((res) => { release = () => res(answer); }); };
      (globalThis as { setTimeout: unknown }).setTimeout = ((fn: () => void, ms?: number) => { if ((ms ?? 0) >= 1000) { waits.push(ms!); return 0 as never; } return realSetTimeout(fn, ms); }) as never;
      const url = 'http://192.168.1.80:7443';
      const step = async (name: string, fn: () => Promise<void>) => { started = []; waits.length = 0; await fn(); kicks.push({ name, started: [...started], waits: [...waits] }); };
      const settle = () => new Promise((r) => realSetTimeout(r, 0));
      t.resealing = new Set(); t.resealAt = new Map();
      await step('first kick starts a round; a second while it runs does not', async () => { t.kickReseal(url); t.kickReseal(url); answer = { moved: 2, failed: 0, left: 3, lease: true }; release!(); await settle(); await settle(); });
      await step('within two minutes no new round', async () => { t.kickReseal(url); });
      await step('after two minutes a new one; nothing moved — no next', async () => { t.resealAt.set(url, Date.now() - 120_001); t.kickReseal(url); answer = { moved: 0, failed: 1, left: 3, lease: true }; release!(); await settle(); await settle(); });
      await step('moved but nothing left — no next', async () => { t.resealAt.set(url, Date.now() - 200_000); t.kickReseal(url); answer = { moved: 3, failed: 0, left: 0, lease: true }; release!(); await settle(); await settle(); });
      await step('stopped — no next', async () => { t.resealAt.set(url, Date.now() - 200_000); t.kickReseal(url); t.stopped = true; answer = { moved: 3, failed: 0, left: 2, lease: true }; release!(); await settle(); await settle(); t.stopped = false; });
      await step('a second short of two minutes — still within the gap', async () => { t.resealAt.set(url, Date.now() - 119_000); t.kickReseal(url); });
    }
    return { about: "the Nest reseal round (5200o, card 10 10.64): rounds against the real byte server laid in the old form, and when a round is started again", rounds, kicks };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = savedDate;
    globalThis.setTimeout = realSetTimeout;
    globalThis.fetch = realFetch;
    for (const h of handles) { try { h.close(); } catch { /* closed */ } }
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!doc.rounds.some((r) => r.rounds.some((x) => (x.ret as { moved: number }).moved > 0))) problems.push('nest-reseal-round: no content was moved');
  if (!doc.kicks.some((k) => k.waits.length > 0)) problems.push('nest-reseal-round: no next round was laid');
  return problems;
}
