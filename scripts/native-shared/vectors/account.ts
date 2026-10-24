/**
 * Account vectors (N2, 3642k): who a device is and what it proves.
 *
 *   * the device id — first 12 bytes of SHA-256 over the raw P-256 point,
 *     24 lowercase hex (`src/app/auth/crypto.ts` `deriveDeviceIdFromJwk`), the
 *     id test `isDeviceId` and the self-certification `deviceIdSelfCertifies`
 *     (`src/app/lib/learned-identity-keys.ts`); the AL-ID is server-given, not
 *     derived, so it has no form here;
 *   * identity signatures: software (`signData`), and the WebAuthn `WA1:` hull
 *     built here around a SOFTWARE key (a real authenticator cannot run under
 *     node), read by `verifyAnyIdentitySignature`;
 *   * the account key: its certificate by the device key, the device binding by
 *     the account key (`src/app/lib/account-key-cert.ts`), the derivation
 *     `deriveFromAccountKey` (`account-key.ts`) and a succession
 *     (`account-key-lineage.ts`);
 *   * the account's proof fingerprint record (`src/app/auth/account-proof-fp.ts`);
 *   * the line proof (`src/app/auth/ownership-proof.ts`), the server frame MAC
 *     (`src/app/lib/server-frame-proof.ts`, written by the server's own
 *     `signaling-server/server-frame-proof.js`), the pairing ack proofs
 *     (`src/app/lib/pairing-ack-proof.ts`);
 *   * the room-channel sender key (`crypto.ts` 1175c).
 */
import { readFileSync } from 'node:fs';
import {
  decryptWithSenderKey, deriveDeviceIdFromJwk, encryptWithSenderKey, generateSenderKeyBase64, isDeviceId,
  signData, verifyAnyIdentitySignature, verifyData,
} from '../../../src/app/auth/crypto';
import { deviceIdSelfCertifies } from '../../../src/app/lib/learned-identity-keys';
import {
  accountDeviceBindingPayload, accountKeyCertPayload, verifyAccountKeyCertificate, verifyStoredAccountKeyChain,
} from '../../../src/app/lib/account-key-cert';
import { deriveFromAccountKey } from '../../../src/app/lib/account-key';
import { createAccountKeySuccession, verifyAccountKeySuccession } from '../../../src/app/lib/account-key-lineage';
import {
  adoptOwnProof, getAccountProofRecord, mayReplaceAccountProof, parseAccountProofRecord,
} from '../../../src/app/auth/account-proof-fp';
import { getIdentityLineProof, getLineProof, resetOwnershipProof } from '../../../src/app/auth/ownership-proof';
import { createFrameKey, importFrameKey, isServerFrame, splitServerFrame } from '../../../src/app/lib/server-frame-proof';
import {
  DEVICE_ADD_ACK_DOMAIN, DEVICE_ADD_JOINED_DOMAIN, NEST_PAIR_ACK_DOMAIN, ackProof, forgetAckNonce, joinedKeyProofData,
  judgeAck, judgeJoinedId, newAckNonce, rememberAckNonce,
} from '../../../src/app/lib/pairing-ack-proof';
import { attestFrame } from '../../../signaling-server/server-frame-proof.js';
import { hex, installEnv, p256FromScalar, pattern, sha256hex, utf8, type Env } from './env';

const DEVICE = p256FromScalar(pattern(32, 50));
const ACCOUNT = p256FromScalar(pattern(32, 51));
const ACCOUNT_NEXT = p256FromScalar(pattern(32, 52));
const JOINED = p256FromScalar(pattern(32, 53));
const FURTHER = p256FromScalar(pattern(32, 54));
const AT = '2026-10-21T12:00:00.000Z';
const SIGNED_TEXT = 'aregoland-vector|Grüße aus dem Konto|1792584000000';
const DERIVE_INFO = 'aregoland/group-move/v1|haus-7';
const PROOF_A = { source: 'self' as const, value: 'abcd-efgh jkmn-pqrs-tuvw-xyz2' };
const PROOF_B = { source: 'wallet' as const, value: '  Wallet-Nachweis:Ä1b2  ' };
const FRAME_TEXT = '{"type":"inbox_msg","id":"m-0001","from":"1a2b3c4d5e6f7a8b9c0d1e2f","payload":"Grüße"}';
const SENDER_TEXT = 'Raum-Nachricht – äöüß ✓';

const SIG_NOTE = 'ECDSA P-256/SHA-256 signatures (IEEE P1363 r‖s, base64) made with a deterministic nonce by the writer: verify them, do not expect to reproduce them.';

const raw65 = (jwk: JsonWebKey): Uint8Array =>
  new Uint8Array([4, ...Buffer.from(jwk.x!, 'base64url'), ...Buffer.from(jwk.y!, 'base64url')]);
