// 3304 — the EUDI round trip against the federal EUDI wallet SANDBOX.
//
// What this file is: the verifier side of OpenID4VP 1.0 (HAIP profile, as the
// German sandbox asks for it) for exactly one question — „how old is this
// person, in our FSK steps?". The wallet shows its PID as an SD-JWT VC
// (`urn:eudi:pid:de:1`); we ask for nothing but the five age flags
// `age_equal_or_over.12/14/16/18/21` (3304i). No name, no birth date, no address is
// requested, and the wallet hands over only what was requested (selective
// disclosure). January 2027's first stage has no zero-knowledge proof — the
// issuer-signed part still travels — so the rule here is the iron one:
// NOTHING of the presentation is written anywhere. The transaction lives in
// memory for ten minutes; the only lasting trace is the FSK step, written
// through `setVerifiedAccountFsk` by the caller (server.js), next to the hash
// anchor the account already has.
//
// Sandbox only, on purpose: the trust list is the sandbox's test list, whose
// PID providers issue for SIMULATED ID cards. Whoever has sandbox access could
// prove „18" for anyone. That is why the lever (`eudiSandboxEnabled`) never
// opens on the live instance — a real launch needs the production trust list
// and the production access certificate, i.e. a new decision, not a flipped
// default.
//
// No third-party code (Developer rule): JOSE, JWE, X.509 chains, the CSR and
// the status list are done with node:crypto and node:zlib alone.

import {
  createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync,
  randomBytes, sign as cryptoSign, verify as cryptoVerify, createDecipheriv, X509Certificate,
  createHmac, timingSafeEqual,
} from 'crypto';
import { inflateSync } from 'zlib';

// ── The sandbox, in one place ───────────────────────────────────────────────

/**
 * The PID providers trusted in the sandbox (ETSI TS 119 602 LoTE, JAdES-signed).
 * 5026: the EUDI Hub's lists; the old `test-trust-lists/` on opencode.de say
 * „no longer updated" and point here. Same three PID issuance CAs as before.
 */
export const SANDBOX_PID_TRUST_LIST_URL =
  'https://trustlists-sandbox.eudihub.de/pid-provider.jwt';
/**
 * SHA-256 of the certificate that signs the sandbox trust lists
 * (`trustlists-sandbox.eudihub.de/certificate.pem`, „Common Codes GmbH",
 * issued by SIGN8 UAT QES SEAL CA 02, valid to 2031-09-08). Pinned, not
 * fetched: a list whose signer we took from the same download would prove
 * nothing.
 */
export const SANDBOX_TRUST_LIST_SIGNER_SHA256 =
  '56:A7:0F:F7:0C:C4:7B:4E:91:21:6B:8D:A7:B9:3F:FA:CA:D3:48:83:CD:ED:5D:88:1D:EA:8E:73:D1:98:2F:56';
export const PID_VCT = 'urn:eudi:pid:de:1';
const SVC_ISSUANCE = 'http://uri.etsi.org/19602/SvcType/PID/Issuance';
const SVC_REVOCATION = 'http://uri.etsi.org/19602/SvcType/PID/Revocation';

/**
 * The access certificate the sandbox registrar issued to Aregoland for the
 * CSR from `GET /eudi/sandbox/csr` (PEM). A certificate is public — it goes
 * into every request we sign — so it lives here, in git, like the hand lists:
 * every change has a commit. Empty until the registrar has issued it; while
 * empty, the round trip answers `no_access_certificate` and starts nothing.
 */
// 5026: issued 17.11.2026 by the EUDI Hub („Common Codes EUDI Hub Sandbox
// Access Certificates CA 01", which stands in the Hub's wrpac trust list) for a
// CSR from dev's verifier key — organisation „Unverified - Aregoland" (the Hub's
// ELSTER verification is not open yet), URI https://aregoland.eu, valid to
// 17.11.2027. Client id x509_hash:1KNT1ay-o6Fff_zRuFyDmf-YkejAPZmu56gQ1njXWQk.
// It replaces the „German Registrar" certificate of 3304j (old sandbox ends
// 19.11.2026). `x509_hash` binds the client id to the certificate itself, not
// to a name. Its key is dev's verifier key (server_keys 'eudi_sandbox_verifier');
// on any other database it does not fit and the round trip stays off by itself.
export const SANDBOX_ACCESS_CERT_PEM = `-----BEGIN CERTIFICATE-----
MIIEiDCCBA2gAwIBAgIRAOyiNHB7Cof8tnakGNn0I1wwCgYIKoZIzj0EAwMwgaIx
CzAJBgNVBAYTAkRFMRowGAYDVQQKDBFDb21tb24gQ29kZXMgR21iSDEiMCAGA1UE
YQwZTlRSREUtREVGMTEwM1IuSFJCMjg4MjE5QjERMA8GA1UECwwIRVVESSBIdWIx
QDA+BgNVBAMMN0NvbW1vbiBDb2RlcyBFVURJIEh1YiBTYW5kYm94IEFjY2VzcyBD
ZXJ0aWZpY2F0ZXMgQ0EgMDEwHhcNMjYxMTE3MjEwNDQxWhcNMjcxMTE3MjEwNDQx
WjCBjzELMAkGA1UEBhMCREUxHzAdBgNVBAoMFlVudmVyaWZpZWQgLSBBcmVnb2xh
bmQxPjA8BgNVBGEMNVZBVERFLVVOVkVSSUZJRUQtMDFhMWViNTItMmIwZC03NTc5
LWFjOGMtNWQ4NWZlZDFhMTAxMR8wHQYDVQQDDBZVbnZlcmlmaWVkIC0gQXJlZ29s
YW5kMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEbKU4BW5QlbRzIkkaJtYEyz3W
S7bCWkk0O2vJtlZHTwMmDDVHM1sTPqkJ8TyuQSrgLxr1uLsqsTsmSWn1TQPWY6OC
AjMwggIvMA4GA1UdDwEB/wQEAwIGQDBRBgNVHSAESjBIMDsGDCsGAQQBhIZkAwEB
ATArMCkGCCsGAQUFBwIBFh1odHRwczovL2V1ZGktaHViLmdvdi5kZS90cnVzdDAJ
BgcEAIvsRgECMFkGCCsGAQUFBwEBBE0wSzBJBggrBgEFBQcwAoY9aHR0cHM6Ly9l
dWRpLWh1Yi5nb3YuZGUvdHJ1c3Qvc2FuZGJveC1hY2Nlc3MtY2VydGlmaWNhdGVz
LnBlbTAfBgNVHREEGDAWhhRodHRwczovL2FyZWdvbGFuZC5ldTAdBgNVHQ4EFgQU
1FzbXItUKpGBNTHbrNbKk+W7h+owgdMGA1UdIwSByzCByIAUlT6ZBp6UhiJH5LfN
ZEDixxiPG+6hgZmkgZYwgZMxCzAJBgNVBAYTAkRFMRowGAYDVQQKDBFDb21tb24g
Q29kZXMgR21iSDEiMCAGA1UEYQwZTlRSREUtREVGMTEwM1IuSFJCMjg4MjE5QjER
MA8GA1UECwwIRVVESSBIdWIxMTAvBgNVBAMMKENvbW1vbiBDb2RlcyBFVURJIEh1
YiBTYW5kYm94IFJvb3QgQ0EgMDGCFD6ZIaXHnyhT/loc2uzHn8T49ELrMFkGA1Ud
HwRSMFAwTqBMoEqGSGh0dHBzOi8vY3JsLXNhbmRib3guZXVkaS1odWIuZ292LmRl
LzFmYzI3YThlLTE3NjAtNDVjNi1hZWQyLWQxMjY1ZGNjNTIzODAKBggqhkjOPQQD
AwNpADBmAjEAnWHTe5TKixCGWPkjX24DPqF7WRB2ekDYLdZJXPrNJw4d8MNMPW8l
v/ueMlXeJUJCAjEAp6ez1RJb8uv2ZhPONsdsw+45oK0C5P1EMHbm0fV26ITO8b+B
YsX4WtB6c3+R8frt
-----END CERTIFICATE-----`;

