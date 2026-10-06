// Test helper 2955: builds a `WA1:` signature the way a WebAuthn
// authenticator + `signWithWebAuthn` (src/app/auth/crypto.ts) would — so the
// assertion checks (rpIdHash, user-present flag, origin) can be driven with
// every field set on purpose. A real software key stands in for the
// authenticator; the bytes are the same shape.
import { webcrypto } from 'crypto';

const { subtle } = webcrypto;
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');

// IEEE P1363 (r||s, 64 bytes) → DER, as authenticators deliver it.
function rawToDer(raw) {
  const int = (b) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    let v = b.slice(i);
    if (v[0] & 0x80) v = Buffer.concat([Buffer.from([0]), v]);
    return Buffer.concat([Buffer.from([0x02, v.length]), v]);
  };
  const r = int(Buffer.from(raw.slice(0, 32)));
  const s = int(Buffer.from(raw.slice(32)));
  return Buffer.concat([Buffer.from([0x30, r.length + s.length]), r, s]);
}

/**
 * `identity` = { priv } (makeIdentity). `data` = the string the server will
 * verify. Options bend one field each: `rpId` (hashed into authData),
 * `flags` (authData[32]), `origin`/`crossOrigin` (clientDataJSON), `counter`.
 */
export async function webauthnSign(identity, data, {
  rpId = 'localhost', flags = 0x01, origin = 'https://localhost', counter = 0, type = 'webauthn.get', crossOrigin,
} = {}) {
  const challenge = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(data)));
  const clientDataJSON = Buffer.from(JSON.stringify({ type, challenge: b64url(challenge), origin, ...(crossOrigin != null ? { crossOrigin } : {}) }));
  const rpIdHash = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(rpId)));
  const authData = Buffer.alloc(37);
  Buffer.from(rpIdHash).copy(authData, 0);
  authData[32] = flags;
  authData.writeUInt32BE(counter, 33);
  const cdHash = new Uint8Array(await subtle.digest('SHA-256', clientDataJSON));
  const signed = Buffer.concat([authData, Buffer.from(cdHash)]);
  const raw = new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, signed));
  const payload = { s: b64url(rawToDer(raw)), a: b64url(authData), c: b64url(clientDataJSON) };
  return 'WA1:' + b64url(Buffer.from(JSON.stringify(payload)));
}

/** The assertion cases every verifier must agree on: [label, options, accepted]. */
export const WEBAUTHN_CASES = [
  ['valid assertion (localhost)', {}, true],
  ['valid assertion (app.aregoland.de)', { rpId: 'app.aregoland.de', origin: 'https://app.aregoland.de' }, true],
  ['valid assertion (desktop shell)', { rpId: 'tauri.localhost', origin: 'https://tauri.localhost' }, true],
  ['RP ID is not the page hostname', { rpId: 'aregoland.de', origin: 'https://app.aregoland.de' }, false],
  ['cross-origin frame', { crossOrigin: true }, false],
  ['http on localhost', { origin: 'http://localhost:5173' }, true],
  ['rpIdHash of a foreign site', { rpId: 'evil.example', origin: 'https://evil.example' }, false],
  ['user-present flag missing', { flags: 0x04 }, false],
  ['origin of another site', { origin: 'https://evil.example' }, false],
  ['origin does not fit the RP ID', { rpId: 'app.aregoland.de', origin: 'https://dev.aregoland.de' }, false],
  ['plain http outside localhost', { rpId: 'app.aregoland.de', origin: 'http://app.aregoland.de' }, false],
  ['wrong clientData type', { type: 'webauthn.create' }, false],
];
