/**
 * Account card vectors (N2, 3642o; card 2 2.5.x „device pairing" and the EUDI
 * recovery vault): the pairing guards and the vault fingerprint as the web app
 * runs them, written by the web app's own functions —
 *
 *   * the ack nonces (`pairing-ack-proof.ts`): remembered per kind and target
 *     (the last four), forgotten, and every verdict of `judgeAck` and
 *     `judgeJoinedId` over right, wrong, foreign and missing proofs; `ackProof`
 *     over nonces `atob` reads loosely (whitespace, a trailing `=`, leftover
 *     bits) or refuses; `joinedKeyProofData` and `normalizedId`;
 *   * the short pairing code (`pairing-code-gate.ts`): `normalizePairCode` over
 *     typed text, and the anchor inbox (`AnchorInbox`) step by step — the race
 *     of a foreign anchor first, legacy anchors, the cap, clearing;
 *   * reading an opened anchor (`decodeReceivedAccountAnchor`, device-pairing.ts):
 *     each plaintext sealed for a software identity and decoded by the real
 *     function — the version, the hash, the secret, the guardian ids, the ack
 *     nonce, the pair code's form, the proof fingerprint;
 *   * the compact device code `<id>:<raw point b64url>[:<seal point>]`
 *     (`parseDeviceAddQrPayload`, both stamps `AG1d:` and `ADP1:`): the curve
 *     check, the self-certification, a broken seal part;
 *   * the recovery vault's fingerprint (`recoveryVaultFingerprint`,
 *     eudi-recovery.ts) over vaults with and without identities.
 *
 * Since 3642o these functions are adapters over the core's account card, so
 * writing this file runs the core — and the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_card.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

const b64url = (b: Uint8Array): string => Buffer.from(b).toString('base64url');
const fromB64url = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'base64url'));

async function attempt<T>(f: () => Promise<T> | T): Promise<{ ret: T } | { error: true }> {
  try {
    return { ret: await f() };
  } catch {
    return { error: true };
  }
}

export async function build() {
  // The cards module first, outside the seeded stand-ins.
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const env = installEnv('account-card-vectors-3642o');
  try {
    const P = await import('../../../src/app/lib/pairing-ack-proof');
    const G = await import('../../../src/app/lib/pairing-code-gate');
    const D = await import('../../../src/app/lib/device-pairing');
    const R = await import('../../../src/app/auth/eudi-recovery');
    const C = await import('../../../src/app/auth/crypto');
    const X = await import('../../../src/app/lib/cross-owner-crypto');

    const table = {
      codeCharset: G.PAIR_CODE_CHARSET,
      codeLength: G.PAIR_CODE_LENGTH,
      maxAnchors: G.MAX_COLLECTED_ANCHORS,
      ackTimeoutMs: G.PAIR_ACK_TIMEOUT_MS,
      maxNonces: P.MAX_NONCES_PER_TARGET,
      domains: { device: P.DEVICE_ADD_ACK_DOMAIN, nest: P.NEST_PAIR_ACK_DOMAIN, joined: P.DEVICE_ADD_JOINED_DOMAIN },
    };

    // ── ack nonces ──────────────────────────────────────────────────────────
    const SCANNER = '0123456789abcdef01234567';
    const TARGET = 'fedcba9876543210fedcba98';
    const JOINED = 'aaaabbbbccccddddeeeeffff';
    const n1 = P.newAckNonce(), n2 = P.newAckNonce(), n3 = P.newAckNonce();
    const proof = (domain: string, nonce: string, scanner: string, target: string) => P.ackProof(domain, nonce, scanner, target);
    const devProof1 = await proof(P.DEVICE_ADD_ACK_DOMAIN, n1, SCANNER, TARGET);
    const devProof2 = await proof(P.DEVICE_ADD_ACK_DOMAIN, n2, SCANNER, TARGET);
    const nestProof1 = await proof(P.NEST_PAIR_ACK_DOMAIN, n1, SCANNER, TARGET);
    const joinedProof1 = await proof(P.DEVICE_ADD_JOINED_DOMAIN, n1, SCANNER, JOINED);
    const foreignProof = await proof(P.DEVICE_ADD_ACK_DOMAIN, n3, SCANNER, TARGET);
    const otherScanner = await proof(P.DEVICE_ADD_ACK_DOMAIN, n1, 'ffffffffffffffffffffffff', TARGET);
    const acTarget = 'AC-FEDC-BA98-7654-3210-FEDC-BA98';
    const flipped = (devProof1[0] === 'A' ? 'B' : 'A') + devProof1.slice(1);
    const extra = Array.from({ length: 5 }, () => P.newAckNonce());

    const nonceSteps: Step[] = [
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: devProof1 },
      { op: 'remember', kind: 'device', target: TARGET, nonce: n1 },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: devProof1 },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: null },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: '' },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: 12 },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: flipped },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: devProof1.slice(0, -1) },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: foreignProof },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: otherScanner },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: nestProof1 },
      { op: 'judgeAck', kind: 'nest', scanner: SCANNER, target: TARGET, proof: nestProof1 },
      { op: 'judgeAck', kind: 'device', scanner: '', target: TARGET, proof: devProof1 },
      // The target is kept normalised: the AC- spelling of the same id is the same target.
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: acTarget, proof: devProof1 },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER.toUpperCase(), target: TARGET.toUpperCase(), proof: devProof1 },
      { op: 'judgeJoined', scanner: SCANNER, qrTarget: TARGET, joined: JOINED, proof: joinedProof1 },
      { op: 'judgeJoined', scanner: SCANNER, qrTarget: TARGET, joined: JOINED, proof: devProof1 },
      { op: 'judgeJoined', scanner: SCANNER, qrTarget: TARGET, joined: '', proof: joinedProof1 },
      { op: 'judgeJoined', scanner: '', qrTarget: TARGET, joined: JOINED, proof: joinedProof1 },
      { op: 'judgeJoined', scanner: SCANNER, qrTarget: TARGET, joined: JOINED, proof: undefined },
      { op: 'judgeJoined', scanner: SCANNER, qrTarget: 'ffff', joined: JOINED, proof: joinedProof1 },
      { op: 'remember', kind: 'device', target: TARGET, nonce: n2 },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: devProof1 },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: devProof2 },
      ...extra.slice(0, 3).map((nonce) => ({ op: 'remember', kind: 'device', target: TARGET, nonce })),
      // Four newer tries: the first nonce is out, the second still in.
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: devProof1 },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: devProof2 },
      { op: 'remember', kind: 'device', target: TARGET, nonce: extra[3] },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: devProof2 },
      { op: 'forget', kind: 'nest', target: TARGET },
      { op: 'judgeAck', kind: 'nest', scanner: SCANNER, target: TARGET, proof: nestProof1 },
      { op: 'remember', kind: 'device', target: TARGET, nonce: 'not base64 *' },
      { op: 'remember', kind: 'device', target: TARGET, nonce: '' },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: await proof(P.DEVICE_ADD_ACK_DOMAIN, extra[3], SCANNER, TARGET) },
      { op: 'forget', kind: 'device', target: acTarget },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: TARGET, proof: await proof(P.DEVICE_ADD_ACK_DOMAIN, extra[3], SCANNER, TARGET) },
      { op: 'remember', kind: 'device', target: '', nonce: extra[4] },
      { op: 'judgeAck', kind: 'device', scanner: SCANNER, target: '', proof: await proof(P.DEVICE_ADD_ACK_DOMAIN, extra[4], SCANNER, '') },
    ];
    // `atob` reads more than canonical base64url; an empty key WebCrypto refuses.
    const NONCES = [n1, '', 'A', 'AB', 'AB=', 'AB==', 'AB===', 'AA A', 'A\tB', ' AAAA', 'AA AA', '*bad', '+/AA', '-_AA', 'AAAA=', 'AAAAAAAA', 'QUJD', 'QUJE', `${n1}=`, n1.slice(0, -1) + (n1.endsWith('A') ? 'B' : 'A'), 'éé', ' AAAA'];
    for (const nonce of NONCES) nonceSteps.push({ op: 'ackProof', domain: P.DEVICE_ADD_ACK_DOMAIN, nonce, scanner: SCANNER, target: TARGET });
    nonceSteps.push({ op: 'ackProof', domain: 'some/other/domain', nonce: n2, scanner: acTarget, target: 'Ac-12-34' });
    for (const [s, q, j] of [[SCANNER, TARGET, JOINED], [acTarget, 'AC-00-11', 'ac-AA-bb'], ['', '', ''], ['x-y-z', 'İstanbul', 'ÄÖÜ']]) {
      nonceSteps.push({ op: 'joinedKeyData', scanner: s, qrTarget: q, joined: j });
    }
    for (const id of [SCANNER, acTarget, 'ac-12', 'AC12', 'xAC-12', 'A-B-C', '', 'ẞ-İ']) nonceSteps.push({ op: 'normalizedId', id });

    const nonces = [];
    for (const step of nonceSteps) {
      let ret: unknown;
      switch (step.op) {
        case 'remember': ret = P.rememberAckNonce(step.kind as 'device', step.target as string, step.nonce as string) ?? null; break;
        case 'forget': ret = P.forgetAckNonce(step.kind as 'device', step.target as string) ?? null; break;
        case 'judgeAck': ret = await P.judgeAck(step.kind as 'device', step.scanner as string, step.target as string, step.proof); break;
        case 'judgeJoined': ret = await P.judgeJoinedId(step.scanner as string, step.qrTarget as string, step.joined as string, step.proof); break;
        case 'ackProof': ret = await attempt(() => P.ackProof(step.domain as string, step.nonce as string, step.scanner as string, step.target as string)); break;
        case 'joinedKeyData': ret = P.joinedKeyProofData(step.scanner as string, step.qrTarget as string, step.joined as string); break;
        case 'normalizedId': ret = P.normalizedId(step.id as string); break;
        default: throw new Error(`account-card vectors: no op ${step.op}`);
      }
      nonces.push({ ...step, ret });
    }
    P.forgetAckNonce('device', TARGET);
    P.forgetAckNonce('device', '');

    // ── the short code ──────────────────────────────────────────────────────
    const TYPED = [' ab-c d2 3x9 ', 'K7M2PQ', 'k7m2pq', 'K7M2PQX', 'K7M2', '', 'straße', 'ß', 'ﬀ', 'ǆ', 'ﬃ', 'I1O0', 'ABCDEFGHJKLMNPQRSTUVWXYZ', 'ä2b3c4d5', '𝐀BCDEF', 'ＡＢＣ', 'ı', 'ǰ'];
    const codes = TYPED.map((input) => ({ input, ret: G.normalizePairCode(input) }));

    const anchor = (from: string | null, eudiHash: string, pairCode: string | null, extraMembers: Record<string, unknown> = {}) =>
      ({ from, eudiHash, accountSecret: `s-${eudiHash}`, guardianIds: [], ackNonce: null, pairCode, ...extraMembers });
    const INBOX: Array<{ name: string; steps: Step[] }> = [
      {
        name: 'race-foreign-first',
        steps: [
          { op: 'flags' },
          { op: 'pick', typed: 'K7M2PQ' },
          { op: 'add', anchor: anchor('fremd', 'H-fremd', 'ZZZZZZ') },
          { op: 'add', anchor: anchor('echt', 'H-echt', 'K7M2PQ', { ackNonce: 'n', guardianIds: ['g1'], proofFp: { v: 1, fp: 'ab' } }) },
          { op: 'flags' },
          { op: 'pick', typed: 'k7m2pq' },
          { op: 'pick', typed: ' k7-m2 pq ' },
          { op: 'pick', typed: 'K7M2P' },
          { op: 'pick', typed: 'K7M2PQQ' },
          { op: 'pick', typed: 'AAAAAA' },
          { op: 'pick', typed: '' },
          { op: 'clear' },
          { op: 'flags' },
          { op: 'pick', typed: 'K7M2PQ' },
        ],
      },
      {
        name: 'legacy-only-and-beside',
        steps: [
          { op: 'add', anchor: anchor('alt', 'H-alt', null) },
          { op: 'flags' },
          { op: 'pick', typed: 'K7M2PQ' },
          { op: 'pick', typed: '' },
          { op: 'add', anchor: anchor('neu', 'H-neu', 'ABCDEF') },
          { op: 'flags' },
          { op: 'pick', typed: 'ABCDEF' },
          { op: 'pick', typed: 'K7M2PQ' },
          { op: 'add', anchor: anchor('leer', 'H-leer', '') },
          { op: 'flags' },
        ],
      },
      {
        name: 'same-from-and-repeat',
        steps: [
          { op: 'add', anchor: anchor('x', 'H1', 'ABCDEF') },
          { op: 'add', anchor: anchor('x', 'H2', 'GHJKLM') },
          { op: 'add', anchor: anchor('y', 'H3', 'ABCDEF') },
          { op: 'pick', typed: 'ABCDEF' },
          { op: 'pick', typed: 'GHJKLM' },
          { op: 'flags' },
        ],
      },
      {
        name: 'cap',
        steps: [
          { op: 'add', anchor: anchor('first', 'H-first', 'QQQQQQ') },
          ...Array.from({ length: G.MAX_COLLECTED_ANCHORS + 2 }, (_, i) => ({ op: 'add', anchor: anchor(`f${i}`, `H${i}`, i % 3 === 0 ? null : 'RRRRRR') })),
          { op: 'flags' },
          { op: 'pick', typed: 'QQQQQQ' },
          { op: 'pick', typed: 'RRRRRR' },
          { op: 'add', anchor: anchor('last', 'H-last', 'SSSSSS') },
          { op: 'pick', typed: 'SSSSSS' },
          { op: 'flags' },
        ],
      },
    ];
    const inbox = [];
    for (const sc of INBOX) {
      const box = new G.AnchorInbox();
      const out = [];
      for (const step of sc.steps) {
        let ret: unknown;
        switch (step.op) {
          case 'add': ret = box.add(step.anchor as never) ?? null; break;
          case 'pick': ret = box.pick(step.typed as string); break;
          case 'clear': ret = box.clear() ?? null; break;
          case 'flags': ret = { size: box.size, hasCoded: box.hasCoded, hasLegacy: box.hasLegacy, onlyLegacy: box.onlyLegacy }; break;
          default: throw new Error(`account-card vectors: no inbox op ${step.op}`);
        }
        out.push({ ...step, ret: ret === undefined ? null : ret });
      }
      inbox.push({ name: sc.name, steps: out });
    }

    // ── identities for anchors and device codes ─────────────────────────────
    const ident = async (name: string) => {
      const pair = await C.generateIdentityKeyPair();
      const deviceId = await C.deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
      return { deviceId, displayName: name, publicKeyJwk, privateKeyJwk, keyType: 'jwk', createdAt: new Date().toISOString() };
    };
    const A = await ident('A');
    const B = await ident('B');
    const raw = (jwk: JsonWebKey) => {
      const out = new Uint8Array(65);
      out[0] = 4;
      out.set(fromB64url(String(jwk.x)), 1);
      out.set(fromB64url(String(jwk.y)), 33);
      return out;
    };
    const rawA = b64url(raw(A.publicKeyJwk));
    const rawB = b64url(raw(B.publicKeyJwk));

    // ── reading an opened anchor ────────────────────────────────────────────
    localStorage.setItem('aregoland_identity', JSON.stringify(A));
    const H = 'e'.repeat(64);
    const PLAIN = [
      JSON.stringify({ v: 1, eudi_hash: H, account_secret: 'geheim', ack_nonce: 'bm9uY2U', pair_code: 'K7M2PQ', proof_fp: { v: 1, fp: 'ab', commit: 'cd', reveals: [] } }),
      JSON.stringify({ v: 1, eudi_hash: H, guardian_ids: ['g1', '', 7, null, 'g2', 'g1'], ack_nonce: 'n', pair_code: 'ABCDEF' }),
      JSON.stringify({ v: 1, eudi_hash: H }),
      '{"v":1.0,"eudi_hash":"h"}',
      '{"v":"1","eudi_hash":"h"}',
      '{"v":2,"eudi_hash":"h"}',
      '{"eudi_hash":"h"}',
      '{"v":1,"eudi_hash":""}',
      '{"v":1,"eudi_hash":5}',
      '{"v":1,"eudi_hash":"h","account_secret":"  "}',
      '{"v":1,"eudi_hash":"h","account_secret":" x "}',
      '{"v":1,"eudi_hash":"h","account_secret":"\\u00a0\\ufeff"}',
      '{"v":1,"eudi_hash":"h","account_secret":9}',
      '{"v":1,"eudi_hash":"h","guardian_ids":"g1"}',
      '{"v":1,"eudi_hash":"h","ack_nonce":""}',
      '{"v":1,"eudi_hash":"h","ack_nonce":3}',
      '{"v":1,"eudi_hash":"h","pair_code":"ABCDE"}',
      '{"v":1,"eudi_hash":"h","pair_code":"ABCDE0"}',
      '{"v":1,"eudi_hash":"h","pair_code":"abcdef"}',
      '{"v":1,"eudi_hash":"h","pair_code":"ABCDEFG"}',
      '{"v":1,"eudi_hash":"h","pair_code":"ABCD𝐀"}',
      '{"v":1,"eudi_hash":"h","pair_code":123456}',
      '{"v":1,"eudi_hash":"h","proof_fp":null}',
      '{"v":1,"eudi_hash":"h","proof_fp":"x"}',
      '{"v":1,"eudi_hash":"h","proof_fp":[1,{"a":2}]}',
      '{"v":1,"eudi_hash":"first","eudi_hash":"second"}',
      '{"v":1,"eudi_hash":"h","__proto__":{"x":1}}',
      'null',
      '[]',
      '5',
      '"text"',
      'not json',
      '',
      ' {"v":1,"eudi_hash":"h"} ',
    ];
    const anchors = [];
    for (const plain of PLAIN) {
      const sealed = await X.encryptStringForRecipient(A.deviceId, A.publicKeyJwk, plain);
      const got = await attempt(() => D.decodeReceivedAccountAnchor(sealed));
      anchors.push({ plain, ...('ret' in got ? { ret: got.ret } : { error: true }) });
    }
    localStorage.clear();

    // ── the compact device code ─────────────────────────────────────────────
    const groupsAc = (id: string) => `AC-${id.toUpperCase().match(/.{1,4}/g)!.join('-')}`;
    const notOnCurve = (() => { const r = raw(A.publicKeyJwk); r[64] ^= 1; return b64url(r); })();
    const prefix02 = (() => { const r = raw(A.publicKeyJwk); r[0] = 2; return b64url(r); })();
    const short64 = b64url(raw(A.publicKeyJwk).slice(0, 64));
    const lastBits = rawA.slice(0, -1) + String.fromCharCode(rawA.charCodeAt(rawA.length - 1) ^ 1);
    const sealJunk = (() => { const r = new Uint8Array(65); r[0] = 4; r.fill(7, 1); return b64url(r); })();
    const BODIES = [
      `${A.deviceId}:${rawA}`,
      `${A.deviceId}:${rawA}:${rawB}`,
      `${A.deviceId}:${rawA}:!!!`,
      `${A.deviceId}:${rawA}:AAAA`,
      `${A.deviceId}:${rawA}:${sealJunk}`,
      `${A.deviceId}:${rawA}:`,
      `${B.deviceId}:${rawA}`,
      `${groupsAc(A.deviceId)}:${rawA}`,
      `${A.deviceId.toUpperCase()}:${rawA}`,
      `${A.deviceId.slice(0, 12)}:${rawA}`,
      `:${rawA}`,
      `${A.deviceId}:`,
      `${A.deviceId}:${rawA}:${rawB}:${rawB}`,
      A.deviceId,
      '',
      `${A.deviceId}:${notOnCurve}`,
      `${A.deviceId}:${prefix02}`,
      `${A.deviceId}:${short64}`,
      `${A.deviceId}:${rawA}=`,
      `${A.deviceId}:${rawA}==`,
      `${A.deviceId}:${lastBits}`,
      `${A.deviceId}:${rawA.slice(0, 40)} ${rawA.slice(40)}`,
      `${A.deviceId}:${rawA.replace(/-/g, '+').replace(/_/g, '/')}`,
      ` ${A.deviceId}:${rawA}`,
    ];
    const qr = [];
    for (const body of BODIES) {
      qr.push({
        body,
        ret: await D.parseDeviceAddQrPayload(`AG1d:${body}`),
        adp1: await D.parseDeviceAddQrPayload(`ADP1:${body}`),
      });
    }

    // ── the recovery vault's fingerprint ────────────────────────────────────
    const jwk = (d?: unknown) => ({ kty: 'EC', crv: 'P-256', x: 'x', y: 'y', ...(d === undefined ? {} : { d }) });
    const vid = (id: string, over: Record<string, unknown> = {}) => ({ id, profile_root: `root-${id}`, account_secret: `sec-${id}`, recovery_jwk: jwk(`d-${id}`), nickname: 'n', created_at: '', hidden: false, ...over });
    const base = { v: 1, eudi_hash: 'a'.repeat(64), account_secret: 's'.repeat(43), guardian_ids: [] as string[], created_at: '2026-10-21T12:00:00.000Z' };
    const VAULTS: unknown[] = [
      base,
      { ...base, guardian_ids: ['ffff00000000000000000000', '0123456789abcdef01234567', 'aaaa00000000000000000000'] },
      { ...base, guardian_ids: ['b', 'a', 'B', 'A', '-', '1'] },
      { ...base, identities: [] },
      { ...base, identities: [vid('ffeeddccbbaa998877665544')] },
      { ...base, identities: [vid('ffeeddccbbaa998877665544'), vid('0011223344556677889900aa'), vid('7f00ab00cd00ef0012003400', { hidden: true })] },
      { ...base, identities: [vid('9a'), vid('a9'), vid('99'), vid('aa'), vid('a-1'), vid('a1'), vid('a')] },
      { ...base, identities: [vid('b1', { recovery_jwk: jwk() }), vid('b2', { recovery_jwk: jwk(null) }), vid('b3', { recovery_jwk: jwk(17) }), vid('b4', { recovery_jwk: jwk('') })] },
      { ...base, created_at: 'other', guardian_ids: ['g'], identities: [vid('c1', { nickname: 'other', created_at: 'x' })] },
    ];
    const fingerprints = [];
    for (const vault of VAULTS) fingerprints.push({ vault, ret: await R.recoveryVaultFingerprint(vault as never) });

    return {
      about: 'The account card in the core (3642o): the pairing ack nonces and their verdicts, the short pairing code and the anchor inbox, reading an opened anchor, the compact device code, the recovery vault fingerprint',
      sources: ['src/app/lib/pairing-ack-proof.ts', 'src/app/lib/pairing-code-gate.ts', 'src/app/lib/device-pairing.ts', 'src/app/auth/eudi-recovery.ts'],
      table,
      nonces,
      codes,
      inbox,
      anchors,
      qr,
      fingerprints,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const G = await import('../../../src/app/lib/pairing-code-gate');
  const R = await import('../../../src/app/auth/eudi-recovery');
  for (const c of doc.codes) if (G.normalizePairCode(c.input) !== c.ret) problems.push(`account-card: normalizePairCode(${JSON.stringify(c.input)}) differs`);
  for (const f of doc.fingerprints) if (await R.recoveryVaultFingerprint(f.vault as never) !== f.ret) problems.push('account-card: a vault fingerprint differs');
  if (!doc.nonces.some((s) => s.ret === 'accept') || !doc.nonces.some((s) => s.ret === 'reject')) problems.push('account-card: the ack verdicts never change');
  if (!doc.qr.some((q) => q.ret) || !doc.qr.some((q) => !q.ret)) problems.push('account-card: the device code is always or never read');
  return problems;
}
