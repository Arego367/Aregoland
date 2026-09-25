// Aufgabe 1224a — Smoke-Test für die Haus-Wolke-E2E-Krypto (S1).
//
// 2359a: fährt das ECHTE `src/app/lib/space-cloud-crypto.ts` — und die MLS-Gruppe
// darunter über das echte `group-manager.ts` (Gerüst 1321,
// `tests/mls-group-manager-harness.mjs`). Bis dahin baute der Test das
// SCv1-Layout und die Exporter-Ableitung auf der rohen ts-mls nach und lud das
// Modul nie (gemessen 1352e); eine Mutation darin blieb grün.
//
// Geprüft:
//   1) Alice (Gründer) und Bob (per Welcome) stehen in derselben Epoch.
//   2) Alice verschlüsselt eine Datei (SCv1), Bob entschlüsselt sie mit dem
//      Exporter-Secret AUS SEINEM EIGENEN Gruppen-Zustand.
//   3) Charlie (andere Gruppe, gleicher Raum) kommt nicht hinein; der Schlüssel
//      ist an Raum UND Epoch gebunden — dasselbe Secret unter anderem Raum oder
//      anderer Epoch öffnet die Datei nicht.
//   4) Fail-closed: kein Secret für die Epoch, fremdes Magic, zu kurzer oder
//      manipulierter Blob → geworfen, nie Bytes zurück.
//   5) Selbstheilung: fehlt das Secret der aktuellen Epoch im Cache, holt das
//      Modul es aus dem Gruppen-Zustand — und zwar das RICHTIGE.
//   6) Namen (`enc:sn1:`) gehen denselben Weg.
//   7) Forward Secrecy: nach Bobs Entfernen (neue Epoch) kann Bob die neue Datei
//      nicht lesen, die alte bleibt lesbar.
//
// UMGEBUNG, nicht das Geprüfte: Der Exporter-Cache ist pro Gerät nach
// (Raum, Epoch) geschlüsselt, ohne Geräte-Anteil. Im Test teilen sich alle Geräte
// EINEN In-Memory-Speicher; welches Gerät gerade „liest", stellt `view(dev)` her:
// die Cache-Zeile der Epoch bekommt das Secret aus dem persistierten Zustand
// GENAU dieses Geräts. Gerät dieses Prozesses (`getMlsRegistrationId`) ist Alice.
//
// Gegenproben am ECHTEN Modul: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-cloud-crypto.smoke.mjs

const H = await import('./mls-group-manager-harness.mjs');
const { gm, makeDevice, bootstrap, addAndJoin, persistedState, makeExpect } = H;
const { getMlsRegistrationId } = await import('../src/app/lib/mls/index.ts');
const { cacheEpochSecret, deleteEpochSecret } = await import('../src/app/lib/mls/cloud-exporter-cache.ts');
const { DEFAULT_MLS_CIPHERSUITE_NAME } = await import('../src/app/lib/mls/ciphersuite.ts');
const {
  encryptSpaceFileForUpload,
  decryptSpaceFileDownload,
  decryptSpaceFileBlob,
  plaintextSizeFromEncrypted,
  encryptSpaceCloudName,
  decryptSpaceCloudName,
  isEncryptedSpaceCloudName,
} = await import('../src/app/lib/space-cloud-crypto.ts');

const res = makeExpect();
const { expect } = res;

const SPACE = 'space-cloud-crypto-smoke';
const OTHER_SPACE = 'space-cloud-crypto-other';
const enc = new TextEncoder();
const MAGIC = [0x53, 0x43, 0x76, 0x31]; // "SCv1"

/** Wirft der Aufruf? Liefert die Fehlermeldung oder 'no-throw'. */
async function thrown(fn) {
  try { await fn(); return 'no-throw'; } catch (e) { return e?.message || String(e); }
}
async function bytesOf(blobOrBuf) {
  const buf = blobOrBuf instanceof Blob ? await blobOrBuf.arrayBuffer() : blobOrBuf;
  return Array.from(new Uint8Array(buf));
}

/** Liest ein Entschlüsselungs-Ergebnis als Byte-Liste — ein Wurf wird zum
 *  Wert, damit ein Mutant rot wird statt abzustürzen. */
async function plain(fn) {
  try { return await bytesOf(await fn()); } catch (e) { return `threw: ${e?.message || e}`; }
}