const b64url = (b: Uint8Array): string => Buffer.from(b).toString('base64url');
const pub = (jwk: JsonWebKey): JsonWebKey => ({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });

interface HullOptions {
  origin: string;
  /** Host whose SHA-256 is the rpIdHash. */
  rpHost: string;
  /** authenticatorData flags byte (0x05 = UP + UV). */
  flags?: number;
  type?: string;
  crossOrigin?: boolean;
  /** The text the challenge is the SHA-256 of (default: the signed data). */
  challengeOf?: string;
  /** Signs with this key instead (a hull that must not verify). */
  signer?: JsonWebKey;
}

/**
 * The `WA1:` signature form of a WebAuthn identity, built around a SOFTWARE
 * key: a real authenticator does not run under node. The hull (DER signature,
 * authenticatorData, clientDataJSON) is byte for byte what a platform
 * authenticator hands back; the app's reader (`verifyAnyIdentitySignature`)
 * judges every variant below.
 */
async function webAuthnHull(privateJwk: JsonWebKey, data: string, o: HullOptions): Promise<{ signature: string; authenticatorDataHex: string; clientDataJSON: string; derHex: string }> {
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(o.challengeOf ?? data))));
  const clientDataJSON = JSON.stringify({ type: o.type ?? 'webauthn.get', challenge, origin: o.origin, crossOrigin: o.crossOrigin ?? false });
  const rpIdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(o.rpHost)));
  const authData = new Uint8Array([...rpIdHash, o.flags ?? 0x05, 0, 0, 0, 7]); // sign count 7
  const cdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(clientDataJSON)));
  const key = await crypto.subtle.importKey('jwk', o.signer ?? privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const rs = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new Uint8Array([...authData, ...cdHash])));
  const der = rawToDer(rs);
  const payload = { s: b64url(der), a: b64url(authData), c: b64url(utf8(clientDataJSON)) };
  return { signature: `WA1:${b64url(utf8(JSON.stringify(payload)))}`, authenticatorDataHex: hex(authData), clientDataJSON, derHex: hex(der) };
}

function rawToDer(rs: Uint8Array): Uint8Array {
  const int = (b: Uint8Array) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    const v = b.subarray(i);
    return v[0] & 0x80 ? [0x02, v.length + 1, 0, ...v] : [0x02, v.length, ...v];
  };
  const body = [...int(rs.subarray(0, 32)), ...int(rs.subarray(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

/** A line the server answers with one nonce — what `getLineProof` asks on. */
function fakeLine(nonce: string): WebSocket {
  const listeners = new Map<string, Set<(e: unknown) => void>>();
  return {
    readyState: 1,
    addEventListener(t: string, f: (e: unknown) => void) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t)!.add(f); },
    removeEventListener(t: string, f: (e: unknown) => void) { listeners.get(t)?.delete(f); },
    send(text: string) {
      if (JSON.parse(text).type !== 'auth_challenge_request') return;
      queueMicrotask(() => { for (const f of listeners.get('message') ?? []) f({ data: JSON.stringify({ type: 'auth_challenge', nonce }) }); });
    },
  } as unknown as WebSocket;
}

function seedAccountKey(env: Env, rec: { publicJwk: JsonWebKey; privateJwk: JsonWebKey }): void {
  env.storage.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: rec.publicJwk, privateKeyJwk: rec.privateJwk, createdAt: AT }));
}

