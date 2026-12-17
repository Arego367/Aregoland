/**
 * Nest pieces vectors (N2, 3835l, card 10): the rules around the Nest's
 * pieces, written by the web app's own functions —
 *
 *   * `nest-piece-client.ts`: whole uploads against a stand-in Nest (the open
 *     answer's upload state and `have` bitmap, the pieces sent, „voll" with
 *     its numbers, the old whole-body way, the finish and its verifying poll,
 *     a refused hash) and the held proof (a right, a wrong, an upper-case and
 *     a missing proof);
 *   * `nest-partial-store.ts`: the window bitmap both ways and the sweep of
 *     stale windows;
 *   * `nest-secret-handover.ts`: the stamp to hand over with, the refusal
 *     line, and the signed string (the Nest's own `handoverSignedData` too);
 *   * `nest-recovery.ts`: the vault from this device's state, the deposit
 *     memo, the health from what each Nest answers.
 *
 * Since 3835l these rules are the core's, so writing this file runs the core
 * — and the committed file is the web app's behaviour from before
 * (`core/tests/vectors_cloud_nest_pieces.rs`).
 */
import { FIXED_NOW, installEnv, pattern } from './env';
import { doorPieceKey, heldV3Proof, sealedDoor } from './nest-sealed-door';

const T0 = FIXED_NOW;
const DAY = 86_400_000;
const NEST = 'http://192.168.1.20:7443';
const EUDI = 'eudi-hash-3835l';
const SECRET = 'account-secret-3835l-0123456789';

type Answer = { status: number; body?: unknown; headers?: Record<string, string> };
interface Upload { name: string; size: number; job?: Record<string, unknown>; answers: Answer[] }

// 4307h: the pieces are slices of the SEALED object — 10 plain bytes seal to
// 26 (three pieces of 10), 4 to 20 (one piece of 20).
const state = (over: Record<string, unknown> = {}) => ({ id: 'up-1', addr: '$ADDR', state: 'open', pieceBytes: 10, pieces: 3, have: '', ...over });
const one = (over: Record<string, unknown> = {}) => state({ pieceBytes: 20, pieces: 1, ...over });
const DONE = { addr: '$ADDR', ctHash: '$CT' };
const FULL = { error: 'disk_full', neededBytes: 12, usedBytes: 90, limitBytes: 'x', freeBytes: 1.5 };

const UPLOADS: Upload[] = [
  { name: 'fresh, all pieces', size: 10, answers: [{ status: 200, body: state() }, { status: 200 }, { status: 200 }, { status: 200 }, { status: 200, body: DONE }] },
  { name: 'resume, one piece held', size: 10, answers: [{ status: 200, body: state({ have: 'Ag==' }) }, { status: 200 }, { status: 200 }, { status: 200, body: DONE }] },
  { name: 'have broken', size: 10, answers: [{ status: 200, body: state({ have: '***' }) }, { status: 200 }, { status: 200 }, { status: 200 }, { status: 200, body: { addr: '$ADDR', ctHash: 'other' } }] },
  { name: 'have longer than pieces', size: 10, answers: [{ status: 200, body: state({ have: '/////w==' }) }, { status: 200, body: DONE }] },
  { name: 'full on open', size: 10, answers: [{ status: 507, body: FULL }] },
  { name: 'full on open, quota', size: 10, answers: [{ status: 507, body: { error: 'quota_exceeded', neededBytes: 5 } }] },
  { name: 'done on open', size: 10, answers: [{ status: 200, body: { state: 'done' } }] },
  { name: 'state without numbers', size: 10, answers: [{ status: 200, body: { id: 'x', pieces: 'drei' } }] },
  { name: 'old Nest, whole body', size: 10, answers: [{ status: 404 }, { status: 200, body: DONE }] },
  { name: 'Nest wants the sealed form', size: 10, answers: [{ status: 426, body: { error: 'rest_required' } }] },
  { name: 'piece full', size: 10, answers: [{ status: 200, body: state() }, { status: 507, body: { error: 'quota_exceeded', usedBytes: 7 } }] },
  { name: 'piece gone', size: 10, answers: [{ status: 200, body: state() }, { status: 409 }] },
  { name: 'piece error', size: 10, answers: [{ status: 200, body: state() }, { status: 500 }] },
  { name: 'finish verifies then done', size: 4, answers: [{ status: 200, body: one() }, { status: 200 }, { status: 202, body: { state: 'verifying' } }, { status: 200, body: { state: 'verifying' } }, { status: 200, body: { state: 'done' } }] },
  { name: 'finish verifies then hash mismatch', size: 4, answers: [{ status: 200, body: one() }, { status: 200 }, { status: 202 }, { status: 200, body: { error: 'hash_mismatch' } }] },
  { name: 'finish refused', size: 4, answers: [{ status: 200, body: one() }, { status: 200 }, { status: 409, body: { error: 'hash_mismatch' } }] },
  { name: 'finish 409 other', size: 4, answers: [{ status: 200, body: one() }, { status: 200 }, { status: 409, body: { error: 'x' } }] },
  { name: 'resume by id', size: 4, job: { uploadId: 'up-9' }, answers: [{ status: 200, body: one({ id: 'up-9' }) }, { status: 200 }, { status: 200, body: DONE }] },
  { name: 'resume by id, finished there', size: 4, job: { uploadId: 'up-9' }, answers: [{ status: 200, body: state({ id: 'up-9', state: 'done' }) }, { status: 200, body: one() }, { status: 200 }, { status: 200, body: DONE }] },
];

