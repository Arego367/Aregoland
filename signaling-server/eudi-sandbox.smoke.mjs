// 3304 — the EUDI sandbox verifier (`eudi-sandbox.js`), end to end, with a
// world of its own: a trust-list signer, a PID provider CA, a status-list CA,
// an access certificate and a wallet — all made here with node:crypto, so the
// run needs no network and no sandbox account.
//
// Every hold its own step:
//   1. The request asks for the three age flags and NOTHING else (no name, no
//      birth date) — signed with the access certificate, client id = its hash.
//   2. A correct presentation of „18" raises the account through applyLevel.
//   3. One answer per round trip: a second POST is 410, applyLevel not again.
//   4. Wrong nonce in the key binding         → refused, nothing applied.
//   5. Wrong audience in the key binding      → refused.
//   6. Issuer from a CA not on the trust list → refused.
//   7. A revoked PID (status bit 1)           → refused.
//   8. An injected disclosure (18:true the issuer never signed) → refused.
//   9. A PID that says 16 but not 18          → 16; one that says no flag → 0,
//      and 0 applies nothing.
//  10. A trust list signed by another key     → refused (pinned signer).
//  11. An expired round trip                  → refused.
//  12. Without an access certificate the round trip does not start.
//
// Run: node signaling-server/eudi-sandbox.smoke.mjs

import {
  createHash, createPublicKey, createCipheriv, diffieHellman, generateKeyPairSync,
  randomBytes, sign as cryptoSign, verify as cryptoVerify, X509Certificate,
} from 'crypto';
import { deflateSync } from 'zlib';
import { createEudiSandboxVerifier, PID_VCT, verifyPidPresentation } from './eudi-sandbox.js';

let failed = false;
function assertEq(a, e, label) {
  if (a !== e) { console.error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`); failed = true; return; }
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}

// ── A tiny X.509 maker (DER by hand) ───────────────────────────────────────
const b64u = (b) => Buffer.from(b).toString('base64url');
const sha256 = (d) => createHash('sha256').update(d).digest();
function len(n) {
  if (n < 0x80) return Buffer.from([n]);
  const out = []; while (n > 0) { out.unshift(n & 0xff); n >>= 8; }
  return Buffer.from([0x80 | out.length, ...out]);
}
const der = (tag, ...p) => { const b = Buffer.concat(p); return Buffer.concat([Buffer.from([tag]), len(b.length), b]); };
function oid(s) {
  const n = s.split('.').map(Number); const out = [40 * n[0] + n[1]];
  for (const v of n.slice(2)) { const st = [v & 0x7f]; let x = v >> 7; while (x) { st.unshift((x & 0x7f) | 0x80); x >>= 7; } out.push(...st); }
  return der(0x06, Buffer.from(out));
}
const name = (cn) => der(0x30, der(0x31, der(0x30, oid('2.5.4.3'), der(0x0c, Buffer.from(cn)))));
const utc = (d) => der(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
let serial = 1;
function makeCert({ subject, issuer, publicKey, signKey, ca = false, from = -86400e3, to = 365 * 86400e3 }) {
  const ecdsa = der(0x30, oid('1.2.840.10045.4.3.2'));
  const exts = ca
    ? [der(0xa3, der(0x30, der(0x30, oid('2.5.29.19'), der(0x01, Buffer.from([0xff])), der(0x04, der(0x30, der(0x01, Buffer.from([0xff])))))))]
    : [];
  const tbs = der(0x30,
    der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, Buffer.from([serial++])), ecdsa,
    name(issuer), der(0x30, utc(new Date(Date.now() + from)), utc(new Date(Date.now() + to))),
    name(subject), publicKey.export({ type: 'spki', format: 'der' }), ...exts);
  const sig = cryptoSign('sha256', tbs, signKey);
  return new X509Certificate(der(0x30, tbs, ecdsa, der(0x03, Buffer.from([0]), sig)));
}
const ec = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const jws = (header, payload, key) => {
  const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
  return `${input}.${b64u(cryptoSign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }))}`;
};
const x5c = (...certs) => certs.map((c) => c.raw.toString('base64'));

// ── The world ──────────────────────────────────────────────────────────────
const listSigner = ec();
const listSignerCert = makeCert({ subject: 'LoTE Signer', issuer: 'LoTE Signer', publicKey: listSigner.publicKey, signKey: listSigner.privateKey, ca: true });
const pidCa = ec();
const pidCaCert = makeCert({ subject: 'PID CA', issuer: 'PID CA', publicKey: pidCa.publicKey, signKey: pidCa.privateKey, ca: true });
const pidSigner = ec();
const pidSignerCert = makeCert({ subject: 'PID Signer', issuer: 'PID CA', publicKey: pidSigner.publicKey, signKey: pidCa.privateKey });
const statusCa = ec();
const statusCaCert = makeCert({ subject: 'Status CA', issuer: 'Status CA', publicKey: statusCa.publicKey, signKey: statusCa.privateKey, ca: true });
const statusSigner = ec();
const statusSignerCert = makeCert({ subject: 'Status Signer', issuer: 'Status CA', publicKey: statusSigner.publicKey, signKey: statusCa.privateKey });
const rogueCa = ec();
const rogueCaCert = makeCert({ subject: 'PID CA', issuer: 'PID CA', publicKey: rogueCa.publicKey, signKey: rogueCa.privateKey, ca: true });
const rogueSigner = ec();
const rogueSignerCert = makeCert({ subject: 'PID Signer', issuer: 'PID CA', publicKey: rogueSigner.publicKey, signKey: rogueCa.privateKey });

const verifierKey = ec();
const accessCert = makeCert({ subject: 'Aregoland', issuer: 'Registrar', publicKey: verifierKey.publicKey, signKey: ec().privateKey });

function trustList(signKey = listSigner.privateKey, signerCert = listSignerCert) {
  const svc = (type, cert) => ({ ServiceInformation: { ServiceTypeIdentifier: `http://uri.etsi.org/19602/SvcType/PID/${type}`, ServiceDigitalIdentity: { X509Certificates: [{ val: cert.raw.toString('base64') }] } } });
  return jws({ alg: 'ES256', typ: 'trustlist+jwt', x5c: x5c(signerCert) }, {
    LoTE: {
      ListAndSchemeInformation: { NextUpdate: new Date(Date.now() + 86400e3).toISOString() },
      TrustedEntitiesList: [{ TrustedEntityServices: [svc('Issuance', pidCaCert), svc('Revocation', statusCaCert)] }],
    },
  }, signKey);
}
const STATUS_URI = 'https://status.example/list/1';
function statusList(revokedIdx) {
  const bytes = Buffer.alloc(16);
  bytes[Math.floor(revokedIdx / 8)] |= 1 << (revokedIdx % 8);
  return jws({ alg: 'ES256', typ: 'statuslist+jwt', x5c: x5c(statusSignerCert) },
    { sub: STATUS_URI, iat: Math.floor(Date.now() / 1000), ttl: 60, status_list: { bits: 1, lst: b64u(deflateSync(bytes)) } },
    statusSigner.privateKey);
}