export async function build() {
  // 3642o: the pairing proofs and the vault fingerprint run in the core's cards module.
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const env = installEnv('account');
  try {
    // ── device id ──
    const deviceId = await deriveDeviceIdFromJwk(DEVICE.publicJwk);
    const accountFp = await deriveDeviceIdFromJwk(ACCOUNT.publicJwk);
    const joinedId = await deriveDeviceIdFromJwk(JOINED.publicJwk);
    const furtherId = await deriveDeviceIdFromJwk(FURTHER.publicJwk);
    const idCases = [deviceId, deviceId.toUpperCase(), deviceId.slice(0, 12), ` ${deviceId} `, 'AC-1A2B-3C4D-5E6F', 'AC-1a2b', `${deviceId}0`, 'AL-ARAS-0001', '', 'g'.repeat(24)];
    const selfCases: Array<[string, string]> = [
      [deviceId, deviceId], [deviceId, deviceId.toUpperCase()],
      [deviceId, `AC-${deviceId.match(/.{4}/g)!.join('-')}`], [deviceId, deviceId.slice(0, 12)],
      [deviceId, joinedId], [deviceId, ''], ['', ''],
    ];

    // ── signatures ──
    const sigSoftware = await signData({ keyType: 'jwk', privateKeyJwk: DEVICE.privateJwk }, SIGNED_TEXT);
    const wa1 = await webAuthnHull(DEVICE.privateJwk, SIGNED_TEXT, { origin: 'https://app.aregoland.eu', rpHost: 'app.aregoland.eu' });
    const wa1Local = await webAuthnHull(DEVICE.privateJwk, SIGNED_TEXT, { origin: 'http://localhost:5173', rpHost: 'localhost' });
    // Every RP check of the reader, one hull each — judged by the app itself.
    const hullCases: Array<[string, HullOptions]> = [
      ['app origin', { origin: 'https://aregoland.de', rpHost: 'aregoland.de' }],
      ['www origin', { origin: 'https://www.aregoland.com', rpHost: 'www.aregoland.com' }],
      ['dev origin', { origin: 'https://dev.aregoland.eu', rpHost: 'dev.aregoland.eu' }],
      ['tauri origin', { origin: 'tauri://localhost', rpHost: 'localhost' }],
      ['https tauri origin', { origin: 'https://tauri.localhost', rpHost: 'tauri.localhost' }],
      ['shell origin', { origin: 'aregoland://app.localhost', rpHost: 'app.localhost' }],
      ['localhost https any port', { origin: 'https://localhost:8443', rpHost: 'localhost' }],
      ['localhost without port', { origin: 'http://localhost', rpHost: 'localhost' }],
      ['UP only', { origin: 'https://app.aregoland.eu', rpHost: 'app.aregoland.eu', flags: 0x01 }],
      ['foreign origin', { origin: 'https://evil.example', rpHost: 'evil.example' }],
      ['origin with a path', { origin: 'https://app.aregoland.eu/', rpHost: 'app.aregoland.eu' }],
      ['origin with a port', { origin: 'https://app.aregoland.eu:443', rpHost: 'app.aregoland.eu' }],
      ['ftp localhost', { origin: 'ftp://localhost', rpHost: 'localhost' }],
      ['rpIdHash of another host', { origin: 'https://app.aregoland.eu', rpHost: 'aregoland.eu' }],
      ['user not present', { origin: 'https://app.aregoland.eu', rpHost: 'app.aregoland.eu', flags: 0x04 }],
      ['cross-origin frame', { origin: 'https://app.aregoland.eu', rpHost: 'app.aregoland.eu', crossOrigin: true }],
      ['create, not get', { origin: 'https://app.aregoland.eu', rpHost: 'app.aregoland.eu', type: 'webauthn.create' }],
      ['challenge of other data', { origin: 'https://app.aregoland.eu', rpHost: 'app.aregoland.eu', challengeOf: `${SIGNED_TEXT}!` }],
      ['signed by another key', { origin: 'https://app.aregoland.eu', rpHost: 'app.aregoland.eu', signer: JOINED.privateJwk }],
    ];
    const devPublic = pub(DEVICE.publicJwk);
    const webauthnCases = [];
    for (const [name, o] of hullCases) {
      const h = await webAuthnHull(DEVICE.privateJwk, SIGNED_TEXT, o);
      webauthnCases.push({ name, signature: h.signature, ok: await verifyAnyIdentitySignature(devPublic, h.signature, SIGNED_TEXT) });
    }
    if (!(await verifyAnyIdentitySignature(devPublic, wa1.signature, SIGNED_TEXT)) || await verifyData(devPublic, wa1.signature, SIGNED_TEXT)) {
      throw new Error('account: the WA1 hull is not read as the app reads it');
    }

    // ── account key ──
    const certPayload = accountKeyCertPayload(ACCOUNT.publicJwk);
    const cert = await signData({ keyType: 'jwk', privateKeyJwk: DEVICE.privateJwk }, certPayload);
    const bindingPayload = accountDeviceBindingPayload(deviceId);
    const binding = await signData({ keyType: 'jwk', privateKeyJwk: ACCOUNT.privateJwk }, bindingPayload);
    seedAccountKey(env, ACCOUNT);
    const derived = await deriveFromAccountKey(DERIVE_INFO, 32);
    const succession = await createAccountKeySuccession('rotate',
      { publicKeyJwk: ACCOUNT.publicJwk, privateKeyJwk: ACCOUNT.privateJwk },
      { publicKeyJwk: ACCOUNT_NEXT.publicJwk, privateKeyJwk: ACCOUNT_NEXT.privateJwk }, AT);
    if (!derived || !succession) throw new Error('account: the account key derivation or succession failed');

    // ── proof fingerprint record ──
    if (await adoptOwnProof(PROOF_A, null) !== 'stored') throw new Error('account: first proof not stored');
    const first = getAccountProofRecord();
    if (await adoptOwnProof(PROOF_B, PROOF_A) !== 'stored') throw new Error('account: renewal not stored');
    const renewed = getAccountProofRecord();
    if (!first || !renewed) throw new Error('account: no proof record');
    const forged = { ...renewed, reveals: [first.commit] };
    const sameFpOtherCommit = { ...first, commit: renewed.commit };
    const replaceCases = [
      { name: 'nothing stored', stored: null, incoming: first },
      { name: 'the same record', stored: first, incoming: first },
      { name: 'renewal with the reveal', stored: first, incoming: renewed },
      { name: 'back to the older record', stored: renewed, incoming: first },
      { name: 'same fingerprint, other commit', stored: first, incoming: sameFpOtherCommit },
      { name: 'renewal carrying the commit instead of the reveal', stored: first, incoming: forged },
    ];
    const replace = [];
    for (const c of replaceCases) replace.push({ ...c, ok: await mayReplaceAccountProof(c.stored, c.incoming) });
    const parseInputs = [
      JSON.stringify(renewed),
      `{"v":1.0,"fp":"${first.fp}","commit":"${first.commit}"}`,
      `{"v":"1","fp":"${first.fp}","commit":"${first.commit}","reveals":[]}`,
      `{"v":1,"fp":"${first.fp.toUpperCase()}","commit":"${first.commit}","reveals":[]}`,
      `{"v":1,"fp":"${first.fp}","commit":"${first.commit}","reveals":"${first.commit}"}`,
      `{"v":1,"fp":"${first.fp}","commit":"${first.commit}","reveals":[7,"x","${first.commit}",null,${Array.from({ length: 9 }, (_, i) => `"${String(i).repeat(64)}"`).join(',')}]}`,
      `{"v":1,"fp":"${first.fp}","commit":"${first.commit}","v":2}`,
      '[]', 'null', '"text"', '{"v":1', '',
    ];
    const parse = parseInputs.map((input) => ({ input, record: parseAccountProofRecord(input) }));

    // ── line proofs ──
    resetOwnershipProof();
    const nonce = 'n0nce-7f3a9c';
    const frameKey = createFrameKey();
    const identity = { deviceId, displayName: 'Vektor', publicKeyJwk: DEVICE.publicJwk, privateKeyJwk: DEVICE.privateJwk, createdAt: AT };
    const lineAuth = await getLineProof(fakeLine(nonce), identity, 'auth', frameKey);
    const lineJoin = await getLineProof(fakeLine('join-nonce-2'), identity, 'join');
    const lineFurther = await getIdentityLineProof(fakeLine('further-nonce-3'), { deviceId: furtherId, publicKeyJwk: FURTHER.publicJwk, privateKeyJwk: FURTHER.privateJwk });
    if (!lineAuth || !lineJoin || !lineFurther) throw new Error('account: a line proof failed');
    const sessionKey = env.generated.find((g) => g.algorithm === 'ECDSA');

    // ── server frame ──
    const attested = attestFrame(frameKey, FRAME_TEXT);
    const mac = attested.slice(-66, -2);
    const splitInputs = [
      attested, FRAME_TEXT, `${FRAME_TEXT.slice(0, -1)},"srv":"${mac.toUpperCase()}"}`, `${FRAME_TEXT.slice(0, -1)},"srv":"${mac}"} `,
      `${FRAME_TEXT.slice(0, -1)},"srv":"${mac.slice(1)}"}`, `,"srv":"${mac}"}`, `${FRAME_TEXT.slice(0, -1)},"srv":"${mac}","x":1}`,
      `{"a":{"srv":"${mac}"},"srv":"${mac}"}`,
    ];
    const split = splitInputs.map((raw) => ({ raw, split: splitServerFrame(raw), verifies: false }));
    const frameKeyPromise = importFrameKey(frameKey);
    for (const c of split) c.verifies = await isServerFrame(c.raw, frameKeyPromise);
    const attestInputs = [FRAME_TEXT, '{}', '[1,2]', ' {"a":1}', 'text', '{"a":"ü"}'];
    const attest = attestInputs.map((text) => ({ text, attested: attestFrame(frameKey, text) }));

    // ── pairing acks ──
    const ackNonce = newAckNonce();
    const scannerId = deviceId;
    const nestTarget = `AC-${joinedId.toUpperCase().match(/.{4}/g)!.join('-')}`;
    const joinedData = joinedKeyProofData(scannerId, nestTarget, joinedId);

    // ── sender key ──
    const senderKey = generateSenderKeyBase64();
    const senderSealed = await encryptWithSenderKey(senderKey, SENDER_TEXT);

    return {
      format: 'account',
      sources: [
        'src/app/auth/crypto.ts', 'src/app/lib/learned-identity-keys.ts', 'src/app/lib/account-key.ts', 'src/app/lib/account-key-cert.ts',
        'src/app/lib/account-key-lineage.ts', 'src/app/auth/account-proof-fp.ts', 'src/app/auth/ownership-proof.ts',
        'src/app/lib/server-frame-proof.ts', 'signaling-server/server-frame-proof.js', 'src/app/lib/pairing-ack-proof.ts',
      ],
      signatureNote: SIG_NOTE,
      deviceId: {
        note: 'deviceId = lowercase hex of SHA-256(raw P-256 point, 65 bytes)[0..12]. isDeviceId: 12 or 24 hex (any case, trimmed) or the old AC-xx(xx)-… groups. selfCertifies(derived, claimed): both stripped of a leading AC- and every "-", lowercased; claimed must be 24 hex and equal. The AL-ID is given by the server, not derived.',
        publicJwk: DEVICE.publicJwk, rawHex: hex(raw65(DEVICE.publicJwk)), sha256Hex: sha256hex(raw65(DEVICE.publicJwk)), deviceId,
        isDeviceId: idCases.map((value) => ({ value, ok: isDeviceId(value) })),
        selfCertifies: selfCases.map(([derived, claimed]) => ({ derived, claimed, ok: deviceIdSelfCertifies(derived, claimed) })),
      },
      webauthnCases: {
        note: 'Every WA1 hull below is judged by the app\'s verifyAnyIdentitySignature (ok) with the device key of `signature` over `signature.data`. verifyData refuses every WA1 signature.',
        cases: webauthnCases,
      },
      signature: {
        note: `signData software form = base64(r‖s) over utf8(data). WA1 = "WA1:" + base64url(JSON {s: base64url(DER sig), a: base64url(authenticatorData), c: base64url(clientDataJSON)}); the signature is over authenticatorData ‖ SHA-256(clientDataJSON), clientData.challenge = base64url(SHA-256(utf8(data))), type webauthn.get, origin one of the app's (or http(s)://localhost:any), authenticatorData[0..32] = SHA-256(origin host), flags bit 0 (UP) set. Covered with a SOFTWARE key: a real authenticator does not run under node, the hull and its checks are the same. ${SIG_NOTE}`,
        privateJwk: DEVICE.privateJwk, data: SIGNED_TEXT, software: sigSoftware, webauthn: wa1, webauthnLocalhost: wa1Local,
      },
      accountKey: {
        note: `cert = device key signs "aregoland-account-key-cert:v1:" + canonical account JWK (JSON.stringify({kty,crv,x,y})); binding = account key signs "aregoland-account-device-binding:v1:" + deviceId. derive = HKDF-SHA-256(ikm utf8(account JWK d as base64url text), salt utf8("aregoland/account-key/derive/v1"), info utf8(info)). succession canonical = "aregoland-account-key-succession:v1:" + JSON.stringify({kind, prev: canonical prev JWK, next: canonical next JWK, at}), signed by prev AND next. ${SIG_NOTE}`,
        device: { ...DEVICE, deviceId }, account: { ...ACCOUNT, fingerprint: accountFp }, next: ACCOUNT_NEXT,
        certPayload, cert, bindingPayload, binding,
        derive: { info: DERIVE_INFO, length: 32, hex: hex(derived) },
        succession,
      },
      proofRecord: {
        note: 'fp = SHA-256 hex of utf8(source|normalized proof); reveal = SHA-256 hex of utf8("aregoland/proof-renew/v1|" + source + "|" + normalized); commit = SHA-256 hex of utf8("aregoland/proof-commit/v1|" + reveal). A successor carries the predecessor\'s reveal (last 8). normalized: self → trim, upper case, drop whitespace and "-"; wallet → trim only.',
        proofA: PROOF_A, proofB: PROOF_B, first, renewed,
        replace, parse,
      },
      line: {
        note: `session = identity signs "aregoland/ws-session/v1|<deviceId>|<session x>|<session y>|<timestamp ms>"; binding = session key signs "aregoland/ws-bind/v1|<deviceId>|<line nonce>|<purpose>|<frame key hex or empty>" (purpose auth, join, auth-identity). The session key is a fresh software key of the app run (its private half is given only because the writer drew it). ${SIG_NOTE}`,
        identity: { deviceId, ...DEVICE }, further: { deviceId: furtherId, ...FURTHER }, sessionKey,
        auth: { nonce, purpose: 'auth', frameKey, proof: lineAuth },
        join: { nonce: 'join-nonce-2', purpose: 'join', frameKey: '', proof: lineJoin },
        furtherIdentity: { nonce: 'further-nonce-3', purpose: 'auth-identity', frameKey: '', proof: lineFurther },
      },
      serverFrame: {
        note: 'The server appends ,"srv":"<hex HMAC-SHA-256(key = frame key bytes, utf8("aregoland-server-frame:v1\\n" + text))>"} to a frame text {…}; the reader takes the body back as text-before-the-field + "}".',
        frameKey, text: FRAME_TEXT, attested, split: splitServerFrame(attested),
        splitCases: split, attestCases: attest,
      },
      pairingAck: {
        note: 'proof = base64url(HMAC-SHA-256(key = base64url-decoded nonce, utf8(domain|norm(scanner)|norm(target)))), norm = strip a leading AC- (any case), drop "-", lower case. joined = the joining device signs joinedKeyProofData.',
        nonce: ackNonce, scannerId, deviceTarget: joinedId, nestTarget, joinedId,
        device: await ackProof(DEVICE_ADD_ACK_DOMAIN, ackNonce, scannerId, joinedId),
        nest: await ackProof(NEST_PAIR_ACK_DOMAIN, ackNonce, scannerId, nestTarget),
        joined: await ackProof(DEVICE_ADD_JOINED_DOMAIN, ackNonce, scannerId, joinedId),
        joinedKey: { ...JOINED, data: joinedData, signature: await signData({ keyType: 'jwk', privateKeyJwk: JOINED.privateJwk }, joinedData) },
      },
      senderKey: {
        note: '1175c room-channel sender key: AES-256-GCM, key = base64 of 32 bytes, iv 12 bytes, no AAD; {iv, ct} both base64, ct = ciphertext ‖ tag over utf8(text).',
        key: senderKey, text: SENDER_TEXT, sealed: senderSealed,
      },
    };
  } finally {
    env.restore();
  }
}

