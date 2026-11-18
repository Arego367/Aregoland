// 3304 — the EUDI sandbox verifier (`eudi-sandbox.js`), end to end, with a
// world of its own: a trust-list signer, a PID provider CA, a status-list CA,
// an access certificate and a wallet — all made here with node:crypto, so the
// run needs no network and no sandbox account.
//
// Every hold its own step:
//   1. The request asks for the five age flags and NOTHING else (no name, no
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
//   9b. 3304i: a PID that says 21 proves age 21 (FSK 18); one that says 14 but
//      not 16 proves age 14 (FSK 12). applyLevel gets the AGE.
//  10. A trust list signed by another key     → refused (pinned signer).
//  11. An expired round trip                  → refused.
//  12. Without an access certificate the round trip does not start.
//  14. 3304ac: the request offers four content encryptions and an answer in
//      each of them is read (the sandbox wallet refused A128GCM alone).
//  13. 3304q: `iss` = client_id; the registration certificate rides in
//      `verifier_info` [{format: registration_cert, data: <jwt>}] (3304w: an
//      array, OpenID4VP 1.0 §5.1), and only a
//      JWT-shaped value is sent.
//
// Run: node signaling-server/eudi-sandbox.smoke.mjs

import { verify as cryptoVerify } from 'crypto';
import { createEudiSandboxVerifier, verifyPidPresentation } from './eudi-sandbox.js';
import {
  b64u, sha256, makeCert, ec, listSignerCert, pidCaCert, rogueSigner, rogueSignerCert,
  verifierKey, accessCert, trustList, STATUS_URI, statusList, disclosure, makePid, present, encryptTo,
} from './test-eudi-world.mjs';

let failed = false;
function assertEq(a, e, label) {
  if (a !== e) { console.error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`); failed = true; return; }
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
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
async function roundTrip(deviceId, makeVp, { postTwice = false, beforePost = null, enc = 'A128GCM' } = {}) {
  const started = verifier.start(deviceId);
  const id = started.transaction_id;
  const jar = verifier.requestObject(id);
  const [h, p] = jar.split('.').slice(0, 2).map((x) => JSON.parse(Buffer.from(x, 'base64url')));
  const vp = makeVp({ nonce: p.nonce, aud: p.client_id });
  const response = encryptTo(p.client_metadata.jwks.keys[0], { vp_token: { pid: [vp] }, state: p.state }, enc);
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
  assertEq(JSON.stringify(asked), JSON.stringify(['age_equal_or_over.12', 'age_equal_or_over.14', 'age_equal_or_over.16', 'age_equal_or_over.18', 'age_equal_or_over.21']), '1 asks for the five age flags and nothing else');
  assertEq(first.p.dcql_query.credentials.length, 1, '1 one credential only');
  assertEq(first.p.iss, expectedClientId, '13 iss is the client id');
  assertEq('verifier_info' in first.p, false, '13 no registration certificate given → no verifier_info');

  // ── 2) / 3) The proof and the one answer ─────────────────────────────────
  assertEq(first.r1.status, 200, '2 correct presentation accepted');
  assertEq(first.status.state, 'done', '2 status done');
  assertEq(first.status.proven_fsk, 18, '2 proven step 18');
  assertEq(first.status.proven_age, 18, '2 proven age 18 (21 not said)');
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
  // ── 9b) 14 and 21 ──────────────────────────────────────────────────────
  const r21 = await roundTrip('dev-F', (k) => present(makePid({ flags: { 12: true, 14: true, 16: true, 18: true, 21: true } }), k));
  assertEq(r21.status.proven_age, 21, '9b a PID with 21 proves age 21');
  assertEq(r21.status.proven_fsk, 21, '9b … which is FSK 21 (5022)');
  assertEq(JSON.stringify(applied.at(-1)), JSON.stringify(['dev-F', 21]), '9b applyLevel gets the age 21');
  const r14 = await roundTrip('dev-G', (k) => present(makePid({ flags: { 12: true, 14: true, 16: false } }), k));
  assertEq(r14.status.proven_age, 14, '9b a PID with 14 but not 16 proves age 14');
  assertEq(r14.status.proven_fsk, 14, '9b … which is FSK 14 (5022)');
  const before0 = applied.length;
  const r0 = await roundTrip('dev-D', (k) => present(makePid({ flags: { 12: false } }), k));
  assertEq(r0.status.proven_fsk, 0, '9 a PID under 12 proves 0');
  assertEq(applied.length, before0, '9 0 applies nothing');

  // ── 14) encryption methods ───────────────────────────────────────────────
  assertEq(JSON.stringify(first.p.client_metadata.encrypted_response_enc_values_supported), JSON.stringify(['A128GCM', 'A256GCM', 'A128CBC-HS256', 'A256CBC-HS512']), '14 four content encryptions offered');
  for (const enc of ['A256GCM', 'A128CBC-HS256', 'A256CBC-HS512']) {
    const r = await roundTrip('dev-E-' + enc, (k) => present(makePid({ flags: { 12: true, 16: true, 18: true } }), k), { enc });
    assertEq(r.status.state === 'done' ? 'done' : r.status.reason, 'done', `14 an answer encrypted with ${enc} is read`);
  }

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

  // ── 13) verifier_info ────────────────────────────────────────────────────
  const regJwt = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJBcmVnb2xhbmQifQ.c2lnbmF0dXJl';
  const withReg = createEudiSandboxVerifier({ publicOrigin: 'https://dev.example', accessCertPem: accessCert.toString(), registrationCertJwt: regJwt, loadKey: () => verifierKey, fetchText: async () => '', applyLevel: () => ({}) });
  assertEq(withReg.info().registration, true, '13 info says the registration certificate is in');
  const rp = JSON.parse(Buffer.from(withReg.requestObject(withReg.start('dev-R').transaction_id).split('.')[1], 'base64url'));
  assertEq(JSON.stringify(rp.verifier_info), JSON.stringify([{ format: 'registration_cert', data: regJwt }]), '13 verifier_info carries it, as an array (OpenID4VP 1.0 §5.1)');
  const badReg = createEudiSandboxVerifier({ publicOrigin: 'https://dev.example', accessCertPem: accessCert.toString(), registrationCertJwt: 'not a jwt', loadKey: () => verifierKey, fetchText: async () => '', applyLevel: () => ({}) });
  assertEq(badReg.info().registration, false, '13 a value that is no JWT is not sent');
} catch (e) {
  console.error('FAIL (exception):', e);
  failed = true;
}

if (failed) { console.error('eudi-sandbox smoke: FAIL'); process.exit(1); }
console.log('eudi-sandbox smoke: ALL PASS');