/**
 * 3304q: the REGISTRATION certificate (a JWT the registrar signs) for the
 * registration „Aregoland age check" — PID `urn:eudi:pid:de:1`, the five age
 * flags. It goes into every request as `verifier_info`; the first real try
 * (22.10.2026) ended in the wallet's „Invalid request", and the sandbox's own
 * checker ERICA refuses a PID request without it (and without `iss`). Public
 * like the access certificate — it is shown to every wallet — so it lives
 * here, in git. Empty until Aras has downloaded it from the registrar; while
 * empty, `info` says `registration: false` and the request goes out without it.
 */
// 5026: issued 17.11.2026 by the EUDI Hub („Common Codes EUDI Hub Sandbox
// Registration Certificates CA 01", in the Hub's wrprc trust list; jti
// bc5c1f91-ee9f-4b25-99f8-67d66a5c14f5, typ rc-wrp+jwt, ES384), sub = our
// organisation id VATDE-UNVERIFIED-01a1eb52-2b0d-7579-ac8c-5d85fed1a101 — the same
// as in the access certificate; it registers dc+sd-jwt urn:eudi:pid:de:1 with
// age_equal_or_over 12/14/16/18/21, exactly AGE_FLAGS; valid to 17.11.2027.
// Signature checked against its x5c before it went in. Relayed only, never
// verified here (the wallet checks it).
export const SANDBOX_REGISTRATION_CERT_JWT = `eyJ0eXAiOiJyYy13cnArand0IiwiaWF0IjoxNzk0OTUwOTEyLCJhbGciOiJFUzM4NCIsIng1YyI6WyJNSUlEMVRDQ0ExdWdBd0lCQWdJVVBwa2hwY2VmS0ZQK1doemE3TWVmeFBqMFF1OHdDZ1lJS29aSXpqMEVBd013Z2FneEN6QUpCZ05WQkFZVEFrUkZNUm93R0FZRFZRUUtEQkZEYjIxdGIyNGdRMjlrWlhNZ1IyMWlTREVpTUNBR0ExVUVZUXdaVGxSU1JFVXRSRVZHTVRFd00xSXVTRkpDTWpnNE1qRTVRakVSTUE4R0ExVUVDd3dJUlZWRVNTQklkV0l4UmpCRUJnTlZCQU1NUFVOdmJXMXZiaUJEYjJSbGN5QkZWVVJKSUVoMVlpQlRZVzVrWW05NElGSmxaMmx6ZEhKaGRHbHZiaUJEWlhKMGFXWnBZMkYwWlhNZ1EwRWdNREV3SGhjTk1qWXhNVEF5TVRRd056TXhXaGNOTWpneE1UQXhNVFF3TnpNeFdqQ0JoREVMTUFrR0ExVUVCaE1DUkVVeEdqQVlCZ05WQkFvTUVVTnZiVzF2YmlCRGIyUmxjeUJIYldKSU1SRXdEd1lEVlFRTERBaEZWVVJKSUVoMVlqRkdNRVFHQTFVRUF3dzlRMjl0Ylc5dUlFTnZaR1Z6SUVWVlJFa2dTSFZpSUZOaGJtUmliM2dnVW1WbmFYTjBjbUYwYVc5dUlFTmxjblJwWm1sallYUmxjeUJGUlNBd01qQjJNQkFHQnlxR1NNNDlBZ0VHQlN1QkJBQWlBMklBQk9OMS9FN3V6RTF0QXFqZHlGNEhCTnlRYWI3OFJJMmpLb0p4YlM0WXEyTTNmRFM4VGVqTHkwVktmWUVtdFNGTERnRSt6Qm5mUklEMXYwb3dSM0hpR1dvL1JPbUJVa29pL0xSU0VQRGh4WGsza01ZVTA3M3duVWRMQ1AwWDFGbm5jYU9DQVdZd2dnRmlNQjBHQTFVZERnUVdCQlE2V3dhMlhaUlhBYStQeXhaQ1JZU2tmcFlCSERBZkJnTlZIU01FR0RBV2dCU2Urb0twM1h2THUzVjFWUm5wOUJQUkpMTjE0ekFNQmdOVkhSTUJBZjhFQWpBQU1BNEdBMVVkRHdFQi93UUVBd0lHUURCR0JnTlZIU0FFUHpBOU1Ec0dEQ3NHQVFRQmhJWmtBd0VCQVRBck1Da0dDQ3NHQVFVRkJ3SUJGaDFvZEhSd2N6b3ZMMlYxWkdrdGFIVmlMbWR2ZGk1a1pTOTBjblZ6ZERCZkJnZ3JCZ0VGQlFjQkFRUlRNRkV3VHdZSUt3WUJCUVVITUFLR1EyaDBkSEJ6T2k4dlpYVmthUzFvZFdJdVoyOTJMbVJsTDNSeWRYTjBMM05oYm1SaWIzZ3RjbVZuYVhOMGNtRjBhVzl1TFdObGNuUnBabWxqWVhSbGN5NXdaVzB3V1FZRFZSMGZCRkl3VURCT29FeWdTb1pJYUhSMGNITTZMeTlqY213dGMyRnVaR0p2ZUM1bGRXUnBMV2gxWWk1bmIzWXVaR1V2WkRNMFptRXdaRGt0T0dZME5pMDBZakJoTFRsaE5qY3RNREEzTm1JeFpUazRPVFZtTUFvR0NDcUdTTTQ5QkFNREEyZ0FNR1VDTVFETk9TZGZzQVhzd3AwQithYkE2dnQrcFdnQjlyVjl4Z3FvWC9MT2VSa2I2aFNFY2pQM3B4RGU3OTNnd3Ara05aRUNNSHB5QVhvR2ZNV0Y1ZEpHY1JhcUkvVmFSbC9xb2pIUmt1eWkyVUFseXU1TDV4UWl3RlJVbGFKVXpUbFpMNnFNMGc9PSJdLCJraWQiOiJMbUl3TklPUC13VWVkX0lKRlN1V1Z1N3cyRmhqRFdtYVNVZUJJenVOUzFBIn0.eyJlbnRpdGxlbWVudHMiOlsiaHR0cHM6Ly91cmkuZXRzaS5vcmcvMTk0NzUvRW50aXRsZW1lbnQvU2VydmljZV9Qcm92aWRlciJdLCJzdWIiOiJWQVRERS1VTlZFUklGSUVELTAxYTFlYjUyLTJiMGQtNzU3OS1hYzhjLTVkODVmZWQxYTEwMSIsImNvdW50cnkiOiJERSIsImludGVuZGVkX3VzZV9pZCI6IjAxYTFlYjY0LWMwODgtNzJkMC05NTUwLWJlNmIxNDBiZWRkNyIsInBvbGljeV9pZCI6WyIwLjQuMC4xOTQ3NS4zLjEiXSwiY3JlZGVudGlhbHMiOlt7ImZvcm1hdCI6ImRjK3NkLWp3dCIsIm1ldGEiOnsidmN0X3ZhbHVlcyI6WyJ1cm46ZXVkaTpwaWQ6ZGU6MSJdfSwiY2xhaW0iOlt7InBhdGgiOlsiYWdlX2VxdWFsX29yX292ZXIiLCIxMiJdfSx7InBhdGgiOlsiYWdlX2VxdWFsX29yX292ZXIiLCIxNCJdfSx7InBhdGgiOlsiYWdlX2VxdWFsX29yX292ZXIiLCIxNiJdfSx7InBhdGgiOlsiYWdlX2VxdWFsX29yX292ZXIiLCIxOCJdfSx7InBhdGgiOlsiYWdlX2VxdWFsX29yX292ZXIiLCIyMSJdfV19XSwicHVycG9zZSI6W3sibGFuZyI6ImRlIiwidmFsdWUiOiJEYW1pdCBsZWdlbiB3aXIgZGllIEFsdGVyc3N0dWZlIGRlaW5lcyBBcmVnb2xhbmQtS29udG9zIGZlc3QsIHNvIHNlaGVuIEtpbmRlciBudXIsIHdhcyB6dSBpaHJlbSBBbHRlciBwYXNzdC4gV2lyIGZyYWdlbiBudXIsIG9iIGR1IG1pbmRlc3RlbnMgMTIsIDE0LCAxNiwgMTggb2RlciAyMSBiaXN0IOKAkyBrZWluIE5hbWUsIGtlaW4gR2VidXJ0c2RhdHVtLCBnZXNwZWljaGVydCB3aXJkIG51ciBkaWUgU3R1ZmUuIn0seyJsYW5nIjoiZW4iLCJ2YWx1ZSI6IlRvIHNldCB0aGUgYWdlIGxldmVsIG9mIHlvdXIgQXJlZ29sYW5kIGFjY291bnQsIHNvIGNoaWxkcmVuIG9ubHkgc2VlIHdoYXQgZml0cyB0aGVpciBhZ2UuIFdlIG9ubHkgYXNrIHdoZXRoZXIgeW91IGFyZSBhdCBsZWFzdCAxMiwgMTQsIDE2LCAxOCBvciAyMSDigJMgbm8gbmFtZSwgbm8gYmlydGggZGF0ZTsgb25seSB0aGUgcmVzdWx0aW5nIGxldmVsIGlzIGtlcHQuIn1dLCJyZWdpc3RyeV91cmkiOiJodHRwczovL2V1ZGktaHViLmdvdi5kZSIsImNlcnRpZmljYXRlX3BvbGljeSI6Imh0dHBzOi8vZXVkaS1odWIuZ292LmRlL3RydXN0Iiwic3J2X2Rlc2NyaXB0aW9uIjpbW3sibGFuZyI6ImVuIiwidmFsdWUiOiJBcmVnb2xhbmQgaXMgYSBFdXJvcGVhbiBhcHAgZm9yIGZhbWlsaWVzLCBmcmllbmRzIGFuZCBjb21tdW5pdGllczogY2hhdCwgY2FsbCwgc2hhcmUgYW5kIG9yZ2FuaXNlIHRvZ2V0aGVyLiBZb3VyIGRhdGEgc3RheXMgb24geW91ciBkZXZpY2VzLCB0aGUgc2VydmVycyBhcmUgaW4gdGhlIEVVIGFuZCB0aGUgY29kZSBpcyBvcGVuLiBXZSB1c2UgdGhlIEVVREkgV2FsbGV0IHRvIHZlcmlmeSBhZ2Ugc28gdGhhdCBjaGlsZHJlbiBhcmUgc2FmZS4ifSx7ImxhbmciOiJkZSIsInZhbHVlIjoiQXJlZ29sYW5kIGlzdCBlaW5lIGV1cm9ww6Rpc2NoZSBBcHAgZsO8ciBGYW1pbGllbiwgRnJldW5kZSB1bmQgR2VtZWluc2NoYWZ0ZW46IHNjaHJlaWJlbiwgdGVsZWZvbmllcmVuLCB0ZWlsZW4gdW5kIGdlbWVpbnNhbSBvcmdhbmlzaWVyZW4uIERlaW5lIERhdGVuIGJsZWliZW4gYXVmIGRlaW5lbiBHZXLDpHRlbiwgZGllIFNlcnZlciBzdGVoZW4gaW4gZGVyIEVVIHVuZCBkZXIgQ29kZSBpc3Qgb2ZmZW4uIE1pdCBkZXIgRVVESSBXYWxsZXQgcHLDvGZlbiB3aXIgZGFzIEFsdGVyLCBkYW1pdCBLaW5kZXIgc2ljaGVyIHNpbmQuIn1dXSwicHVibGljX2JvZHkiOmZhbHNlLCJzdXBwb3J0X3VyaSI6Imh0dHBzOi8vYXJlZ29sYW5kLmV1Iiwic3VwZXJ2aXNvcnlfYXV0aG9yaXR5Ijp7ImVtYWlsIjoicG9zdHN0ZWxsZUBsZGkubnJ3LmRlIiwicGhvbmUiOiIrNDkyMTEzODQyNDAiLCJ1cmkiOiJodHRwczovL3d3dy5sZGkubnJ3LmRlL2tvbnRha3QvaWhyZS1iZXNjaHdlcmRlIn0sInByaXZhY3lfcG9saWN5IjoiaHR0cHM6Ly9hcmVnb2xhbmQuZXUvZGF0ZW5zY2h1dHoiLCJuYW1lIjoiVW52ZXJpZmllZCAtIEFyZWdvbGFuZCIsImV4cCI6MTgyNjQ4NjkxMiwic3ViX2xuIjoiVW52ZXJpZmllZCAtIEFyZWdvbGFuZCIsImlhdCI6MTc5NDk1MDkxMiwianRpIjoiYmM1YzFmOTEtZWU5Zi00YjI1LTk5ZjgtNjdkNjZhNWMxNGY1Iiwic3RhdHVzIjp7InN0YXR1c19saXN0Ijp7ImlkeCI6MzA4LCJ1cmkiOiJodHRwczovL3RzbC1zYW5kYm94LmV1ZGktaHViLmdvdi5kZS9kN2JiMWU1NS1kNzVmLTQ5MzQtYWE4OS1kMGU3OGZmZGU5OWQifX19.5C2PDeNEQKS4eSW-Xy4kjMtcwp0Sn8CjjroVEK32Xp3dn1VbtNygOOPNhd_LdYs1G_hgnPpvJP-onSqOWq3fyOmNS7TMNEbk9n9gxxi5_JIr8WmIAB7Q75mYUjVGCgP3`;

