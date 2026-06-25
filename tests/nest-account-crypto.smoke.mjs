// Smoke: Konto-Krypto des Nest-Geräts (Aufgabe 577c).
// Prüft, dass (1) die Aregoland-ID-Ableitung der Server-/Client-Formel
// entspricht und (2) der Account-Anker-Round-Trip (App verschlüsselt → Gerät
// entschlüsselt) den eudi_hash wiederherstellt.

import assert from 'node:assert';
import {
  deriveDeviceIdFromJwk,
  decryptAccountAnchor,
  encryptAccountAnchorForTest,
} from '../daemon/nest/account-crypto.js';

const subtle = globalThis.crypto.subtle;

// Server-Spiegel-Formel (server.js deriveDeviceIdFromJwk) zum Gegen-Check.
async function serverDerive(jwk) {
  const key = await subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
  const raw = new Uint8Array(await subtle.exportKey('raw', key));
  const hash = new Uint8Array(await subtle.digest('SHA-256', raw));
  const toHex = (b) => Array.from(b).map((x) => x.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

async function main() {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKeyJwk = await subtle.exportKey('jwk', kp.publicKey);
  const privateKeyJwk = await subtle.exportKey('jwk', kp.privateKey);
  const pub = { kty: publicKeyJwk.kty, crv: publicKeyJwk.crv, x: publicKeyJwk.x, y: publicKeyJwk.y };

  // (1) Aregoland-ID: Format + Server-Gleichheit + Selbst-Zertifizierung.
  const deviceId = await deriveDeviceIdFromJwk(pub);
  assert.match(deviceId, /^AC(-[0-9A-F]{4}){6}$/, 'deviceId-Format AC-XXXX-... (24 Hex)');
  assert.strictEqual(deviceId, await serverDerive(pub), 'deviceId == Server-Formel');
  console.log('  ok  Aregoland-ID:', deviceId);

  // (2) Anker-Round-Trip: App verschlüsselt gegen unsere ID, Gerät entschlüsselt.
  const eudiHash = 'a'.repeat(64);
  const sealed = await encryptAccountAnchorForTest(deviceId, pub, eudiHash);
  assert.ok(sealed.startsWith('enc:pw1:'), 'sealed trägt das PWCv1-Präfix');
  const recovered = await decryptAccountAnchor(privateKeyJwk, deviceId, sealed);
  assert.strictEqual(recovered, eudiHash, 'eudi_hash nach Entschlüsselung gleich');
  console.log('  ok  Anker-Round-Trip: eudi_hash wiederhergestellt');

  // (3) Falsche ID (HKDF-Domäne) → Entschlüsselung scheitert.
  await assert.rejects(
    () => decryptAccountAnchor(privateKeyJwk, 'AC-0000-0000-0000-0000-0000-0000', sealed),
    'fremde Empfänger-ID darf nicht entschlüsseln'
  );
  console.log('  ok  Falsche Empfänger-ID wird abgewiesen');

  console.log('nest-account-crypto: alle Checks ok');
}

main().catch((err) => { console.error('FEHLER:', err); process.exit(1); });