// Cache-Zeile (space, epoch) ← Exporter-Secret aus dem persistierten Zustand von
// `dev`. Erst löschen: `cacheEpochSecret` überschreibt eine vorhandene Zeile nicht.
async function view(dev, { space = SPACE, epoch } = {}) {
  const state = await persistedState(dev, SPACE);
  const e = epoch ?? Number(state.groupContext.epoch);
  await deleteEpochSecret(space, e);
  await cacheEpochSecret({
    spaceId: space,
    epoch: e,
    exporterSecret: state.keySchedule.exporterSecret,
    ciphersuiteName: DEFAULT_MLS_CIPHERSUITE_NAME,
  });
}
// ── Geräte ───────────────────────────────────────────────────────────────────
const rid = await getMlsRegistrationId();
const alice = await makeDevice('alice-dev', rid);
const bob = await makeDevice('bob-dev', rid + 1);
const charlie = await makeDevice('charlie-dev', rid + 2);

// Charlie: eine EIGENE Gruppe im selben Raum (anderes Secret), vor Alice angelegt.
await bootstrap(charlie, SPACE);
await addAndJoin(charlie, await makeDevice('dora-dev', rid + 3), SPACE);

// ── 1) Bootstrap + Welcome ───────────────────────────────────────────────────
await bootstrap(alice, SPACE);
const { newEpoch: E1 } = await addAndJoin(alice, bob, SPACE);
const aliceState = await persistedState(alice, SPACE);
const bobState = await persistedState(bob, SPACE);
expect('Alice + Bob teilen die MLS-Epoch nach Welcome',
  String(bobState.groupContext.epoch), String(aliceState.groupContext.epoch));
expect('Charlies Gruppe steht in derselben Epoch-Nummer (sonst prüft 3 nichts)',
  Number((await persistedState(charlie, SPACE)).groupContext.epoch), E1);

// ── 2) Alice verschlüsselt, Bob entschlüsselt ────────────────────────────────
const plaintext = enc.encode(
  'Akte 2026-05-18: MLS-E2E ist im Aregoland-Haus-Wolke-Pfad live. ' +
  'Dieser Inhalt soll für Bob lesbar sein, für jeden Nicht-Member nicht.',
);
await view(alice);
const { blob, epoch } = await encryptSpaceFileForUpload(SPACE, plaintext.buffer);
const cipher = await bytesOf(blob);
expect('Upload trägt die aktuelle Epoch', epoch, E1);
expect('Blob beginnt mit SCv1-Magic', cipher.slice(0, 4), MAGIC);
expect('Blob = Klartext + 32 Byte (Magic, IV, GCM-Tag)', cipher.length, plaintext.length + 32);
expect('plaintextSizeFromEncrypted rechnet zurück', plaintextSizeFromEncrypted(cipher.length), plaintext.length);
expect('Klartext steht nicht im Blob',
  Buffer.from(cipher).includes(Buffer.from('Aregoland-Haus-Wolke')), false);

await view(bob);
expect('Bob entschlüsselt zu byte-identischem Klartext',
  await plain(() => decryptSpaceFileDownload(SPACE, blob, epoch)), Array.from(plaintext));
expect('Download-Diskriminator (mls_epoch) führt Bob zum selben Klartext',
  await plain(() => decryptSpaceFileBlob({
    spaceId: SPACE, folderId: 'root', folderKeyId: null, mlsEpoch: epoch,
    mimeType: 'text/plain', raw: blob,
  })), Array.from(plaintext));

// ── 3) Nicht-Member und Bindung an Raum + Epoch ──────────────────────────────
await view(charlie);
expect('Nicht-Member (andere Gruppe, gleiche Epoch) kann die Datei nicht entschlüsseln',
  (await thrown(() => decryptSpaceFileDownload(SPACE, blob, epoch))) !== 'no-throw', true);
await view(bob);

await view(bob, { space: OTHER_SPACE, epoch });
expect('Dasselbe Secret unter anderem Raum öffnet die Datei nicht',
  (await thrown(() => decryptSpaceFileDownload(OTHER_SPACE, blob, epoch))) !== 'no-throw', true);
await view(bob, { epoch: epoch + 40 });
expect('Dasselbe Secret unter anderer Epoch öffnet die Datei nicht',
  (await thrown(() => decryptSpaceFileDownload(SPACE, blob, epoch + 40))) !== 'no-throw', true);

