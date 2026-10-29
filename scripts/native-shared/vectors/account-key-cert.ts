/**
 * Account key certificate vectors (N2, 3642o, card 2 rest part 5c, 3995a):
 * the account key's certificate and device binding as the web app runs them,
 * written by the web app's own functions in `src/app/lib/account-key-cert.ts` —
 *
 *   * the stored records `aregoland_account_key_cert` and
 *     `aregoland_account_device_binding` over every shape, each valid only for
 *     the current account key (and the binding for the current device id);
 *   * making both (`ensureAccountKeyCert`, `ensureAccountDeviceBinding`) and
 *     the two payloads;
 *   * the chain (device id → device key → account key → payload) with and
 *     without the retirement question, the certificate alone, the acting
 *     device's certificate through a converged predecessor, and the own
 *     certificate for an actor's proof — each against forged, swapped,
 *     replayed, foreign and over-long input, keys WebCrypto refuses, a short
 *     id, an id that is no text, a retired and a contested key;
 *   * the pairing payload's anchor, carried and proven.
 *
 * Keys are the account key vectors' four (`account-key.ts`) and two device
 * keys made in the run (`installEnv` seeds them and the ECDSA nonces, so the
 * signatures are the same every run). After every step: the answer, whether
 * it threw, and the exact stored strings of both records. Built in a process
 * of its own (`isolated.ts`). Since 3995a the rules are adapters over the
 * core's account card (part `cert`, start module): the committed file is the
 * web app's behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_key_cert.rs`).
 */
import { installEnv } from './env';
import { A } from './account-key';

const CERT = 'aregoland_account_key_cert';
const BINDING = 'aregoland_account_device_binding';
const KEYS = [CERT, BINDING, 'aregoland_account_key', 'aregoland_identity', 'aregoland_account_key_lineage'] as const;
const CERT_DOMAIN = 'aregoland-account-key-cert:v1:';
const BINDING_DOMAIN = 'aregoland-account-device-binding:v1:';
const T = '2026-10-01T00:00:00.000Z';

