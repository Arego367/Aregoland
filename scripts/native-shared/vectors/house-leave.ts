/**
 * House leave vectors (N2, 4011d; card 6 part 4, slice d — a member leaves a
 * house, 3505/3386/4195): written by the web app's own functions in
 * `space-leave.ts` (the signed statement, its check by the applier, whether a
 * re-join made it stale, who may apply it) and `space-leave-sync.ts` (the
 * message shapes, the parked requests `aregoland_space_leave_pending` with
 * their start, send run and answer, and the applier's decision).
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text, absent = `undefined`), the moment (`now`), the stores before (`seed`:
 * the houses, the parked requests, the death book — raw text), this device as
 * the signing path sees it (`device`), the strings it signed (`signed`), what
 * went over the wire (`posts`: [from, target, message] through the replaceable
 * `leaveTransport.post`, every one answering `true` unless the case says
 * otherwise; `answers`: [to, done]), the houses handed to `saveSpaces`
 * (`saved`), its answer (`ret`, JSON text, or `throws <name>`) and the parked
 * requests after (`pending`). The roster's further work after an applied leave
 * (version, the remaining members, the removal notice, sender keys, MLS) stays
 * on the web and is not recorded. Keys and signatures are real (card 2,
 * `env.ts`' deterministic nonce).
 *
 * Since 4011d these functions are adapters over the core
 * (`core/src/cards/house/leave.rs`), so writing this file runs the core — the
 * committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_leave.rs`).
 */
import { installEnv, FIXED_NOW } from './env';
import { makeIndexedDB } from '../../../tests/harness/fake-indexeddb.mjs';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const PENDING = 'aregoland_space_leave_pending';
const DEATHS = 'aregoland_space_deaths';

