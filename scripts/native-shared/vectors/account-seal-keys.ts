/**
 * Seal key vectors (N2, cover 4455 piece c, card 2): the device's seal key
 * with its certificate and the learned identity keys of others — written by
 * the web app's own code (`device-seal-key.ts`, `learned-identity-keys.ts`)
 * before it ran on the core:
 *
 *   * the canonical key form over shapes; the seal key laid once and never
 *     replaced; the opening and own sealing key of a software and a hardware
 *     identity;
 *   * the own cert: a software identity gets none, a passkey without an
 *     account key none, a passkey with a certified account key the account
 *     form (signed by the account key, checked before it is stored), the same
 *     cert again, after the account key changed none (and none issued without
 *     a certificate for the new key), a keystore identity whose signing fails
 *     (the key is laid, no cert);
 *   * received certs: the identity form (valid, wrong id, a key that does not
 *     fit the id, a forged signature, a stamp that is no number, a key that is
 *     no P-256 key, an unknown form), the account form (valid, a forged
 *     signature, a lineage too long, a lineage `null`, a certificate that is
 *     no text, a foreign account key);
 *   * the learned keys: stored with and without a name, the name kept,
 *     withheld, a seal key kept while the identity key stays, learned only
 *     when newer, dropped from use when the identity key changes, the key an
 *     envelope is sealed to, presence keys (fitting, not fitting) with their
 *     certs (own entry, another id's, a forged one), the id arithmetic, and
 *     every shape of the store.
 *
 * Fixed keys, deterministic signatures (`env.ts`). After every step: the
 * answer, the seal key record and the learned keys. Built in a process of its
 * own (`isolated.ts`); the core (`core/tests/vectors_account_seal_keys.rs`)
 * gives the same.
 */
import { installEnv, p256FromScalar, pattern } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 10, 9, 0, 0);