// ── 4) Fail-closed ───────────────────────────────────────────────────────────
expect('Kein Secret für die Epoch → geworfen',
  await thrown(() => decryptSpaceFileDownload(SPACE, blob, epoch + 41)),
  'space_cloud_crypto_no_exporter_for_epoch');
const foreign = cipher.slice(); foreign.splice(0, 4, 0x53, 0x46, 0x76, 0x31); // "SFv1"
expect('Fremdes Magic (SFv1) → geworfen',
  await thrown(() => decryptSpaceFileDownload(SPACE, new Blob([new Uint8Array(foreign)]), epoch)),
  'space_cloud_crypto_bad_magic');
expect('Zu kurzer Blob → geworfen',
  await thrown(() => decryptSpaceFileDownload(SPACE, new Blob([new Uint8Array(cipher.slice(0, 31))]), epoch)),
  'space_cloud_crypto_blob_too_small');
const tampered = cipher.slice(); tampered[tampered.length - 1] ^= 0xff;
expect('Manipulierter Blob → geworfen',
  (await thrown(() => decryptSpaceFileDownload(SPACE, new Blob([new Uint8Array(tampered)]), epoch))) !== 'no-throw', true);

// ── 5) Selbstheilung aus dem Gruppen-Zustand ─────────────────────────────────
await deleteEpochSecret(SPACE, E1);
const healed = await encryptSpaceFileForUpload(SPACE, plaintext.buffer);
await view(bob);
expect('Nach Cache-Verlust verschlüsselt Alice mit dem richtigen Secret (Bob liest)',
  await plain(() => decryptSpaceFileDownload(SPACE, healed.blob, healed.epoch)), Array.from(plaintext));

// ── 6) Namen ─────────────────────────────────────────────────────────────────
await view(alice);
const NAME = 'Befund Mai.pdf';
const storedName = await encryptSpaceCloudName(SPACE, NAME);
expect('Name ist verschlüsselt (enc:sn1:<epoch>:)',
  isEncryptedSpaceCloudName(storedName) && storedName.startsWith(`enc:sn1:${E1}:`), true);
expect('Klartext-Name steht nicht im gespeicherten Namen', storedName.includes('Befund'), false);
await view(bob);
expect('Bob entschlüsselt den Namen',
  await decryptSpaceCloudName(SPACE, storedName).catch((e) => `threw: ${e?.message}`), NAME);
await view(charlie);
expect('Nicht-Member entschlüsselt den Namen nicht',
  (await thrown(() => decryptSpaceCloudName(SPACE, storedName))) !== 'no-throw', true);
await view(alice);

// ── 7) Forward Secrecy: Bob wird entfernt ────────────────────────────────────
const removed = await gm.commitRemoveMembers({ spaceId: SPACE, registrationId: alice.registrationId, removeDeviceIds: [bob.identity] });
const E2 = removed?.newEpoch;
expect('Entfernen führt in eine neue Epoch', E2, E1 + 1);
const after = await encryptSpaceFileForUpload(SPACE, plaintext.buffer);
expect('Neuer Upload trägt die neue Epoch', after.epoch, E2);
expect('Alice liest die neue Datei', await plain(() => decryptSpaceFileDownload(SPACE, after.blob, E2)), Array.from(plaintext));

// Bobs Gerät: hat Epoch E2 nie miterlebt; sein letztes Secret stammt aus E1.
await deleteEpochSecret(SPACE, E2);
expect('Entfernter Bob: kein Secret für die neue Epoch → geworfen',
  await thrown(() => decryptSpaceFileDownload(SPACE, after.blob, E2)),
  'space_cloud_crypto_no_exporter_for_epoch');
await view(bob, { epoch: E2 });
expect('Entfernter Bob: sein altes Secret öffnet die neue Datei nicht',
  (await thrown(() => decryptSpaceFileDownload(SPACE, after.blob, E2))) !== 'no-throw', true);
await view(bob);
expect('Alte Datei bleibt für Bob lesbar',
  await plain(() => decryptSpaceFileDownload(SPACE, blob, E1)), Array.from(plaintext));

if (res.failed) {
  console.log('\n— space-cloud-crypto-Smoke fehlgeschlagen —');
  process.exit(1);
}
console.log('\n— space-cloud-crypto-Smoke OK —');
process.exit(0);
