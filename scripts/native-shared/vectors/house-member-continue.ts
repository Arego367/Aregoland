/**
 * House member continue vectors (N2, 4010t; card 6 part 3, slice 5c „member
 * continue", 3301 U1b): written by the web app's own functions in
 * `space-member-continue.ts` — the statement a member signs with BOTH of its
 * identities' account keys to go on in a house under another own identity,
 * its check, the re-key of the house's roster, and the member's pending list
 * (start, resend, dismiss).
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text), the moment it ran (`now`), the stores before (`seed`) and after
 * (`stores`), what the identities involved held after the run (`sides`: per
 * device id its account key certificate, account key, name and AL-ID as they
 * stand in a house), the soft-block answer of the server (`blocks`), the
 * strings it signed in order (`signed`) and its answer (`ret`). The house
 * sync to the founder goes out through the sealed line and leaves no trace
 * here (no Signal session in this rig: the statement stays pending).
 *
 * Since 4010t these functions are adapters over the core
 * (`core/src/cards/house/member_continue.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_member_continue.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

const STORES = ['aregoland_spaces', 'aregoland_space_continue_pending'];

export async function build() {
  const env = installEnv('house-member-continue-4010t');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  let clock = FIXED_NOW;
  const PinnedDate = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now() { return clock; }
  } as DateConstructor;
  g.Date = PinnedDate;
  const win = g as { dispatchEvent?: (e: Event) => boolean; CustomEvent?: unknown };
  const realDispatch = win.dispatchEvent;
  const realCustomEvent = win.CustomEvent;
  win.dispatchEvent = () => true;
  if (!realCustomEvent) win.CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
  const realLocation = g.location;
  g.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
  let blocks: unknown = { ok: true, blocks: [] };
  const realFetch = g.fetch;
  g.fetch = async (url: unknown) => {
    const u = String(url);
    if (u.includes('/soft-blocks')) {
      const b = blocks as { ok: boolean; blocks?: unknown[] };
      if (!b.ok) return { ok: false, status: 503, json: async () => ({}) } as Response;
      return { ok: true, status: 200, json: async () => ({ blocks: b.blocks, suggestion: {} }) } as Response;
    }
    return { ok: false, status: 500, json: async () => ({}) } as Response;
  };
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const cont = await import('../../../src/app/lib/space-member-continue');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const accountKey = await import('../../../src/app/lib/account-key');
    const cert = await import('../../../src/app/lib/account-key-cert');
    const keysStore = await import('../../../src/app/lib/identities/keys');
    const registry = await import('../../../src/app/lib/identities/registry');
    const haus = await import('../../../src/app/lib/identities/haus-identity');
    const helpers = await import('../../../src/app/lib/app-helpers');
    const { loadIdentity } = await import('../../../src/app/auth/identity');
    const ls = globalThis.localStorage;

    const T0 = '2026-01-01T00:00:00.000Z';
    const DAY = 86_400_000;
    interface Keys { deviceId: string; publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey }
    const makeKeys = async (): Promise<Keys> => {
      const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(kp.publicKeyJwk), publicKeyJwk: kp.publicKeyJwk, privateKeyJwk: kp.privateKeyJwk! };
    };
    const M = await makeKeys(); // the member's main profile
    const P = await makeKeys(); // the member's profile
    const F = await makeKeys(); // the founder
    const X = await makeKeys(); // a stranger
    const SP = 'space-4010t';
    const SO = 'space-4010t-other';

    // The member's device: main profile M with its account key, profile P beside it.
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: M.deviceId, displayName: 'Anna Muster', publicKeyJwk: M.publicKeyJwk, privateKeyJwk: M.privateKeyJwk, createdAt: T0, keyType: 'jwk', isMainDevice: true }));
    ls.setItem('aregoland_eudi_hash', 'hash-anna');
    ls.setItem('aregoland_al_id', 'AL-ANNA-0001');
    await accountKey.ensureAccountKey();
    await cert.ensureAccountKeyCert({ allowTouch: true });
    keysStore.writeIdentityKeys({ identityId: 'profile-P', deviceId: P.deviceId, publicKeyJwk: P.publicKeyJwk, privateKeyJwk: P.privateKeyJwk, eudiHash: 'hash-anna', profileRoot: P.deviceId, accountSecret: null } as never);
    registry.putIdentity({ id: 'profile-P', deviceIds: [P.deviceId], alId: 'AL-PIA-0007', nickname: 'Pia', avatar: null, createdAt: T0, hidden: false } as never);
    const toP = haus.ownIdentityForDevice(P.deviceId)!;
    const fromM = loadIdentity()!;

    const memberRow = (id: string, extra: Record<string, unknown> = {}) => ({
      deviceId: id, displayName: 'Anna Muster', role: 'admin', roles: ['admin', 'Kassenwart'], joinedAt: T0, updatedAt: T0,
      points: 42, rewardAwards: [{ id: 'aw-1', points: 42, at: T0 }], alId: 'AL-ANNA-0001', alIdAt: T0, roleGrant: { fake: true },
      memberDevices: { fake: true }, signalBundle: { fake: true }, is_child: false, ...extra,
    });
    const founderRow = { deviceId: F.deviceId, displayName: 'Fritz', role: 'founder', roles: ['founder'], joinedAt: T0, updatedAt: T0 };
    const house = (memberId: string, extra: Record<string, unknown> = {}) => ({
      id: SP, name: 'Sonnenweg', founderId: F.deviceId, members: [founderRow, memberRow(memberId)], removedMembers: [],
      channels: [{ id: 'ch-1', name: 'Allgemein', isGlobal: true, excludedMemberIds: [memberId] }, { id: 'ch-2', name: 'Leer' }],
      rooms: [
        { id: 'room-1', spaceId: SP, name: 'Garten', creatorId: memberId, moderatorId: memberId, memberIds: [F.deviceId, memberId], channels: [{ id: 'rc-1', name: 'x', excludedMemberIds: [memberId, F.deviceId] }], createdAt: T0 },
        { id: 'room-2', spaceId: SP, name: 'Keller', creatorId: F.deviceId, memberIds: [F.deviceId], createdAt: T0 },
      ],
      createdAt: T0, ...extra,
    });
    const houses = (...list: unknown[]) => JSON.stringify(list);

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const jwkOf = (id: string) => J([fromM, toP, X].find((k) => k.deviceId === id)?.publicKeyJwk ?? null);
    const sideOf = (id: string) => ({
      jwk: jwkOf(id),
      cert: cert.getAccountKeyCertSig(id),
      accountKey: J(accountKey.getAccountPublicKeyJwk(id)),
      name: helpers.ownShareableNameAs(id) ?? '',
      alId: helpers.ownAlIdAs(id) ?? null,
    });
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, o: { seed?: string; pending?: string | null; now?: number; blocks?: unknown } = {}) => {
      clock = o.now ?? FIXED_NOW;
      blocks = o.blocks ?? { ok: true, blocks: [] };
      if (o.seed !== undefined) ls.setItem('aregoland_spaces', o.seed);
      if (o.pending !== undefined) {
        if (o.pending === null) ls.removeItem('aregoland_space_continue_pending');
        else ls.setItem('aregoland_space_continue_pending', o.pending);
      }
      const seed = Object.fromEntries(STORES.map((k) => [k, ls.getItem(k)]));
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
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      const stores = Object.fromEntries(STORES.map((k) => [k, ls.getItem(k)]));
      const sides = Object.fromEntries([M, P, X].map((k) => [k.deviceId, sideOf(k.deviceId)]));
      const sid = typeof args.spaceId === 'string' ? args.spaceId : null;
      const hausId = sid ? haus.hausIdentity(sid)?.deviceId ?? null : null;
      const toDevice = 'toIdentityId' in args
        ? (args.toIdentityId === null ? loadIdentity()?.deviceId ?? null : (() => { const d = keysStore.readIdentityKeys(String(args.toIdentityId))?.deviceId; return d ? haus.ownIdentityForDevice(d)?.deviceId ?? null : null; })())
        : null;
      cases.push({ name, fn, args: argText(args), now: clock, seed, haus: hausId, toDevice, sides, blocks: J(o.blocks ?? { ok: true, blocks: [] }), signed, ret, stores });
      return ret;
    };

    // ── the canonical string and the message kinds ─────────────────────────
    for (const [label, a] of [['plain', [SP, M.deviceId, P.deviceId, FIXED_NOW]], ['a bar in an id', ['a|b', 'c|d', 'e', 1]], ['empty', ['', '', '', 0]]] as const) {
      await add(`canonical: ${label}`, 'spaceContinueCanonical', { spaceId: a[0], oldId: a[1], newId: a[2], at: a[3] }, () => cont.spaceContinueCanonical(a[0], a[1], a[2], a[3]));
    }
    for (const [label, p] of [['a statement', { kind: 'space-member-continue' }], ['an answer', { kind: 'space-member-continued' }], ['null', null], ['text', 'space-member-continue'], ['no kind', {}], ['a list', [1]]] as const) {
      await add(`is statement: ${label}`, 'isSpaceMemberContinueMessage', { p }, () => cont.isSpaceMemberContinueMessage(p));
      await add(`is answer: ${label}`, 'isSpaceMemberContinuedMessage', { p }, () => cont.isSpaceMemberContinuedMessage(p));
    }

    // ── the re-key ───────────────────────────────────────────────────────────
    const patch = { displayName: 'Pia', alId: 'AL-PIA-0007', at: '2026-10-21T12:00:00.000Z' };
    const rekey = (label: string, space: unknown, oldId: string, newId: string, p: Record<string, unknown> = patch) =>
      add(`re-key: ${label}`, 'continueMemberInSpace', { space, oldId, newId, patch: p }, () => cont.continueMemberInSpace(space as never, oldId, newId, p as never));
    await rekey('the member goes on as the profile', house(M.deviceId), M.deviceId, P.deviceId);
    await rekey('a house that asks for the full name keeps it', house(M.deviceId, { joinIdentityRequirement: 'fullName' }), M.deviceId, P.deviceId);
    await rekey('no name in the patch', house(M.deviceId), M.deviceId, P.deviceId, { at: patch.at });
    await rekey('no AL-ID in the patch', house(M.deviceId), M.deviceId, P.deviceId, { displayName: 'Pia', at: patch.at });
    await rekey('the row had no name', house(M.deviceId, { members: [founderRow, memberRow(M.deviceId, { displayName: '' })] }), M.deviceId, P.deviceId);
    await rekey('the new id already stood in the roster', house(M.deviceId, { members: [founderRow, memberRow(M.deviceId), { deviceId: P.deviceId, displayName: 'Alt', role: 'member', joinedAt: T0 }] }), M.deviceId, P.deviceId);
    await rekey('the new id was tombstoned', house(M.deviceId, { removedMembers: [{ deviceId: P.deviceId, removedAt: T0 }, { deviceId: X.deviceId, removedAt: T0 }] }), M.deviceId, P.deviceId);
    await rekey('the old id is no member', house(X.deviceId), M.deviceId, P.deviceId);
    await rekey('the same id', house(M.deviceId), M.deviceId, M.deviceId);
    await rekey('no new id', house(M.deviceId), M.deviceId, '');
    await rekey('a house without rooms and channels', { id: SO, name: 'Lauftreff', founderId: F.deviceId, members: [founderRow, memberRow(M.deviceId)] }, M.deviceId, P.deviceId);
    await rekey('a room naming both ids', house(M.deviceId, { rooms: [{ id: 'room-3', spaceId: SP, name: 'Beide', creatorId: F.deviceId, memberIds: [M.deviceId, P.deviceId, F.deviceId], createdAt: T0 }] }), M.deviceId, P.deviceId);
    await rekey('a name with spaces and emoji', house(M.deviceId), M.deviceId, P.deviceId, { displayName: '  Pia 🌻 ', at: patch.at });

    const pubOf = (k: { deviceId: string; publicKeyJwk?: JsonWebKey }) => ({ deviceId: k.deviceId, ...(k.publicKeyJwk ? { publicKeyJwk: k.publicKeyJwk } : {}) });
    // ── the statement ────────────────────────────────────────────────────────
    const seedHouses = houses(house(M.deviceId), { ...house(M.deviceId), id: SO, name: 'Lauftreff' });
    await add('build: the main profile goes on as the profile', 'buildContinueStatement', { spaceId: SP, from: pubOf(fromM), to: pubOf(toP) }, () => cont.buildContinueStatement({ spaceId: SP, from: fromM, to: toP }), { seed: seedHouses });
    const stmt = (await cont.buildContinueStatement({ spaceId: SP, from: fromM, to: toP }))!;
    const otherStmt = (await cont.buildContinueStatement({ spaceId: SO, from: fromM, to: toP }))!;
    await add('build: the profile goes back to the main profile', 'buildContinueStatement', { spaceId: SP, from: pubOf(toP), to: pubOf(fromM), now: FIXED_NOW - DAY }, () => cont.buildContinueStatement({ spaceId: SP, from: toP, to: fromM, now: FIXED_NOW - DAY }));
    await add('build: a side without a public key', 'buildContinueStatement', { spaceId: SP, from: pubOf(fromM), to: { deviceId: P.deviceId } }, () => cont.buildContinueStatement({ spaceId: SP, from: fromM, to: { ...toP, publicKeyJwk: undefined } as never }));
    await add('build: the stranger has no account key here', 'buildContinueStatement', { spaceId: SP, from: pubOf(fromM), to: pubOf(X) }, () => cont.buildContinueStatement({ spaceId: SP, from: fromM, to: { deviceId: X.deviceId, publicKeyJwk: X.publicKeyJwk } as never }));

    const verify = (label: string, msg: unknown, now?: number) =>
      add(`verify: ${label}`, 'verifyContinueStatement', { msg, now }, () => cont.verifyContinueStatement(msg as never, now ?? FIXED_NOW), { now: FIXED_NOW });
    await verify('both halves hold', stmt);
    await verify('a changed date', { ...stmt, at: stmt.at + 1 });
    await verify('another house', { ...stmt, space_id: SO });
    await verify('the old half signed into the new half', { ...stmt, next: { ...stmt.next, account_signature: stmt.old.account_signature } });
    await verify('a half from another statement', { ...stmt, next: otherStmt.next });
    await verify('a foreign certificate', { ...stmt, old: { ...stmt.old, account_key_cert: stmt.next.account_key_cert } });
    await verify('a foreign device key', { ...stmt, old: { ...stmt.old, identity_public_key_jwk: X.publicKeyJwk } });
    await verify('the halves swapped', { ...stmt, old: stmt.next, next: stmt.old });
    await verify('read an hour before it was made', stmt, FIXED_NOW - 3_600_000);
    await verify('read just inside the tolerance', stmt, FIXED_NOW - 4 * 60_000);
    await verify('read 31 days later', stmt, FIXED_NOW + 31 * DAY);
    await verify('read 29 days later', stmt, FIXED_NOW + 29 * DAY);
    await verify('the same id on both sides', { ...stmt, next: stmt.old });
    await verify('version 2', { ...stmt, v: 2 });
    await verify('no house', { ...stmt, space_id: '' });
    await verify('a stamp as text', { ...stmt, at: String(stmt.at) });
    await verify('no new half', { ...stmt, next: undefined });
    await verify('a numeric device id', { ...stmt, old: { ...stmt.old, device_id: 7 } });
    await verify('null', null);
    await verify('an over-long house id', { ...stmt, space_id: 'x'.repeat(5000) });

    // ── the pending list ─────────────────────────────────────────────────────
    const start = (label: string, spaceId: string, to: string | null, o: { seed?: string; pending?: string | null; blocks?: unknown; now?: number } = {}) =>
      add(`start: ${label}`, 'startSpaceContinuation', { spaceId, toIdentityId: to }, () => cont.startSpaceContinuation(spaceId, to), o);
    const activeBlock = { ok: true, blocks: [{ scope: 'space-post', scope_target: SP, status: 'active', expires_at: '2099-01-01T00:00:00Z' }] };
    await start('an own soft block in this house stops it', SP, 'profile-P', { seed: seedHouses, pending: null, blocks: activeBlock });
    await start('an expired block does not', SP, 'profile-P', { seed: seedHouses, pending: null, blocks: { ok: true, blocks: [{ scope: 'space-post', scope_target: SP, status: 'active', expires_at: '2020-01-01T00:00:00Z' }] } });
    const kept = ls.getItem('aregoland_space_continue_pending');
    await start('asked again, the same statement stays', SP, 'profile-P', { now: FIXED_NOW + 60_000 });
    await start('a block in another house does not stop it', SO, 'profile-P', { blocks: { ok: true, blocks: [{ scope: 'space-post', scope_target: SP, status: 'active', expires_at: '2099-01-01T00:00:00Z' }] } });
    await start('the block list does not answer', SP, 'profile-P', { pending: null, blocks: { ok: false } });
    await start('an unknown house', 'space-none', 'profile-P', { pending: null });
    await start('the same identity', SP, null, { pending: null });
    await start('an unknown profile', SP, 'profile-none', { pending: null });
    await start('the founder does not go this way', SP, 'profile-P', { seed: houses(house(M.deviceId, { founderId: M.deviceId })), pending: null });
    await start('a house without founder', SP, 'profile-P', { seed: houses(house(M.deviceId, { founderId: '' })), pending: null });
    await start('not a member there', SP, 'profile-P', { seed: houses(house(X.deviceId)), pending: null });
    const refused = JSON.stringify([{ ...JSON.parse(kept!)[0], refused: 'blocked' }]);
    await start('after a refusal a new statement is made', SP, 'profile-P', { seed: seedHouses, pending: refused, now: FIXED_NOW + DAY });

    await add('list: what is pending', 'listPendingContinuations', {}, () => cont.listPendingContinuations(), { pending: kept });
    await add('list: a broken store', 'listPendingContinuations', {}, () => cont.listPendingContinuations(), { pending: '{x' });
    await add('list: not a list', 'listPendingContinuations', {}, () => cont.listPendingContinuations(), { pending: '{"a":1}' });
    await add('list: nothing', 'listPendingContinuations', {}, () => cont.listPendingContinuations(), { pending: null });
    await add('of: the house', 'pendingContinuationOf', { spaceId: SP }, () => cont.pendingContinuationOf(SP), { pending: kept });
    await add('of: another house', 'pendingContinuationOf', { spaceId: SO }, () => cont.pendingContinuationOf(SO), { pending: kept });
    await add('dismiss: the house', 'dismissContinuation', { spaceId: SP }, () => cont.dismissContinuation(SP), { pending: kept });
    await add('dismiss: another house', 'dismissContinuation', { spaceId: SO }, () => cont.dismissContinuation(SO), { pending: kept });
    await add('dismiss: nothing pending', 'dismissContinuation', { spaceId: SP }, () => cont.dismissContinuation(SP), { pending: null });

    const send = (label: string, o: { seed?: string; pending?: string | null; now?: number }) =>
      add(`send: ${label}`, 'sendPendingContinuation', { spaceId: SP }, () => cont.sendPendingContinuation(SP), o);
    await send('pending, the founder not reachable', { seed: seedHouses, pending: kept });
    await send('nothing pending', { pending: null });
    await send('refused', { pending: refused });
    await send('older than 30 days: dropped', { pending: kept, now: FIXED_NOW + 31 * DAY });
    await send('a house without founder', { seed: houses(house(M.deviceId, { founderId: '' })), pending: kept });
    await send('the house is gone', { seed: '[]', pending: kept });
    registry.bindIdentity('profile-P', 'haus', SP);
    await send('the house already knows the new identity', { seed: seedHouses, pending: kept });
    registry.leaveBinding('haus', SP, 'Sonnenweg');

    for (const k of STORES) ls.removeItem(k);
    return {
      note: 'Card 6 member continue (4010t): every case is one web function of space-member-continue.ts with its arguments (args, each JSON text), the moment it ran (now), the stores before (seed) and after (stores), what the identities held after the run (sides: account key certificate, account key, name and AL-ID per device id), the soft-block answer (blocks), the strings signed in order (signed) and its answer (ret). The house sync to the founder leaves no trace here.',
      people: Object.fromEntries(Object.entries({ M, P, F, X }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.publicKeyJwk }])),
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    g.location = realLocation;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    win.CustomEvent = realCustomEvent;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 60) problems.push('house-member-continue: fewer cases than written');
  return problems;
}
