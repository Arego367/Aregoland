/**
 * Circle group actor proof vectors (N2, 4010w; card 6 part 3, slice 6b, the
 * account proof a second device carries for a group action, 1477/1606f/1673):
 * written by the web app's own functions in `group-actor-proof.ts` — the
 * member proof (an account's member entry acts through this device) and the
 * founder proof (this device acts for the anchor in a bound group's id):
 * building them, checking them, stamping a group packet, learning them from a
 * received packet into the proven pairs, and the founder's readiness.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text), this device as it stood (`identity`, `account`, `cert`, `roster`:
 * the stored texts), the group member lists (`groups`), the strings signed in
 * order (`signed`), its answer (`ret`) and the proven pairs and founder
 * actors after it (`pairs`, `founders`: what `provenKinshipPairs` and
 * `isProvenFounderActor` answer for the cases' groups and devices).
 *
 * Since 4010w these functions are adapters over the core
 * (`core/src/cards/house/group_actor.rs`), so writing this file runs the core
 * — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_circle_group_actor.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('circle-group-actor-4010w');
  const g = globalThis as Record<string, unknown>;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const actor = await import('../../../src/app/lib/group-actor-proof');
    const fb = await import('../../../src/app/lib/group-founder-binding');
    const groups = await import('../../../src/app/lib/menschen-group-members');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import('../../../src/app/auth/crypto');
    const ls = globalThis.localStorage;

    const CERT_DOMAIN = 'aregoland-account-key-cert:v1:';
    const canonicalPub = (jwk: JsonWebKey) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
    interface Device { deviceId: string; publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey; accountKeyCert: string }
    interface Account { pub: JsonWebKey; priv: JsonWebKey }
    const account = async (): Promise<Account> => {
      const a = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { pub: a.publicKeyJwk, priv: a.privateKeyJwk! };
    };
    const device = async (acct: Account): Promise<Device> => {
      const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const deviceId = await deriveDeviceIdFromJwk(kp.publicKeyJwk);
      const accountKeyCert = await signData({ privateKeyJwk: kp.privateKeyJwk } as never, CERT_DOMAIN + canonicalPub(acct.pub));
      return { deviceId, publicKeyJwk: kp.publicKeyJwk, privateKeyJwk: kp.privateKeyJwk!, accountKeyCert };
    };
    const A = await account();
    const M = await device(A); // the account's device that stands in the group
    const D = await device(A); // this device, the actor
    const B = await account();
    const X = await device(B); // a stranger's device

    const actAs = (d: Device | null, a: Account | null, roster: Device[] = [], certOf: Device | null = d) => {
      for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert', 'aregoland_account_devices']) ls.removeItem(k);
      if (!d) return;
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk, displayName: 'V', isMainDevice: true, createdAt: '2026-01-01T00:00:00.000Z' }));
      if (!a) return;
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: a.pub, privateKeyJwk: a.priv, createdAt: '2026-01-01T00:00:00.000Z' }));
      if (certOf) ls.setItem('aregoland_account_key_cert', JSON.stringify({ pub: canonicalPub(a.pub), sig: certOf.accountKeyCert }));
      ls.setItem('aregoland_account_devices', JSON.stringify(Object.fromEntries([d, ...roster].map((x) => [x.deviceId, {
        deviceId: x.deviceId, publicKeyJwk: x.publicKeyJwk, isMain: x === d, updatedAt: '2026-08-01T00:00:00.000Z', accountKeyCert: x.accountKeyCert,
      }]))));
    };
    const G = 'group-' + '1'.repeat(24);
    const G2 = 'group-' + '2'.repeat(24);
    const member = (d: Device | string, role = 'member') => ({ deviceId: typeof d === 'string' ? d : d.deviceId, displayName: 'N', role });
    actAs(D, A, [M]);
    const BOUND = (await fb.generateBoundGroupId())!;
    const setGroups = (map: Record<string, unknown[]>) => {
      ls.removeItem('aregoland_group_members');
      for (const [id, list] of Object.entries(map)) groups.saveGroupMembers(id, list as never);
    };
    const groupIds = [G, G2, BOUND];
    const devices = [M, D, X];

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown) => {
      const before = { identity: ls.getItem('aregoland_identity'), account: ls.getItem('aregoland_account_key'), cert: ls.getItem('aregoland_account_key_cert'), roster: ls.getItem('aregoland_account_devices'), groups: ls.getItem('aregoland_group_members') };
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
      const founders = groupIds.flatMap((gid) => devices.filter((d) => actor.isProvenFounderActor(gid, d.deviceId)).map((d) => [gid, d.deviceId]));
      cases.push({ name, fn, args: argText(args), ...before, signed, ret, pairs: J(actor.provenKinshipPairs()), founders: J(founders) });
      return ret;
    };

    const reset = () => add('reset: the build caches', 'resetGroupActorProofCacheForTests', {}, () => actor.resetGroupActorProofCacheForTests());
    const clearKin = () => add('clear: the proven pairs', 'clearProvenKinship', {}, () => actor.clearProvenKinship());
    const clearFounders = () => add('clear: the proven founder actors', 'clearProvenFounderActors', {}, () => actor.clearProvenFounderActors());

    // ── the member proof, built on this device ─────────────────────────────
    setGroups({ [G]: [member(M), member(X)], [G2]: [member(D), member(X)] });
    await reset();
    await add('build: this device acts for the member entry of its account', 'buildGroupActorProof', { groupId: G }, () => actor.buildGroupActorProof(G));
    const proof = (await actor.buildGroupActorProof(G))!;
    await add('build: the second call is the remembered proof', 'buildGroupActorProof', { groupId: G }, () => actor.buildGroupActorProof(G));
    await add('build: this device stands in the group itself', 'buildGroupActorProof', { groupId: G2 }, () => actor.buildGroupActorProof(G2));
    await add('build: a group with no members here', 'buildGroupActorProof', { groupId: 'group-' + '9'.repeat(24) }, () => actor.buildGroupActorProof('group-' + '9'.repeat(24)));
    await add('build: no group id', 'buildGroupActorProof', { groupId: '' }, () => actor.buildGroupActorProof(''));
    actAs(D, A, []);
    await reset();
    await add('build: the member device is not in the account roster', 'buildGroupActorProof', { groupId: G }, () => actor.buildGroupActorProof(G));
    actAs(D, null);
    await add('build: no account key', 'buildGroupActorProof', { groupId: G }, () => actor.buildGroupActorProof(G));
    actAs(D, A, [{ ...M, accountKeyCert: X.accountKeyCert }]);
    await reset();
    await add('build: the member cert does not hold', 'buildGroupActorProof', { groupId: G }, () => actor.buildGroupActorProof(G));
    actAs(D, A, [M]);

    // ── the member proof, checked ──────────────────────────────────────────
    const verify = (label: string, p: unknown) => add(`verify: ${label}`, 'verifyGroupActorProof', { proof: p }, () => actor.verifyGroupActorProof(p));
    await verify('the built proof names this device', proof);
    await verify('another group', { ...proof, groupId: G2 });
    await verify('another member entry', { ...proof, memberId: X.deviceId });
    await verify('a forged signature', { ...proof, sig: proof.sig.slice(0, -4) + 'AAAA' });
    await verify('a stranger as the actor', { ...proof, actorIdentityPublicKeyJwk: X.publicKeyJwk, actorAccountKeyCert: X.accountKeyCert });
    await verify('the member cert of another account', { ...proof, accountKeyCert: X.accountKeyCert });
    await verify('a proof about itself', { ...proof, memberId: D.deviceId, identityPublicKeyJwk: D.publicKeyJwk, accountKeyCert: D.accountKeyCert });
    await verify('the account key of another account', { ...proof, accountKeyJwk: B.pub });
    for (const k of ['v', 'groupId', 'memberId', 'sig', 'accountKeyCert', 'actorAccountKeyCert', 'identityPublicKeyJwk', 'actorIdentityPublicKeyJwk', 'accountKeyJwk']) {
      const { [k]: _gone, ...rest } = proof as unknown as Record<string, unknown>;
      void _gone;
      await verify(`without ${k}`, rest);
    }
    await verify('null', null);
    await verify('text', 'proof');
    await verify('an over-long member id', { ...proof, memberId: 'm'.repeat(10_000) });

    // ── stamping a packet ──────────────────────────────────────────────────
    await add('packet: stamped with the member proof', 'groupPacketJson', { msg: { type: 'group_message', text: 'Hallo', n: 1 }, groupId: G }, () => actor.groupPacketJson({ type: 'group_message', text: 'Hallo', n: 1 }, G));
    await add('packet: no proof for a group this device stands in', 'groupPacketJson', { msg: { type: 'group_message' }, groupId: G2 }, () => actor.groupPacketJson({ type: 'group_message' }, G2));
    await add('packet: no group', 'groupPacketJson', { msg: { type: 'x' } }, () => actor.groupPacketJson({ type: 'x' }, undefined));

    // ── learning a member proof from a received packet ─────────────────────
    const packet = JSON.stringify({ type: 'group_message', _ka: proof });
    const absorb = (label: string, text: string) => add(`absorb: ${label}`, 'absorbGroupActorProof', { text }, () => actor.absorbGroupActorProof(text));
    actAs(X, B, []);
    setGroups({ [G]: [member(X), member(D)] });
    await absorb('a member entry the group does not name', packet);
    setGroups({ [G]: [member(M), member(X)] });
    await absorb('the member entry stands in the group', packet);
    await absorb('known already', packet);
    await clearKin();
    setGroups({});
    await absorb('a group this device does not know yet (an invitation)', packet);
    await absorb('no proof field', JSON.stringify({ type: 'group_message' }));
    await absorb('broken JSON', '{"_ka":');
    await absorb('a forged proof', JSON.stringify({ _ka: { ...proof, sig: proof.sig.slice(0, -4) + 'AAAA' } }));
    await add('kinship: the pair either way round', 'isProvenKinship', { a: D.deviceId, b: M.deviceId }, () => actor.isProvenKinship(D.deviceId, M.deviceId));
    await add('kinship: a device with itself', 'isProvenKinship', { a: X.deviceId, b: X.deviceId }, () => actor.isProvenKinship(X.deviceId, X.deviceId));
    await add('kinship: an unproven pair', 'isProvenKinship', { a: X.deviceId, b: M.deviceId }, () => actor.isProvenKinship(X.deviceId, M.deviceId));
    await add('kinship: empty', 'isProvenKinship', { a: '', b: M.deviceId }, () => actor.isProvenKinship('', M.deviceId));

    // ── the founder proof (a bound group founded by account A) ─────────────
    actAs(D, A, [M]);
    setGroups({ [BOUND]: [member(M, 'owner'), member(X)] });
    await clearFounders();
    await add('founder build: this device acts for the anchor', 'buildFounderActorProof', { groupId: BOUND }, () => actor.buildFounderActorProof(BOUND));
    const founder = (await actor.buildFounderActorProof(BOUND))!;
    await add('founder build: an unbound group', 'buildFounderActorProof', { groupId: G }, () => actor.buildFounderActorProof(G));
    actAs(X, B, []);
    await add('founder build: another account is not the anchor', 'buildFounderActorProof', { groupId: BOUND }, () => actor.buildFounderActorProof(BOUND));
    const fverify = (label: string, p: unknown) => add(`founder verify: ${label}`, 'verifyFounderActorProof', { proof: p }, () => actor.verifyFounderActorProof(p));
    await fverify('the built proof names this device', founder);
    await fverify('an unbound group', { ...founder, groupId: G });
    await fverify('another account key', { ...founder, accountKeyJwk: B.pub });
    await fverify('a forged signature', { ...founder, sig: founder.sig.slice(0, -4) + 'AAAA' });
    await fverify('a stranger as the actor', { ...founder, actorIdentityPublicKeyJwk: X.publicKeyJwk, actorAccountKeyCert: X.accountKeyCert });
    await fverify('without the cert', { ...founder, actorAccountKeyCert: '' });
    await fverify('null', null);
    actAs(D, A, [M]);
    await add('packet: stamped as founder too', 'groupPacketJson', { msg: { type: 'group_moderation' }, groupId: BOUND, opts: { asFounder: true } }, () => actor.groupPacketJson({ type: 'group_moderation' }, BOUND, { asFounder: true }));
    actAs(X, B, []);
    await absorb('a founder proof for a known group', JSON.stringify({ type: 'group_moderation', _kg: founder }));
    setGroups({});
    await clearFounders();
    await absorb('a founder proof for an unknown group', JSON.stringify({ type: 'group_moderation', _kg: founder }));
    await add('founder actor: empty ids', 'isProvenFounderActor', { groupId: '', deviceId: D.deviceId }, () => actor.isProvenFounderActor('', D.deviceId));

    // ── the founder's readiness ────────────────────────────────────────────
    const prime = (label: string, gid: string) => add(`prime: ${label}`, 'primeOwnFounderActor', { groupId: gid }, () => actor.primeOwnFounderActor(gid));
    actAs(D, A, [M]);
    setGroups({ [BOUND]: [member(M, 'owner')] });
    await clearFounders();
    await prime('ok', BOUND);
    await prime('an unbound group', G);
    setGroups({});
    await prime('the group is unknown here', BOUND);
    actAs(X, B, []);
    setGroups({ [BOUND]: [member(M, 'owner')] });
    await prime('not mine', BOUND);
    actAs(D, A, [M], null);
    await clearFounders();
    await prime('no certificate stored: a software key makes it without a touch', BOUND);

    actor.clearProvenKinship();
    actor.clearProvenFounderActors();
    for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert', 'aregoland_account_devices', 'aregoland_group_members']) ls.removeItem(k);
    return {
      note: 'Circle group actor proof (4010w): every case is one web function of group-actor-proof.ts with its arguments (args, each JSON text), this device as it stood (identity, account, cert, roster: the stored texts), the group member lists (groups), the strings signed in order (signed), its answer (ret) and the proven pairs and founder actors after it (pairs, founders).',
      people: Object.fromEntries(Object.entries({ M, D, X }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.publicKeyJwk }])),
      bound: BOUND,
      cases,
    };
  } finally {
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 50) problems.push('circle-group-actor: fewer cases than written');
  return problems;
}