// The wallet: one PID with the age flags nested and each selectively disclosed.
function disclosure(...arr) { const d = b64u(JSON.stringify([b64u(randomBytes(12)), ...arr])); return { d, digest: b64u(sha256(Buffer.from(d))) }; }
function makePid({ flags, signer = pidSigner, signerCert = pidSignerCert, statusIdx = 3 }) {
  const holder = ec();
  const inner = Object.entries(flags).map(([k, v]) => disclosure(k, v));
  const ageObj = disclosure('age_equal_or_over', { _sd: inner.map((x) => x.digest) });
  const hidden = disclosure('given_name', 'Erika');
  const issuerJwt = jws({ alg: 'ES256', typ: 'dc+sd-jwt', x5c: x5c(signerCert) }, {
    vct: PID_VCT, iss: 'https://pid.example', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 86400,
    _sd_alg: 'sha-256', _sd: [ageObj.digest, hidden.digest],
    cnf: { jwk: holder.publicKey.export({ format: 'jwk' }) },
    status: { status_list: { idx: statusIdx, uri: STATUS_URI } },
  }, signer.privateKey);
  return { issuerJwt, disclosures: [ageObj.d, ...inner.map((x) => x.d)], holder };
}
function present(pid, { nonce, aud, extra = [] }) {
  const ds = [...pid.disclosures, ...extra];
  const body = `${pid.issuerJwt}~${ds.map((d) => `${d}~`).join('')}`;
  const kb = jws({ alg: 'ES256', typ: 'kb+jwt' }, { nonce, aud, iat: Math.floor(Date.now() / 1000), sd_hash: b64u(sha256(Buffer.from(body))) }, pid.holder.privateKey);
  return body + kb;
}
function encryptTo(jwk, payload) {
  const eph = ec();
  const epk = eph.publicKey.export({ format: 'jwk' });
  const header = { alg: 'ECDH-ES', enc: 'A128GCM', kid: jwk.kid, epk: { kty: 'EC', crv: 'P-256', x: epk.x, y: epk.y } };
  const z = diffieHellman({ privateKey: eph.privateKey, publicKey: createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, format: 'jwk' }) });
  const lp = (b) => { const l = Buffer.alloc(4); l.writeUInt32BE(b.length); return Buffer.concat([l, b]); };
  const supp = Buffer.alloc(4); supp.writeUInt32BE(128);
  const cek = sha256(Buffer.concat([Buffer.from([0, 0, 0, 1]), z, lp(Buffer.from('A128GCM')), lp(Buffer.alloc(0)), lp(Buffer.alloc(0)), supp])).subarray(0, 16);
  const ph = b64u(JSON.stringify(header));
  const iv = randomBytes(12);
  const c = createCipheriv('aes-128-gcm', cek, iv); c.setAAD(Buffer.from(ph));
  const ct = Buffer.concat([c.update(JSON.stringify(payload)), c.final()]);
  return `${ph}..${b64u(iv)}.${b64u(ct)}.${b64u(c.getAuthTag())}`;
}

