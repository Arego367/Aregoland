// Aufgabe 577h — Smoke-Test für das Nest-Byte-Krypto-Interop (Schicht 1).
//
// Beweist, dass Client (Web Crypto, `src/app/lib/nest/nest-byte-crypto.ts`) und
// Nest-Speicher-Gerät (Node, `daemon/nest/nest-byte-crypto.js`) aus DEMSELBEN
// Konto-Geheimnis (662 — NICHT dem server-bekannten eudi_hash) dasselbe Material
// ableiten: gleicher Auth-Token, gleicher AES-GCM-Schlüssel, und ein vom Client
// verschlüsselter Upload-Body wird vom Daemon korrekt entschlüsselt + im
// Fingerabdruck bestätigt. Bricht das Interop, bricht der Test.
//
// 2359b: BEIDE Hälften sind echt. Bis dahin baute der Test die Client-Hälfte im
// Testfile nach — ein Bruch in `src/app/lib/nest/nest-byte-crypto.ts` blieb grün
// (gemessen 1352h). Der Client-Schlüssel ist nicht exportierbar; seine Gleichheit
// mit dem Daemon-Schlüssel wird darum in BEIDE Richtungen über Ver- und
// Entschlüsseln bewiesen, nicht über Byte-Vergleich.
//
// Lauf:  npx tsx tests/nest-byte-crypto.smoke.mjs

import { createHash } from 'crypto';
import {
  deriveNestByteMaterial as daemonMaterial,
  tokenMatches,
  decryptUploadBody,
  encryptResponseBody,
} from '../daemon/nest/nest-byte-crypto.js';
import {
  deriveNestByteMaterial as clientMaterial,
  encryptBytes,
  decryptBytes,
  encryptString,
  decryptString,
  sha256Hex,
  base64ToBytes,
  bytesToBase64,
} from '../src/app/lib/nest/nest-byte-crypto.ts';

let failed = false;
const ok = (label, cond) => {
  if (cond) console.log(`OK ${label}`);
  else { console.error(`X ${label}`); failed = true; }
};

const SECRET = 'test-account-secret-1234567890abcdef';
const EUDI = 'eudi-hash-of-this-account';

async function main() {
  const client = await clientMaterial(EUDI, SECRET);
  const daemon = daemonMaterial(SECRET);

  // 1. Auth-Token identisch.
  ok('auth token identisch (Client == Daemon)', client.authToken === daemon.authToken);
  ok('tokenMatches akzeptiert gültigen Token', tokenMatches(daemon.authToken, client.authToken));
  ok('tokenMatches lehnt falschen Token ab', !tokenMatches(daemon.authToken, client.authToken + 'x'));

  // 2. Client verschlüsselt einen Body (echtes encryptBytes), Daemon entschlüsselt
  //    + bestätigt den Hash — der Client-Schlüssel ist der Daemon-Schlüssel.
  const plaintext = Buffer.from('Foto-Bytes — Nest-Byte-Transport 577h. äöü ✓'.repeat(50), 'utf8');
  const sealed = await encryptBytes(client.key, new Uint8Array(plaintext));
  const body = Buffer.concat([Buffer.from(base64ToBytes(sealed.iv)), Buffer.from(base64ToBytes(sealed.ct))]);

  const decrypted = decryptUploadBody(daemon.key, body);
  ok('Daemon entschlüsselt Client-Body', decrypted != null && decrypted.equals(plaintext));

  const declaredHash = await sha256Hex(new Uint8Array(plaintext));
  const actualHash = decrypted ? createHash('sha256').update(decrypted).digest('hex') : '';
  ok('Fingerabdruck stimmt überein (Client sha256Hex == Daemon)', declaredHash === actualHash);

  // 3. Rückweg: Daemon verschlüsselt eine Antwort, der Client liest sie.
  const answer = Buffer.from('Abgleich-Antwort 717 D', 'utf8');
  const resp = encryptResponseBody(daemon.key, answer);
  const back = await decryptBytes(
    client.key,
    bytesToBase64(new Uint8Array(resp.subarray(0, 12))),
    bytesToBase64(new Uint8Array(resp.subarray(12))),
  );
  ok('Client entschlüsselt Daemon-Antwort', back != null && Buffer.from(back).equals(answer));

  // 4. Manipulierter Body → Entschlüsselung scheitert (Auth-Tag), auf beiden Seiten.
  const tampered = Buffer.from(body);
  tampered[tampered.length - 1] ^= 0xff;
  ok('manipulierter Body wird vom Daemon abgelehnt', decryptUploadBody(daemon.key, tampered) === null);
  const ct = base64ToBytes(sealed.ct);
  ct[ct.length - 1] ^= 0xff;
  ok('manipulierter Body wird vom Client abgelehnt (null)',
    (await decryptBytes(client.key, sealed.iv, bytesToBase64(ct))) === null);

  // 5. Falsches Konto-Geheimnis → kein Zugang, auf beiden Seiten.
  const wrongDaemon = daemonMaterial('anderes-konto-geheimnis');
  ok('falscher Schlüssel entschlüsselt nicht (Daemon)', decryptUploadBody(wrongDaemon.key, body) === null);
  const wrongClient = await clientMaterial(EUDI, 'anderes-konto-geheimnis');
  ok('falscher Schlüssel entschlüsselt nicht (Client)',
    (await decryptBytes(wrongClient.key, sealed.iv, sealed.ct)) === null);
  ok('falsches Konto-Geheimnis → anderer Token', !tokenMatches(daemon.authToken, wrongClient.authToken));

  // 6. 662: Schlüssel und Token hängen NUR am Konto-Geheimnis, nie am eudi_hash
  //    (der Server kennt ihn). Anderer eudi_hash, gleiches Geheimnis → gleiches
  //    Material; nur der Treffpunkt wandert.
  const otherEudi = await clientMaterial('ein-anderer-eudi-hash', SECRET);
  ok('Token unabhängig vom eudi_hash', otherEudi.authToken === client.authToken);
  ok('Schlüssel unabhängig vom eudi_hash',
    (await decryptBytes(otherEudi.key, sealed.iv, sealed.ct)) != null);
  ok('channelId hängt am eudi_hash', otherEudi.channelId !== client.channelId);

  // 7. Steuer-Nachricht (Strings) — Roundtrip und fail-closed.
  const msg = await encryptString(client.key, 'hole: abc123');
  ok('Steuer-Nachricht Roundtrip', (await decryptString(client.key, msg.iv, msg.ct)) === 'hole: abc123');
  ok('Steuer-Nachricht mit falschem Schlüssel → null',
    (await decryptString(wrongClient.key, msg.iv, msg.ct)) === null);

  console.log(failed ? '\nFEHLGESCHLAGEN' : '\nAlle Nest-Byte-Krypto-Interop-Tests OK');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => { console.error('Test-Fehler:', err); process.exit(1); });
