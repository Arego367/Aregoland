// 3304 — a whole EUDI sandbox world made in the test run, with node:crypto
// alone: a trust-list signer, a PID provider CA (and a rogue one that is not
// on the list), a status-list CA, a verifier key with its access certificate,
// and a wallet that builds and encrypts presentations. Shared by
// eudi-sandbox.smoke.mjs (the verifier) and eudi-sandbox-roundtrip.smoke.mjs
// (the server around it). Test code only — never imported by the server.

import {
  createHash, createHmac, createPublicKey, createCipheriv, diffieHellman, generateKeyPairSync,
  randomBytes, sign as cryptoSign, X509Certificate,
} from 'crypto';
import { deflateSync } from 'zlib';
import { PID_VCT } from './eudi-sandbox.js';

// ── A tiny X.509 maker (DER by hand) ───────────────────────────────────────
export const b64u = (b) => Buffer.from(b).toString('base64url');
export const sha256 = (d) => createHash('sha256').update(d).digest();
function len(n) {
  if (n < 0x80) return Buffer.from([n]);
  const out = []; while (n > 0) { out.unshift(n & 0xff); n >>= 8; }
  return Buffer.from([0x80 | out.length, ...out]);
}
export const der = (tag, ...p) => { const b = Buffer.concat(p); return Buffer.concat([Buffer.from([tag]), len(b.length), b]); };
export function oid(s) {
  const n = s.split('.').map(Number); const out = [40 * n[0] + n[1]];
  for (const v of n.slice(2)) { const st = [v & 0x7f]; let x = v >> 7; while (x) { st.unshift((x & 0x7f) | 0x80); x >>= 7; } out.push(...st); }
  return der(0x06, Buffer.from(out));
}
const name = (cn) => der(0x30, der(0x31, der(0x30, oid('2.5.4.3'), der(0x0c, Buffer.from(cn)))));
const utc = (d) => der(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
let serial = 1;
export function makeCert({ subject, issuer, publicKey, signKey, ca = false, from = -86400e3, to = 365 * 86400e3 }) {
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
export const ec = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
export const jws = (header, payload, key) => {
  const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
  return `${input}.${b64u(cryptoSign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }))}`;
};
export const x5c = (...certs) => certs.map((c) => c.raw.toString('base64'));

// ── The world ──────────────────────────────────────────────────────────────
export const listSigner = ec();
export const listSignerCert = makeCert({ subject: 'LoTE Signer', issuer: 'LoTE Signer', publicKey: listSigner.publicKey, signKey: listSigner.privateKey, ca: true });
export const pidCa = ec();
export const pidCaCert = makeCert({ subject: 'PID CA', issuer: 'PID CA', publicKey: pidCa.publicKey, signKey: pidCa.privateKey, ca: true });
export const pidSigner = ec();
export const pidSignerCert = makeCert({ subject: 'PID Signer', issuer: 'PID CA', publicKey: pidSigner.publicKey, signKey: pidCa.privateKey });
export const statusCa = ec();
export const statusCaCert = makeCert({ subject: 'Status CA', issuer: 'Status CA', publicKey: statusCa.publicKey, signKey: statusCa.privateKey, ca: true });
export const statusSigner = ec();
export const statusSignerCert = makeCert({ subject: 'Status Signer', issuer: 'Status CA', publicKey: statusSigner.publicKey, signKey: statusCa.privateKey });
export const rogueCa = ec();
export const rogueCaCert = makeCert({ subject: 'PID CA', issuer: 'PID CA', publicKey: rogueCa.publicKey, signKey: rogueCa.privateKey, ca: true });
export const rogueSigner = ec();
export const rogueSignerCert = makeCert({ subject: 'PID Signer', issuer: 'PID CA', publicKey: rogueSigner.publicKey, signKey: rogueCa.privateKey });

export const verifierKey = ec();
export const accessCert = makeCert({ subject: 'Aregoland', issuer: 'Registrar', publicKey: verifierKey.publicKey, signKey: ec().privateKey });

export function trustList(signKey = listSigner.privateKey, signerCert = listSignerCert) {
  const svc = (type, cert) => ({ ServiceInformation: { ServiceTypeIdentifier: `http://uri.etsi.org/19602/SvcType/PID/${type}`, ServiceDigitalIdentity: { X509Certificates: [{ val: cert.raw.toString('base64') }] } } });
  return jws({ alg: 'ES256', typ: 'trustlist+jwt', x5c: x5c(signerCert) }, {
    LoTE: {
      ListAndSchemeInformation: { NextUpdate: new Date(Date.now() + 86400e3).toISOString() },
      TrustedEntitiesList: [{ TrustedEntityServices: [svc('Issuance', pidCaCert), svc('Revocation', statusCaCert)] }],
    },
  }, signKey);
}
export const STATUS_URI = 'https://status.example/list/1';
export function statusList(revokedIdx) {
  const bytes = Buffer.alloc(16);
  bytes[Math.floor(revokedIdx / 8)] |= 1 << (revokedIdx % 8);
  return jws({ alg: 'ES256', typ: 'statuslist+jwt', x5c: x5c(statusSignerCert) },
    { sub: STATUS_URI, iat: Math.floor(Date.now() / 1000), ttl: 60, status_list: { bits: 1, lst: b64u(deflateSync(bytes)) } },
    statusSigner.privateKey);
}

// The wallet: one PID with the age flags nested and each selectively disclosed.
export function disclosure(...arr) { const d = b64u(JSON.stringify([b64u(randomBytes(12)), ...arr])); return { d, digest: b64u(sha256(Buffer.from(d))) }; }
export function makePid({ flags, signer = pidSigner, signerCert = pidSignerCert, statusIdx = 3, withStatus = true }) {
  const holder = ec();
  const inner = Object.entries(flags).map(([k, v]) => disclosure(k, v));
  const ageObj = disclosure('age_equal_or_over', { _sd: inner.map((x) => x.digest) });
  const hidden = disclosure('given_name', 'Erika');
  const issuerJwt = jws({ alg: 'ES256', typ: 'dc+sd-jwt', x5c: x5c(signerCert) }, {
    vct: PID_VCT, iss: 'https://pid.example', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 86400,
    _sd_alg: 'sha-256', _sd: [ageObj.digest, hidden.digest],
    cnf: { jwk: holder.publicKey.export({ format: 'jwk' }) },
    ...(withStatus ? { status: { status_list: { idx: statusIdx, uri: STATUS_URI } } } : {}),
  }, signer.privateKey);
  return { issuerJwt, disclosures: [ageObj.d, ...inner.map((x) => x.d)], holder };
}
export function present(pid, { nonce, aud, extra = [] }) {
  const ds = [...pid.disclosures, ...extra];
  const body = `${pid.issuerJwt}~${ds.map((d) => `${d}~`).join('')}`;
  const kb = jws({ alg: 'ES256', typ: 'kb+jwt' }, { nonce, aud, iat: Math.floor(Date.now() / 1000), sd_hash: b64u(sha256(Buffer.from(body))) }, pid.holder.privateKey);
  return body + kb;
}
export function encryptTo(jwk, payload, enc = 'A128GCM') {
  const bits = { 'A128GCM': 128, 'A256GCM': 256, 'A128CBC-HS256': 256, 'A256CBC-HS512': 512 }[enc];
  const eph = ec();
  const epk = eph.publicKey.export({ format: 'jwk' });
  const header = { alg: 'ECDH-ES', enc, kid: jwk.kid, epk: { kty: 'EC', crv: 'P-256', x: epk.x, y: epk.y } };
  const z = diffieHellman({ privateKey: eph.privateKey, publicKey: createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, format: 'jwk' }) });
  const lp = (b) => { const l = Buffer.alloc(4); l.writeUInt32BE(b.length); return Buffer.concat([l, b]); };
  const supp = Buffer.alloc(4); supp.writeUInt32BE(bits);
  const other = Buffer.concat([lp(Buffer.from(enc)), lp(Buffer.alloc(0)), lp(Buffer.alloc(0)), supp]);
  const kdf = [];
  for (let n = 1; kdf.length * 32 < bits / 8; n++) { const c = Buffer.alloc(4); c.writeUInt32BE(n); kdf.push(sha256(Buffer.concat([c, z, other]))); }
  const cek = Buffer.concat(kdf).subarray(0, bits / 8);
  const ph = b64u(JSON.stringify(header));
  const plain = Buffer.from(JSON.stringify(payload));
  if (enc.endsWith('GCM')) {
    const iv = randomBytes(12);
    const c = createCipheriv(bits === 128 ? 'aes-128-gcm' : 'aes-256-gcm', cek, iv); c.setAAD(Buffer.from(ph));
    const ct = Buffer.concat([c.update(plain), c.final()]);
    return `${ph}..${b64u(iv)}.${b64u(ct)}.${b64u(c.getAuthTag())}`;
  }
  // AES-CBC + HMAC-SHA2, RFC 7518 §5.2.2
  const half = cek.length / 2;
  const iv = randomBytes(16);
  const c = createCipheriv(enc === 'A128CBC-HS256' ? 'aes-128-cbc' : 'aes-256-cbc', cek.subarray(half), iv);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  const al = Buffer.alloc(8); al.writeBigUInt64BE(BigInt(Buffer.from(ph).length * 8));
  const tag = createHmac(enc === 'A128CBC-HS256' ? 'sha256' : 'sha512', cek.subarray(0, half))
    .update(Buffer.concat([Buffer.from(ph), iv, ct, al])).digest().subarray(0, half);
  return `${ph}..${b64u(iv)}.${b64u(ct)}.${b64u(tag)}`;
}