// ── The verifier under test ────────────────────────────────────────────────
let clock = Date.now();
const applied = [];
let revokedIdx = 99;
let listToken = trustList();
const fetched = [];
const verifier = createEudiSandboxVerifier({
  publicOrigin: 'https://dev.example',
  accessCertPem: accessCert.toString(),
  loadKey: () => verifierKey,
  fetchText: async (url) => { fetched.push(url); return url === STATUS_URI ? statusList(revokedIdx) : listToken; },
  applyLevel: (deviceId, level) => { applied.push([deviceId, level]); return { raised: true, level }; },
  now: () => clock,
  trustListUrl: 'https://trust.example/pid.jwt',
  trustListSignerSha256: listSignerCert.fingerprint256,
});

/** One round trip as a wallet would drive it; returns the request and the status. */
async function roundTrip(deviceId, makeVp, { postTwice = false, beforePost = null } = {}) {
  const started = verifier.start(deviceId);
  const id = started.transaction_id;
  const jar = verifier.requestObject(id);
  const [h, p] = jar.split('.').slice(0, 2).map((x) => JSON.parse(Buffer.from(x, 'base64url')));
  const vp = makeVp({ nonce: p.nonce, aud: p.client_id });
  const response = encryptTo(p.client_metadata.jwks.keys[0], { vp_token: { pid: [vp] }, state: p.state });
  if (beforePost) beforePost();
  const r1 = await verifier.response(id, new URLSearchParams({ response }));
  const r2 = postTwice ? await verifier.response(id, new URLSearchParams({ response })) : null;
  return { started, jar, h, p, r1, r2, status: verifier.status(id) };
}