export async function build() {
  const env = installEnv('house-leave-4011d');
  const realIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { value: makeIndexedDB().indexedDB, configurable: true, writable: true });
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  let clock = FIXED_NOW;
  g.Date = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now() { return clock; }
  } as DateConstructor;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  const realFetch = g.fetch;
  g.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) }) as Response;
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  // The houses handed to `saveSpaces`: observed where the save reaches the core.
  const wasm = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
  const proto = (wasm as unknown as { AppCore: { prototype: { act: (card: unknown, action: string) => string } } }).AppCore.prototype;
  const realAct = proto.act;
  let saved: string[] | null = null;
  proto.act = function (card: unknown, action: string) {
    if (saved) {
      try {
        const a = JSON.parse(action) as { store?: { op?: string; spaces?: string } };
        if (a.store?.op === 'save') saved.push(a.store.spaces!);
      } catch { /* not ours */ }
    }
    return realAct.call(this, card, action);
  };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const lv = await import('../../../src/app/lib/space-leave');
    const ls2 = await import('../../../src/app/lib/space-leave-sync');
    const roles = await import('../../../src/app/lib/space-role-signature');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const { getAccountPublicKeyJwk } = await import('../../../src/app/lib/account-key');
    const { hausIdentity } = await import('../../../src/app/lib/identities/haus-identity');
    const { localFounderId, founderSiblingPersona } = await import('../../../src/app/lib/founder-signing');
    const ls = globalThis.localStorage;

    // The wire: recorded, never sent.
    let posts: Array<[string, string, unknown]> = [];
    let answers: Array<[string, unknown]> = [];
    let refuse = new Set<string>();
    ls2.leaveTransport.post = async (from: string, target: string, payload: unknown) => { posts.push([from, target, payload]); return !refuse.has(target); };
    ls2.leaveTransport.answer = async (to: string, done: unknown) => { answers.push([to, done]); return undefined; };
    ls2.leaveTiming.postTimeoutMs = 1000;

    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey }
    const person = async (): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk! };
    };
    const actAs = async (p: Person | null) => {
      for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert']) ls.removeItem(k);
      if (!p) return;
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-leave vectors: no cert');
    };
    const F = await person();   // the founder
    const A = await person();   // an admin by grant
    const M = await person();   // the member who leaves
    const N = await person();   // another member
    const X = await person();   // a stranger
    const S = 'space-4011-leave';
    const S2 = 'space-4011-other';
    const NOW = FIXED_NOW;
    const DAY = 86_400_000;
    const iso = (ms: number) => new RealDate(ms).toISOString();
    const CR = [{ name: 'Ordner', permissions: { removeMembers: true } }];
    const row = (p: Person | string, roles: string[], extra: Record<string, unknown> = {}) => ({ deviceId: typeof p === 'string' ? p : p.deviceId, displayName: 'N', role: roles[0] ?? 'member', roles, joinedAt: iso(NOW - 30 * DAY), ...extra });
    await actAs(F);
    ls.setItem('aregoland_spaces', JSON.stringify([{ id: S, name: 'Haus', founderId: F.deviceId, members: [row(F, ['founder'])], customRoles: CR }]));
    const grantA = await roles.createRoleGrant({ spaceId: S, targetDeviceId: A.deviceId, roles: ['admin'], now: NOW - 10 * DAY });
    if (!grantA) throw new Error('house-leave vectors: no grant');
    const roster = [row(F, ['founder']), row(A, ['admin'], { roleGrant: grantA }), row(M, ['member'], { memberDevices: { devices: [{ deviceId: 'm-2' }] } }), row(N, ['member'])];
    const house = (members: unknown[], extra: Record<string, unknown> = {}) => ({ id: S, name: 'Haus', founderId: F.deviceId, members, customRoles: CR, ...extra });
    const seedHouses = (...hs: unknown[]) => ls.setItem('aregoland_spaces', JSON.stringify(hs));

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, o: { now?: number; space?: string; refuse?: string[] } = {}) => {
      clock = o.now ?? NOW;
      const sp = o.space ?? S;
      const seed = { aregoland_spaces: ls.getItem('aregoland_spaces'), [PENDING]: ls.getItem(PENDING), [DEATHS]: ls.getItem(DEATHS) };
      const identity = hausIdentity(sp);
      const founder = localFounderId(sp);
      const device = {
        signer: identity ? JSON.stringify({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, accountKeyJwk: getAccountPublicKeyJwk(identity.deviceId) }) : null,
        founder,
        sibling: J(identity && founder && founder !== identity.deviceId ? founderSiblingPersona(sp, founder) : null),
        cert: identity ? await ensureAccountKeyCert({ allowTouch: false }, identity.deviceId) : null,
      };
      const signed: Array<[string, string]> = [];
      Object.defineProperty(subtle, 'sign', {
        configurable: true, writable: true,
        value: async (algorithm: unknown, key: CryptoKey, data: BufferSource) => {
          const out = await (envSign as (...a: unknown[]) => Promise<ArrayBuffer>).call(subtle, algorithm, key, data);
          const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          signed.push([new TextDecoder().decode(bytes), Buffer.from(new Uint8Array(out)).toString('base64')]);
          return out;
        },
      });
      posts = [];
      answers = [];
      refuse = new Set(o.refuse ?? []);
      saved = [];
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      // The send run a start hands off (not awaited by it) settles here.
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
      const s = saved;
      saved = null;
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      cases.push({ name, fn, args: argText(args), now: clock, seed, device, signed, posts, answers, saved: s, refuse: o.refuse ?? [], ret, pending: ls.getItem(PENDING) });
      return ret && !ret.startsWith('throws') ? JSON.parse(ret) : null;
    };

    // ── the statement, the re-join, the targets, the shapes ─────────────────
    for (const [label, l] of [
      ['a leave', { space_id: S, member_id: M.deviceId, device_id: M.deviceId, founder_id: F.deviceId, left_at: NOW }],
      ['members missing', { space_id: S }],
      ['odd types', { space_id: 5, member_id: null, device_id: ['a'], founder_id: { x: 1 }, left_at: 1.5 }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`canonical: ${label}`, 'spaceLeaveCanonical', { l }, () => lv.spaceLeaveCanonical(l as never));
    }
    for (const [label, rw] of [
      ['no row', null], ['no join stamp', {}], ['joined long before', { joinedAt: iso(NOW - DAY) }], ['joined seconds after (clock slack)', { joinedAt: iso(NOW + 60_000) }],
      ['joined just past the slack', { joinedAt: iso(NOW + 5 * 60_000 + 1) }], ['a junk stamp', { joinedAt: 'gestern' }], ['a date only', { joinedAt: '2027-01-01' }],
    ] as Array<[string, unknown]>) {
      await add(`current: ${label}`, 'leaveIsCurrent', { leave: { left_at: NOW }, row: rw }, () => lv.leaveIsCurrent({ left_at: NOW }, rw as never));
    }
    for (const [label, sp, who] of [
      ['the founder and the admin, not the member', house(roster), M.deviceId],
      ['a custom role with the right', house([...roster, row('ord', ['Ordner'], { memberDevices: { devices: [{ deviceId: 'ord-2' }] } })]), M.deviceId],
      ['the founder\'s row missing', house(roster.filter((m) => m.deviceId !== F.deviceId)), M.deviceId],
      ['the admin leaves', house(roster), A.deviceId],
      ['an unknown member', house(roster), 'nobody'],
      ['no members', { id: S, founderId: F.deviceId }, M.deviceId],
      ['aregoland stays out', house([...roster, row('aregoland', ['admin'])]), M.deviceId],
    ] as Array<[string, Record<string, unknown>, string]>) {
      await add(`targets: ${label}`, 'leaveTargets', { space: sp, leavingMemberId: who }, () => lv.leaveTargets(sp as never, who));
    }
    for (const [label, p] of [
      ['a leave', { kind: 'space-leave', space_id: S, leave: { v: 1 } }], ['no leave', { kind: 'space-leave', space_id: S }], ['another kind', { kind: 'space-removal', space_id: S, leave: {} }],
      ['no house', { kind: 'space-leave', space_id: '', leave: {} }], ['null', null],
    ] as Array<[string, unknown]>) {
      await add(`leave message: ${label}`, 'isSpaceLeaveMessage', { p }, () => ls2.isSpaceLeaveMessage(p));
    }
    for (const [label, p] of [
      ['a done', { kind: 'space-leave-done', space_id: S, member_id: M.deviceId, left_at: NOW }], ['the stamp a text', { kind: 'space-leave-done', space_id: S, member_id: M.deviceId, left_at: String(NOW) }],
      ['no member', { kind: 'space-leave-done', space_id: S, left_at: NOW }], ['no house', { kind: 'space-leave-done', space_id: '', member_id: 'x', left_at: 1 }],
    ] as Array<[string, unknown]>) {
      await add(`done message: ${label}`, 'isSpaceLeaveDoneMessage', { p }, () => ls2.isSpaceLeaveDoneMessage(p));
    }

    // ── signing and the applier's check ─────────────────────────────────────
    seedHouses(house(roster));
    await actAs(M);
    const leaveM = await add('create: the member leaves', 'createSpaceLeave', { args: { spaceId: S, memberId: M.deviceId, founderId: F.deviceId, now: NOW - 1000 } },
      () => lv.createSpaceLeave({ spaceId: S, memberId: M.deviceId, founderId: F.deviceId, now: NOW - 1000 }));
    await add('create: the clock default', 'createSpaceLeave', { args: { spaceId: S, memberId: M.deviceId, founderId: F.deviceId } }, () => lv.createSpaceLeave({ spaceId: S, memberId: M.deviceId, founderId: F.deviceId }));
    await add('create: as the founder member', 'createSpaceLeave', { args: { spaceId: S, memberId: F.deviceId, founderId: F.deviceId } }, () => lv.createSpaceLeave({ spaceId: S, memberId: F.deviceId, founderId: F.deviceId }));
    await add('create: no member named', 'createSpaceLeave', { args: { spaceId: S, memberId: '', founderId: F.deviceId } }, () => lv.createSpaceLeave({ spaceId: S, memberId: '', founderId: F.deviceId }));
    await actAs(F);
    await add('create: the founder device', 'createSpaceLeave', { args: { spaceId: S, memberId: M.deviceId, founderId: F.deviceId } }, () => lv.createSpaceLeave({ spaceId: S, memberId: M.deviceId, founderId: F.deviceId }));
    await actAs(X);
    const leaveX = await add('create: a stranger names the member', 'createSpaceLeave', { args: { spaceId: S, memberId: M.deviceId, founderId: F.deviceId, now: NOW - 1000 } },
      () => lv.createSpaceLeave({ spaceId: S, memberId: M.deviceId, founderId: F.deviceId, now: NOW - 1000 }));
    await actAs(null);
    await add('create: no identity', 'createSpaceLeave', { args: { spaceId: S, memberId: M.deviceId, founderId: F.deviceId } }, () => lv.createSpaceLeave({ spaceId: S, memberId: M.deviceId, founderId: F.deviceId }));
    if (!leaveM || !leaveX) throw new Error('house-leave vectors: no leave');
    const mRow = roster.find((m) => m.deviceId === M.deviceId)!;
    const exp = (o: Record<string, unknown> = {}) => ({ spaceId: S, founderId: F.deviceId, senderDeviceId: M.deviceId, row: mRow, ...o });
    const forge = (r: Record<string, unknown>, k: string, v: unknown) => ({ ...r, [k]: v });
    const verify = (label: string, l: unknown, e: Record<string, unknown>) => add(`verify: ${label}`, 'verifySpaceLeave', { leave: l, expected: e }, () => lv.verifySpaceLeave(l as never, e as never));
    await verify('genuine', leaveM, exp());
    await verify('the row gone (already applied)', leaveM, exp({ row: null }));
    await verify('another house', leaveM, exp({ spaceId: S2 }));
    await verify('another founder', leaveM, exp({ founderId: X.deviceId }));
    await verify('no founder known', leaveM, exp({ founderId: undefined }));
    await verify('another sender', leaveM, exp({ senderDeviceId: X.deviceId }));
    await verify('the row of another member', leaveM, exp({ row: roster[3] }));
    await verify('the device not in the row', forge(leaveM, 'device_id', 'm-3'), exp({ senderDeviceId: 'm-3' }));
    await verify('a stranger\'s own signed claim on the member', leaveX, exp({ senderDeviceId: X.deviceId }));
    await verify('the row a founder', leaveM, exp({ row: { ...mRow, roles: ['member', 'founder'] } }));
    await verify('the founder leaving', forge(leaveM, 'member_id', F.deviceId), exp());
    await verify('from the future', leaveM, exp({ now: NOW - 1000 - 6 * 60_000 }));
    await verify('a moved stamp', forge(leaveM, 'left_at', NOW - 5000), exp());
    await verify('a forged signature', forge(leaveM, 'account_signature', 'AAAA'), exp());
    await verify('version 2', forge(leaveM, 'v', 2), exp());
    await verify('none', null, exp());

    // ── the member's side: start, send, answer ──────────────────────────────
    ls.removeItem(PENDING);
    seedHouses(house(roster));
    await actAs(M);
    await add('start: the member leaves', 'startSpaceLeave', { spaceId: S, opts: { allowTouch: false, now: NOW } }, () => ls2.startSpaceLeave(S, { allowTouch: false, now: NOW }));
    await add('pending of the house', 'pendingLeaveOf', { spaceId: S }, () => ls2.pendingLeaveOf(S));
    await add('pending of another house', 'pendingLeaveOf', { spaceId: S2 }, () => ls2.pendingLeaveOf(S2));
    await add('pending list', 'listPendingLeaves', {}, () => ls2.listPendingLeaves());
    await add('send: every target, a day noted once', 'sendPendingLeaves', { now: NOW + DAY }, () => ls2.sendPendingLeaves(NOW + DAY), { now: NOW + DAY });
    await add('send: the same day again', 'sendPendingLeaves', { now: NOW + DAY + 1000 }, () => ls2.sendPendingLeaves(NOW + DAY + 1000), { now: NOW + DAY + 1000 });
    await add('send: every target refuses', 'sendPendingLeaves', { now: NOW + 2 * DAY }, () => ls2.sendPendingLeaves(NOW + 2 * DAY), { now: NOW + 2 * DAY, refuse: [F.deviceId, A.deviceId] });
    const done = { kind: 'space-leave-done', space_id: S, member_id: M.deviceId, left_at: NOW };
    await add('done: from a stranger', 'applyIncomingSpaceLeaveDone', { msg: done, envelopeSpaceId: S, senderDeviceId: X.deviceId }, () => ls2.applyIncomingSpaceLeaveDone(done as never, S, X.deviceId));
    await add('done: another stamp', 'applyIncomingSpaceLeaveDone', { msg: { ...done, left_at: NOW - 1 }, envelopeSpaceId: S, senderDeviceId: F.deviceId }, () => ls2.applyIncomingSpaceLeaveDone({ ...done, left_at: NOW - 1 } as never, S, F.deviceId));
    await add('done: another envelope', 'applyIncomingSpaceLeaveDone', { msg: done, envelopeSpaceId: S2, senderDeviceId: F.deviceId }, () => ls2.applyIncomingSpaceLeaveDone(done as never, S2, F.deviceId));
    await add('done: from the admin', 'applyIncomingSpaceLeaveDone', { msg: done, envelopeSpaceId: S, senderDeviceId: A.deviceId }, () => ls2.applyIncomingSpaceLeaveDone(done as never, S, A.deviceId));
    // 4012cm: the admin's answer only took the admin off the targets; it is
    // no target any more, and the founder's answer ends the request.
    await add('done: the admin again', 'applyIncomingSpaceLeaveDone', { msg: done, envelopeSpaceId: S, senderDeviceId: A.deviceId }, () => ls2.applyIncomingSpaceLeaveDone(done as never, S, A.deviceId));
    await add('done: from the founder', 'applyIncomingSpaceLeaveDone', { msg: done, envelopeSpaceId: S, senderDeviceId: F.deviceId }, () => ls2.applyIncomingSpaceLeaveDone(done as never, S, F.deviceId));
    await add('done: nothing parked any more', 'applyIncomingSpaceLeaveDone', { msg: done, envelopeSpaceId: S, senderDeviceId: F.deviceId }, () => ls2.applyIncomingSpaceLeaveDone(done as never, S, F.deviceId));
    seedHouses(house(roster));
    await add('start: again for the send-run endings', 'startSpaceLeave', { spaceId: S, opts: { allowTouch: false, now: NOW } }, () => ls2.startSpaceLeave(S, { allowTouch: false, now: NOW }));
    await add('send: the trying ended', 'sendPendingLeaves', { now: NOW + 400 * DAY }, () => ls2.sendPendingLeaves(NOW + 400 * DAY), { now: NOW + 400 * DAY });
    seedHouses(house(roster));
    await add('start: once more', 'startSpaceLeave', { spaceId: S, opts: { allowTouch: false, now: NOW } }, () => ls2.startSpaceLeave(S, { allowTouch: false, now: NOW }));
    ls.setItem(DEATHS, JSON.stringify({ [S]: { v: 1, space_id: S } }));
    await add('send: the house is dead here', 'sendPendingLeaves', { now: NOW + DAY }, () => ls2.sendPendingLeaves(NOW + DAY), { now: NOW + DAY });
    ls.removeItem(DEATHS);
    ls.setItem(PENDING, JSON.stringify([{ spaceId: S, leave: leaveM, targets: [F.deviceId], parkedAt: NOW, triesUntil: null, runDays: ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08'] }, { spaceId: 5 }, null, { spaceId: S2 }]));
    await add('send: the cap of days, junk entries', 'sendPendingLeaves', { now: NOW + 3 * DAY }, () => ls2.sendPendingLeaves(NOW + 3 * DAY), { now: NOW + 3 * DAY });
    ls.setItem(PENDING, 'kaputt');
    await add('pending: broken text', 'listPendingLeaves', {}, () => ls2.listPendingLeaves());
    ls.removeItem(PENDING);
    seedHouses(house(roster));
    await actAs(F);
    await add('start: the founder', 'startSpaceLeave', { spaceId: S, opts: { allowTouch: false } }, () => ls2.startSpaceLeave(S, { allowTouch: false }));
    await actAs(X);
    await add('start: not a member', 'startSpaceLeave', { spaceId: S, opts: { allowTouch: false } }, () => ls2.startSpaceLeave(S, { allowTouch: false }));
    await add('start: an unknown house', 'startSpaceLeave', { spaceId: 'space-x', opts: { allowTouch: false } }, () => ls2.startSpaceLeave('space-x', { allowTouch: false }), { space: 'space-x' });

    // ── the applier's side ──────────────────────────────────────────────────
    const msg = (l: unknown, sp = S) => ({ kind: 'space-leave', space_id: sp, leave: l });
    const apply = async (label: string, as: Person, m: unknown, envelope: string, sender: string, o: { now?: number } = {}) => {
      await actAs(as);
      return add(`apply: ${label}`, 'applyIncomingSpaceLeave', { msg: m, envelopeSpaceId: envelope, senderDeviceId: sender, now: o.now ?? NOW },
        () => ls2.applyIncomingSpaceLeave(m as never, envelope, sender, o.now ?? NOW), o);
    };
    seedHouses(house(roster));
    await apply('another sender', F, msg(leaveM), S, X.deviceId);
    await apply('another envelope', F, msg(leaveM, S2), S, M.deviceId);
    await apply('not a leave', F, { kind: 'space-leave', space_id: S }, S, M.deviceId);
    await apply('a member without the right', N, msg(leaveM), S, M.deviceId);
    await apply('a forged leave', F, msg(forge(leaveM, 'account_signature', 'AAAA')), S, M.deviceId);
    seedHouses(house([...roster.filter((m) => m.deviceId !== M.deviceId), row(M, ['member'], { joinedAt: iso(NOW + 10 * 60_000) })]));
    await apply('re-invited after the request', F, msg(leaveM), S, M.deviceId, { now: NOW + 20 * 60_000 });
    seedHouses(house(roster));
    await apply('applied by the founder', F, msg(leaveM), S, M.deviceId, { now: NOW + 30 * 60_000 });
    await apply('applied already: confirmed again', F, msg(leaveM), S, M.deviceId, { now: NOW + 32 * 60_000 });
    await apply('confirmed again inside the minute: no second answer', F, msg(leaveM), S, M.deviceId, { now: NOW + 32 * 60_000 + 30_000 });
    seedHouses(house(roster.filter((m) => m.deviceId !== M.deviceId)));
    await apply('gone without a tombstone', F, msg(leaveM), S, M.deviceId, { now: NOW + 34 * 60_000 });
    seedHouses(house(roster));
    await apply('applied by the admin', A, msg(leaveM), S, M.deviceId, { now: NOW + 40 * 60_000 });
    seedHouses(house(roster));
    ls.setItem(DEATHS, JSON.stringify({ [S]: { v: 1, space_id: S } }));
    await apply('the house is dead here', F, msg(leaveM), S, M.deviceId, { now: NOW + 50 * 60_000 });
    ls.removeItem(DEATHS);

    for (const k of [PENDING, 'aregoland_spaces', DEATHS]) ls.removeItem(k);
    await actAs(null);
    return {
      note: 'Card 6 house leave (4011d): every case is one web function of space-leave.ts / space-leave-sync.ts with its arguments (args, each JSON text), the moment (now), the stores before (seed), this device for the signing path (device), the strings it signed (signed), the wire (posts: [from, target, message], every post answered true unless its target is in refuse; answers: [to, done]), the houses handed to saveSpaces (saved, JSON text), its answer (ret) and the parked requests after (pending).',
      people: Object.fromEntries(Object.entries({ F, A, M, N, X }).map(([k, p]) => [k, { id: p.deviceId }])),
      cases,
    };
  } finally {
    proto.act = realAct;
    if (realIdb) Object.defineProperty(globalThis, 'indexedDB', realIdb);
    g.Date = RealDate;
    g.fetch = realFetch;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 70) problems.push('house-leave: fewer cases than written');
  for (const want of ['"applied"', '"confirmed-again"', '"ignored"', '"parked"', '"founder"', '"not-member"']) {
    if (!doc.cases.some((c) => c.ret === want)) problems.push(`house-leave: no ${want} outcome`);
  }
  return problems;
}