type Doc = Awaited<ReturnType<typeof build>>;

/** JSON with the keys sorted — the vector file stores objects that way. */
function sortedJson(v: unknown): string {
  const sort = (x: unknown): unknown => Array.isArray(x) ? x.map(sort)
    : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort((x as Record<string, unknown>)[k])])) : x;
  return JSON.stringify(sort(v));
}

export async function check(doc: Doc): Promise<string[]> {
  const bad: string[] = [];
  // 3642o: the pairing proofs and the vault fingerprint run in the core's cards module.
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const env = installEnv('account|check');
  try {
    if (await deriveDeviceIdFromJwk(doc.deviceId.publicJwk) !== doc.deviceId.deviceId) bad.push('account: the device id does not derive again');
    for (const c of doc.deviceId.isDeviceId) if (isDeviceId(c.value) !== c.ok) bad.push(`account: isDeviceId(${c.value}) changed`);
    for (const c of doc.deviceId.selfCertifies) if (deviceIdSelfCertifies(c.derived, c.claimed) !== c.ok) bad.push(`account: selfCertifies(${c.claimed}) changed`);
    const devPub = pub(doc.signature.privateJwk);
    if (!(await verifyData(devPub, doc.signature.software, doc.signature.data))) bad.push('account: the software signature does not verify');
    for (const w of [doc.signature.webauthn, doc.signature.webauthnLocalhost]) {
      if (!(await verifyAnyIdentitySignature(devPub, w.signature, doc.signature.data))) bad.push('account: a WA1 signature does not verify');
    }
    for (const c of doc.webauthnCases.cases) {
      if (await verifyAnyIdentitySignature(devPub, c.signature, doc.signature.data) !== c.ok) bad.push(`account: the WA1 case "${c.name}" is judged otherwise`);
    }
    const a = doc.accountKey;
    const chain = {
      senderDeviceId: a.device.deviceId, identityPublicKeyJwk: a.device.publicJwk, accountKeyJwk: a.account.publicJwk,
      accountKeyCert: a.cert, payload: a.bindingPayload, accountSignature: a.binding,
    };
    if (!(await verifyStoredAccountKeyChain(chain))) bad.push('account: cert + binding chain does not verify');
    if (!(await verifyAccountKeyCertificate({ deviceId: a.device.deviceId, identityPublicKeyJwk: a.device.publicJwk, accountKeyJwk: a.account.publicJwk, accountKeyCert: a.cert }))) bad.push('account: the certificate does not verify');
    seedAccountKey(env, a.account);
    const derived = await deriveFromAccountKey(a.derive.info, a.derive.length);
    if (!derived || hex(derived) !== a.derive.hex) bad.push('account: deriveFromAccountKey differs');
    if (!(await verifyAccountKeySuccession(a.succession))) bad.push('account: the succession does not verify');
    const r = doc.proofRecord;
    if (!(await mayReplaceAccountProof(parseAccountProofRecord(r.first), parseAccountProofRecord(r.renewed)))) bad.push('account: the renewed proof record may not replace the first');
    for (const c of r.replace) {
      if (await mayReplaceAccountProof(c.stored, c.incoming) !== c.ok) bad.push(`account: mayReplaceAccountProof "${c.name}" changed`);
    }
    for (const c of r.parse) {
      if (sortedJson(parseAccountProofRecord(c.input)) !== sortedJson(c.record)) bad.push(`account: parseAccountProofRecord(${c.input.slice(0, 40)}) changed`);
    }
    const l = doc.line;
    for (const [name, v, id] of [['auth', l.auth, l.identity.deviceId], ['join', l.join, l.identity.deviceId], ['auth-identity', l.furtherIdentity, l.further.deviceId]] as const) {
      const p = v.proof;
      if (!(await verifyData(p.publicKeyJwk as JsonWebKey, p.signature, `aregoland/ws-session/v1|${id}|${p.session_jwk!.x}|${p.session_jwk!.y}|${p.timestamp}`))) bad.push(`account: line ${name} session signature does not verify`);
      if (!(await verifyData(p.session_jwk!, p.binding!, `aregoland/ws-bind/v1|${id}|${v.nonce}|${v.purpose}|${v.frameKey}`))) bad.push(`account: line ${name} binding does not verify`);
    }
    const s = doc.serverFrame;
    if (!(await isServerFrame(s.attested, importFrameKey(s.frameKey)))) bad.push('account: the server frame does not verify');
    for (const c of s.splitCases) {
      if (sortedJson(splitServerFrame(c.raw)) !== sortedJson(c.split)) bad.push('account: splitServerFrame changed');
      if (await isServerFrame(c.raw, importFrameKey(s.frameKey)) !== c.verifies) bad.push('account: isServerFrame changed');
    }
    for (const c of s.attestCases) if (attestFrame(s.frameKey, c.text) !== c.attested) bad.push('account: attestFrame changed');
    const k = doc.pairingAck;
    rememberAckNonce('device', k.deviceTarget, k.nonce);
    rememberAckNonce('nest', k.nestTarget, k.nonce);
    if (await judgeAck('device', k.scannerId, k.deviceTarget, k.device) !== 'accept') bad.push('account: the device ack proof is refused');
    if (await judgeAck('nest', k.scannerId, k.nestTarget, k.nest) !== 'accept') bad.push('account: the nest ack proof is refused');
    if (await judgeJoinedId(k.scannerId, k.deviceTarget, k.joinedId, k.joined) !== 'accept') bad.push('account: the joined proof is refused');
    forgetAckNonce('device', k.deviceTarget);
    forgetAckNonce('nest', k.nestTarget);
    if (!(await verifyData(pub(k.joinedKey.publicJwk), k.joinedKey.signature, joinedKeyProofData(k.scannerId, k.nestTarget, k.joinedId)))) bad.push('account: the joined key signature does not verify');
    if (await decryptWithSenderKey(doc.senderKey.key, doc.senderKey.sealed.iv, doc.senderKey.sealed.ct) !== doc.senderKey.text) bad.push('account: the sender key message does not open');
  } catch (e) {
    bad.push(`account: ${(e as Error).message}`);
  } finally {
    env.restore();
  }
  return bad;
}