type Jwk = JsonWebKey;
type Pair = { publicKeyJwk: Jwk; privateKeyJwk: Jwk };
type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('account-key-cert-vectors-3995a');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = g.dispatchEvent;
  g.dispatchEvent = () => true;
  const warn = console.warn;
  const warnings: string[] = [];
  console.warn = (...a: unknown[]) => { warnings.push(String(a[0])); };
  try {
    const M = await import('../../../src/app/lib/account-key-cert');
    const L = await import('../../../src/app/lib/account-key-lineage');
    const C = await import('../../../src/app/auth/crypto');
    const D = await import('../../../src/app/auth/device-id');

    const K = A.keys;
    const { rot12, rot23, merge43, rot14 } = A.s;
    const P = (k: Pair) => ({ kty: k.publicKeyJwk.kty, crv: k.publicKeyJwk.crv, x: k.publicKeyJwk.x, y: k.publicKeyJwk.y });
    const canon = (j: Jwk) => JSON.stringify({ kty: j.kty, crv: j.crv, x: j.x, y: j.y });
    const sign = (k: Pair, data: string) => C.signData({ keyType: 'jwk', privateKeyJwk: k.privateKeyJwk }, data);

    // Two device keys and their ids.
    const DK: Pair[] = [];
    for (let i = 0; i < 2; i++) DK.push(await C.exportKeyPairAsJWK(await C.generateIdentityKeyPair()));
    const ID = await Promise.all(DK.map((k) => D.deriveDeviceIdFromJwk(k.publicKeyJwk)));

    const certOf = (dev: Pair, acct: Pair) => sign(dev, CERT_DOMAIN + canon(acct.publicKeyJwk));
    const bindOf = (acct: Pair, id: string) => sign(acct, BINDING_DOMAIN + id);
    const c00 = await certOf(DK[0], K[0]);
    const c01 = await certOf(DK[0], K[1]);
    const c02 = await certOf(DK[0], K[2]);
    const c03 = await certOf(DK[0], K[3]);
    const c10 = await certOf(DK[1], K[0]);
    const c12 = await certOf(DK[1], K[2]);
    const b00 = await bindOf(K[0], ID[0]);
    const b01 = await bindOf(K[0], ID[1]);
    const b20 = await bindOf(K[2], ID[0]);
    const b12 = await bindOf(K[1], ID[0]);
    const PAYLOAD = 'house-proof:{"house":"h1","at":"2026-10-21"}';
    const p0 = await sign(K[0], PAYLOAD);
    const p1 = await sign(K[1], PAYLOAD);
    const p2 = await sign(K[2], PAYLOAD);
    const p3 = await sign(K[3], PAYLOAD);

    const identity = (dev: number, extra: Record<string, unknown> = {}) => JSON.stringify({
      deviceId: ID[dev], displayName: 'Ada', publicKeyJwk: DK[dev].publicKeyJwk, privateKeyJwk: DK[dev].privateKeyJwk,
      createdAt: '2026-01-01T00:00:00.000Z', keyMaterial: 'software', keyType: 'jwk', ...extra,
    });
    const account = (k: number) => JSON.stringify({ publicKeyJwk: K[k].publicKeyJwk, privateKeyJwk: K[k].privateKeyJwk, createdAt: T });
    const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null || typeof value === 'string' ? value : JSON.stringify(value) });

    const flip = (s: string) => (s[5] === 'A' ? `${s.slice(0, 5)}B${s.slice(6)}` : `${s.slice(0, 5)}A${s.slice(6)}`);
    const dk0 = DK[0].publicKeyJwk;
    const KEY_VARIANTS: unknown[] = [
      dk0, P(DK[0]), { ...dk0, ext: false }, { ...dk0, ext: 0 }, { ...dk0, ext: 'no' }, { ...dk0, key_ops: ['sign'] }, { ...dk0, key_ops: [] },
      { ...dk0, key_ops: ['verify', 'verify'] }, { ...dk0, key_ops: 'verify' }, { ...dk0, use: 'enc' }, { ...dk0, alg: 'ES384' }, { ...dk0, alg: 'ES256', use: 'sig' },
      DK[0].privateKeyJwk, { ...dk0, crv: 'P-384' }, { ...dk0, x: dk0.y }, DK[1].publicKeyJwk, null, '', 'text', 5, [], {},
    ];
    const ID_VARIANTS: unknown[] = [
      ID[0], ID[0].toUpperCase(), `AC-${ID[0]}`, `ac-${ID[0].slice(0, 4)}-${ID[0].slice(4)}`, ` ${ID[0]}`, ID[0].slice(0, 12), `${ID[0]}00`, ID[1],
      '', null, 5, [ID[0]], { id: ID[0] }, 'İ'.repeat(24),
    ];
    const SIG_VARIANTS: unknown[] = [
      c00, ` ${c00}\n`, c00.replace(/=+$/, ''), `${c00}=`, flip(c00), c01, c10, `WA1:${c00}`, 'WA1:', '', null, 5, 'A'.repeat(4000), '%%%%', 'ä',
    ];
    const chain = (o: Record<string, unknown>) => ({
      senderDeviceId: ID[0], identityPublicKeyJwk: dk0, accountKeyJwk: K[0].publicKeyJwk, accountKeyCert: c00, payload: PAYLOAD, accountSignature: p0, ...o,
    });
    const cert = (o: Record<string, unknown>) => ({ deviceId: ID[0], identityPublicKeyJwk: dk0, accountKeyJwk: K[0].publicKeyJwk, accountKeyCert: c00, ...o });
    const CHAINS: Record<string, unknown>[] = [
      chain({}),
      chain({ accountKeyJwk: P(K[0]) }),
      chain({ accountKeyJwk: { ...K[0].publicKeyJwk, ext: false } }),
      chain({ accountKeyJwk: K[0].privateKeyJwk }),
      chain({ accountKeyJwk: K[1].publicKeyJwk }),
      chain({ accountKeyJwk: K[1].publicKeyJwk, accountKeyCert: c01, accountSignature: p1 }),
      chain({ accountSignature: p1 }), chain({ accountSignature: flip(p0) }), chain({ accountSignature: '' }), chain({ accountSignature: null }),
      chain({ accountSignature: `${p0}  ` }), chain({ accountSignature: 7 }),
      chain({ payload: `${PAYLOAD} ` }), chain({ payload: '' }), chain({ payload: undefined }),
      chain({ accountKeyJwk: null }), chain({ accountKeyJwk: 'x' }), chain({ accountKeyJwk: {} }),
      chain({ senderDeviceId: ID[1] }), chain({ senderDeviceId: ID[1], identityPublicKeyJwk: DK[1].publicKeyJwk }),
      chain({ senderDeviceId: ID[1], identityPublicKeyJwk: DK[1].publicKeyJwk, accountKeyCert: c10 }),
      ...ID_VARIANTS.map((senderDeviceId) => chain({ senderDeviceId })),
      ...KEY_VARIANTS.map((identityPublicKeyJwk) => chain({ identityPublicKeyJwk })),
      ...SIG_VARIANTS.map((accountKeyCert) => chain({ accountKeyCert })),
      chain({ accountKeyJwk: K[2].publicKeyJwk, accountKeyCert: c02, accountSignature: p2 }),
      chain({ accountKeyJwk: K[3].publicKeyJwk, accountKeyCert: c03, accountSignature: p3 }),
    ];
    const CERTS: Record<string, unknown>[] = [
      cert({}), cert({ accountKeyJwk: K[1].publicKeyJwk }), cert({ accountKeyJwk: K[1].publicKeyJwk, accountKeyCert: c01 }),
      cert({ accountKeyJwk: K[2].publicKeyJwk, accountKeyCert: c02 }), cert({ accountKeyJwk: K[2].publicKeyJwk, accountKeyCert: c03 }),
      cert({ accountKeyJwk: K[3].publicKeyJwk, accountKeyCert: c03 }),
      cert({ deviceId: ID[1], identityPublicKeyJwk: DK[1].publicKeyJwk, accountKeyJwk: K[2].publicKeyJwk, accountKeyCert: c12 }),
      cert({ deviceId: ID[1], identityPublicKeyJwk: DK[1].publicKeyJwk, accountKeyJwk: K[2].publicKeyJwk, accountKeyCert: c03 }),
      cert({ accountKeyJwk: null }), cert({ accountKeyCert: '' }), cert({ deviceId: '' }), cert({ identityPublicKeyJwk: null }),
      ...ID_VARIANTS.slice(1).map((deviceId) => cert({ deviceId })),
      ...KEY_VARIANTS.slice(1).map((identityPublicKeyJwk) => cert({ identityPublicKeyJwk })),
      ...SIG_VARIANTS.slice(1).map((accountKeyCert) => cert({ accountKeyCert })),
    ];
    const LINEAGES: unknown[] = [undefined, null, [], 'x', [merge43], [rot23, merge43], [{ ...merge43, nextSig: rot23.nextSig }], [rot14], [merge43, rot14]];
    const ACTORS = [
      ...LINEAGES.map((lineage) => ({ ...cert({ accountKeyJwk: K[2].publicKeyJwk, accountKeyCert: c03 }), lineage })),
      ...LINEAGES.map((lineage) => ({ ...cert({ accountKeyJwk: K[2].publicKeyJwk, accountKeyCert: c02 }), lineage })),
      { ...cert({ accountKeyJwk: K[2].publicKeyJwk, accountKeyCert: c01 }), lineage: [rot12, rot23] },
      { ...cert({ deviceId: ID[1], identityPublicKeyJwk: DK[1].publicKeyJwk, accountKeyJwk: K[2].publicKeyJwk, accountKeyCert: c03 }), lineage: [merge43] },
      { ...cert({ accountKeyJwk: K[3].publicKeyJwk, accountKeyCert: c03 }), lineage: [merge43] },
      { ...cert({ accountKeyJwk: null }), lineage: [merge43] },
    ];
    const share = (o: Record<string, unknown>) => ({
      deviceId: ID[0], publicKeyJwk: dk0, accountKeyJwk: K[0].publicKeyJwk, accountKeyCert: c00, accountKeySignature: b00, displayName: 'Ada', ...o,
    });
    const SHARES: unknown[] = [
      share({}), share({ accountKeySignature: b01 }), share({ accountKeySignature: b12 }), share({ accountKeySignature: undefined }), share({ accountKeySignature: '' }),
      share({ accountKeyCert: undefined }), share({ accountKeyCert: c10 }), share({ accountKeyJwk: undefined }), share({ accountKeyJwk: 0 }),
      share({ deviceId: ID[1], publicKeyJwk: DK[1].publicKeyJwk, accountKeyCert: c10, accountKeySignature: b01 }),
      share({ deviceId: ID[1] }), share({ deviceId: 5 }), share({ deviceId: `AC-${ID[0]}` }), share({ publicKeyJwk: DK[1].publicKeyJwk }),
      share({ accountKeyJwk: K[2].publicKeyJwk, accountKeyCert: c02, accountKeySignature: b20 }),
      share({ accountKeyJwk: K[1].publicKeyJwk, accountKeyCert: c01, accountKeySignature: b12 }),
      share({ accountKeyCert: { not: 'text' }, accountKeySignature: 7 }),
      null, undefined, 'x', 5, [], {},
    ];

    const SCENARIOS: Array<{ name: string; steps: Step[] }> = [
      {
        name: 'stored-records',
        steps: [
          { op: 'sig' }, { op: 'bindingSig' }, { op: 'actorSig', lineage: [merge43] },
          raw('aregoland_account_key', account(0)), raw('aregoland_identity', identity(0)),
          ...[null, '', 'kaputt', 'null', '5', '"s"', '[]', '{}', { pub: 5, sig: 'x' }, { pub: canon(K[0].publicKeyJwk) }, { pub: canon(K[0].publicKeyJwk), sig: 5 },
            { pub: canon(K[0].publicKeyJwk), sig: c00 }, { sig: c00, pub: canon(K[0].publicKeyJwk), extra: [1] }, { pub: canon(P(K[0])), sig: '' },
            { pub: canon(K[1].publicKeyJwk), sig: c01 }, { pub: JSON.stringify(K[0].publicKeyJwk), sig: c00 }, { pub: canon(K[3].publicKeyJwk), sig: c03 }]
            .flatMap((v) => [raw(CERT, v), { op: 'sig' }, { op: 'actorSig', lineage: [merge43] }, { op: 'actorSig' }]),
          ...[null, '', 'kaputt', '{}', { pub: canon(K[0].publicKeyJwk), sig: b00 }, { pub: canon(K[0].publicKeyJwk), deviceId: 5, sig: b00 },
            { pub: canon(K[0].publicKeyJwk), deviceId: ID[0], sig: b00 }, { pub: canon(K[0].publicKeyJwk), deviceId: ID[0].toUpperCase(), sig: b00 },
            { pub: canon(K[0].publicKeyJwk), deviceId: ID[1], sig: b01 }, { pub: canon(K[1].publicKeyJwk), deviceId: ID[0], sig: b12 }, { pub: canon(K[0].publicKeyJwk), deviceId: ID[0], sig: 7 }]
            .flatMap((v) => [raw(BINDING, v), { op: 'bindingSig' }]),
          raw('aregoland_identity', null), { op: 'bindingSig' }, raw('aregoland_identity', identity(1)), { op: 'bindingSig' },
          raw('aregoland_account_key', null), { op: 'sig' }, { op: 'bindingSig' }, { op: 'actorSig', lineage: [merge43] },
          // The key converged K3 → K2: the old certificate speaks for K2 only over the carried merge.
          raw('aregoland_account_key', account(2)), raw('aregoland_identity', identity(0)), raw(CERT, { pub: canon(K[3].publicKeyJwk), sig: c03 }),
          { op: 'sig' }, { op: 'actorSig' }, { op: 'actorSig', lineage: [] }, { op: 'actorSig', lineage: [merge43] }, { op: 'actorSig', lineage: [rot23, merge43] },
          { op: 'actorSig', lineage: [{ ...merge43, prevSig: rot23.prevSig }] }, { op: 'actorSig', lineage: 'x' },
          { op: 'absorb', raw: [rot14], origin: 'dev-b' }, { op: 'actorSig', lineage: [merge43] },
          { op: 'payload', jwk: K[0].publicKeyJwk }, { op: 'payload', jwk: P(K[0]) }, { op: 'payload', jwk: { y: 'Y', x: 'X', d: 'secret' } }, { op: 'payload', jwk: 'text' },
          ...[ID[0], '', undefined, null, 5].map((deviceId) => ({ op: 'bindingPayload', deviceId })),
        ],
      },
      {
        name: 'ensure',
        steps: [
          { op: 'ensure' }, { op: 'ensureBinding' },
          raw('aregoland_account_key', account(0)), { op: 'ensure' }, { op: 'ensureBinding' },
          raw('aregoland_identity', identity(0)), { op: 'ensure' }, { op: 'sig' }, { op: 'ensure' }, { op: 'ensureBinding' }, { op: 'bindingSig' }, { op: 'ensureBinding' },
          // A new account key: both records count as missing and are made again.
          raw('aregoland_account_key', account(1)), { op: 'sig' }, { op: 'bindingSig' }, { op: 'ensure' }, { op: 'ensureBinding' },
          // A new device id: only the binding is made again.
          raw('aregoland_identity', identity(1)), { op: 'sig' }, { op: 'bindingSig' }, { op: 'ensureBinding' }, { op: 'ensure' },
          // A fingerprint account without a touch makes nothing.
          raw(CERT, null), raw('aregoland_identity', identity(0, { keyType: 'webauthn', credentialId: 'cred-1' })), { op: 'ensure' }, { op: 'sig' },
          raw('aregoland_identity', identity(0, { privateKeyJwk: undefined })), { op: 'ensure' },
        ],
      },
      {
        name: 'chain',
        steps: [
          ...CHAINS.flatMap((c) => [{ op: 'chain', c }, { op: 'storedChain', c }]),
          ...CERTS.map((c) => ({ op: 'certificate', c })),
          ...ACTORS.map((c) => ({ op: 'actor', c })),
          // K0 retired (K0 → K1), K1 contested (K0 also → K3).
          { op: 'absorb', raw: [rot12], origin: 'dev-a' },
          ...CHAINS.slice(0, 6).flatMap((c) => [{ op: 'chain', c }, { op: 'storedChain', c }]),
          ...CERTS.slice(0, 3).map((c) => ({ op: 'certificate', c })),
          { op: 'actor', c: { ...cert({}), lineage: [merge43] } },
          { op: 'absorb', raw: [rot14], origin: 'dev-b' },
          ...ACTORS.slice(0, 9).map((c) => ({ op: 'actor', c })),
          { op: 'absorb', raw: [rot23], origin: 'dev-a' },
          ...ACTORS.slice(0, 9).map((c) => ({ op: 'actor', c })),
          ...CHAINS.slice(-2).flatMap((c) => [{ op: 'chain', c }, { op: 'storedChain', c }]),
        ],
      },
      {
        name: 'anchor',
        steps: [
          ...SHARES.flatMap((s) => [{ op: 'carried', share: s }, { op: 'proven', share: s }]),
          { op: 'carried', share: { accountKeyJwk: { a: 1 }, accountKeyCert: 'c', accountKeySignature: 's', more: 1 } },
          { op: 'carried', share: { accountKeyJwk: 'k', accountKeyCert: '', accountKeySignature: 0 } },
          { op: 'carried', share: { accountKeySignature: 's', accountKeyCert: 'c', accountKeyJwk: 'k' } },
          // K1 is the end of K0's succession — until K0 forks: then K1 is contested.
          { op: 'absorb', raw: [rot12], origin: 'dev-a' },
          ...SHARES.slice(0, 1).concat(SHARES.slice(15, 16)).map((s) => ({ op: 'proven', share: s })),
          { op: 'absorb', raw: [rot14], origin: 'dev-b' },
          ...SHARES.slice(14, 16).map((s) => ({ op: 'proven', share: s })),
        ],
      },
    ];

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      L.resetAccountKeyLineageForTests();
      const out = [];
      for (const step of sc.steps) {
        warnings.length = 0;
        let ret: unknown = null;
        let error: string | null = null;
        const c = step.c as Record<string, never>;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, step.value as string);
              break;
            case 'absorb': ret = await L.absorbAccountKeySuccessions(step.raw, step.origin as string); break;
            case 'sig': ret = M.getAccountKeyCertSig(); break;
            case 'bindingSig': ret = M.getAccountDeviceBindingSig(); break;
            case 'actorSig': ret = await M.getActorAccountKeyCertSig(step.lineage as unknown[]); break;
            case 'payload': ret = M.accountKeyCertPayload(step.jwk as Jwk); break;
            case 'bindingPayload': ret = M.accountDeviceBindingPayload(step.deviceId as string); break;
            case 'ensure': ret = await M.ensureAccountKeyCert(); break;
            case 'ensureBinding': ret = await M.ensureAccountDeviceBinding(); break;
            case 'chain': ret = await M.verifyAccountKeyChain(c); break;
            case 'storedChain': ret = await M.verifyStoredAccountKeyChain(c); break;
            case 'certificate': ret = await M.verifyAccountKeyCertificate(c); break;
            case 'actor': ret = await M.verifyActorAccountKeyCertificate(c); break;
            case 'carried': ret = JSON.stringify(M.carriedAccountAnchor(step.share as never)); break;
            case 'proven': ret = JSON.stringify(await M.provenAccountAnchor(step.share as never)); break;
            default: throw new Error(`cert vectors: no op ${step.op}`);
          }
        } catch {
          error = 'threw';
        }
        const wire: Record<string, string> = {};
        for (const k of ['raw', 'jwk', 'lineage', 'share', 'c', 'deviceId'] as const) {
          if (k in step && step[k] !== undefined) wire[`${k}Text`] = JSON.stringify(step[k]);
        }
        const kept = Object.fromEntries(Object.entries(step).filter(([k]) => !(`${k}Text` in wire) && step[k] !== undefined));
        const after: Record<string, string | null> = {};
        for (const k of [CERT, BINDING]) after[k] = localStorage.getItem(k);
        out.push({ ...kept, ...wire, ret: ret === undefined ? null : ret, error, warnings: [...warnings], after });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    localStorage.clear();
    L.resetAccountKeyLineageForTests();
    void KEYS;
    return { about: 'the account key certificate and device binding (card 2, 3995a)', ids: ID, scenarios };
  } finally {
    console.warn = warn;
    g.dispatchEvent = hadDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== 4) problems.push('account-key-cert: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as Array<Record<string, unknown>>;
  for (const op of ['chain', 'storedChain', 'certificate', 'actor']) {
    if (!steps.some((s) => s.op === op && s.ret === true)) problems.push(`account-key-cert: no ${op} holds`);
    if (!steps.some((s) => s.op === op && s.ret === false)) problems.push(`account-key-cert: no ${op} fails`);
  }
  if (!steps.some((s) => s.op === 'actor' && s.ret === true && String(s.cText).includes('merge'))) problems.push('account-key-cert: no converged actor');
  if (!steps.some((s) => s.op === 'proven' && String(s.ret).includes('accountKeyCert'))) problems.push('account-key-cert: no anchor bound');
  if (!steps.some((s) => s.op === 'ensure' && typeof s.ret === 'string')) problems.push('account-key-cert: no certificate made');
  if (!steps.some((s) => s.op === 'ensureBinding' && typeof s.ret === 'string')) problems.push('account-key-cert: no binding made');
  return problems;
}