export async function build() {
  const env = installEnv('account-seal-keys-vectors-4455c');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const S = await import('../../../src/app/lib/device-seal-key');
    const L = await import('../../../src/app/lib/learned-identity-keys');
    const AC = await import('../../../src/app/lib/account-key-cert');
    const C = await import('../../../src/app/auth/crypto');
    await core.whenCards();
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    win.addEventListener = () => {};

    const KEYS = { seal: 'aregoland_device_seal_key', learned: 'aregoland_learned_identity_keys' };
    const me = p256FromScalar(pattern(32, 41));
    const ME = await C.deriveDeviceIdFromJwk(me.publicJwk);
    const peer = p256FromScalar(pattern(32, 42));
    const PEER = await C.deriveDeviceIdFromJwk(peer.publicJwk);
    const other = p256FromScalar(pattern(32, 43));
    const OTHER = await C.deriveDeviceIdFromJwk(other.publicJwk);
    const acct = p256FromScalar(pattern(32, 44));
    const acct2 = p256FromScalar(pattern(32, 45));
    const sealPair = p256FromScalar(pattern(32, 46));
    const sealPair2 = p256FromScalar(pattern(32, 47));
    const soft = (k: { privateJwk: JsonWebKey }) => ({ keyType: 'jwk', privateKeyJwk: k.privateJwk }) as never;
    const canon = (j: JsonWebKey) => JSON.stringify({ kty: j.kty, crv: j.crv, x: j.x, y: j.y });
    const idPayload = (id: string, j: JsonWebKey, at: number) => `aregoland-seal-key:v1|${id}|${canon(j)}|${at}`;
    const acPayload = (id: string, j: JsonWebKey, at: number) => `aregoland-seal-key:v1:account|${id}|${canon(j)}|${at}`;
    const ecdh = (j: JsonWebKey) => { const { key_ops: _k, ext: _e, ...rest } = j as Record<string, unknown>; return rest as JsonWebKey; };
    const sealPub = ecdh(sealPair.publicJwk);
    const sealPub2 = ecdh(sealPair2.publicJwk);

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null | (() => string | null)) => {
      const step: Step = { op: 'raw', key, value: null };
      st(step, () => {
        const v = typeof value === 'function' ? value() : value;
        step.value = v;
        if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, v);
      });
    };
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const identity = (keyType: string, withPrivate: boolean) => raw('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: me.publicJwk, ...(withPrivate ? { privateKeyJwk: me.privateJwk } : {}), keyType, credentialId: 'cred', createdAt: '2026-01-01T00:00:00.000Z' }));
    const accountKey = (k: { publicJwk: JsonWebKey; privateJwk: JsonWebKey }) => raw('aregoland_account_key', JSON.stringify({ publicKeyJwk: k.publicJwk, privateKeyJwk: k.privateJwk, createdAt: '2026-01-02T00:00:00.000Z' }));
    // The identity key's certificate over an account key, signed here with the identity's software key.
    const accountCert = (k: { publicJwk: JsonWebKey }) => {
      const step: Step = { op: 'raw', key: 'aregoland_account_key_cert', value: null };
      st(step, async () => {
        const payload = AC.accountKeyCertPayload(k.publicJwk);
        const v = JSON.stringify({ pub: payload.replace(/^aregoland-account-key-cert:v1:/, ''), sig: await C.signData(soft(me), payload) });
        step.value = v;
        localStorage.setItem('aregoland_account_key_cert', v);
      });
    };

    // ── The canonical form ──────────────────────────────────────────────────
    const shapes: unknown[] = [null, {}, 'text', { y: 'Y', x: 'X', crv: 'P-256', kty: 'EC', d: 'geheim' }, { kty: 'EC', x: 1 }, [1, 2]];
    for (const j of shapes) st({ op: 'canon', jwk: JSON.stringify(j) ?? null }, () => S.canonicalSealJwk(j as never));

    // ── The own seal key ────────────────────────────────────────────────────
    st({ op: 'own', label: 'no record' }, () => S.getOwnSealCert());
    st({ op: 'private', label: 'no record' }, () => S.getDeviceSealPrivateKey());
    st({ op: 'opening', label: 'a software identity' }, () => S.getOpeningKey({ privateKeyJwk: me.privateJwk }));
    st({ op: 'opening', label: 'a hardware identity, no seal key' }, () => S.getOpeningKey({}));
    st({ op: 'opening', label: 'no identity' }, () => S.getOpeningKey(null));
    st({ op: 'ownSealing', label: 'a software identity' }, () => S.getOwnSealingKey({ privateKeyJwk: me.privateJwk, publicKeyJwk: me.publicJwk }));
    st({ op: 'ownSealing', label: 'a hardware identity lays the seal key' }, () => S.getOwnSealingKey({ publicKeyJwk: me.publicJwk }));
    clock(60_000);
    st({ op: 'ensure', label: 'laid once, never replaced' }, () => S.ensureDeviceSealKey());
    st({ op: 'opening', label: 'a hardware identity opens with the seal key' }, () => S.getOpeningKey({}));
    for (const shape of ['kaputt', 'null', '5', '{"publicKeyJwk":{"kty":"EC"}}', JSON.stringify({ publicKeyJwk: sealPub, privateKeyJwk: sealPair.privateJwk, createdAt: 'x' })]) {
      raw(KEYS.seal, shape);
      st({ op: 'private', label: `shape ${shape.slice(0, 16)}` }, () => S.getDeviceSealPrivateKey());
      st({ op: 'own', label: `shape ${shape.slice(0, 16)}` }, () => S.getOwnSealCert());
    }

    // ── Issuing the own cert ────────────────────────────────────────────────
    const issue = (label: string) => st({ op: 'issue', label }, () => S.ensureSealCert());
    identity('jwk', true);
    issue('a software identity: none');
    identity('webauthn', false);
    issue('a passkey without an account key: none');
    accountKey(acct);
    issue('a passkey with an account key but no certificate: none');
    accountCert(acct);
    clock(60_000);
    issue('a passkey with a certified account key: the account form');
    st({ op: 'own', label: 'the account form stands' }, () => S.getOwnSealCert());
    issue('the same cert again');
    accountKey(acct2);
    st({ op: 'own', label: 'the account key changed: none' }, () => S.getOwnSealCert());
    issue('no certificate for the new key: none');
    accountKey(acct);
    st({ op: 'own', label: 'the old key back: it stands again' }, () => S.getOwnSealCert());
    raw(KEYS.seal, null);
    identity('android-keystore', false);
    clock(60_000);
    issue('a keystore identity whose signing fails: the key is laid, no cert');

    // ── Received certs ──────────────────────────────────────────────────────
    const verify = (label: string, id: string, idJwk: unknown, cert: unknown) =>
      st({ op: 'verify', label, device: id, identity: JSON.stringify(idJwk) ?? null, cert: JSON.stringify(cert) ?? null }, () => S.verifySealCert(id, idJwk as never, cert));
    const AT = Date.UTC(2026, 10, 9, 8, 0, 0);
    const certFor = async (id: string, by: { privateJwk: JsonWebKey }, j: JsonWebKey, at: number) => ({ jwk: JSON.parse(canon(j)), at, sig: await C.signData(soft(by), idPayload(id, j, at)) });
    const good = await certFor(PEER, peer, sealPub, AT);
    const newer = await certFor(PEER, peer, sealPub2, AT + 1000);
    const forged = await certFor(PEER, other, sealPub, AT);
    verify('the identity form', PEER, peer.publicJwk, good);
    verify('another id', OTHER, peer.publicJwk, good);
    verify('a key that does not fit the id', PEER, other.publicJwk, good);
    verify('a forged signature', PEER, peer.publicJwk, forged);
    verify('a stamp that is text', PEER, peer.publicJwk, { ...good, at: String(AT) });
    verify('no seal key', PEER, peer.publicJwk, { ...good, jwk: null });
    verify('a seal key that is no P-256 key', PEER, peer.publicJwk, { ...good, jwk: { kty: 'OKP', crv: 'X25519', x: 'a' } });
    verify('an unknown form', PEER, peer.publicJwk, { ...good, by: 'device' });
    verify('no cert', PEER, peer.publicJwk, null);
    verify('no identity key', PEER, null, good);
    verify('no id', '', peer.publicJwk, good);
    const acctCert = async (id: string, idKey: { privateJwk: JsonWebKey }, a: { publicJwk: JsonWebKey; privateJwk: JsonWebKey }, j: JsonWebKey, at: number) => ({
      jwk: JSON.parse(canon(j)), at, sig: await C.signData(soft(a), acPayload(id, j, at)), by: 'account',
      accountKeyJwk: JSON.parse(canon(a.publicJwk)), accountKeyCert: await C.signData(soft(idKey), AC.accountKeyCertPayload(a.publicJwk)),
    });
    const acGood = await acctCert(PEER, peer, acct2, sealPub, AT);
    verify('the account form', PEER, peer.publicJwk, acGood);
    verify('the account form, forged signature', PEER, peer.publicJwk, { ...acGood, sig: forged.sig });
    verify('the account form, a lineage too long', PEER, peer.publicJwk, { ...acGood, lineage: Array.from({ length: 17 }, () => ({})) });
    verify('the account form, a lineage null', PEER, peer.publicJwk, { ...acGood, lineage: null });
    verify('the account form, an empty lineage', PEER, peer.publicJwk, { ...acGood, lineage: [] });
    verify('the account form, a certificate that is no text', PEER, peer.publicJwk, { ...acGood, accountKeyCert: 5 });
    verify('the account form, a certificate by another identity', PEER, peer.publicJwk, { ...acGood, accountKeyCert: (await acctCert(PEER, other, acct2, sealPub, AT)).accountKeyCert });

    // ── The learned keys ────────────────────────────────────────────────────
    const learnedStep = (label: string, device: string) => {
      st({ op: 'learned', label, device }, () => L.getLearnedIdentityKey(device));
      st({ op: 'learnedName', label, device }, () => L.getLearnedIdentityName(device));
    };
    const storeKey = (label: string, device: string, jwk: unknown, name?: string, drop?: boolean) =>
      st({ op: 'store', label, device, jwk: JSON.stringify(jwk) ?? null, ...(name === undefined ? {} : { name }), ...(drop === undefined ? {} : { dropName: drop }) },
        () => L.storeLearnedIdentityKey(device, jwk as never, name, drop === undefined ? undefined : { dropName: drop }));
    const learnSeal = (label: string, device: string, idJwk: unknown, cert: unknown) =>
      st({ op: 'learnSeal', label, device, identity: JSON.stringify(idJwk) ?? null, cert: JSON.stringify(cert) ?? null }, () => L.learnSealCert(device, idJwk as never, cert));
    const sealing = (label: string, device: string, idJwk: JsonWebKey) =>
      st({ op: 'sealing', label, device, identity: JSON.stringify(idJwk) }, () => L.getSealingKey(device, idJwk));
    learnedStep('nothing learned', PEER);
    storeKey('no id', '', peer.publicJwk);
    storeKey('learned with a name', PEER, peer.publicJwk, 'Lena');
    clock(60_000);
    storeKey('again without a name: the name stays', PEER, peer.publicJwk);
    learnedStep('the key and the name', PEER);
    sealing('no seal key yet', PEER, peer.publicJwk);
    learnSeal('a seal cert', PEER, peer.publicJwk, good);
    sealing('sealed to the seal key', PEER, peer.publicJwk);
    learnSeal('the same cert again: not newer', PEER, peer.publicJwk, good);
    learnSeal('a forged cert', PEER, peer.publicJwk, forged);
    learnSeal('a newer cert with a new seal key', PEER, peer.publicJwk, newer);
    clock(60_000);
    storeKey('learned again: the seal key stays', PEER, peer.publicJwk, 'Lena 2');
    storeKey('the name withheld', PEER, peer.publicJwk, undefined, true);
    learnedStep('no name any more', PEER);
    sealing('another identity key: sealed to it as it is', PEER, other.publicJwk);
    storeKey('another key under the id: the seal key goes', PEER, other.publicJwk, 'Fremd');
    sealing('the old identity key now', PEER, peer.publicJwk);
    learnSeal('a cert for an unknown id', OTHER, other.publicJwk, await certFor(OTHER, other, sealPub, AT));
    learnSeal('no cert', OTHER, other.publicJwk, null);
    learnedStep('an id without an entry', 'deadbeef');
    st({ op: 'presence', label: 'a fitting key', device: OTHER, jwk: JSON.stringify(other.publicJwk), name: 'Ole' }, () => L.learnIdentityKeyFromPresence(OTHER, other.publicJwk, 'Ole'));
    st({ op: 'presence', label: 'a key that does not fit', device: OTHER, jwk: JSON.stringify(peer.publicJwk) }, () => L.learnIdentityKeyFromPresence(OTHER, peer.publicJwk));
    raw(KEYS.learned, null);
    const presenceCerts = (label: string, device: string, jwk: JsonWebKey, certs: unknown) =>
      st({ op: 'presenceCerts', label, device, jwk: JSON.stringify(jwk), certs: JSON.stringify(certs) ?? null }, () => L.learnPresenceKeyAndSealCert(device, jwk, certs as never));
    presenceCerts('a key with its own cert', PEER, peer.publicJwk, { [PEER]: good });
    presenceCerts('a key with another id\'s cert only', OTHER, other.publicJwk, { [PEER]: good });
    presenceCerts('a key with a forged cert', OTHER, other.publicJwk, { [OTHER]: forged });
    presenceCerts('a key that does not fit, with a cert', OTHER, peer.publicJwk, { [OTHER]: good });
    presenceCerts('no certs', OTHER, other.publicJwk, null);
    for (const id of ['', 'AC-12-AB', 'ac-dead-BEEF', PEER.toUpperCase()]) st({ op: 'hex', id }, () => L.deviceIdHex(id));
    for (const [d, c] of [[PEER, PEER], [PEER, PEER.toUpperCase()], [PEER, PEER.slice(0, 12)], ['', ''], [`AC-${PEER}`, PEER]]) st({ op: 'selfCertifies', derived: d, claimed: c }, () => L.deviceIdSelfCertifies(d, c));
    for (const [d, j] of [[PEER, peer.publicJwk], [PEER, other.publicJwk], ['', peer.publicJwk], [PEER, null], [PEER, 'text']] as Array<[string, unknown]>) st({ op: 'keyFits', device: d, jwk: JSON.stringify(j) }, () => L.isKeySelfCertifying(d, j as never));
    for (const shape of ['kaputt', '[]', 'null', '5', JSON.stringify({ [PEER]: null, [OTHER]: 5 })]) {
      raw(KEYS.learned, shape);
      learnedStep(`shape ${shape.slice(0, 10)}`, PEER);
      storeKey(`store on ${shape.slice(0, 10)}`, PEER, peer.publicJwk, 'Neu');
    }

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      out.push({ ...step, now, error, ret: JSON.parse(JSON.stringify(ret ?? null)), seal: localStorage.getItem(KEYS.seal), learned: localStorage.getItem(KEYS.learned) });
    }
    localStorage.clear();
    return { about: 'the device\'s seal key with its certificate and the learned identity keys (card 2, cover 4455 piece c)', ids: { me: ME, peer: PEER, other: OTHER }, steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label?: string; ret: unknown; error: string | null }>;
  const v = steps.filter((s) => s.op === 'verify');
  if (!v.some((s) => s.label === 'the identity form' && s.ret)) problems.push('account-seal-keys: the identity form never held');
  if (!v.some((s) => s.label === 'the account form' && s.ret)) problems.push('account-seal-keys: the account form never held');
  if (!steps.some((s) => s.op === 'issue' && s.ret)) problems.push('account-seal-keys: no cert was issued');
  if (!steps.some((s) => s.op === 'learnSeal' && s.ret === true)) problems.push('account-seal-keys: no seal cert was learned');
  return problems;
}