/** The core's account-core.json, opened and verified by the app's own functions. */
export async function checkCore(doc: CoreDoc): Promise<string[]> {
  const bad: string[] = [];
  // 3642o: the pairing proofs and the vault fingerprint run in the core's cards module.
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const env = installEnv('account|core');
  try {
    for (const d of doc.deviceIds) {
      if (await deriveDeviceIdFromJwk(d.publicJwk) !== d.deviceId) bad.push(`account-core: device id ${d.deviceId} is not the app's`);
      if (!deviceIdSelfCertifies(d.deviceId, d.deviceId)) bad.push(`account-core: device id ${d.deviceId} does not self-certify`);
    }
    const devPub = doc.device.publicJwk;
    if (!(await verifyData(devPub, doc.signature.software, doc.signature.data))) bad.push('account-core: the software signature does not verify');
    if (!(await verifyAnyIdentitySignature(devPub, doc.signature.webauthn, doc.signature.data))) bad.push('account-core: the WA1 signature does not verify');
    if (accountKeyCertPayload(doc.account.publicJwk) !== doc.certPayload) bad.push('account-core: the cert payload is not the app\'s');
    if (accountDeviceBindingPayload(doc.device.deviceId) !== doc.bindingPayload) bad.push('account-core: the binding payload is not the app\'s');
    if (!(await verifyStoredAccountKeyChain({
      senderDeviceId: doc.device.deviceId, identityPublicKeyJwk: devPub, accountKeyJwk: doc.account.publicJwk,
      accountKeyCert: doc.cert, payload: doc.bindingPayload, accountSignature: doc.binding,
    }))) bad.push('account-core: cert + binding chain does not verify');
    seedAccountKey(env, doc.account);
    const derived = await deriveFromAccountKey(doc.derive.info, doc.derive.length);
    if (!derived || hex(derived) !== doc.derive.hex) bad.push('account-core: deriveFromAccountKey differs');
    if (!(await verifyAccountKeySuccession(doc.succession))) bad.push('account-core: the succession does not verify');
    if (!(await mayReplaceAccountProof(parseAccountProofRecord(doc.proofRecord.first), parseAccountProofRecord(doc.proofRecord.renewed)))) bad.push('account-core: the renewed record may not replace the first');
    env.storage.removeItem('aregoland_account_proof_fp');
    await adoptOwnProof(doc.proofRecord.proofA as never, null);
    await adoptOwnProof(doc.proofRecord.proofB as never, doc.proofRecord.proofA as never);
    if (JSON.stringify(getAccountProofRecord()) !== JSON.stringify(parseAccountProofRecord(doc.proofRecord.renewed))) bad.push('account-core: the app builds another proof record');
    for (const v of doc.lines) {
      const p = v.proof;
      if (!(await verifyData(p.publicKeyJwk, p.signature, `aregoland/ws-session/v1|${p.deviceId}|${p.session_jwk.x}|${p.session_jwk.y}|${p.timestamp}`))) bad.push(`account-core: line ${v.purpose} session signature does not verify`);
      if (!(await verifyData(p.session_jwk, p.binding, `aregoland/ws-bind/v1|${p.deviceId}|${v.nonce}|${v.purpose}|${v.frameKey}`))) bad.push(`account-core: line ${v.purpose} binding does not verify`);
    }
    if (!(await isServerFrame(doc.serverFrame.attested, importFrameKey(doc.serverFrame.frameKey)))) bad.push('account-core: the server frame does not verify');
    if (attestFrame(doc.serverFrame.frameKey, doc.serverFrame.text) !== doc.serverFrame.attested) bad.push('account-core: the server writes another frame MAC');
    const k = doc.pairingAck;
    rememberAckNonce('device', k.deviceTarget, k.nonce);
    rememberAckNonce('nest', k.nestTarget, k.nonce);
    if (await judgeAck('device', k.scannerId, k.deviceTarget, k.device) !== 'accept') bad.push('account-core: the device ack proof is refused');
    if (await judgeAck('nest', k.scannerId, k.nestTarget, k.nest) !== 'accept') bad.push('account-core: the nest ack proof is refused');
    if (await judgeJoinedId(k.scannerId, k.deviceTarget, k.joinedId, k.joined) !== 'accept') bad.push('account-core: the joined proof is refused');
    forgetAckNonce('device', k.deviceTarget);
    forgetAckNonce('nest', k.nestTarget);
    if (joinedKeyProofData(k.scannerId, k.nestTarget, k.joinedId) !== k.joinedData) bad.push('account-core: joinedKeyProofData differs');
    if (!(await verifyData(k.joinedPublicJwk, k.joinedSignature, k.joinedData))) bad.push('account-core: the joined key signature does not verify');
    if (await decryptWithSenderKey(doc.senderKey.key, doc.senderKey.sealed.iv, doc.senderKey.sealed.ct) !== doc.senderKey.text) bad.push('account-core: the sender key message does not open');
  } catch (e) {
    bad.push(`account-core: ${(e as Error).message}`);
  } finally {
    env.restore();
  }
  return bad;
}

