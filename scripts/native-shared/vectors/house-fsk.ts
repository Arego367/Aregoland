/**
 * The house's FSK, slice g (N2, 4016g; card 6 part 9g), written by the web
 * app's own functions in `space-fsk-grant.ts`, `space-fsk-rule.ts` and
 * `space-fsk-load.ts`: the level set a grant may carry (too long, unknown,
 * unordered), its canonical string, the levels a house may be granted, the
 * founder's signed grant (issued, its stamp after the previous one, refused
 * for a member, without an identity, for an empty set), the receiver's check
 * (another house or founder, levels not in canonical order, a stamp in the
 * future, a forged signature), whether the stored grant is current, which
 * grant stands after a sync (the newer one, the floor of the local one, a
 * forged one kept out), whether a stored house fails this device's FSK
 * (member or not, through another device of the account or the identity the
 * house knows me as, public or private, no known level) and which houses the
 * purge above the own FSK takes.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text) and its answer (`ret`, JSON text; a throw is `{"throws": name}`).
 * What the function read of this device stands in `device` (the signer, the
 * certificate, as JSON text), the strings it signed in `signed`; the account's
 * other devices (`roster`) and the device a house knows me as (`haus`) beside.
 *
 * Since 4016g these functions are adapters over the core
 * (`core/src/cards/house/space_fsk.rs`), so writing this file runs the core —
 * the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_fsk.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('house-fsk-4016g');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  const PinnedDate = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(FIXED_NOW);
      else super(...(args as [number]));
    }
    static now() { return FIXED_NOW; }
  } as DateConstructor;
  g.Date = PinnedDate;
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    // The people first: the modules below draw from the stream as they load.
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey }
    const person = async (): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk! };
    };
    const F = await person();
    const M = await person();
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const grant = await import('../../../src/app/lib/space-fsk-grant');
    const rule = await import('../../../src/app/lib/space-fsk-rule');
    const { loadSpaces } = await import('../../../src/app/lib/spaces-domain');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const { getAccountPublicKeyJwk } = await import('../../../src/app/lib/account-key');
    const { hausIdentity, hausDeviceId } = await import('../../../src/app/lib/identities/haus-identity');
    const { getAccountRoster } = await import('../../../src/app/lib/account-devices');
    const ls = globalThis.localStorage;

    const actAs = async (p: Person | null) => {
      for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert']) ls.removeItem(k);
      if (!p) return;
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-fsk vectors: no cert');
    };
    const NOW = FIXED_NOW;
    const DAY = 86_400_000;
    const S = 'space-4016-fsk';
    const S2 = 'space-4016-fsk-other';

    type Case = { name: string; fn: string; args: Record<string, string | null>; ret: string | null; device?: Record<string, string | null>; signed?: Array<[string, string]>; spaces?: string };
    const cases: Case[] = [];
    const argText = (a: Record<string, unknown>) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, J(v)]));
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        return J(await run());
      } catch (e) {
        return JSON.stringify({ throws: (e as Error)?.name ?? 'Error' });
      }
    };
    /** A pure function. */
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown) => {
      cases.push({ name, fn, args: argText(args), ret: await answer(run) });
    };
    /** A function that signs or checks a signature, as `as`. */
    const signing = async (name: string, fn: string, as: Person | null, args: Record<string, unknown>, run: () => unknown) => {
      await actAs(as);
      const identity = hausIdentity(S);
      const device: Record<string, string | null> = {
        signer: identity && as ? JSON.stringify({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, accountKeyJwk: getAccountPublicKeyJwk(identity.deviceId) }) : null,
        sibling: null,
        cert: identity && as ? await ensureAccountKeyCert({ allowTouch: false }, identity.deviceId) : null,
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
      const ret = await answer(run);
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      cases.push({ name, fn, args: argText(args), ret, device, signed });
      return ret && !ret.includes('"throws"') ? JSON.parse(ret) : null;
    };

    // ── the level set ───────────────────────────────────────────────────────
    const sets: unknown[] = [[0, 6, 12, 16, 18], [18], [12, 16, 18], [18, 12, 16], [16, 16, 18], [0, 6, 12, 16, 18, 18], [7], [], ['12', 18], [12, null, 18], 12, 7, 0, '12', null, undefined, { 0: 12 }, true, [6, 6, 6, 6, 6, 6]];
    for (const v of sets) await add(`levels: ${JSON.stringify(v)}`, 'canonicalFskLevels', { value: v }, () => grant.canonicalFskLevels(v));
    for (const gr of [{ space_id: S, founder_id: 'f', issued_at: 5, levels: [12, 16, 18] }, { space_id: 'a|b', founder_id: '', issued_at: 1.5, levels: [] }, { space_id: S, founder_id: 'f', issued_at: 1e21, levels: [18] }])
      await add(`canonical: ${JSON.stringify(gr).slice(0, 60)}`, 'spaceFskCanonical', { g: gr }, () => grant.spaceFskCanonical(gr as never));
    for (const sp of [{ fskLevels: [12, 16, 18] }, { fsk: 12 }, { fsk: 7 }, { fskLevels: [99], fsk: 16 }, {}, { fskLevels: 'x', fsk: 'y' }, { fsk: 0 }, null])
      await add(`grantable: ${JSON.stringify(sp)}`, 'grantableFskLevels', { space: sp }, () => grant.grantableFskLevels(sp as never));

    // ── the founder's grant ─────────────────────────────────────────────────
    const house = (extra: Record<string, unknown> = {}) => ({ id: S, name: 'Haus', founderId: F.deviceId, visibility: 'public', members: [{ deviceId: F.deviceId, role: 'founder' }, { deviceId: M.deviceId, role: 'member' }], ...extra });
    ls.setItem('aregoland_spaces', JSON.stringify([house()]));
    const create = (name: string, as: Person | null, a: Record<string, unknown>) => signing(`grant: ${name}`, 'createSpaceFskGrant', as, { args: a }, () => grant.createSpaceFskGrant(a as never));
    const g1 = await create('the founder', F, { spaceId: S, levels: [12, 16, 18], founderId: F.deviceId, issuedAt: NOW - DAY });
    const g2 = await create('a newer one', F, { spaceId: S, levels: [16, 18], founderId: F.deviceId, issuedAt: NOW - 60_000 });
    await create('after the previous one', F, { spaceId: S, levels: 12, founderId: F.deviceId, issuedAt: NOW - DAY, previousIssuedAt: NOW });
    await create('the clock', F, { spaceId: S, levels: [18, 0], founderId: F.deviceId });
    await create('a previous stamp that is no number', F, { spaceId: S, levels: [18], founderId: F.deviceId, issuedAt: NOW, previousIssuedAt: 'x' });
    await create('no levels', F, { spaceId: S, levels: [7], founderId: F.deviceId });
    await create('too many levels', F, { spaceId: S, levels: [0, 6, 12, 16, 18, 18], founderId: F.deviceId });
    await create('a member', M, { spaceId: S, levels: [18], founderId: F.deviceId });
    await create('no identity', null, { spaceId: S, levels: [18], founderId: F.deviceId });
    await create('no house', F, { spaceId: '', levels: [18], founderId: F.deviceId });
    await create('no founder', F, { spaceId: S, levels: [18], founderId: '' });
    const gFuture = await create('in the future', F, { spaceId: S, levels: [18], founderId: F.deviceId, issuedAt: NOW + DAY });
    const gOther = await create('for another house', F, { spaceId: S2, levels: [18], founderId: F.deviceId, issuedAt: NOW - DAY });

    // ── the receiver's check ────────────────────────────────────────────────
    const ex = { spaceId: S, founderId: F.deviceId, now: NOW };
    const verify = (name: string, gr: unknown, e: unknown) => signing(`verify: ${name}`, 'verifySpaceFskGrant', M, { grant: gr, expected: e }, () => grant.verifySpaceFskGrant(gr as never, e as never));
    await verify('genuine', g1, ex);
    await verify('without a now', g1, { spaceId: S, founderId: F.deviceId });
    await verify('another house expected', g1, { ...ex, spaceId: S2 });
    await verify('another founder expected', g1, { ...ex, founderId: M.deviceId });
    await verify('no founder expected', g1, { ...ex, founderId: undefined });
    await verify('levels changed', { ...g1, levels: [0, 6, 12, 16, 18] }, ex);
    await verify('levels unordered', { ...g1, levels: [18, 16, 12] }, ex);
    await verify('levels a number', { ...g1, levels: 12 }, ex);
    await verify('stamp changed', { ...g1, issued_at: g1.issued_at + 1 }, ex);
    await verify('stamp a text', { ...g1, issued_at: String(g1.issued_at) }, ex);
    await verify('version 2', { ...g1, v: 2 }, ex);
    await verify('in the future', gFuture, ex);
    await verify('in the future, read a day later', gFuture, { ...ex, now: NOW + DAY });
    await verify('another house\'s grant', gOther, ex);
    await verify('the member\'s key in it', { ...g1, founder_account_key_jwk: M.acctPub }, ex);
    await verify('nothing', null, ex);

    // ── current, and which grant stands ─────────────────────────────────────
    for (const [name, sp] of [
      ['current', house({ fskLevels: [12, 16, 18], fskGrant: g1 })],
      ['from the floor', house({ fsk: 12, fskGrant: g1 })],
      ['levels moved on', house({ fskLevels: [16, 18], fskGrant: g1 })],
      ['another house', house({ id: S2, fskLevels: [12, 16, 18], fskGrant: g1 })],
      ['another founder', house({ founderId: M.deviceId, fskLevels: [12, 16, 18], fskGrant: g1 })],
      ['no grant', house({ fskLevels: [12, 16, 18] })],
      ['a grant without levels', house({ fskLevels: [12, 16, 18], fskGrant: { ...g1, levels: [7] } })],
      ['nothing', null],
    ] as Array<[string, unknown]>) await add(`current: ${name}`, 'spaceFskGrantIsCurrent', { space: sp }, () => grant.spaceFskGrantIsCurrent(sp as never));
    const resolve = (name: string, a: Record<string, unknown>) => signing(`resolve: ${name}`, 'resolveIncomingSpaceFskGrant', M, { args: a }, () => grant.resolveIncomingSpaceFskGrant(a as never));
    const base = { spaceId: S, founderId: F.deviceId, now: NOW };
    await resolve('a newer one comes', { ...base, localGrant: g1, incomingGrant: g2 });
    await resolve('an older one comes', { ...base, localGrant: g2, incomingGrant: g1 });
    await resolve('the same one again', { ...base, localGrant: g1, incomingGrant: g1 });
    await resolve('none here yet', { ...base, incomingGrant: g1 });
    await resolve('none comes', { ...base, localGrant: g1 });
    await resolve('a forged newer one', { ...base, localGrant: g1, incomingGrant: { ...g2, levels: [0, 6, 12, 16, 18] } });
    await resolve('a newer one of another house', { ...base, localGrant: g1, incomingGrant: gOther });
    await resolve('a local one of another founder, older comes', { ...base, localGrant: { ...g2, founder_id: M.deviceId }, incomingGrant: g1 });
    await resolve('a broken local one keeps its floor', { ...base, localGrant: { ...g2, levels: [7] }, incomingGrant: g1 });
    await resolve('a broken local one, newer comes', { ...base, localGrant: { ...g1, levels: [7] }, incomingGrant: g2 });
    await resolve('an incoming stamp that is a text', { ...base, localGrant: g1, incomingGrant: { ...g2, issued_at: String(g2.issued_at) } });
    await resolve('no founder known', { spaceId: S, founderId: undefined, now: NOW, localGrant: g1, incomingGrant: g2 });
    await resolve('from the future', { ...base, localGrant: g1, incomingGrant: gFuture });

    // ── the own-FSK rule and the purge above it ─────────────────────────────
    await actAs(M);
    const me = M.deviceId;
    const roster = getAccountRoster().map((d) => d.deviceId);
    const stranger = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, founderId: 'x', visibility: 'public', fsk: 18, members: [{ deviceId: 'x', role: 'founder' }], ...extra });
    const rows: Array<[string, unknown]> = [
      ['a public 18 house of others', stranger('s-18')],
      ['a public 12 house of others', stranger('s-12', { fsk: 12 })],
      ['a public house with a set', stranger('s-set', { fskLevels: [0, 6] })],
      ['a public house with a broken set', stranger('s-broken', { fskLevels: [7], fsk: 6 })],
      ['a private 18 house', stranger('s-private', { visibility: 'private' })],
      ['no visibility', stranger('s-novis', { visibility: undefined })],
      ['a house I am in', stranger('s-mine', { members: [{ deviceId: me }] })],
      ['a house my other device is in', stranger('s-other-device', { members: [{ deviceId: 'y', memberDevices: { devices: [{ deviceId: me }] } }] })],
      ['no members', stranger('s-nomembers', { members: undefined })],
      ['no fsk', stranger('s-nofsk', { fsk: undefined })],
      ['no id', stranger('', { id: undefined })],
    ];
    const haus: Record<string, string | null> = {};
    for (const [, sp] of rows) {
      const id = (sp as { id?: string }).id;
      if (id) haus[id] = hausDeviceId(id);
    }
    for (const lvl of [6, 12, 16, 18, null, 0, 14, 21]) { // 14, 21: 5022
      for (const [name, sp] of rows) await add(`rule: ${name} at ${lvl}`, 'storedSpaceFailsOwnFsk', { space: sp, myDeviceId: me, ownLevel: lvl }, () => rule.storedSpaceFailsOwnFsk(sp as never, me, lvl));
    }
    await add('rule: no device', 'storedSpaceFailsOwnFsk', { space: rows[0][1], myDeviceId: null, ownLevel: 6 }, () => rule.storedSpaceFailsOwnFsk(rows[0][1] as never, null, 6));
    await add('rule: a member that is nothing', 'storedSpaceFailsOwnFsk', { space: stranger('s-null', { members: [null] }), myDeviceId: me, ownLevel: 6 }, () => rule.storedSpaceFailsOwnFsk(stranger('s-null', { members: [null] }) as never, me, 6));
    // The purge's choice over the stored houses (`purgeSpacesAboveOwnFsk` before it purges).
    const stored = JSON.stringify(rows.map(([, sp]) => sp));
    ls.setItem('aregoland_spaces', stored);
    for (const lvl of [6, 12, 18, null, 14, 21]) { // 14, 21: 5022
      const c: Case = { name: `purge: at ${lvl}`, fn: 'spacesAboveOwnFsk', args: argText({ myDeviceId: me, ownLevel: lvl }), ret: await answer(() => (lvl === null ? [] : loadSpaces().filter((s) => rule.storedSpaceFailsOwnFsk(s, me, lvl)).map((s) => s.id))), spaces: stored };
      cases.push(c);
    }
    cases.push({ name: 'purge: no device', fn: 'spacesAboveOwnFsk', args: argText({ myDeviceId: null, ownLevel: 6 }), ret: '[]', spaces: stored });
    ls.removeItem('aregoland_spaces');
    await actAs(null);
    return {
      note: 'Card 6 FSK, slice g (4016g): every case is one web function of space-fsk-grant.ts, space-fsk-rule.ts or the choice of space-fsk-load.ts with its arguments (args, each JSON text) and its answer (ret, JSON text; a throw is {"throws": name}); `device` is what a signing case read of this device (signer and certificate as JSON text), `signed` the strings it signed; `roster` the account\'s other devices, `haus` the device each house knows me as; `spaces` the stored houses a purge case read.',
      roster,
      haus,
      cases,
    };
  } finally {
    g.Date = RealDate;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null }>;
  const any = (what: string, ok: (c: (typeof cases)[number]) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-fsk: no case where ${what}`);
  };
  any('a grant was issued', (c) => c.fn === 'createSpaceFskGrant' && (c.ret ?? '').includes('account_signature'));
  any('a genuine grant held', (c) => c.fn === 'verifySpaceFskGrant' && c.ret === 'true');
  any('a forged grant was refused', (c) => c.fn === 'verifySpaceFskGrant' && c.ret === 'false');
  any('the incoming grant won', (c) => c.fn === 'resolveIncomingSpaceFskGrant' && (c.ret ?? '').includes('"incoming"'));
  any('a house failed the FSK', (c) => c.fn === 'storedSpaceFailsOwnFsk' && c.ret === 'true');
  if (cases.length < 100) problems.push(`house-fsk: only ${cases.length} cases`);
  return problems;
}
