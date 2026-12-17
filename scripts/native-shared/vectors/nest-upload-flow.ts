/**
 * Nest upload flow vectors (N2 follow-up 5200f; card 10 „Nest — pieces",
 * 2916b/c/d, 2949f, 3835z, 4307h, 4465c): written by the web app's own
 * `nest-piece-client.ts`, beside `cloud-nest-pieces.json` (3835l), which
 * keeps its own upload cases.
 *
 * Recorded: uploads against a stand-in Nest whose answers are scripted — a
 * Nest that keeps nothing sealed or does not say, no rest key, a resume
 * whose upload is of another content, a content already there with a meta
 * this device trusts or not (and when this device's meta goes in again), a
 * folder file's pin, the finish and its verify poll (still checking, done,
 * refused, full, open again, failed, not answering), a finish of another
 * content, a piece that fails, a pause, a request that throws — each with
 * the outcome, the upload ids named and the requests; the held proof v3
 * (6116co: a right proof, not held, no proof, not answering; without a sealed
 * hash or rest keys nothing is asked and nothing proves); and object metas opened (of the wrong form, moved).
 *
 * Since 5200f the file is an adapter over the core (card 10 part
 * `nestUpload`), so writing this file runs the core — the committed file is
 * the web app's behaviour from before the switch
 * (`core/tests/vectors_nest_upload_flow.rs`).
 */
import { FIXED_NOW, installEnv, pattern } from './env';
import { doorKnown, doorPieceKey, heldV3Proof, sealedDoor } from './nest-sealed-door';

const T0 = FIXED_NOW;
type Answer = { status: number; body?: unknown } | 'throw';
interface Upload { name: string; size: number; job?: Record<string, unknown>; health?: Answer; noKeys?: boolean; pauseAt?: number; answers: Answer[] }

const state = (over: Record<string, unknown> = {}) => ({ id: 'up-1', addr: '$ADDR', state: 'open', pieceBytes: 10, pieces: 3, have: '', ...over });
const one = (over: Record<string, unknown> = {}) => state({ pieceBytes: 20, pieces: 1, ...over });
const DONE = { addr: '$ADDR', ctHash: '$CT' };
const REST = { ok: true, sig: 1, seal: 1, rest: 1 };

const UPLOADS: Upload[] = [
  { name: 'Nest keeps nothing sealed', size: 4, health: { status: 200, body: { ok: true, sig: 1, seal: 1 } }, answers: [] },
  { name: 'Nest says rest as text', size: 4, health: { status: 200, body: { ok: true, rest: '1' } }, answers: [] },
  { name: 'health not readable', size: 4, health: { status: 200, body: 'kaputt' }, answers: [] },
  { name: 'health throws', size: 4, health: 'throw', answers: [] },
  { name: 'no rest key', size: 4, noKeys: true, answers: [] },
  { name: 'no rest key, resume id kept', size: 4, noKeys: true, job: { uploadId: 'up-7' }, answers: [] },
  { name: 'resume of another content', size: 4, job: { uploadId: 'up-9' }, answers: [{ status: 200, body: one({ id: 'up-9', addr: 'other' }) }, { status: 200, body: one() }, { status: 200 }, { status: 200, body: DONE }] },
  { name: 'resume id unknown there', size: 4, job: { uploadId: 'up-9' }, answers: [{ status: 404 }, { status: 200, body: one() }, { status: 200 }, { status: 200, body: DONE }] },
  { name: 'there, trusted meta, same name', size: 4, answers: [{ status: 200, body: { state: 'done', meta: '$META', ctHash: '$CT' } }] },
  { name: 'there, trusted meta, other name', size: 4, answers: [{ status: 200, body: { state: 'done', meta: '$META_OTHER', ctHash: '$CT' } }, { status: 200 }] },
  { name: 'there, meta of a folder file', size: 4, answers: [{ status: 200, body: { state: 'done', meta: '$META_FOLDER', ctHash: '$CT' } }, { status: 200 }] },
  { name: 'there, meta with another ctHash', size: 4, answers: [{ status: 200, body: { state: 'done', meta: '$META', ctHash: 'ff'.repeat(32) } }, { status: 200 }] },
  { name: 'there, no meta', size: 4, answers: [{ status: 200, body: { state: 'done' } }, { status: 500 }] },
  { name: 'there, folder file, no meta', size: 4, job: { area: 'folders' }, answers: [{ status: 200, body: { state: 'done' } }] },
  { name: 'there, kept on its own though a folder file', size: 4, job: { area: 'folders', pin: true }, answers: [{ status: 200, body: { state: 'done' } }, { status: 200 }] },
  { name: 'open refused', size: 4, answers: [{ status: 403 }] },
  { name: 'open answer unreadable', size: 4, answers: [{ status: 200, body: 'x' }] },
  { name: 'finish of another content', size: 4, answers: [{ status: 200, body: one() }, { status: 200 }, { status: 200, body: { addr: 'other', ctHash: '$CT' } }] },
  { name: 'finish full', size: 4, answers: [{ status: 200, body: one() }, { status: 200 }, { status: 507, body: { error: 'quota_exceeded' } }] },
  { name: 'finish 500', size: 4, answers: [{ status: 200, body: one() }, { status: 200 }, { status: 500 }] },
  { name: 'verify full', size: 4, answers: [{ status: 200, body: one() }, { status: 200 }, { status: 202 }, { status: 200, body: { error: 'disk_full', usedBytes: 3 } }] },
  { name: 'verify open again', size: 4, answers: [{ status: 200, body: one() }, { status: 200 }, { status: 202 }, { status: 200, body: { state: 'open' } }] },
  { name: 'verify failed', size: 4, answers: [{ status: 200, body: one() }, { status: 200 }, { status: 202 }, { status: 200, body: { state: 'failed', error: 'x' } }] },
  { name: 'verify not answering', size: 4, answers: [{ status: 200, body: one() }, { status: 200 }, { status: 202 }, { status: 503 }] },
  { name: 'paused before a piece', size: 10, pauseAt: 1, answers: [{ status: 200, body: state() }, { status: 200 }] },
  { name: 'paused while verifying', size: 4, pauseAt: 1, answers: [{ status: 200, body: one() }, { status: 200 }, { status: 202 }] },
  { name: 'piece 404', size: 10, answers: [{ status: 200, body: state() }, { status: 404 }] },
  { name: 'fewer pieces than the Nest said', size: 4, answers: [{ status: 200, body: one({ pieces: 2 }) }, { status: 200 }] },
  { name: 'request throws', size: 4, answers: [{ status: 200, body: one() }, 'throw'] },
  { name: 'request throws twice', size: 4, answers: [{ status: 200, body: one() }, 'throw', 'throw'] },
  { name: 'Nest held back after it went quiet', size: 4, answers: [{ status: 200, body: one() }, 'throw', 'throw', 'throw', 'throw'] },
];

