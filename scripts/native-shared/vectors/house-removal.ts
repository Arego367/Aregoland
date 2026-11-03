/**
 * House removal vectors (N2, 4011c; card 6 part 4, slice c — „du bist kein
 * Mitglied mehr", 1197): written by the web app's own functions in
 * `space-removal.ts` (the signed sentence, who may remove, issuing a removal
 * as the founder or as a member with a founder-signed role grant, the
 * receiver's check, whether the remover still holds the right here, whether a
 * re-join overrules it) and `space-removal-sync.ts` (the message's shape, the
 * proof book `aregoland_space_removal_proofs` with its newest-per-device rule
 * and its cap of 50, the current proof that a re-join forgets, and the
 * receive path's decision: ignored, remembered, purged).
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text, absent = `undefined`), the moment (`now`), the stores before
 * (`seed`: the houses and the proof book, raw text), this device as the
 * signing path sees it (`device`: signer, sibling, cert — as the roles
 * vectors record them), the strings the account key signed (`signed`), its
 * answer (`ret`, JSON text, or `throws <name>`) and the proof book after
 * (`book`). Sending and the purge's own work stay on the web; a `purged`
 * outcome is the web's to carry out. Keys, certificates and signatures are
 * real (card 2, `env.ts`' deterministic nonce).
 *
 * Since 4011c these functions are adapters over the core
 * (`core/src/cards/house/removal.rs`), so writing this file runs the core —
 * the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_removal.rs`).
 */
import { installEnv, FIXED_NOW } from './env';
import { makeIndexedDB } from '../../../tests/harness/fake-indexeddb.mjs';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const BOOK = 'aregoland_space_removal_proofs';