interface LineProof { deviceId: string; publicKeyJwk: JsonWebKey; signature: string; timestamp: string; session_jwk: JsonWebKey; binding: string }
interface CoreDoc {
  deviceIds: Array<{ publicJwk: JsonWebKey; deviceId: string }>;
  device: { publicJwk: JsonWebKey; deviceId: string };
  account: { publicJwk: JsonWebKey; privateJwk: JsonWebKey };
  signature: { data: string; software: string; webauthn: string };
  certPayload: string; cert: string; bindingPayload: string; binding: string;
  derive: { info: string; length: number; hex: string };
  succession: unknown;
  proofRecord: { proofA: unknown; proofB: unknown; first: unknown; renewed: unknown };
  lines: Array<{ purpose: string; nonce: string; frameKey: string; proof: LineProof }>;
  serverFrame: { frameKey: string; text: string; attested: string };
  pairingAck: { nonce: string; scannerId: string; deviceTarget: string; nestTarget: string; joinedId: string; device: string; nest: string; joined: string; joinedData: string; joinedPublicJwk: JsonWebKey; joinedSignature: string };
  senderKey: { key: string; text: string; sealed: { iv: string; ct: string } };
}

export const core = {
  async build() {
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/account-core.json', import.meta.url), 'utf-8'));
  },
  check: (doc: never) => checkCore(doc),
};
