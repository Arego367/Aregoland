// Smoke: Konto-Krypto des Nest-Geräts (Aufgabe 577c).
// Prüft, dass (1) die Aregoland-ID-Ableitung der Server-/Client-Formel
// entspricht und (2) der Account-Anker-Round-Trip (App verschlüsselt → Gerät
// entschlüsselt) den eudi_hash wiederherstellt.

import assert from 'node:assert';
import { deriveNestByteMaterial, materialToWire } from '../daemon/nest/nest-byte-crypto.js';
import {
  deriveDeviceIdFromJwk,
  decryptAccountAnchor,
  encryptAccountAnchorForTest,
  decryptNestPairAnchor,
  encryptNestPairAnchorForTest,
  generateNestShortCode,
  buildNestRendezvousPayload,
  sealInfoWithCode,
  NEST_RENDEZVOUS_VERSION,
} from '../daemon/nest/account-crypto.js';

const subtle = globalThis.crypto.subtle;

// App-Spiegel von short-code-crypto.decryptStringWithCode — prüft, dass die
// Node-Seite (sealInfoWithCode) einen Blob erzeugt, den die App (gleiche Formel)
// öffnen kann: PBKDF2-SHA-256 200k, salt 'aregoland/short-code/sc1', AES-GCM-256,
// `enc:sc1:` + base64(IV(12)||ct).
async function appDecryptWithCode(code, stored) {
  const buf = Buffer.from(stored.slice('enc:sc1:'.length), 'base64');
  const iv = buf.subarray(0, 12);
  const ct = buf.subarray(12);
  const baseKey = await subtle.importKey('raw', new TextEncoder().encode(code.toUpperCase().replace(/\s/g, '')), { name: 'PBKDF2' }, false, ['deriveKey']);
  const key = await subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode('aregoland/short-code/sc1'), iterations: 200_000 },
    baseKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
  );
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return new TextDecoder().decode(pt);
}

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

  // (4) Kurzcode-Rendezvous (598h): Code-S-Format, Payload-Decode, Info-Seal-
  // Round-Trip (Node sealt ↔ App entschlüsselt mit gleichem Code).
  const codeS = generateNestShortCode();
  assert.match(codeS, /^[A-Z2-9]{6}$/, 'Code S = 6 Zeichen aus dem Alphabet');
  console.log('  ok  Code S Format:', codeS);

  const info = { name: 'Nest (test)', kind: 'nest-storage', host: 'test', os: 'Linux 6', ts: new Date().toISOString() };
  const payloadB64 = buildNestRendezvousPayload(deviceId, pub);
  const decoded = JSON.parse(Buffer.from(payloadB64, 'base64').toString('utf8'));
  assert.strictEqual(decoded.v, NEST_RENDEZVOUS_VERSION, 'Payload trägt die Rendezvous-Version');
  assert.strictEqual(decoded.deviceId, deviceId, 'Payload trägt die deviceId');
  assert.strictEqual(await serverDerive(decoded.publicKeyJwk), deviceId, 'Payload-Public-Key zertifiziert die deviceId selbst');
  console.log('  ok  Rendezvous-Payload: v + deviceId + selbst-zertifizierender Public-Key');

  const sealed3 = await sealInfoWithCode(codeS, JSON.stringify(info));
  assert.ok(sealed3.startsWith('enc:sc1:'), 'Info-Blob trägt das Kurzcode-Präfix');
  const openedInfo = JSON.parse(await appDecryptWithCode(codeS, sealed3));
  assert.strictEqual(openedInfo.host, 'test', 'App entschlüsselt den Info-Block mit Code S');
  assert.strictEqual(openedInfo.os, 'Linux 6', 'Info-Block vollständig wiederhergestellt');
  console.log('  ok  Info-Seal-Round-Trip: Node sealt ↔ App öffnet mit Code S');

  // Falscher Code → Info-Block nicht entschlüsselbar.
  await assert.rejects(() => appDecryptWithCode('AAAAAA', sealed3), 'falscher Code S öffnet den Info-Block nicht');
  console.log('  ok  Falscher Code S wird abgewiesen');

  const codeA = 'K7P2QX';
  const accountSecret = 'test-konto-geheimnis-662';
  const sealed2 = await encryptNestPairAnchorForTest(deviceId, pub, eudiHash, codeA, 'Telefon', accountSecret);
  const rec2 = await decryptNestPairAnchor(privateKeyJwk, deviceId, sealed2);
  assert.strictEqual(rec2.eudiHash, eudiHash, 'eudi_hash (v2) wiederhergestellt');
  assert.strictEqual(rec2.codeA, codeA, 'code_a wiederhergestellt');
  assert.strictEqual(rec2.scannerName, 'Telefon', 'scannerName wiederhergestellt');
  // 4307g: an anchor from an app before 4307g still carries the account secret —
  // the Nest takes only the two derived values out of it and never the secret.
  const want = deriveNestByteMaterial(accountSecret);
  assert.ok(rec2.material && rec2.material.key.equals(want.key) && rec2.material.authToken === want.authToken, 'altes Anker-Geheimnis → nur Schlüssel + Token');
  assert.ok(!('accountSecret' in rec2) && !JSON.stringify({ ...rec2, material: materialToWire(rec2.material) }).includes(accountSecret), 'das Konto-Geheimnis verlässt den Anker-Leser nicht');
  console.log('  ok  Nest-Anker-Round-Trip (v2, alte App): eudi_hash + code_a + nur das abgeleitete Material');

  // 4307g: the anchor of a current app carries nest_key + nest_auth, no secret.
  const sealedMat = await encryptNestPairAnchorForTest(deviceId, pub, eudiHash, codeA, 'Telefon', null, want);
  const recMat = await decryptNestPairAnchor(privateKeyJwk, deviceId, sealedMat);
  assert.ok(recMat.material && recMat.material.key.equals(want.key) && recMat.material.authToken === want.authToken, 'nest_key + nest_auth gelesen');
  console.log('  ok  Nest-Anker mit nest_key + nest_auth (4307g)');

  // 5670b: the scanning device's voucher for the storage link rides along as it came.
  const voucher = { device_id: 'AC-TEST', public_key_jwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }, signature: 'c2ln', timestamp: new Date().toISOString() };
  const sealedV = await encryptNestPairAnchorForTest(deviceId, pub, eudiHash, codeA, 'Telefon', null, want, { storage_proof: voucher });
  assert.deepStrictEqual((await decryptNestPairAnchor(privateKeyJwk, deviceId, sealedV)).storageProof, voucher, 'storage_proof weitergereicht');
  assert.strictEqual(recMat.storageProof, null, 'ohne storage_proof → null');
  const sealedJunk = await encryptNestPairAnchorForTest(deviceId, pub, eudiHash, codeA, 'Telefon', null, want, { storage_proof: { device_id: 7 } });
  assert.strictEqual((await decryptNestPairAnchor(privateKeyJwk, deviceId, sealedJunk)).storageProof, null, 'kaputter storage_proof → null');
  console.log('  ok  Gutschein für den Speicher-Link reist im Anker mit (5670b)');

  // Anker OHNE Material (ältere App vor 662) bleibt gültig — material ist null.
  const sealedOld = await encryptNestPairAnchorForTest(deviceId, pub, eudiHash, codeA, 'Telefon');
  const recOld = await decryptNestPairAnchor(privateKeyJwk, deviceId, sealedOld);
  assert.strictEqual(recOld.material, null, 'Anker ohne Material → null (kein Fehler)');
  console.log('  ok  Alt-Anker ohne Material bleibt koppelbar (material=null)');

  // (5) v1-Anker (ohne code_a) darf NICHT als Nest-Anker durchgehen.
  await assert.rejects(
    () => decryptNestPairAnchor(privateKeyJwk, deviceId, sealed),
    'v1-Anker ohne code_a wird abgewiesen'
  );
  console.log('  ok  v1-Anker (ohne code_a) wird als Nest-Anker abgewiesen');

  console.log('nest-account-crypto: alle Checks ok');
}

main().catch((err) => { console.error('FEHLER:', err); process.exit(1); });