/**
 * Our five questions (3304i, Aras 20.10.2026: 14 and 21 beside 12/16/18 —
 * exactly what the sandbox registration of „Aregoland" names). The answer is an
 * AGE; the FSK step follows from it (`fskForAge`). 6 and 65 are not asked.
 */
export const AGE_FLAGS = ['12', '14', '16', '18', '21'];
const TX_TTL_MS = 10 * 60 * 1000;
const TX_MAX = 500;
const TX_MAX_PER_DEVICE = 3;
const CLOCK_SKEW_S = 300;

// ── Small helpers ───────────────────────────────────────────────────────────

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const b64uJson = (obj) => b64u(Buffer.from(JSON.stringify(obj), 'utf8'));
const unb64u = (s) => Buffer.from(String(s), 'base64url');
const sha256 = (data) => createHash('sha256').update(data).digest();

function parseJws(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    return {
      header: JSON.parse(unb64u(parts[0]).toString('utf8')),
      payload: JSON.parse(unb64u(parts[1]).toString('utf8')),
      signingInput: `${parts[0]}.${parts[1]}`,
      signature: unb64u(parts[2]),
    };
  } catch {
    return null;
  }
}

function verifyEs256(jws, key) {
  if (!jws || jws.header?.alg !== 'ES256' || jws.signature.length !== 64) return false;
  try {
    return cryptoVerify('sha256', Buffer.from(jws.signingInput), { key, dsaEncoding: 'ieee-p1363' }, jws.signature);
  } catch {
    return false;
  }
}

