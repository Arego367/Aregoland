/**
 * House cloud, slice b (N2, 4015b; card 6 part 8b): the download area's
 * signatures, written by the web app's own functions in
 * `space-download-signature.ts` — the house's seal over one download entry
 * (its canonical string, issuing it as the founder, the founder's other
 * device or a delegate, the receiver's check against the expected founder, the
 * entry and its content, with the delegation at the seal's moment and — for a
 * new seal — now), the account-bound entitlement to a bound entry (the same
 * paths, the account id that must be the account key's fingerprint, the
 * wrapped key bound in the signature, the expiry), who may sign here, and the
 * account key's canonical form and id.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text, absent = `undefined`), the moment it ran (`now`) and its answer
 * (`ret`, JSON text, or `throws <name>`). A record-making case also carries
 * what it read of this device (`device`: the house identity with its account
 * key as JSON text, the sibling persona, the certificate) and the strings it
 * signed (`signed`). The signature checks are the core's own (card 2).
 *
 * Since 4015b these functions are adapters over the core
 * (`core/src/cards/house/download_seals.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_download_seals.rs`). The ECDSA signatures come
 * from the writer's deterministic nonce (`env.ts`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('house-download-seals-4015b');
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
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  const realFetch = g.fetch;
  g.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const roles = await import('../../../src/app/lib/space-role-signature');
    const sig = await import('../../../src/app/lib/space-download-signature');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const { getAccountPublicKeyJwk } = await import('../../../src/app/lib/account-key');
    const { hausIdentity } = await import('../../../src/app/lib/identities/haus-identity');
    const { founderSiblingPersona } = await import('../../../src/app/lib/founder-signing');
    const ls = globalThis.localStorage;

    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey }
    const person = async (): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk! };
    };
    const actAs = async (p: Person | null) => {
      if (!p) { for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert']) ls.removeItem(k); return; }
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.removeItem('aregoland_account_key_cert');
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-download-seals vectors: no cert');
    };
    const F = await person();   // founder
    const D = await person();   // delegate with the room-rights power
    const M = await person();   // delegate with the role power only
    const K = await person();   // the entitled account (its account key)
    const X = await person();   // a stranger
    const S = 'space-4015-downloads';
    const S2 = 'space-4015-nebenan';
    const NOW = FIXED_NOW;
    const DAY = 86_400_000;
    const iso = (ms: number) => new RealDate(ms).toISOString();
    const HASH = 'ab'.repeat(32);

    await actAs(F);
    const delRooms = await roles.createRoleDelegation({ spaceId: S, delegateDeviceId: D.deviceId, capabilities: [roles.CAP_ASSIGN_ROLES, roles.CAP_ASSIGN_ROOM_RIGHTS], now: NOW - 5 * DAY });
    const delRolesOnly = await roles.createRoleDelegation({ spaceId: S, delegateDeviceId: M.deviceId, now: NOW - 5 * DAY });
    const revokeD = await roles.createRoleDelegation({ spaceId: S, delegateDeviceId: D.deviceId, capabilities: [], now: NOW - DAY });
    if (!delRooms || !delRolesOnly || !revokeD) throw new Error('house-download-seals vectors: no delegation');
    const KID = await deriveDeviceIdFromJwk(K.acctPub);

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        return J(await run());
      } catch (e) {
        return `throws ${(e as Error).name}`;
      }
    };
    /** One web function, as `p` at `now`. */
    const add = async (name: string, fn: string, as: Person | null, args: Record<string, unknown>, run: () => unknown, now = NOW) => {
      clock = now;
      await actAs(as);
      const identity = as ? hausIdentity(S) : null;
      const device = {
        signer: identity ? JSON.stringify({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, accountKeyJwk: getAccountPublicKeyJwk(identity.deviceId) }) : null,
        sibling: J(identity && identity.deviceId !== F.deviceId ? founderSiblingPersona(S, F.deviceId) : null),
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
      const ret = await answer(run);
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      cases.push({ name, fn, args: argText(args), now: clock, device, signed, ret });
      return ret && !ret.startsWith('throws') ? JSON.parse(ret) : null;
    };

    // ── the seal ─────────────────────────────────────────────────────────────
    const sealArgs = (extra: Record<string, unknown> = {}) => ({
      spaceId: S, entryId: 'dl-1', contentHash: HASH, sizeBytes: 1234, fileName: 'Plan | 2026.pdf', version: '1.4.2', access: 'open', founderId: F.deviceId, sealedAt: iso(NOW - 2 * DAY), ...extra,
    });
    const mkSeal = (name: string, as: Person | null, a: Record<string, unknown>) =>
      add(`seal: ${name}`, 'createSpaceDownloadSeal', as, { args: a }, () => sig.createSpaceDownloadSeal(a as never));
    const sF = await mkSeal('the founder', F, sealArgs());
    const sFb = await mkSeal('the founder, bound, a name with quotes and umlauts', F, sealArgs({ entryId: 'dl-2', access: 'bound', fileName: 'Übung "A".mp4', version: '' }));
    const sD = await mkSeal('the delegate with the room power', D, sealArgs({ entryId: 'dl-3', sealedAt: iso(NOW - 3 * DAY), delegation: delRooms }));
    const sM = await mkSeal('a delegate with the role power only signs (and is refused later)', M, sealArgs({ entryId: 'dl-4', delegation: delRolesOnly }));
    await mkSeal('the founder, the clock\'s moment', F, sealArgs({ sealedAt: undefined, allowTouch: false }));
    for (const [label, as, a] of [
      ['an upper-case hash', F, sealArgs({ contentHash: HASH.toUpperCase() })], ['a short hash', F, sealArgs({ contentHash: 'ab' })], ['no hash', F, sealArgs({ contentHash: undefined })],
      ['a negative size', F, sealArgs({ sizeBytes: -1 })], ['a size as text', F, sealArgs({ sizeBytes: '12' })], ['no size', F, sealArgs({ sizeBytes: null })],
      ['no entry', F, sealArgs({ entryId: '' })], ['no founder', F, sealArgs({ founderId: '' })], ['no house', F, sealArgs({ spaceId: '' })],
      ['not the founder, no delegation', X, sealArgs()], ['a delegation that names someone else', D, sealArgs({ delegation: delRolesOnly })],
      ['no identity', null, sealArgs()], ['an unreadable moment', F, sealArgs({ sealedAt: 'gestern' })], ['no name and no version', F, sealArgs({ fileName: undefined, version: null })],
    ] as Array<[string, Person | null, Record<string, unknown>]>) {
      await mkSeal(label, as, a);
    }
    for (const [label, s0] of [
      ['founder', sF], ['delegate', sD], ['bound', sFb],
      ['odd fields', { space_id: S, entry_id: 5, founder_id: F.deviceId, content_hash: null, size_bytes: undefined, access: ['a', 'b'], file_name: { a: 1 }, version: 7, sealed_at: 'x' }],
      ['a numeric issuer', { ...sF, issuer_id: 5 }], ['an empty issuer', { ...sF, issuer_id: '' }], ['nothing', {}],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`seal canonical: ${label}`, 'spaceDownloadSealCanonical', null, { s: s0 }, () => sig.spaceDownloadSealCanonical(s0 as never));
    }
    const exp = { spaceId: S, founderId: F.deviceId, now: NOW };
    const forged = (r: Record<string, unknown>, k: string, v: unknown) => ({ ...r, [k]: v });
    const sealChecks: Array<[string, unknown, Record<string, unknown>]> = [
      ['the founder\'s', sF, { ...exp, entryId: 'dl-1', contentHash: HASH, sizeBytes: 1234, access: 'open', fileName: 'Plan | 2026.pdf', version: '1.4.2' }],
      ['bound', sFb, { ...exp, access: 'bound' }], ['bound read as open', sFb, { ...exp, access: 'open' }],
      ['another entry expected', sF, { ...exp, entryId: 'dl-9' }], ['another content expected', sF, { ...exp, contentHash: 'cd'.repeat(32) }],
      ['another size expected', sF, { ...exp, sizeBytes: 1235 }], ['size 0 expected', sF, { ...exp, sizeBytes: 0 }],
      ['another name expected', sF, { ...exp, fileName: 'Plan.pdf' }], ['another version expected', sF, { ...exp, version: '1.4.3' }], ['an empty name expected', sF, { ...exp, fileName: '' }],
      ['a forged hash', forged(sF, 'content_hash', 'cd'.repeat(32)), exp], ['a forged size', forged(sF, 'size_bytes', 1), exp], ['a forged name', forged(sF, 'file_name', 'Virus.exe'), exp],
      ['a forged access', forged(sF, 'access', 'bound'), exp], ['an unknown access', forged(sF, 'access', 'secret'), exp], ['a forged entry', forged(sF, 'entry_id', 'dl-9'), exp],
      ['an upper-case hash', forged(sF, 'content_hash', HASH.toUpperCase()), exp], ['a size as text', forged(sF, 'size_bytes', '1234'), exp], ['a negative size', forged(sF, 'size_bytes', -1), exp],
      ['a name as number', forged(sF, 'file_name', 5), exp], ['no version', forged(sF, 'version', undefined), exp], ['no entry', forged(sF, 'entry_id', ''), exp],
      ['v 2', forged(sF, 'v', 2), exp], ['a stamp unreadable', forged(sF, 'sealed_at', 'x'), exp], ['a stamp as number', forged(sF, 'sealed_at', NOW), exp],
      ['from the future', sF, { ...exp, now: NOW - 2 * DAY - 6 * 60_000 }], ['just inside the tolerance', sF, { ...exp, now: NOW - 2 * DAY - 5 * 60_000 }],
      ['another house', sF, { ...exp, spaceId: S2 }], ['another founder', sF, { ...exp, founderId: X.deviceId }],
      ['a signature from another seal', forged(sF, 'account_signature', sFb?.account_signature), exp],
      ['the founder\'s key swapped', forged(sF, 'founder_account_key_jwk', X.acctPub), exp],
      ['the delegate\'s', sD, exp], ['the delegate\'s, his withdrawal known', sD, { ...exp, knownDelegations: [revokeD] }],
      ['the delegate\'s, withdrawal known, kept', sD, { ...exp, knownDelegations: [revokeD], grandfathered: true }],
      ['the delegate\'s, his delegation expired by now', sD, { ...exp, now: NOW + 40 * DAY }], ['the delegate\'s, kept after expiry', sD, { ...exp, now: NOW + 40 * DAY, grandfathered: true }],
      ['the delegate\'s without its delegation', forged(sD, 'delegation', undefined), exp], ['the delegate\'s with another\'s delegation', forged(sD, 'delegation', delRolesOnly), exp],
      ['the delegate\'s read as the founder\'s', forged(sD, 'issuer_id', undefined), exp], ['an issuer that is the founder', forged(sD, 'issuer_id', F.deviceId), exp],
      ['the role power only', sM, exp], ['null', null, exp], ['a list', [sF], exp], ['a text', 'seal', exp],
    ];
    for (const [label, s0, ex] of sealChecks) {
      await add(`seal verify: ${label}`, 'verifySpaceDownloadSeal', null, { seal: s0, expected: ex }, () => sig.verifySpaceDownloadSeal(s0 as never, ex as never));
    }

    // ── the entitlement ─────────────────────────────────────────────────────
    const entArgs = (extra: Record<string, unknown> = {}) => ({
      spaceId: S, entryId: 'dl-2', accountId: KID, accountPublicKeyJwk: K.acctPub, keyId: 'key-1', wrappedKey: 'UFdDdjEtd3JhcHBlZA==', grantedAt: iso(NOW - DAY), expiresAt: null, founderId: F.deviceId, ...extra,
    });
    const mkEnt = (name: string, as: Person | null, a: Record<string, unknown>) =>
      add(`grant: ${name}`, 'createSpaceDownloadEntitlement', as, { args: a }, () => sig.createSpaceDownloadEntitlement(a as never));
    const eF = await mkEnt('the founder', F, entArgs());
    const eFx = await mkEnt('the founder, with an expiry', F, entArgs({ expiresAt: iso(NOW + 10 * DAY) }));
    const eD = await mkEnt('the delegate with the room power', D, entArgs({ delegation: delRooms, grantedAt: iso(NOW - 2 * DAY) }));
    await mkEnt('the founder, the clock\'s moment', F, entArgs({ grantedAt: undefined, expiresAt: undefined, allowTouch: true }));
    for (const [label, as, a] of [
      ['an account id of another key', F, entArgs({ accountId: X.deviceId })], ['no account key', F, entArgs({ accountPublicKeyJwk: null })],
      ['no key id', F, entArgs({ keyId: '' })], ['no wrapped key', F, entArgs({ wrappedKey: '' })], ['no account id', F, entArgs({ accountId: '' })],
      ['an unreadable expiry', F, entArgs({ expiresAt: 'bald' })], ['an unreadable moment', F, entArgs({ grantedAt: 'gestern' })],
      ['not the founder, no delegation', X, entArgs()], ['a delegation that names someone else', D, entArgs({ delegation: delRolesOnly })],
      ['no identity', null, entArgs()], ['no entry', F, entArgs({ entryId: '' })], ['a junk account key', F, entArgs({ accountPublicKeyJwk: { kty: 'EC' } })],
    ] as Array<[string, Person | null, Record<string, unknown>]>) {
      await mkEnt(label, as, a);
    }
    for (const [label, e0] of [
      ['founder', eF], ['delegate', eD], ['with an expiry', eFx],
      ['odd fields', { space_id: S, entry_id: 'e', founder_id: F.deviceId, account_id: 5, account_public_key_jwk: 'k', key_id: null, wrapped_key: undefined, granted_at: 'x', expires_at: undefined }],
      ['a key with extra fields', { ...eF, account_public_key_jwk: { y: K.acctPub.y, x: K.acctPub.x, crv: 'P-256', kty: 'EC', ext: true, key_ops: ['verify'] } }],
      ['nothing', {}],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`grant canonical: ${label}`, 'spaceDownloadEntitlementCanonical', null, { e: e0 }, () => sig.spaceDownloadEntitlementCanonical(e0 as never));
    }
    const entChecks: Array<[string, unknown, Record<string, unknown>]> = [
      ['the founder\'s', eF, { ...exp, entryId: 'dl-2', accountId: KID }], ['another entry expected', eF, { ...exp, entryId: 'dl-1' }], ['another account expected', eF, { ...exp, accountId: X.deviceId }],
      ['with an expiry', eFx, exp], ['past its expiry', eFx, { ...exp, now: NOW + 11 * DAY }],
      ['a forged expiry', forged(eFx, 'expires_at', null), exp], ['an expiry as number', forged(eF, 'expires_at', NOW + DAY), exp], ['an unreadable expiry', forged(eF, 'expires_at', 'bald'), exp], ['no expiry field', forged(eF, 'expires_at', undefined), exp],
      ['the wrapped key swapped', forged(eF, 'wrapped_key', 'b3RoZXI='), exp], ['the account key swapped, id kept', forged(eF, 'account_public_key_jwk', X.acctPub), exp],
      ['account id and key both swapped', { ...eF, account_public_key_jwk: X.acctPub, account_id: X.deviceId }, exp],
      ['a forged key id', forged(eF, 'key_id', 'key-2'), exp], ['no key id', forged(eF, 'key_id', ''), exp], ['no wrapped key', forged(eF, 'wrapped_key', ''), exp],
      ['an account key as text', forged(eF, 'account_public_key_jwk', 'k'), exp], ['no account id', forged(eF, 'account_id', ''), exp],
      ['v 2', forged(eF, 'v', 2), exp], ['a stamp unreadable', forged(eF, 'granted_at', 'x'), exp],
      ['from the future', eF, { ...exp, now: NOW - DAY - 6 * 60_000 }], ['another house', eF, { ...exp, spaceId: S2 }], ['another founder', eF, { ...exp, founderId: X.deviceId }],
      ['the delegate\'s', eD, exp], ['the delegate\'s, his withdrawal known', eD, { ...exp, knownDelegations: [revokeD] }],
      ['the delegate\'s, withdrawal known, kept', eD, { ...exp, knownDelegations: [revokeD], grandfathered: true }],
      ['the delegate\'s read as the founder\'s', forged(eD, 'issuer_id', undefined), exp], ['an issuer that is the founder', forged(eD, 'issuer_id', F.deviceId), exp],
      ['a seal offered as an entitlement', sF, exp], ['null', null, exp], ['a list', [eF], exp],
    ];
    for (const [label, e0, ex] of entChecks) {
      await add(`grant verify: ${label}`, 'verifySpaceDownloadEntitlement', null, { ent: e0, expected: ex }, () => sig.verifySpaceDownloadEntitlement(e0 as never, ex as never));
    }

    // ── who may sign; the account key ───────────────────────────────────────
    for (const [label, a] of [
      ['the founder', { spaceId: S, founderId: F.deviceId, roleDelegations: [delRooms], myDeviceId: F.deviceId, now: NOW }],
      ['the delegate with the room power', { spaceId: S, founderId: F.deviceId, roleDelegations: [delRooms, delRolesOnly], myDeviceId: D.deviceId, now: NOW }],
      ['the delegate after the withdrawal', { spaceId: S, founderId: F.deviceId, roleDelegations: [revokeD], myDeviceId: D.deviceId, now: NOW }],
      ['the delegate after expiry', { spaceId: S, founderId: F.deviceId, roleDelegations: [delRooms], myDeviceId: D.deviceId, now: NOW + 40 * DAY }],
      ['a delegate with the role power only', { spaceId: S, founderId: F.deviceId, roleDelegations: [delRolesOnly], myDeviceId: M.deviceId, now: NOW }],
      ['a delegation of another house', { spaceId: S2, founderId: F.deviceId, roleDelegations: [delRooms], myDeviceId: D.deviceId, now: NOW }],
      ['junk delegations', { spaceId: S, founderId: F.deviceId, roleDelegations: 'x', myDeviceId: D.deviceId, now: NOW }],
      ['nobody', { spaceId: S, founderId: F.deviceId, roleDelegations: [], myDeviceId: '', now: NOW }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`signer: ${label}`, 'resolveSpaceDownloadSigner', null, { args: a }, () => sig.resolveSpaceDownloadSigner(a as never));
    }
    for (const [label, k] of [
      ['an account key', K.acctPub], ['with extra fields in another order', { y: K.acctPub.y, ext: true, x: K.acctPub.x, kty: 'EC', crv: 'P-256' }],
      ['partial', { kty: 'EC', x: 'abc' }], ['null', null], ['undefined', undefined], ['a text', 'key'], ['empty', {}],
    ] as Array<[string, unknown]>) {
      await add(`account pub: ${label}`, 'canonicalAccountPub', null, { jwk: k }, () => sig.canonicalAccountPub(k as never));
      await add(`account id: ${label}`, 'accountIdFromAccountKey', null, { jwk: k }, () => sig.accountIdFromAccountKey(k as never));
    }

    await actAs(null);
    return {
      note: 'Card 6 house cloud, slice b (4015b): every case is one web function of space-download-signature.ts with its arguments (args, each JSON text), the moment it ran (now) and its answer (ret, JSON text or "throws <name>"). Record-making cases add what the function read of this device (device: signer as JSON text, sibling as JSON text, cert) and the strings it signed (signed). The signature checks are card 2\'s.',
      people: Object.fromEntries(Object.entries({ F, D, M, K, X }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.idPub, accountJwk: p.acctPub }])),
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null }>;
  const any = (what: string, ok: (c: { fn: string; ret: string | null }) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-download-seals: no case where ${what}`);
  };
  any('a seal was issued', (c) => c.fn === 'createSpaceDownloadSeal' && (c.ret ?? 'null') !== 'null');
  any('a seal held', (c) => c.fn === 'verifySpaceDownloadSeal' && c.ret === 'true');
  any('a seal was refused', (c) => c.fn === 'verifySpaceDownloadSeal' && c.ret === 'false');
  any('an entitlement was issued', (c) => c.fn === 'createSpaceDownloadEntitlement' && (c.ret ?? 'null') !== 'null');
  any('an entitlement held', (c) => c.fn === 'verifySpaceDownloadEntitlement' && c.ret === 'true');
  any('an entitlement was refused', (c) => c.fn === 'verifySpaceDownloadEntitlement' && c.ret === 'false');
  any('a delegate may sign', (c) => c.fn === 'resolveSpaceDownloadSigner' && (c.ret ?? '').includes('"allowed":true,"delegation":{'));
  if (cases.length < 140) problems.push(`house-download-seals: only ${cases.length} cases`);
  return problems;
}
