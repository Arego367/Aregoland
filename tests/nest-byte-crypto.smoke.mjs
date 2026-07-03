// Aufgabe 577h — Smoke-Test für das Nest-Byte-Krypto-Interop (Schicht 1).
//
// Beweist, dass Client (Web Crypto, `src/app/lib/nest/nest-byte-crypto.ts`) und
// Nest-Speicher-Gerät (Node, `daemon/nest/nest-byte-crypto.js`) aus DEMSELBEN
// Konto-Geheimnis (662 — NICHT dem server-bekannten eudi_hash) dasselbe Material
// ableiten: gleicher Auth-Token, gleicher AES-GCM-Schlüssel, und ein vom Client
// verschlüsselter Upload-Body wird vom Daemon korrekt entschlüsselt + im
// Fingerabdruck bestätigt. Bricht das Interop, bricht der Test.
//
// Lauf:  node tests/nest-byte-crypto.smoke.mjs

import { webcrypto, createHash } from 'crypto';
import { deriveNestByteMaterial, tokenMatches, decryptUploadBody } from '../daemon/nest/nest-byte-crypto.js';

const subtle = webcrypto.subtle;
let failed = false;
const ok = (label, cond) => {
  if (cond) console.log(`OK ${label}`);
  else { console.error(`X ${label}`); failed = true; }
};

const SECRET = 'test-account-secret-1234567890abcdef';
const HKDF_INFO = 'v1';

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ── Client-Seite (Web Crypto) nachbilden — key/auth aus dem Konto-Geheimnis ───
async function clientMaterial(accountSecret) {
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey('raw', enc.encode(accountSecret), 'HKDF', false, ['deriveBits']);
  const keyBits = await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('aregoland-nest-byte-key'), info: enc.encode(HKDF_INFO) },
    baseKey, 256,
  );
  const authBits = await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('aregoland-nest-byte-auth'), info: enc.encode(HKDF_INFO) },
    baseKey, 256,
  );
  const key = await subtle.importKey('raw', keyBits, { name: 'AES-GCM' }, true, ['encrypt']);
  return { keyBits: new Uint8Array(keyBits), key, authToken: b64url(new Uint8Array(authBits)) };
}

async function main() {
  const client = await clientMaterial(SECRET);
  const daemon = deriveNestByteMaterial(SECRET);

  // 1. Auth-Token identisch.
  ok('auth token identisch (Client == Daemon)', client.authToken === daemon.authToken);
  ok('tokenMatches akzeptiert gültigen Token', tokenMatches(daemon.authToken, client.authToken));
  ok('tokenMatches lehnt falschen Token ab', !tokenMatches(daemon.authToken, client.authToken + 'x'));

  // 2. AES-GCM-Schlüssel identisch.
  ok('AES-GCM-Schlüssel identisch', Buffer.from(client.keyBits).equals(daemon.key));

  // 3. Client verschlüsselt einen Body, Daemon entschlüsselt + bestätigt den Hash.
  const plaintext = Buffer.from('Foto-Bytes — Nest-Byte-Transport 577h. äöü ✓'.repeat(50), 'utf8');
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const cipher = await subtle.encrypt({ name: 'AES-GCM', iv }, client.key, plaintext);
  const body = Buffer.concat([Buffer.from(iv), Buffer.from(new Uint8Array(cipher))]);

  const decrypted = decryptUploadBody(daemon.key, body);
  ok('Daemon entschlüsselt Client-Body', decrypted != null && decrypted.equals(plaintext));

  const declaredHash = createHash('sha256').update(plaintext).digest('hex');
  const actualHash = decrypted ? createHash('sha256').update(decrypted).digest('hex') : '';
  ok('Fingerabdruck stimmt überein', declaredHash === actualHash);

  // 4. Manipulierter Body → Entschlüsselung scheitert (Auth-Tag).
  const tampered = Buffer.from(body);
  tampered[tampered.length - 1] ^= 0xff;
  ok('manipulierter Body wird abgelehnt', decryptUploadBody(daemon.key, tampered) === null);

  // 5. Falscher Schlüssel → null.
  const wrong = deriveNestByteMaterial('anderes-konto-geheimnis');
  ok('falscher Schlüssel entschlüsselt nicht', decryptUploadBody(wrong.key, body) === null);

  console.log(failed ? '\nFEHLGESCHLAGEN' : '\nAlle Nest-Byte-Krypto-Interop-Tests OK');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => { console.error('Test-Fehler:', err); process.exit(1); });