export async function build() {
  const env = installEnv('cloud-nest-pieces-vectors-3835');
  const realFetch = globalThis.fetch;
  const calls: string[] = [];
  let answers: Answer[] = [];
  let hash = '';
  let addr = '';
  let ct = '';
  const fill = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null).replace(/\$HASH/g, hash).replace(/\$ADDR/g, addr).replace(/\$CT/g, ct));
  let token = '';
  // 5130: behind the sealed door, as the real Nest; `calls` records the request inside.
  globalThis.fetch = sealedDoor(() => token, async (url: string, init?: RequestInit) => {
    if (new URL(url).pathname === '/nest/health') return new Response(JSON.stringify({ ok: true, sig: 1, rest: 1 }), { status: 200 });
    const body = init?.body as Uint8Array | undefined;
    calls.push(JSON.stringify({ url, method: init?.method ?? 'GET', bodyBytes: body ? body.length : null }));
    const a = answers.shift() ?? { status: 599 };
    return new Response(a.body === undefined ? null : JSON.stringify(fill(a.body)), { status: a.status, headers: a.headers ?? {} });
  });
  let clock = T0;
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) { if (args.length === 0) super(clock); else super(...(args as [number])); }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const pc = await import('../../../src/app/lib/nest/nest-piece-client');
    const nbc = await import('../../../src/app/lib/nest/nest-byte-crypto');
    const ps = await import('../../../src/app/lib/nest/nest-partial-store');
    const ho = await import('../../../src/app/lib/nest/nest-secret-handover');
    const rec = await import('../../../src/app/lib/nest/nest-recovery');
    const er = await import('../../../src/app/auth/eudi-recovery');
    const daemonRot = await import('../../../daemon/nest/nest-rotation.js') as { handoverSignedData: (a: string, b: string, c: string, d: string) => string };
    const rc = await import('../../../src/app/lib/nest/nest-rest-crypto');
    const mat = { ...(await nbc.deriveNestByteMaterial(EUDI, SECRET)), rest: await rc.nestRestKeys('4307abababababababababababababababababababababababababababababab') };
    doorPieceKey(mat.key);
    token = mat.authToken;

    // ── uploads ──
    const uploads = [];
    for (const u of UPLOADS) {
      calls.length = 0;
      const blob = new Blob([pattern(u.size, 3)]);
      hash = await nbc.sha256Hex(pattern(u.size, 3));
      addr = await rc.nestRestAddress(mat.rest, hash);
      ct = (await rc.nestRestSealObject(mat.rest, hash, pattern(u.size, 3))).ctHash;
      answers = [...u.answers];
      const ids: string[] = [];
      const outcome = await pc.uploadToNest(NEST, { key: mat.key, authToken: mat.authToken, rest: mat.rest } as never, {
        hash, area: 'photos', name: 'a.jpg', mime: 'image/jpeg', blob, ...(u.job ?? {}),
      } as never, { onUploadId: (id: string) => ids.push(id) });
      uploads.push({ name: u.name, size: u.size, job: u.job ?? null, answers: u.answers, outcome: JSON.stringify(fill(outcome)), uploadIds: ids, calls: [...calls] });
    }

    // ── held proof ──
    const held = [];
    const HELD_CT = 'cd'.repeat(32);
    for (const kind of ['right', 'wrong', 'upper', 'notHeld', 'notOk']) {
      calls.length = 0;
      const h = 'ab'.repeat(32);
      // The answer is computed from the nonce the request carries.
      globalThis.fetch = sealedDoor(() => token, async (url: string) => {
        const u = new URL(url);
        if (u.pathname === '/nest/health') return new Response(JSON.stringify({ sig: 1 }), { status: 200 });
        const nonce = u.searchParams.get('n') ?? '';
        calls.push(JSON.stringify({ url, method: 'GET', bodyBytes: null }));
        // 6116co: the proof v3 over the object's address and its sealed hash, signed by the door's key.
        const addr = u.pathname.split('/').pop() ?? '';
        const proof = await heldV3Proof(u.origin, addr, HELD_CT, nonce);
        if (kind === 'notOk') return new Response('{}', { status: 404 });
        const body = kind === 'right' ? { ok: true, held: true, proof } : kind === 'wrong' ? { ok: true, held: true, proof: proof.replace(/^./, proof[0] === 'A' ? 'B' : 'A') }
          : kind === 'upper' ? { ok: true, held: true, proof: proof.toUpperCase() } : { ok: true, held: false, proof };
        return new Response(JSON.stringify(body), { status: 200 });
      });
      held.push({ kind, hash: h, ret: await pc.nestProvesHeld(NEST, { key: mat.key, authToken: mat.authToken, rest: mat.rest } as never, h, HELD_CT), calls: [...calls] });
    }

    // ── partial windows ──
    const bitmaps = [[[0, 1, 2], 3], [[0, 9, 8, 15, 16], 17], [[-1, 3, 99], 4], [[], 0], [[2.5], 4]].map(([wins, n]) => ({ wins, windows: n, ret: ps.windowBitmap(wins as number[], n as number) }));
    const fromBitmaps = [['Bw==', 3], ['AQE=', 16], ['', 4], ['***', 4], ['/w==', 3], ['AQ', 9]].map(([b, n]) => ({ b64: b, windows: n, ret: [...ps.windowsFromBitmap(b as string, n as number)] }));
    const rows: Array<[string, number, number]> = [['h1', 0, T0 - 8 * DAY], ['h1', 1, T0 - 6 * DAY], ['h2', 0, T0 - 8 * DAY], ['h3', 0, T0 - 7 * DAY], ['h3', 1, T0 - 7 * DAY - 1]];
    for (const [h, w, at] of rows) { clock = at; await ps.putNestWindow(h, w, new Blob([`${h}:${w}`])); }
    clock = T0;
    await ps.sweepNestWindows(T0);
    const after: Record<string, number[]> = {};
    for (const h of ['h1', 'h2', 'h3']) after[h] = [...(await ps.getNestWindows(h)).keys()].sort();
    const sweep = { rows, now: T0, after };

    // ── handover ──
    const own = new Date(T0).toISOString();
    const stampCases: Array<[unknown, number, boolean]> = [
      [null, T0, false], [5, T0, false], ['kaputt', T0, false], [new Date(T0 - 1).toISOString(), T0, false],
      [own, T0, false], [new Date(T0 + 1).toISOString(), T0, false], [new Date(T0 + 60_000).toISOString(), T0, false],
      [new Date(T0 + 60_001).toISOString(), T0, false], [new Date(T0 + 5 * 60_000).toISOString(), T0 + 6 * 60_000, true],
      [new Date(T0 + 5 * 60_000).toISOString(), T0 + 6 * 60_000, false], [new Date(T0 + 10 * 60_000).toISOString(), T0 + 2 * 60_000, true],
      [new Date(T0 + 10 * 60_000 + 1).toISOString(), T0 + 2 * 60_000, true], [new Date(T0 + 30_000).toISOString(), T0 + 2 * 60_000 + 1, true],
    ];
    const stamps = stampCases.map(([nestAt, now, removal]) => ({ nestRotatedAt: nestAt, own, now, ownRemoval: removal, ret: ho.handoverStamp(nestAt, own, now, removal) }));
    const refusals = ['handed', 'current', 'nothing', 'unsupported', 'not_own', 'refused', 'unreachable', 'cancelled'].map((r) => ({ result: r, ret: ho.handoverRefusalKey(r as never) }));
    const signed = [['nest-1', 'dev-1', own, 'c2VhbGVk'], ['', '', '', ''], ['n', 'i ü', 'r', '{"x":1}']].map(([a, b, c, d]) => ({ nestId: a, issuer: b, rotatedAt: c, sealed: d, ret: daemonRot.handoverSignedData(a, b, c, d) }));

    // ── recovery ──
    const memo = [
      null, 'kaputt', '{"fingerprint":""}', '{"fingerprint":"fp","urls":["a",5,"b"],"at":7}',
      '{"fingerprint":"fp","proofFingerprint":"pf","recoveryId":"rid","urls":[],"at":"2026-10-21T12:00:00.000Z","extra":1}', 'null', '[1]',
    ].map((raw) => {
      if (raw === null) localStorage.removeItem('aregoland_eudi_recovery_deposited');
      else localStorage.setItem('aregoland_eudi_recovery_deposited', raw);
      return { raw, ret: JSON.stringify(rec.getDepositState()) };
    });
    localStorage.removeItem('aregoland_eudi_recovery_deposited');
    const vaults = [];
    for (const [eudi, secret] of [[null, null], [EUDI, null], [EUDI, SECRET], ['', SECRET]] as Array<[string | null, string | null]>) {
      if (eudi === null) localStorage.removeItem('aregoland_eudi_hash'); else localStorage.setItem('aregoland_eudi_hash', eudi);
      if (secret === null) localStorage.removeItem('aregoland_account_secret'); else localStorage.setItem('aregoland_account_secret', secret);
      vaults.push({ eudiHash: eudi, secret, ret: JSON.stringify(rec.buildRecoveryVault()) });
    }
    // Health: the memo of a recovered deposit, then what each Nest answers.
    localStorage.setItem('aregoland_eudi_hash', EUDI);
    localStorage.setItem('aregoland_account_secret', SECRET);
    const proof = { source: 'self' as const, value: 'AAAA-BBBB-CCCC-DDDD-EEEE' };
    er.setLocalEudiProof(proof as never);
    const vault = rec.buildRecoveryVault()!;
    await rec.recordRecoveredDeposit(vault, proof as never, `${NEST}/a`, 'rid-1');
    const transport = (await import('../../../src/app/lib/nest/nest-byte-transport')).getNestByteTransport() as unknown as Record<string, unknown>;
    const health = [];
    for (const answersOf of [
      [], [['u1', null]], [['u1', { hasVault: true, recoveryId: 'rid-1' }]], [['u1', { hasVault: true, recoveryId: 'other' }], ['u2', null]],
      [['u1', { hasVault: true, recoveryId: 'rid-1' }], ['u2', { hasVault: false, recoveryId: null }]],
    ] as Array<Array<[string, Record<string, unknown> | null]>>) {
      transport.getEndpoints = () => answersOf.map(([url]) => ({ url }));
      transport.fetchRecoveryState = async (url: string) => answersOf.find(([u]) => u === url)?.[1] ?? null;
      health.push({ answers: answersOf, ret: JSON.stringify(await rec.checkRecoveryHealth()) });
    }
    return { about: "the Nest pieces' rules: uploads and held proof, partial windows, the secret handover, the recovery deposit (3835l, card 10)", material: { eudiHash: EUDI, accountSecret: SECRET }, nest: NEST, uploads, held, bitmaps, fromBitmaps, sweep, stamps, refusals, signed, memo, vaults, health };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    globalThis.fetch = realFetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!doc.held.some((h) => h.kind === 'right' && h.ret === true)) problems.push('cloud-nest-pieces: a right proof was not taken');
  if (doc.held.some((h) => h.kind !== 'right' && h.ret === true)) problems.push('cloud-nest-pieces: a wrong proof was taken');
  return problems;
}