export async function build() {
  const env = installEnv('house-removal-4011c');
  // The purge of a house reaches the IndexedDB stores (vault, media): the full stand-in.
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
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const rm = await import('../../../src/app/lib/space-removal');
    const rs = await import('../../../src/app/lib/space-removal-sync');
    const roles = await import('../../../src/app/lib/space-role-signature');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const { getAccountPublicKeyJwk } = await import('../../../src/app/lib/account-key');
    const { hausIdentity } = await import('../../../src/app/lib/identities/haus-identity');
    const { localFounderId, founderSiblingPersona } = await import('../../../src/app/lib/founder-signing');
    const ls = globalThis.localStorage;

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
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-removal vectors: no cert');
    };
    const F = await person();   // the founder
    const A = await person();   // an admin by grant
    const M = await person();   // a member
    const N = await person();   // another member
    const X = await person();   // a stranger
    const S = 'space-4011-removal';
    const S2 = 'space-4011-other';
    const NOW = FIXED_NOW;
    const DAY = 86_400_000;
    const iso = (ms: number) => new RealDate(ms).toISOString();
    const CR = [{ name: 'Ordner', permissions: { removeMembers: true } }, { name: 'Gast2', permissions: { removeMembers: false } }];
    const row = (p: Person | string, roles: string[], extra: Record<string, unknown> = {}) => ({ deviceId: typeof p === 'string' ? p : p.deviceId, displayName: 'N', role: roles[0] ?? 'member', roles, joinedAt: iso(NOW - 30 * DAY), ...extra });
    const house = (members: unknown[], extra: Record<string, unknown> = {}) => ({ id: S, name: 'Haus', founderId: F.deviceId, members, customRoles: CR, ...extra });
    const seedHouses = (...hs: unknown[]) => ls.setItem('aregoland_spaces', JSON.stringify(hs));

    // Grants: the founder makes A admin, N an „Ordner", M a „Gast2".
    await actAs(F);
    seedHouses(house([row(F, ['founder'])]));
    const grantA = await roles.createRoleGrant({ spaceId: S, targetDeviceId: A.deviceId, roles: ['admin'], now: NOW - 10 * DAY });
    const grantN = await roles.createRoleGrant({ spaceId: S, targetDeviceId: N.deviceId, roles: ['Ordner'], now: NOW - 10 * DAY });
    const grantM = await roles.createRoleGrant({ spaceId: S, targetDeviceId: M.deviceId, roles: ['Gast2'], now: NOW - 10 * DAY });
    if (!grantA || !grantN || !grantM) throw new Error('house-removal vectors: no grants');
    const roster = [row(F, ['founder']), row(A, ['admin'], { roleGrant: grantA }), row(M, ['Gast2'], { roleGrant: grantM }), row(N, ['Ordner'], { roleGrant: grantN })];

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, o: { now?: number; space?: string } = {}) => {
      clock = o.now ?? NOW;
      const sp = o.space ?? S;
      const seed = { aregoland_spaces: ls.getItem('aregoland_spaces'), [BOOK]: ls.getItem(BOOK) };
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
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      cases.push({ name, fn, args: argText(args), now: clock, seed, device, signed, ret, book: ls.getItem(BOOK) });
      return ret && !ret.startsWith('throws') ? JSON.parse(ret) : null;
    };

    // ── the sentence and the right ──────────────────────────────────────────
    for (const [label, r] of [
      ['a removal', { space_id: S, removed_device_id: M.deviceId, founder_id: F.deviceId, remover_id: F.deviceId, removed_at: NOW }],
      ['members missing', { space_id: S }],
      ['odd types', { space_id: 5, removed_device_id: null, founder_id: ['a', 'b'], remover_id: { x: 1 }, removed_at: 1.5e21 }],
      ['a pipe in an id', { space_id: 'a|b', removed_device_id: 'c', founder_id: 'd', remover_id: 'e', removed_at: -0 }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`canonical: ${label}`, 'spaceRemovalCanonical', { r }, () => rm.spaceRemovalCanonical(r as never));
    }
    for (const [label, rl, crs] of [
      ['admin', ['admin'], undefined], ['founder', ['founder'], undefined], ['a custom role with the right', ['Ordner'], CR], ['one without', ['Gast2'], CR],
      ['an unknown role', ['Lehrer'], CR], ['none', [], CR], ['no list', undefined, CR], ['no table', ['Ordner'], undefined],
      ['the right as a text', ['T'], [{ name: 'T', permissions: { removeMembers: 'yes' } }]], ['no permissions', ['T'], [{ name: 'T' }]],
    ] as Array<[string, unknown, unknown]>) {
      await add(`may remove: ${label}`, 'rolesMayRemoveMembers', { roles: rl, customRoles: crs }, () => rm.rolesMayRemoveMembers(rl as never, crs as never));
    }

    // ── issuing ─────────────────────────────────────────────────────────────
    seedHouses(house(roster));
    await actAs(F);
    const byF = await add('create: the founder removes a member', 'createSpaceRemoval', { args: { spaceId: S, removedDeviceId: M.deviceId, founderId: F.deviceId, now: NOW - 1000 } },
      () => rm.createSpaceRemoval({ spaceId: S, removedDeviceId: M.deviceId, founderId: F.deviceId, now: NOW - 1000 }));
    await add('create: the clock default', 'createSpaceRemoval', { args: { spaceId: S, removedDeviceId: N.deviceId, founderId: F.deviceId } },
      () => rm.createSpaceRemoval({ spaceId: S, removedDeviceId: N.deviceId, founderId: F.deviceId }));
    await add('create: the founder never', 'createSpaceRemoval', { args: { spaceId: S, removedDeviceId: F.deviceId, founderId: F.deviceId } },
      () => rm.createSpaceRemoval({ spaceId: S, removedDeviceId: F.deviceId, founderId: F.deviceId }));
    await add('create: no one named', 'createSpaceRemoval', { args: { spaceId: S, removedDeviceId: '', founderId: F.deviceId } },
      () => rm.createSpaceRemoval({ spaceId: S, removedDeviceId: '', founderId: F.deviceId }));
    await add('create: no founder named', 'createSpaceRemoval', { args: { spaceId: S, removedDeviceId: M.deviceId, founderId: '' } },
      () => rm.createSpaceRemoval({ spaceId: S, removedDeviceId: M.deviceId, founderId: '' }));
    await actAs(A);
    const byA = await add('create: the admin with his grant', 'createSpaceRemoval', { args: { spaceId: S, removedDeviceId: M.deviceId, founderId: F.deviceId, myGrant: grantA, now: NOW - 2000 } },
      () => rm.createSpaceRemoval({ spaceId: S, removedDeviceId: M.deviceId, founderId: F.deviceId, myGrant: grantA as never, now: NOW - 2000 }));
    await add('create: the admin without a grant', 'createSpaceRemoval', { args: { spaceId: S, removedDeviceId: M.deviceId, founderId: F.deviceId } },
      () => rm.createSpaceRemoval({ spaceId: S, removedDeviceId: M.deviceId, founderId: F.deviceId }));
    await actAs(N);
    const byN = await add('create: an „Ordner" with his grant', 'createSpaceRemoval', { args: { spaceId: S, removedDeviceId: M.deviceId, founderId: F.deviceId, myGrant: grantN, now: NOW - 3000 } },
      () => rm.createSpaceRemoval({ spaceId: S, removedDeviceId: M.deviceId, founderId: F.deviceId, myGrant: grantN as never, now: NOW - 3000 }));
    await actAs(M);
    const byM = await add('create: a „Gast2" with his grant (signed, no right)', 'createSpaceRemoval', { args: { spaceId: S, removedDeviceId: N.deviceId, founderId: F.deviceId, myGrant: grantM, now: NOW - 4000 } },
      () => rm.createSpaceRemoval({ spaceId: S, removedDeviceId: N.deviceId, founderId: F.deviceId, myGrant: grantM as never, now: NOW - 4000 }));
    await actAs(null);
    await add('create: no identity', 'createSpaceRemoval', { args: { spaceId: S, removedDeviceId: M.deviceId, founderId: F.deviceId } },
      () => rm.createSpaceRemoval({ spaceId: S, removedDeviceId: M.deviceId, founderId: F.deviceId }));
    if (!byF || !byA || !byN || !byM) throw new Error('house-removal vectors: no removals');

    // ── the receiver's check ────────────────────────────────────────────────
    const exp = (o: Record<string, unknown> = {}) => ({ spaceId: S, founderId: F.deviceId, removedDeviceId: M.deviceId, customRoles: CR, ...o });
    const forge = (r: Record<string, unknown>, k: string, v: unknown) => ({ ...r, [k]: v });
    const verify = (label: string, r: unknown, e: Record<string, unknown>) =>
      add(`verify: ${label}`, 'verifySpaceRemoval', { removal: r, expected: e }, () => rm.verifySpaceRemoval(r as never, e as never));
    await verify('the founder\'s', byF, exp());
    await verify('the admin\'s', byA, exp());
    await verify('the „Ordner"\'s with the local table', byN, exp());
    await verify('the „Ordner"\'s without the local table', byN, exp({ customRoles: undefined }));
    await verify('a role without the right', byM, exp({ removedDeviceId: N.deviceId }));
    await verify('another house', byF, exp({ spaceId: S2 }));
    await verify('another founder', byF, exp({ founderId: X.deviceId }));
    await verify('no founder known', byF, exp({ founderId: undefined }));
    await verify('about someone else', byF, exp({ removedDeviceId: N.deviceId }));
    await verify('the founder removed', forge(byF, 'removed_device_id', F.deviceId), exp({ removedDeviceId: F.deviceId }));
    await verify('from the future', byF, exp({ now: NOW - 1000 - 6 * 60_000 }));
    await verify('just inside the tolerance', byF, exp({ now: NOW - 1000 - 5 * 60_000 }));
    await verify('a moved stamp', forge(byF, 'removed_at', NOW - 5000), exp());
    await verify('a stamp no number', forge(byF, 'removed_at', String(NOW)), exp());
    await verify('no remover', forge(byF, 'remover_id', ''), exp());
    await verify('version 2', forge(byF, 'v', 2), exp());
    await verify('a forged signature', forge(byF, 'account_signature', byA.account_signature), exp());
    await verify('the admin without his grant', forge(byA, 'remover_grant', undefined), exp());
    await verify('the admin with another\'s grant', forge(byA, 'remover_grant', grantN), exp());
    await verify('a stranger\'s key', forge(byF, 'remover_account_key_jwk', X.acctPub), exp());
    await verify('none', null, exp());
    await verify('no expected house', byF, exp({ spaceId: '' }));

    // ── the right here, a re-join ───────────────────────────────────────────
    for (const [label, r, local] of [
      ['the founder', byF, { founderId: F.deviceId, members: roster, customRoles: CR }],
      ['the admin in the roster', byA, { founderId: F.deviceId, members: roster, customRoles: CR }],
      ['the admin demoted here', byA, { founderId: F.deviceId, members: [row(F, ['founder']), row(A, ['member'])], customRoles: CR }],
      ['the admin gone here', byA, { founderId: F.deviceId, members: [row(F, ['founder'])], customRoles: CR }],
      ['a custom role, no table', byN, { founderId: F.deviceId, members: roster }],
      ['no founder here', byF, { founderId: undefined, members: roster, customRoles: CR }],
      ['by a device of the admin\'s list', { remover_id: 'a-2' }, { founderId: F.deviceId, members: [row(A, ['admin'], { memberDevices: { devices: [{ deviceId: 'a-2' }] } })] }],
      ['the role field only', { remover_id: 'old' }, { founderId: F.deviceId, members: [{ deviceId: 'old', role: 'admin' }] }],
    ] as Array<[string, unknown, unknown]>) {
      await add(`right here: ${label}`, 'removerHoldsRightLocally', { removal: r, local }, () => rm.removerHoldsRightLocally(r as never, local as never));
    }
    for (const [label, member] of [
      ['no member', undefined], ['joined before', { joinedAt: iso(NOW - DAY) }], ['joined after: re-join wins', { joinedAt: iso(NOW) }],
      ['the same moment', { joinedAt: iso(NOW - 1000) }], ['updated after', { joinedAt: iso(NOW - DAY), updatedAt: iso(NOW) }], ['no stamps', {}],
      ['junk stamps', { joinedAt: 'gestern', updatedAt: '' }], ['a date only', { joinedAt: '2026-12-01' }],
    ] as Array<[string, unknown]>) {
      await add(`current: ${label}`, 'removalIsCurrent', { removal: { removed_at: NOW - 1000 }, member }, () => rm.removalIsCurrent({ removed_at: NOW - 1000 }, member as never));
    }

    // ── the message ─────────────────────────────────────────────────────────
    for (const [label, p] of [
      ['a removal', { kind: 'space-removal', space_id: S, removal: byF }], ['another kind', { kind: 'space-death', space_id: S, removal: byF }],
      ['no house', { kind: 'space-removal', space_id: '', removal: byF }], ['no removal', { kind: 'space-removal', space_id: S }],
      ['the removal a text', { kind: 'space-removal', space_id: S, removal: 'x' }], ['null', null], ['an array', [1]],
    ] as Array<[string, unknown]>) {
      await add(`message: ${label}`, 'isSpaceRemovalMessage', { payload: p }, () => rs.isSpaceRemovalMessage(p));
    }

    // ── the proof book ──────────────────────────────────────────────────────
    ls.removeItem(BOOK);
    await add('book: remember the founder\'s', 'rememberSpaceRemoval', { removal: byF }, () => rs.rememberSpaceRemoval(byF as never));
    await add('book: an older one changes nothing', 'rememberSpaceRemoval', { removal: byA }, () => rs.rememberSpaceRemoval(byA as never));
    const newer = forge(byF, 'removed_at', NOW);
    await add('book: a newer one replaces it', 'rememberSpaceRemoval', { removal: newer }, () => rs.rememberSpaceRemoval(newer as never));
    await add('book: no house', 'rememberSpaceRemoval', { removal: forge(byF, 'space_id', '') }, () => rs.rememberSpaceRemoval(forge(byF, 'space_id', '') as never));
    await add('book: get', 'getSpaceRemoval', { spaceId: S, deviceId: M.deviceId }, () => rs.getSpaceRemoval(S, M.deviceId));
    await add('book: get nothing', 'getSpaceRemoval', { spaceId: S, deviceId: N.deviceId }, () => rs.getSpaceRemoval(S, N.deviceId));
    await add('book: current, still out', 'currentSpaceRemoval', { spaceId: S, deviceId: M.deviceId }, () => rs.currentSpaceRemoval(S, M.deviceId));
    seedHouses(house([...roster.filter((m) => m.deviceId !== M.deviceId), row(M, ['member'], { joinedAt: iso(NOW + 1000) })]));
    await add('book: current, re-joined: forgotten', 'currentSpaceRemoval', { spaceId: S, deviceId: M.deviceId }, () => rs.currentSpaceRemoval(S, M.deviceId), { now: NOW + 2000 });
    seedHouses(house(roster));
    ls.removeItem(BOOK);
    for (let i = 0; i < 52; i++) {
      const r = forge(forge(byF, 'removed_device_id', `d${String(i).padStart(2, '0')}`), 'removed_at', NOW - 100_000 + i * 7 % 53 * 100);
      await add(`book: flood ${i}`, 'rememberSpaceRemoval', { removal: r }, () => rs.rememberSpaceRemoval(r as never));
    }
    await add('book: forget the house', 'forgetSpaceRemovals', { spaceId: S }, () => rs.forgetSpaceRemovals(S));
    await add('book: forget nothing', 'forgetSpaceRemovals', { spaceId: S2 }, () => rs.forgetSpaceRemovals(S2));
    ls.setItem(BOOK, '[1]');
    await add('book: a list stored', 'getSpaceRemoval', { spaceId: S, deviceId: M.deviceId }, () => rs.getSpaceRemoval(S, M.deviceId));
    ls.setItem(BOOK, 'kaputt');
    await add('book: broken text', 'rememberSpaceRemoval', { removal: byF }, () => rs.rememberSpaceRemoval(byF as never));

    // ── the receive path ────────────────────────────────────────────────────
    const msg = (r: unknown, sp = S) => ({ kind: 'space-removal', space_id: sp, removal: r });
    const apply = async (label: string, as: Person, m: unknown, envelope: string, sender?: string, o: { now?: number } = {}) => {
      await actAs(as);
      return add(`apply: ${label}`, 'applyIncomingSpaceRemoval', { message: m, expectedSpaceId: envelope, myDeviceId: as.deviceId, senderDeviceId: sender },
        () => rs.applyIncomingSpaceRemoval(m as never, envelope, as.deviceId, sender), o);
    };
    ls.removeItem(BOOK);
    seedHouses(house(roster));
    await apply('about someone else: remembered', N, msg(byF), S, F.deviceId);
    await apply('from a stranger', N, msg(byF), S, X.deviceId);
    await apply('from a member answering with his book', N, msg(byF), S, A.deviceId);
    await apply('the sender not given', N, msg(byF), S);
    await apply('another envelope', N, msg(byF), S2, F.deviceId);
    await apply('the record of another house', N, msg(forge(byF, 'space_id', S2)), S, F.deviceId);
    await apply('a forged notice', N, msg(forge(byF, 'account_signature', byA.account_signature)), S, F.deviceId);
    await apply('a remover without the right here', N, msg(byM), S, M.deviceId);
    seedHouses(house([row(F, ['founder']), row(A, ['member']), row(M, ['Gast2']), row(N, ['Ordner'], { roleGrant: grantN })]));
    await apply('the admin demoted here', N, msg(byA), S, A.deviceId);
    seedHouses(house(roster));
    await apply('an unknown house', N, msg(byF, 'space-unknown'), 'space-unknown', F.deviceId);
    seedHouses(house([...roster.filter((m) => m.deviceId !== M.deviceId), row(M, ['member'], { joinedAt: iso(NOW + 1000) })]));
    await apply('about me, re-joined after it', M, msg(byF), S, F.deviceId, { now: NOW + 2000 });
    seedHouses(house(roster));
    await apply('about me: purged', M, msg(byF), S, F.deviceId);

    for (const k of [BOOK, 'aregoland_spaces']) ls.removeItem(k);
    await actAs(null);
    return {
      note: 'Card 6 house removal (4011c): every case is one web function of space-removal.ts / space-removal-sync.ts with its arguments (args, each JSON text), the moment (now), the stores before (seed), this device for the signing path (device: signer, founder, sibling, cert), the strings it signed (signed), its answer (ret, JSON text or "throws <name>") and the proof book after (book). A purged outcome is carried out by the web.',
      people: Object.fromEntries(Object.entries({ F, A, M, N, X }).map(([k, p]) => [k, { id: p.deviceId }])),
      cases,
    };
  } finally {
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
  if (!Array.isArray(doc.cases) || doc.cases.length < 120) problems.push('house-removal: fewer cases than written');
  for (const want of ['"purged"', '"remembered"', '"ignored"']) {
    if (!doc.cases.some((c) => c.ret === want)) problems.push(`house-removal: no ${want} outcome`);
  }
  return problems;
}