function signEs256(header, payload, privateKey) {
  const input = `${b64uJson(header)}.${b64uJson(payload)}`;
  const sig = cryptoSign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${input}.${b64u(sig)}`;
}

function x5cCerts(header) {
  const list = header?.x5c;
  if (!Array.isArray(list) || !list.length || list.length > 5) return null;
  try {
    return list.map((c) => new X509Certificate(Buffer.from(String(c), 'base64')));
  } catch {
    return null;
  }
}

function certValidNow(cert, nowMs) {
  return Date.parse(cert.validFrom) <= nowMs && nowMs <= Date.parse(cert.validTo);
}

/**
 * The x5c chain [leaf, …] must be unbroken, every link in date, and its top
 * either one of the trusted certificates or issued by one of them.
 */
export function chainTrusted(certs, anchors, nowMs) {
  if (!certs || !certs.length || !anchors.length) return false;
  for (const c of certs) if (!certValidNow(c, nowMs)) return false;
  for (let i = 0; i < certs.length - 1; i++) {
    if (!certs[i].checkIssued(certs[i + 1]) || !certs[i].verify(certs[i + 1].publicKey)) return false;
  }
  const top = certs[certs.length - 1];
  return anchors.some((a) =>
    certValidNow(a, nowMs) && (
      a.fingerprint256 === top.fingerprint256 ||
      (top.checkIssued(a) && top.verify(a.publicKey))
    ));
}

// ── DER, just enough for a PKCS#10 request ─────────────────────────────────

function derLen(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  while (n > 0) { bytes.unshift(n & 0xff); n >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const der = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
};
function derOid(oid) {
  const n = oid.split('.').map(Number);
  const out = [40 * n[0] + n[1]];
  for (const v of n.slice(2)) {
    const stack = [v & 0x7f];
    let x = v >> 7;
    while (x > 0) { stack.unshift((x & 0x7f) | 0x80); x >>= 7; }
    out.push(...stack);
  }
  return der(0x06, Buffer.from(out));
}
const rdn = (oid, value, tag) => der(0x31, der(0x30, derOid(oid), der(tag, Buffer.from(value, 'utf8'))));

/**
 * A PKCS#10 certificate signing request for the registrar: subject C=DE,
 * O/CN = the organisation name as registered, one DNS name, signed with our
 * verifier key (ES256). The key never leaves the server; only this request does.
 */
export function buildCsrPem({ privateKey, publicKey, organisation, dnsName }) {
  const name = der(0x30,
    rdn('2.5.4.6', 'DE', 0x13),
    rdn('2.5.4.10', organisation, 0x0c),
    rdn('2.5.4.3', organisation, 0x0c));
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const san = der(0x30, der(0x82, Buffer.from(dnsName, 'ascii')));
  const extensions = der(0x30, der(0x30, derOid('2.5.29.17'), der(0x04, san)));
  const attributes = der(0xa0, der(0x30, derOid('1.2.840.113549.1.9.14'), der(0x31, extensions)));
  const info = der(0x30, der(0x02, Buffer.from([0])), name, spki, attributes);
  const signature = cryptoSign('sha256', info, privateKey); // DER, as X.509 wants it
  const csr = der(0x30, info, der(0x30, derOid('1.2.840.10045.4.3.2')), der(0x03, Buffer.from([0]), signature));
  const b64 = csr.toString('base64').replace(/(.{64})/g, '$1\n').trim();
  return `-----BEGIN CERTIFICATE REQUEST-----\n${b64}\n-----END CERTIFICATE REQUEST-----\n`;
}

// ── JWE (ECDH-ES direct, A128GCM / A256GCM) ────────────────────────────────

/** Concat KDF (NIST SP 800-56A, RFC 7518 §4.6.2) — as many SHA-256 rounds as the key needs. */
function concatKdf(z, keyBits, algId, apu, apv) {
  const lenPrefixed = (b) => { const l = Buffer.alloc(4); l.writeUInt32BE(b.length); return Buffer.concat([l, b]); };
  const supp = Buffer.alloc(4); supp.writeUInt32BE(keyBits);
  const other = Buffer.concat([lenPrefixed(Buffer.from(algId, 'ascii')), lenPrefixed(apu), lenPrefixed(apv), supp]);
  const rounds = [];
  for (let n = 1; rounds.length * 32 < keyBits / 8; n++) {
    const counter = Buffer.alloc(4); counter.writeUInt32BE(n);
    rounds.push(sha256(Buffer.concat([counter, z, other])));
  }
  return Buffer.concat(rounds).subarray(0, keyBits / 8);
}

/**
 * 3304ac: the content encryptions a wallet may choose (RFC 7518 §5). The
 * sandbox wallet answered „Wallet doesn't support any of the encryption
 * methods supported by Verifier" while we offered A128GCM alone; all four are
 * offered now, and the wallet picks one.
 */
export const RESPONSE_ENC_VALUES = ['A128GCM', 'A256GCM', 'A128CBC-HS256', 'A256CBC-HS512'];
const ENC_KEY_BITS = { 'A128GCM': 128, 'A256GCM': 256, 'A128CBC-HS256': 256, 'A256CBC-HS512': 512 };

/** AES-CBC + HMAC-SHA2 (RFC 7518 §5.2.2): the tag is checked before anything is decrypted. */
function decryptCbcHs(enc, cek, protectedB64, iv, ct, tag) {
  const half = cek.length / 2;
  const macKey = cek.subarray(0, half);
  const encKey = cek.subarray(half);
  const aad = Buffer.from(protectedB64, 'ascii');
  const al = Buffer.alloc(8); al.writeBigUInt64BE(BigInt(aad.length * 8));
  const hash = enc === 'A128CBC-HS256' ? 'sha256' : 'sha512';
  const mac = createHmac(hash, macKey).update(Buffer.concat([aad, iv, ct, al])).digest().subarray(0, half);
  if (tag.length !== mac.length || !timingSafeEqual(tag, mac)) throw new Error('jwe_tag');
  const decipher = createDecipheriv(enc === 'A128CBC-HS256' ? 'aes-128-cbc' : 'aes-256-cbc', encKey, iv);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

export function decryptJwe(compact, ephemeralPrivateKey) {
  const parts = String(compact).split('.');
  if (parts.length !== 5) throw new Error('jwe_shape');
  const header = JSON.parse(unb64u(parts[0]).toString('utf8'));
  if (header.alg !== 'ECDH-ES') throw new Error('jwe_alg');
  const keyBits = ENC_KEY_BITS[header.enc] ?? 0;
  if (!keyBits) throw new Error('jwe_enc');
  if (parts[1] !== '') throw new Error('jwe_direct_has_key');
  const epk = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: header.epk?.x, y: header.epk?.y }, format: 'jwk' });
  const z = diffieHellman({ privateKey: ephemeralPrivateKey, publicKey: epk });
  const cek = concatKdf(z, keyBits, header.enc,
    header.apu ? unb64u(header.apu) : Buffer.alloc(0),
    header.apv ? unb64u(header.apv) : Buffer.alloc(0));
  const iv = unb64u(parts[2]);
  const ct = unb64u(parts[3]);
  const tag = unb64u(parts[4]);
  let plain;
  if (header.enc.endsWith('GCM')) {
    const decipher = createDecipheriv(keyBits === 128 ? 'aes-128-gcm' : 'aes-256-gcm', cek, iv);
    decipher.setAAD(Buffer.from(parts[0], 'ascii'));
    decipher.setAuthTag(tag);
    plain = Buffer.concat([decipher.update(ct), decipher.final()]);
  } else {
    plain = decryptCbcHs(header.enc, cek, parts[0], iv, ct, tag);
  }
  return JSON.parse(plain.toString('utf8'));
}

// ── SD-JWT VC ───────────────────────────────────────────────────────────────

/** Puts every disclosed claim in place of its digest; undisclosed ones stay away. */
function resolveDisclosures(value, byDigest, used) {
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) {
      if (item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).length === 1 && typeof item['...'] === 'string') {
        const d = byDigest.get(item['...']);
        if (d && d.length === 2) { used.add(item['...']); out.push(resolveDisclosures(d[1], byDigest, used)); }
        continue;
      }
      out.push(resolveDisclosures(item, byDigest, used));
    }
    return out;
  }
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === '_sd' || k === '_sd_alg') continue;
    out[k] = resolveDisclosures(v, byDigest, used);
  }
  if (Array.isArray(value._sd)) {
    for (const digest of value._sd) {
      const d = byDigest.get(digest);
      if (!d || d.length !== 3) continue;
      if (Object.prototype.hasOwnProperty.call(out, d[1])) throw new Error('sd_duplicate_claim');
      used.add(digest);
      out[d[1]] = resolveDisclosures(d[2], byDigest, used);
    }
  }
  return out;
}

/**
 * Checks one presented SD-JWT VC end to end and returns the FSK step it
 * proves as an age (0, 12, 14, 16, 18 or 21). Throws an Error whose message is the refusal code.
 */
export async function verifyPidPresentation(presentation, ctx) {
  const { nonce, clientId, nowMs, issuerAnchors, fetchStatusList } = ctx;
  if (typeof presentation !== 'string' || !presentation.includes('~')) throw new Error('vp_shape');
  const pieces = presentation.split('~');
  const issuerJwt = pieces[0];
  const kbJwt = pieces[pieces.length - 1];
  const disclosures = pieces.slice(1, -1).filter(Boolean);
  if (!kbJwt) throw new Error('kb_missing');

  // 1. The issuer: signature, chain up to a PID provider of the trust list.
  const iss = parseJws(issuerJwt);
  if (!iss) throw new Error('issuer_jwt_shape');
  if (iss.header.typ !== 'dc+sd-jwt' && iss.header.typ !== 'vc+sd-jwt') throw new Error('issuer_typ');
  const chain = x5cCerts(iss.header);
  if (!chain) throw new Error('issuer_x5c');
  if (!chainTrusted(chain, issuerAnchors, nowMs)) throw new Error('issuer_untrusted');
  if (!verifyEs256(iss, chain[0].publicKey)) throw new Error('issuer_signature');
  const claims = iss.payload;
  if (claims.vct !== PID_VCT) throw new Error('vct');
  const nowS = Math.floor(nowMs / 1000);
  if (typeof claims.exp === 'number' && claims.exp + CLOCK_SKEW_S < nowS) throw new Error('pid_expired');
  if (typeof claims.nbf === 'number' && claims.nbf - CLOCK_SKEW_S > nowS) throw new Error('pid_not_yet_valid');
  if (claims._sd_alg && claims._sd_alg !== 'sha-256') throw new Error('sd_alg');

  // 2. The holder: the key-binding JWT, signed with the key in the PID.
  const kb = parseJws(kbJwt);
  if (!kb || kb.header.typ !== 'kb+jwt') throw new Error('kb_shape');
  let holderKey;
  try { holderKey = createPublicKey({ key: claims.cnf?.jwk, format: 'jwk' }); } catch { throw new Error('cnf_missing'); }
  if (!verifyEs256(kb, holderKey)) throw new Error('kb_signature');
  if (kb.payload.nonce !== nonce) throw new Error('kb_nonce');
  if (kb.payload.aud !== clientId) throw new Error('kb_aud');
  if (typeof kb.payload.iat !== 'number' || Math.abs(kb.payload.iat - nowS) > CLOCK_SKEW_S) throw new Error('kb_iat');
  const sdHash = b64u(sha256(Buffer.from(`${issuerJwt}~${disclosures.map((d) => `${d}~`).join('')}`, 'ascii')));
  if (kb.payload.sd_hash !== sdHash) throw new Error('kb_sd_hash');

  // 3. The disclosures: each one must be named by the issuer, none twice.
  const byDigest = new Map();
  for (const d of disclosures) {
    let arr;
    try { arr = JSON.parse(unb64u(d).toString('utf8')); } catch { throw new Error('disclosure_shape'); }
    if (!Array.isArray(arr) || (arr.length !== 2 && arr.length !== 3)) throw new Error('disclosure_shape');
    const digest = b64u(sha256(Buffer.from(d, 'ascii')));
    if (byDigest.has(digest)) throw new Error('disclosure_repeated');
    byDigest.set(digest, arr);
  }
  const used = new Set();
  const resolved = resolveDisclosures(claims, byDigest, used);
  if (used.size !== byDigest.size) throw new Error('disclosure_unreferenced');

  // 4. Still valid: the issuer's status list must say 0 for this PID.
  const ref = claims.status?.status_list;
  if (ref) {
    if (typeof ref.uri !== 'string' || !Number.isInteger(ref.idx) || ref.idx < 0) throw new Error('status_ref');
    const status = await fetchStatusList(ref.uri);
    const v = statusAt(status, ref.idx);
    if (v !== 0) throw new Error('pid_revoked');
  }

  return ageFromAgeFlags(resolved.age_equal_or_over);
}

/** The highest of our ages for which the PID says `true`. Only `true` counts. */
export function ageFromAgeFlags(flags) {
  if (!flags || typeof flags !== 'object') return 0;
  for (const step of [...AGE_FLAGS].reverse()) if (flags[step] === true) return Number(step);
  return 0;
}

/**
 * The FSK step a proven age carries: since 5022 each proven age is an FSK
 * level of its own (12, 14, 16, 18, 21 — Vision 1B.2B.3C); before, 14 fell to
 * 12 and 21 to 18. An age between them takes the highest level not above it.
 */
export function fskForAge(age) {
  for (const fsk of [21, 18, 16, 14, 12]) if (age >= fsk) return fsk;
  return 0;
}

function statusAt({ bits, list }, idx) {
  const bitPos = idx * bits;
  const byte = list[Math.floor(bitPos / 8)];
  if (byte === undefined) throw new Error('status_index');
  return (byte >> (bitPos % 8)) & ((1 << bits) - 1);
}

// ── Trust list and status lists, fetched and cached ────────────────────────

/** Reads a LoTE JWT: pinned signer, then the certificates per service type. */
export function readTrustList(token, nowMs, pinnedSha256 = SANDBOX_TRUST_LIST_SIGNER_SHA256) {
  const jws = parseJws(String(token).trim());
  if (!jws) throw new Error('trust_list_shape');
  const signer = x5cCerts(jws.header)?.[0];
  if (!signer || signer.fingerprint256 !== pinnedSha256) throw new Error('trust_list_signer');
  if (!certValidNow(signer, nowMs) || !verifyEs256(jws, signer.publicKey)) throw new Error('trust_list_signature');
  const issuance = [];
  const revocation = [];
  for (const entity of jws.payload?.LoTE?.TrustedEntitiesList ?? []) {
    for (const svc of entity?.TrustedEntityServices ?? []) {
      const info = svc?.ServiceInformation;
      const target = info?.ServiceTypeIdentifier === SVC_ISSUANCE ? issuance
        : info?.ServiceTypeIdentifier === SVC_REVOCATION ? revocation : null;
      if (!target) continue;
      for (const c of info?.ServiceDigitalIdentity?.X509Certificates ?? []) {
        try { target.push(new X509Certificate(Buffer.from(String(c.val), 'base64'))); } catch { /* one bad entry is not the list */ }
      }
    }
  }
  const next = Date.parse(jws.payload?.LoTE?.ListAndSchemeInformation?.NextUpdate ?? '');
  return { issuance, revocation, nextUpdate: Number.isFinite(next) ? next : nowMs + 3600_000 };
}

/** Reads a status list token (IETF Token Status List) signed by a revocation CA. */
export function readStatusList(token, uri, anchors, nowMs) {
  const jws = parseJws(String(token).trim());
  if (!jws || jws.header.typ !== 'statuslist+jwt') throw new Error('status_shape');
  const chain = x5cCerts(jws.header);
  if (!chain || !chainTrusted(chain, anchors, nowMs) || !verifyEs256(jws, chain[0].publicKey)) throw new Error('status_untrusted');
  if (jws.payload.sub !== uri) throw new Error('status_sub');
  const nowS = Math.floor(nowMs / 1000);
  if (typeof jws.payload.exp === 'number' && jws.payload.exp + CLOCK_SKEW_S < nowS) throw new Error('status_expired');
  const bits = jws.payload.status_list?.bits;
  if (![1, 2, 4, 8].includes(bits)) throw new Error('status_bits');
  let list;
  try { list = inflateSync(unb64u(jws.payload.status_list.lst)); } catch { throw new Error('status_lst'); }
  const ttl = Number.isFinite(jws.payload.ttl) ? Math.min(jws.payload.ttl, 3600) : 300;
  return { bits, list, until: nowMs + ttl * 1000 };
}

// ── The verifier: one per server ───────────────────────────────────────────

/**
 * @param {object} o
 * @param {() => {privateKey, publicKey}} o.loadKey   the verifier key (server_keys)
 * @param {string} o.accessCertPem                    the registrar's certificate, or ''
 * @param {string} [o.registrationCertJwt]            the registrar's registration certificate (JWT), or ''
 * @param {string} o.publicOrigin                     e.g. https://dev.aregoland.de
 * @param {(url: string, accept: string) => Promise<string>} o.fetchText
 * @param {(deviceId: string, age: number) => {raised: boolean, level: number}} o.applyLevel   age 12/14/16/18/21 → FSK step written
 * @param {() => number} [o.now]
 * @param {string} [o.trustListUrl]            tests only; default the sandbox list
 * @param {string} [o.trustListSignerSha256]   tests only; default the pinned signer
 */
export function createEudiSandboxVerifier(o) {
  const now = o.now ?? (() => Date.now());
  const transactions = new Map();
  let trust = null;
  const statusCache = new Map();
  let keyPair = null;
  let access = null;
  // 3304q: relayed as it is (the wallet checks the registrar's signature);
  // here only its shape, so a pasted fragment does not go out as a request.
  const registrationCert = (() => {
    const jwt = String(o.registrationCertJwt || '').trim();
    if (!jwt) return null;
    if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(jwt)) {
      console.error('[eudi-sandbox] registration certificate is not a JWT — sent without it');
      return null;
    }
    return jwt;
  })();

  function accessCert() {
    if (access !== null) return access;
    access = false;
    const pem = String(o.accessCertPem || '').trim();
    if (!pem) return access;
    try {
      const cert = new X509Certificate(pem);
      const key = verifierKey();
      const certJwk = cert.publicKey.export({ format: 'jwk' });
      const ownJwk = key.publicKey.export({ format: 'jwk' });
      if (certJwk.x !== ownJwk.x || certJwk.y !== ownJwk.y) {
        console.error('[eudi-sandbox] access certificate does not carry our verifier key — round trip stays off');
        return access;
      }
      access = { cert, der: cert.raw, clientId: `x509_hash:${b64u(sha256(cert.raw))}` };
    } catch (e) {
      console.error('[eudi-sandbox] access certificate unreadable:', e.message);
    }
    return access;
  }

  function verifierKey() {
    if (!keyPair) keyPair = o.loadKey();
    return keyPair;
  }

  async function trustList() {
    const t = now();
    if (trust && t < trust.nextUpdate && t < trust.fetchedAt + 6 * 3600_000) return trust;
    const text = await o.fetchText(o.trustListUrl ?? SANDBOX_PID_TRUST_LIST_URL, 'application/jwt');
    trust = { ...readTrustList(text, t, o.trustListSignerSha256 ?? SANDBOX_TRUST_LIST_SIGNER_SHA256), fetchedAt: t };
    return trust;
  }

  async function fetchStatusList(uri) {
    if (!/^https:\/\//.test(uri)) throw new Error('status_uri');
    const cached = statusCache.get(uri);
    if (cached && now() < cached.until) return cached;
    const anchors = (await trustList()).revocation;
    let text;
    try { text = await o.fetchText(uri, 'application/statuslist+jwt'); } catch { throw new Error('status_unavailable'); }
    const read = readStatusList(text, uri, anchors, now());
    if (statusCache.size > 50) statusCache.clear();
    statusCache.set(uri, read);
    return read;
  }

  function sweep() {
    const t = now();
    for (const [id, tx] of transactions) if (t > tx.expiresAt + TX_TTL_MS) transactions.delete(id);
  }

  return {
    /** What the app needs to decide whether to offer the round trip. */
    info() {
      return { ready: !!accessCert(), registration: !!registrationCert };
    },

    csr(organisation) {
      const { privateKey, publicKey } = verifierKey();
      const host = new URL(o.publicOrigin).hostname;
      return buildCsrPem({ privateKey, publicKey, organisation, dnsName: host });
    },

    /** Opens one round trip for an already proven device. */
    start(deviceId) {
      const acc = accessCert();
      if (!acc) return { error: 'no_access_certificate' };
      sweep();
      const open = [...transactions.values()].filter((t) => t.deviceId === deviceId && t.state === 'pending');
      if (open.length >= TX_MAX_PER_DEVICE) return { error: 'too_many_open' };
      if (transactions.size >= TX_MAX) return { error: 'busy' };
      const id = b64u(randomBytes(18));
      const eph = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const tx = {
        id, deviceId, state: 'pending', age: null, raised: false, reason: null,
        nonce: b64u(randomBytes(24)), wireState: b64u(randomBytes(18)),
        ephemeral: eph.privateKey, ephemeralJwk: eph.publicKey.export({ format: 'jwk' }),
        kid: b64u(randomBytes(9)), createdAt: now(), expiresAt: now() + TX_TTL_MS,
      };
      transactions.set(id, tx);
      const requestUri = `${o.publicOrigin}/eudi/sandbox/request/${id}`;
      const walletUrl = `openid4vp://?client_id=${encodeURIComponent(acc.clientId)}` +
        `&request_uri=${encodeURIComponent(requestUri)}&request_uri_method=get`;
      return { transaction_id: id, wallet_url: walletUrl, expires_at: new Date(tx.expiresAt).toISOString() };
    },

    /** The signed request object the wallet fetches from `request_uri`. */
    requestObject(id) {
      const tx = transactions.get(id);
      const acc = accessCert();
      if (!tx || !acc || tx.state !== 'pending' || now() > tx.expiresAt) return null;
      const iat = Math.floor(now() / 1000);
      const payload = {
        response_type: 'vp_token',
        client_id: acc.clientId,
        // 3304q: the verifier names itself — the same value as client_id (ERICA,
        // „PID Presentation requires iss claim"; the guide's checklist).
        iss: acc.clientId,
        response_uri: `${o.publicOrigin}/eudi/sandbox/response/${id}`,
        response_mode: 'direct_post.jwt',
        nonce: tx.nonce,
        state: tx.wireState,
        aud: 'https://self-issued.me/v2',
        iat,
        exp: Math.floor(tx.expiresAt / 1000),
        dcql_query: {
          credentials: [{
            id: 'pid',
            format: 'dc+sd-jwt',
            meta: { vct_values: [PID_VCT] },
            claims: AGE_FLAGS.map((step) => ({ path: ['age_equal_or_over', step] })),
          }],
        },
        client_metadata: {
          // 3304q: exactly the key form of the guide's example (no `use`).
          jwks: { keys: [{ ...tx.ephemeralJwk, alg: 'ECDH-ES', kid: tx.kid }] },
          vp_formats_supported: { 'dc+sd-jwt': { 'sd-jwt_alg_values': ['ES256'], 'kb-jwt_alg_values': ['ES256'] } },
          encrypted_response_enc_values_supported: RESPONSE_ENC_VALUES,
        },
        // 3304q: the registration certificate tells the wallet who asks, why,
        // and that these five flags are what was registered.
        // 3304w: an ARRAY of attestations, as OpenID4VP 1.0 (final, §5.1) defines
        // `verifier_info` — the German guide's examples show a bare object, and
        // the sandbox wallet (a Kotlin client) fetched such a request three
        // times and answered nothing (22.10.2026).
        ...(registrationCert ? { verifier_info: [{ format: 'registration_cert', data: registrationCert }] } : {}),
      };
      const header = { alg: 'ES256', typ: 'oauth-authz-req+jwt', x5c: [acc.der.toString('base64')] };
      return signEs256(header, payload, verifierKey().privateKey);
    },

    /**
     * The wallet's answer (`response=<JWE>`). One try per transaction: a wrong
     * answer closes it like a right one — a nonce is never offered twice.
     */
    async response(id, form) {
      const tx = transactions.get(id);
      if (!tx || tx.state !== 'pending') return { status: 410, error: 'transaction_closed' };
      if (now() > tx.expiresAt) { tx.state = 'failed'; tx.reason = 'expired'; return { status: 410, error: 'expired' }; }
      const acc = accessCert();
      tx.state = 'checking';
      try {
        if (form.get('error')) throw new Error('wallet_' + String(form.get('error')).replace(/[^a-z_]/g, '').slice(0, 40));
        const jwe = form.get('response');
        if (!jwe) throw new Error('response_missing');
        let payload;
        try { payload = decryptJwe(jwe, tx.ephemeral); } catch { throw new Error('response_decrypt'); }
        if (payload.state !== undefined && payload.state !== tx.wireState) throw new Error('state');
        const vp = payload.vp_token?.pid;
        const presentation = Array.isArray(vp) ? vp[0] : vp;
        if (Array.isArray(vp) && vp.length !== 1) throw new Error('vp_count');
        const t = await trustList().catch(() => { throw new Error('trust_list_unavailable'); });
        const age = await verifyPidPresentation(presentation, {
          nonce: tx.nonce, clientId: acc.clientId, nowMs: now(),
          issuerAnchors: t.issuance, fetchStatusList,
        });
        const applied = age > 0 ? o.applyLevel(tx.deviceId, age) : { raised: false, level: 0 };
        tx.state = 'done';
        tx.age = age;
        tx.raised = !!applied?.raised;
        return { status: 200 };
      } catch (e) {
        tx.state = 'failed';
        tx.reason = String(e?.message || 'failed').slice(0, 60);
        return { status: 400, error: 'invalid_presentation' };
      } finally {
        // The secret half of the encryption goes with the answer: whatever
        // happens to this process later, the response cannot be opened again.
        tx.ephemeral = null;
      }
    },

    status(id) {
      const tx = transactions.get(id);
      if (!tx) return null;
      if (tx.state === 'pending' && now() > tx.expiresAt) { tx.state = 'failed'; tx.reason = 'expired'; }
      return {
        state: tx.state === 'checking' ? 'pending' : tx.state,
        ...(tx.state === 'done' ? { proven_age: tx.age, proven_fsk: fskForAge(tx.age), raised: tx.raised } : {}),
        ...(tx.state === 'failed' ? { reason: tx.reason } : {}),
      };
    },

    /** For tests: the transaction's nonce and client id, never served. */
    _peek(id) {
      const tx = transactions.get(id);
      return tx ? { nonce: tx.nonce, wireState: tx.wireState, clientId: accessCert()?.clientId } : null;
    },
  };
}
