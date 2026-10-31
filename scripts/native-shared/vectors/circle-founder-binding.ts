/**
 * Circle founder-binding vectors (N2, 4010g; card 11.35 „group id carries its
 * founder"): written by the web app's own functions in
 * `group-founder-binding.ts` — the anchor in a bound group id (the
 * fingerprint of the founder's account key), the members digest, the founder
 * proof's canonical string, building it for an own group, its check against
 * the anchor (the key fits the anchor, the signature covers the string, the
 * stamp is not ahead), the clock-only question, the one verdict every mirror
 * writer asks and the role a member is written with.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text, absent = `undefined`), the moment it ran (`now`), this device as it
 * stood (`identity`, `account`: the stored texts) and its answer (`ret`, JSON
 * text, or `throws <name>`), and the strings the account key signed
 * (`signed`).
 *
 * Since 4010g these functions are adapters over the core
 * (`core/src/cards/circle/founder_binding.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_circle_founder_binding.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('circle-founder-binding-4010g');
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
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const fb = await import('../../../src/app/lib/group-founder-binding');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const ls = globalThis.localStorage;

    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey; anchor: string }
    const person = async (): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk!, anchor: await deriveDeviceIdFromJwk(acct.publicKeyJwk) };
    };
    const actAs = (p: Person | null) => {
      for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert']) ls.removeItem(k);
      if (!p) return;
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
    };
    const F = await person();
    const M = await person();
    const X = await person();
    const G = `group-g${F.anchor}${'a1'.repeat(12)}`;
    const GX = `group-g${X.anchor}${'b2'.repeat(12)}`;

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, o: { now?: number } = {}) => {
      clock = o.now ?? FIXED_NOW;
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
      cases.push({ name, fn, args: argText(args), now: clock, identity: ls.getItem('aregoland_identity'), account: ls.getItem('aregoland_account_key'), signed, ret });
      return ret && !ret.startsWith('throws') ? JSON.parse(ret) : null;
    };

    // ── the anchor ───────────────────────────────────────────────────────────
    for (const id of [G, GX, `group-g${F.anchor}`, `group-g${'X'.repeat(24)}${'a1'.repeat(12)}`, `group-g${F.anchor.toUpperCase()}${'a1'.repeat(12)}`, 'group-1234', 'fg-abc', '', `group-g${F.anchor}${'a1'.repeat(12)}extra`]) {
      await add(`anchor of ${id.slice(0, 20)}…${id.length}`, 'founderAnchorOf', { groupId: id }, () => fb.founderAnchorOf(id));
    }
    for (const [label, jwk] of [['an account key', F.acctPub], ['none', null], ['junk', { kty: 'EC', x: 'nope' }]] as Array<[string, unknown]>) {
      await add(`key anchor: ${label}`, 'accountKeyAnchor', { jwk }, () => fb.accountKeyAnchor(jwk as never));
    }

    // ── the members digest and the canonical string ──────────────────────────
    const members = [
      { deviceId: M.deviceId, displayName: 'Mia', role: 'member' }, { deviceId: F.deviceId, displayName: 'Fritz, „der Gründer"', role: 'owner', avatar: 'data:x' },
      { deviceId: 'zz', displayName: undefined }, null, { deviceId: '' }, { deviceId: 5 }, { deviceId: 'aa', role: 7 },
    ];
    for (const [label, list] of [['a list', members], ['empty', []], ['none', undefined], ['another order', [...members].reverse()]] as Array<[string, unknown]>) {
      await add(`digest input: ${label}`, 'membersDigestInput', { members: list }, () => fb.membersDigestInput(list as never));
      await add(`digest: ${label}`, 'membersDigest', { members: list }, () => fb.membersDigest(list as never));
    }
    await add('canonical', 'groupFounderCanonical', { p: { group_id: G, founder_member_id: F.deviceId, members_digest: 'abc', issued_at: FIXED_NOW } },
      () => fb.groupFounderCanonical({ group_id: G, founder_member_id: F.deviceId, members_digest: 'abc', issued_at: FIXED_NOW }));

    // ── building and checking ────────────────────────────────────────────────
    actAs(F);
    const proof = await add('build: the founder', 'buildGroupFounderProof', { args: { groupId: G, founderMemberId: F.deviceId, members, issuedAt: FIXED_NOW - 1000 } },
      () => fb.buildGroupFounderProof({ groupId: G, founderMemberId: F.deviceId, members: members as never, issuedAt: FIXED_NOW - 1000 }));
    const later = await add('build: the clock', 'buildGroupFounderProof', { args: { groupId: G, founderMemberId: F.deviceId, members: [] } },
      () => fb.buildGroupFounderProof({ groupId: G, founderMemberId: F.deviceId, members: [] }));
    for (const [label, a] of [
      ['an unbound group', { groupId: 'group-1234', founderMemberId: F.deviceId, members: [] }], ['no member id', { groupId: G, founderMemberId: '', members: [] }],
      ['another founder\'s group', { groupId: GX, founderMemberId: F.deviceId, members: [] }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`build: ${label}`, 'buildGroupFounderProof', { args: a }, () => fb.buildGroupFounderProof(a as never));
    }
    actAs(null);
    await add('build: no account key', 'buildGroupFounderProof', { args: { groupId: G, founderMemberId: F.deviceId, members: [] } }, () => fb.buildGroupFounderProof({ groupId: G, founderMemberId: F.deviceId, members: [] }));
    if (!proof || !later) throw new Error('circle-founder-binding vectors: no proof');
    actAs(M);
    const forge = (k: string, v: unknown) => ({ ...proof, [k]: v });
    for (const [label, p, id, now] of [
      ['genuine', proof, G, FIXED_NOW], ['another group', proof, GX, FIXED_NOW], ['an unbound group', proof, 'group-1234', FIXED_NOW],
      ['the group id inside changed', forge('group_id', GX), G, FIXED_NOW], ['the digest changed', forge('members_digest', '00'), G, FIXED_NOW],
      ['the founder changed', forge('founder_member_id', M.deviceId), G, FIXED_NOW], ['another key', forge('founder_account_key_jwk', X.acctPub), G, FIXED_NOW],
      ['a forged signature', forge('account_signature', later.account_signature), G, FIXED_NOW], ['ahead of time', proof, G, FIXED_NOW - 1000 - 6 * 60_000],
      ['just inside the tolerance', proof, G, FIXED_NOW - 1000 - 5 * 60_000], ['version 2', forge('v', 2), G, FIXED_NOW], ['the stamp text', forge('issued_at', String(FIXED_NOW)), G, FIXED_NOW],
      ['no signature', forge('account_signature', ''), G, FIXED_NOW], ['null', null, G, FIXED_NOW], ['a WebAuthn signature', forge('account_signature', `WA1:${proof.account_signature}`), G, FIXED_NOW],
    ] as Array<[string, unknown, string, number]>) {
      await add(`verify: ${label}`, 'verifyGroupFounderProof', { raw: p, groupId: id }, () => fb.verifyGroupFounderProof(p, id), { now });
      await add(`stamp ahead: ${label}`, 'founderProofOnlyStampAhead', { raw: p, groupId: id, now }, () => fb.founderProofOnlyStampAhead(p, id, now), { now });
    }

    // ── the verdict and the mirror role ──────────────────────────────────────
    const ev = (label: string, a: Record<string, unknown>) => add(`verdict: ${label}`, 'evaluateGroupFounderBinding', { args: a }, () => fb.evaluateGroupFounderBinding(a as never));
    const v1 = await ev('attested and newer', { groupId: G, members, proof, localProofAt: 0 });
    await ev('attested, not newer', { groupId: G, members, proof, localProofAt: FIXED_NOW });
    const v2 = await ev('another list', { groupId: G, members: [], proof });
    await ev('unbound', { groupId: 'group-1234', members, proof });
    const v3 = await ev('no proof', { groupId: G, members, proof: null });
    await ev('a forged rider is dropped', { groupId: G, members, proof: { ...proof, owner_handover: [{ v: 1, group_id: G, from: F.deviceId, to: M.deviceId, sig: 'x' }] } });
    await ev('an empty rider', { groupId: G, members, proof: { ...proof, owner_handover: [] } });
    for (const [label, verdict] of [['accepted', v1], ['another list', v2], ['rejected', v3], ['unbound', { kind: 'unbound' }]] as Array<[string, unknown]>) {
      for (const m of [{ deviceId: F.deviceId, role: 'member' }, { deviceId: M.deviceId, role: 'owner' }, { deviceId: 'x' }]) {
        await add(`role ${label}: ${m.deviceId.slice(0, 6)} ${m.role ?? '-'}`, 'mirrorRoleFor', { verdict, member: m }, () => fb.mirrorRoleFor(verdict as never, m as never));
      }
    }

    // ── own anchor, the key for an anchor, new ids ───────────────────────────
    actAs(F);
    for (const [label, a] of [['own', F.anchor], ['another', X.anchor], ['none', '']] as Array<[string, string]>) {
      await add(`own anchor: ${label}`, 'isOwnAnchor', { anchor: a }, () => fb.isOwnAnchor(a));
    }
    for (const [label, id] of [['own', G], ['another', GX], ['unbound', 'group-1234']] as Array<[string, string]>) {
      await add(`my group: ${label}`, 'isMyBoundGroup', { groupId: id }, () => fb.isMyBoundGroup(id));
    }
    for (const [label, anchor, jwk] of [['the same key', F.anchor, F.acctPub], ['another key', F.anchor, X.acctPub], ['no key', F.anchor, null], ['no anchor', '', F.acctPub]] as Array<[string, string, unknown]>) {
      await add(`key fits: ${label}`, 'founderKeyFitsAnchor', { anchor, accountKeyJwk: jwk }, () => fb.founderKeyFitsAnchor(anchor, jwk as never));
    }
    await add('new id: own', 'generateBoundGroupId', {}, async () => {
      const id = await fb.generateBoundGroupId();
      return id ? { prefix: id.slice(0, 7), anchor: id.slice(7, 31) === F.anchor, length: id.length } : null;
    });
    await add('move target: twice the same', 'deriveBoundGroupIdFor', { oldGroupId: 'group-1234' }, async () => {
      const a = await fb.deriveBoundGroupIdFor('group-1234');
      const b = await fb.deriveBoundGroupIdFor('group-1234');
      const c = await fb.deriveBoundGroupIdFor('group-5678');
      return { a, same: a === b, other: c !== a };
    });
    await add('move target: no old id', 'deriveBoundGroupIdFor', { oldGroupId: '' }, () => fb.deriveBoundGroupIdFor(''));
    actAs(null);
    await add('new id: no account key', 'generateBoundGroupId', {}, () => fb.generateBoundGroupId());
    for (const [k, v] of [['FOUNDER_ANCHOR_HEX', fb.FOUNDER_ANCHOR_HEX], ['FUTURE_TOLERANCE_MS', fb.FUTURE_TOLERANCE_MS]] as Array<[string, number]>) await add(k, k, {}, () => v);

    actAs(null);
    return {
      note: 'Card 11 founder binding (4010g): every case is one web function of group-founder-binding.ts with its arguments (args, each JSON text), the moment it ran (now), this device as it stood (identity, account: the stored texts), the strings it signed (signed) and its answer (ret, JSON text or "throws <name>"). New ids are written as their shape; the move target derives from the account key.',
      people: Object.fromEntries(Object.entries({ F, M, X }).map(([k, p]) => [k, { id: p.deviceId, anchor: p.anchor, accountJwk: p.acctPub }])),
      cases,
    };
  } finally {
    g.Date = RealDate;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 60) problems.push('circle-founder-binding: fewer cases than written');
  return problems;
}