const HELD = ['right', 'notHeld', 'noProof', 'notOk', 'legacyRight', 'legacyNoRest'];

export async function build() {
  const env = installEnv('nest-upload-flow-vectors-5200f');
  const realFetch = globalThis.fetch;
  const calls: string[] = [];
  let answers: Answer[] = [];
  let health: Answer = { status: 200, body: REST };
  const fills: Record<string, string> = {};
  const fill = (v: unknown): unknown => {
    let t = JSON.stringify(v ?? null);
    for (const [k, x] of Object.entries(fills)) t = t.split(k).join(x);
    return JSON.parse(t);
  };
  const unfill = (t: string) => {
    let out = t;
    for (const [k, x] of Object.entries(fills)) if (x.length > 8) out = out.split(x).join(k);
    return out;
  };
  let token = '';
  globalThis.fetch = sealedDoor(() => token, async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const body = init?.body as Uint8Array | undefined;
    if (u.pathname === '/nest/health') {
      calls.push('health');
      if (health === 'throw') throw new TypeError('Failed to fetch');
      return new Response(typeof health.body === 'string' ? health.body : JSON.stringify(health.body), { status: health.status });
    }
    calls.push(unfill(JSON.stringify({ path: u.pathname, method: init?.method ?? 'GET', bodyBytes: body ? body.length : null })));
    const a = answers.shift() ?? { status: 599 };
    if (a === 'throw') throw new TypeError('Failed to fetch');
    return new Response(a.body === undefined ? null : typeof a.body === 'string' ? a.body : JSON.stringify(fill(a.body)), { status: a.status });
  });
  const clock = T0;
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) { if (args.length === 0) super(clock); else super(...(args as [number])); }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  // The verify poll waits 2 s between asks: laid at once here, its length recorded.
  const realSetTimeout = globalThis.setTimeout;
  const waits: number[] = [];
  (globalThis as { setTimeout: unknown }).setTimeout = ((fn: () => void, ms?: number, ...a: unknown[]) => {
    if ((ms ?? 0) >= 1000) { waits.push(ms!); return realSetTimeout(fn, 0, ...a); }
    return realSetTimeout(fn, ms, ...a);
  }) as never;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const pc = await import('../../../src/app/lib/nest/nest-piece-client');
    const nbc = await import('../../../src/app/lib/nest/nest-byte-crypto');
    const rc = await import('../../../src/app/lib/nest/nest-rest-crypto');
    const mat = { ...(await nbc.deriveNestByteMaterial('eudi-5200f', 'secret-5200f-0123456789')), rest: await rc.nestRestKeys('5f'.repeat(32)) };
    doorPieceKey(mat.key);
    token = mat.authToken;

    const uploads = [];
    let port = 7600;
    for (const u of UPLOADS) {
      calls.length = 0;
      waits.length = 0;
      const nest = `http://192.168.1.40:${port++}`; // a fresh origin: nothing remembered about it
      const bytes = pattern(u.size, 5);
      const hash = await nbc.sha256Hex(bytes);
      const addr = await rc.nestRestAddress(mat.rest, hash);
      const ct = (await rc.nestRestSealObject(mat.rest, hash, bytes)).ctHash;
      const meta = (over: Record<string, unknown>) => rc.nestRestSealMeta(mat.rest, { v: 1, area: 'photos', name: 'a.jpg', mime: 'image/jpeg', size: u.size, hash, ctHash: ct, ...over });
      Object.assign(fills, { $ADDR: addr, $CT: ct, $META: await meta({}), $META_OTHER: await meta({ name: 'b.jpg' }), $META_FOLDER: await meta({ area: 'folders' }) });
      answers = [...u.answers];
      health = u.health ?? { status: 200, body: REST };
      const ids: string[] = [];
      let asked = 0;
      const outcome = await pc.uploadToNest(nest, { key: mat.key, authToken: mat.authToken, rest: u.noKeys ? null : mat.rest } as never, {
        hash, area: 'photos', name: 'a.jpg', mime: 'image/jpeg', blob: new Blob([bytes]), ...(u.job ?? {}),
      } as never, {
        onUploadId: (id: string) => ids.push(id),
        ...(u.pauseAt !== undefined ? { mayContinue: () => asked++ < u.pauseAt! } : {}),
      });
      uploads.push({ name: u.name, size: u.size, job: u.job ?? null, health: u.health ?? null, noKeys: !!u.noKeys, pauseAt: u.pauseAt ?? null, answers: u.answers, outcome: unfill(JSON.stringify(outcome)), uploadIds: ids, calls: [...calls], waits: [...waits] });
    }

    const held = [];
    for (const kind of HELD) {
      calls.length = 0;
      const h = 'cd'.repeat(32);
      const ctHash = kind.startsWith('legacy') ? null : 'ee'.repeat(32);
      const restKeys = kind === 'legacyNoRest' ? null : mat.rest;
      globalThis.fetch = sealedDoor(() => token, async (url: string) => {
        const u = new URL(url);
        if (u.pathname === '/nest/health') return new Response(JSON.stringify(REST), { status: 200 });
        const nonce = u.searchParams.get('n') ?? '';
        // 6116co: only the proof v3 (the door's own signature) is asked any more.
        const v = u.searchParams.get('v') ?? '1';
        const addr = u.pathname.split('/').pop() ?? '';
        calls.push(`v${v} ${addr === h ? 'hash' : 'addr'}`);
        if (kind === 'notOk') return new Response('{}', { status: 404 });
        const proof = await heldV3Proof(u.origin, addr, ctHash ?? '', nonce);
        const body = kind === 'notHeld' ? { ok: true, held: false, proof } : kind === 'noProof' ? { ok: true, held: true, proof: 5 } : { ok: true, held: true, proof };
        return new Response(JSON.stringify(body), { status: 200 });
      });
      await doorKnown('http://192.168.1.41:7700');
      held.push({ kind, ret: await pc.nestProvesHeld('http://192.168.1.41:7700', { key: mat.key, authToken: mat.authToken, rest: restKeys } as never, h, ctHash), calls: [...calls] });
    }

    // Object metas opened: of the right form, then broken ones.
    const h = 'ab'.repeat(32);
    const addrH = await rc.nestRestAddress(mat.rest, h);
    const metas = [];
    for (const [kind, m, at] of [
      ['right', { v: 1, area: 'photos', hash: h, ctHash: 'ee'.repeat(32), name: 'x' }, addrH],
      ['upper hash', { hash: h.toUpperCase(), ctHash: 'ee'.repeat(32) }, addrH],
      ['short ctHash', { hash: h, ctHash: 'ee' }, addrH],
      ['no ctHash', { hash: h }, addrH],
      ['moved', { hash: h, ctHash: 'ee'.repeat(32) }, await rc.nestRestAddress(mat.rest, 'cd'.repeat(32))],
      ['not an object', 5, addrH],
    ] as Array<[string, unknown, string]>) {
      const sealed = await rc.nestRestSealMeta(mat.rest, m);
      metas.push({ kind, ret: JSON.stringify(await pc.openObjectMeta(mat.rest, at, sealed)) });
    }
    return { about: "the Nest upload flow (5200f, card 10): uploads against scripted Nest answers, the held proof v3 (none without a sealed hash or rest keys), object metas opened", uploads, held, metas };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    globalThis.setTimeout = realSetTimeout;
    globalThis.fetch = realFetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!doc.uploads.some((u) => u.outcome.includes('"kind":"ok"'))) problems.push('nest-upload-flow: no upload ended ok');
  if (!doc.held.some((h) => h.kind === 'right' && h.ret === true)) problems.push('nest-upload-flow: a right v3 proof was not taken');
  if (doc.held.some((h) => h.kind !== 'right' && h.ret === true)) problems.push('nest-upload-flow: a wrong proof was taken');
  return problems;
}