try {
  // ── 1) The request ───────────────────────────────────────────────────────
  assertEq(verifier.info().ready, true, '1 with an access certificate the round trip is ready');
  const first = await roundTrip('dev-A', (k) => present(makePid({ flags: { 12: true, 16: true, 18: true } }), k), { postTwice: true });
  const expectedClientId = `x509_hash:${b64u(sha256(accessCert.raw))}`;
  assertEq(first.p.client_id, expectedClientId, '1 client_id is x509_hash of the access certificate');
  assertEq(first.started.wallet_url.startsWith(`openid4vp://?client_id=${encodeURIComponent(expectedClientId)}&request_uri=`), true, '1 wallet link names client and request');
  assertEq(first.h.typ, 'oauth-authz-req+jwt', '1 request object typ');
  assertEq(first.h.x5c.length === 1 && first.h.x5c[0] === accessCert.raw.toString('base64'), true, '1 x5c carries only the access certificate');
  const jarParts = first.jar.split('.');
  assertEq(cryptoVerify('sha256', Buffer.from(`${jarParts[0]}.${jarParts[1]}`), { key: accessCert.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(jarParts[2], 'base64url')), true, '1 request object signed with the verifier key');
  assertEq(first.p.response_mode, 'direct_post.jwt', '1 response_mode direct_post.jwt');
  const asked = first.p.dcql_query.credentials.flatMap((c) => c.claims.map((cl) => cl.path.join('.')));
  assertEq(JSON.stringify(asked), JSON.stringify(['age_equal_or_over.12', 'age_equal_or_over.16', 'age_equal_or_over.18']), '1 asks for the three age flags and nothing else');
  assertEq(first.p.dcql_query.credentials.length, 1, '1 one credential only');

  // ── 2) / 3) The proof and the one answer ─────────────────────────────────
  assertEq(first.r1.status, 200, '2 correct presentation accepted');
  assertEq(first.status.state, 'done', '2 status done');
  assertEq(first.status.proven_fsk, 18, '2 proven step 18');
  assertEq(JSON.stringify(applied), JSON.stringify([['dev-A', 18]]), '2 applyLevel called once with 18');
  assertEq(first.r2.status, 410, '3 a second answer on the same round trip → 410');
  assertEq(applied.length, 1, '3 nothing applied again');
  assertEq(fetched.includes(STATUS_URI), true, '2 the status list was asked');

  const refused = async (label, makeVp, code, opts) => {
    const before = applied.length;
    const r = await roundTrip('dev-B', makeVp, opts);
    assertEq(r.r1.status === 200 ? 'accepted' : r.status.reason, code, label);
    assertEq(applied.length, before, `${label} — nothing applied`);
  };
  const pid18 = () => makePid({ flags: { 12: true, 16: true, 18: true } });
  await refused('4 wrong nonce', (k) => present(pid18(), { ...k, nonce: 'x' + k.nonce }), 'kb_nonce');
  await refused('5 wrong audience', (k) => present(pid18(), { ...k, aud: 'x509_hash:someone-else' }), 'kb_aud');
  await refused('6 issuer from a CA not on the list', (k) => present(makePid({ flags: { 18: true }, signer: rogueSigner, signerCert: rogueSignerCert }), k), 'issuer_untrusted');
  revokedIdx = 3;
  clock += 61e3; // past the status list's ttl (60 s): it is fetched again
  await refused('7 revoked PID', (k) => present(pid18(), k), 'pid_revoked');
  revokedIdx = 99;
  clock += 61e3;
  await refused('8 injected disclosure', (k) => present(makePid({ flags: { 12: true, 16: true } }), { ...k, extra: [disclosure('18', true).d] }), 'disclosure_unreferenced');

  // ── 9) Lower steps ───────────────────────────────────────────────────────
  const r16 = await roundTrip('dev-C', (k) => present(makePid({ flags: { 12: true, 16: true, 18: false } }), k));
  assertEq(r16.status.proven_fsk, 16, '9 a PID with 16 but not 18 proves 16');
  assertEq(JSON.stringify(applied.at(-1)), JSON.stringify(['dev-C', 16]), '9 applyLevel with 16');
  const before0 = applied.length;
  const r0 = await roundTrip('dev-D', (k) => present(makePid({ flags: { 12: false } }), k));
  assertEq(r0.status.proven_fsk, 0, '9 a PID under 12 proves 0');
  assertEq(applied.length, before0, '9 0 applies nothing');

  // ── 10) Pinned signer ────────────────────────────────────────────────────
  const other = ec();
  const otherCert = makeCert({ subject: 'LoTE Signer', issuer: 'LoTE Signer', publicKey: other.publicKey, signKey: other.privateKey, ca: true });
  clock += 2 * 86400e3; // past NextUpdate: the list is fetched again
  listToken = trustList(other.privateKey, otherCert);
  await refused('10 trust list from another signer', (k) => present(pid18(), k), 'trust_list_unavailable');
  listToken = trustList();

  // ── 11) Expired round trip ───────────────────────────────────────────────
  await refused('11 answer after ten minutes', (k) => present(pid18(), k), 'expired', { beforePost: () => { clock += 11 * 60e3; } });

  // The module function directly: a presentation for another nonce stays out.
  let threw = '';
  try {
    await verifyPidPresentation(present(pid18(), { nonce: 'n1', aud: 'a' }), { nonce: 'n2', clientId: 'a', nowMs: Date.now(), issuerAnchors: [pidCaCert], fetchStatusList: async () => ({ bits: 1, list: Buffer.alloc(16) }) });
  } catch (e) { threw = e.message; }
  assertEq(threw, 'kb_nonce', '4b verifyPidPresentation refuses a foreign nonce');

  // ── 12) No certificate, no start ─────────────────────────────────────────
  const bare = createEudiSandboxVerifier({ publicOrigin: 'https://dev.example', accessCertPem: '', loadKey: () => verifierKey, fetchText: async () => '', applyLevel: () => ({}) });
  assertEq(bare.info().ready, false, '12 without certificate: not ready');
  assertEq(bare.start('dev-E').error, 'no_access_certificate', '12 without certificate: start refused');
  const foreign = createEudiSandboxVerifier({ publicOrigin: 'https://dev.example', accessCertPem: accessCert.toString(), loadKey: () => ec(), fetchText: async () => '', applyLevel: () => ({}) });
  assertEq(foreign.info().ready, false, '12 a certificate over another key: not ready');
} catch (e) {
  console.error('FAIL (exception):', e);
  failed = true;
}

if (failed) { console.error('eudi-sandbox smoke: FAIL'); process.exit(1); }
console.log('eudi-sandbox smoke: ALL PASS');
