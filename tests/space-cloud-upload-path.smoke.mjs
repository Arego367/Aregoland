// Aufgabe 418g — Smoke-Test für die Verschlüsselungs-Pfad-Wahl der Haus-Wolke
// (Schritt 3/5). Die Krypto-Primitive selbst sind in
// `space-cloud-folder-key.smoke.mjs` abgedeckt; hier geht es um die
// ENTSCHEIDUNG — und zwar gegen den ECHTEN Code aus
// `src/app/lib/space-cloud-crypto.ts`:
//
//   Upload (`resolveUploadEncryption`) — die REIHENFOLGE ist die Aussage:
//     1) Ordner-Schlüssel im Cache  → SFv1 (folder_key_id gesetzt, mls_epoch null)
//     2) sonst MLS-Gruppe vorhanden → SCv1 (mls_epoch gesetzt, folder_key_id null)
//     3) sonst (kleiner Raum)       → Teil B: Schlüssel erzeugen + an alle
//                                      verteilen, dann SFv1 (kein Klartext mehr)
//
//   Geprüft wird die Reihenfolge an einem Haus, das BEIDES hat (MLS-Gruppe UND
//   einen Ordner-Schlüssel für den Ziel-Ordner) — nur dort ist sie überhaupt
//   messbar. An einem Haus ohne MLS bliebe ein Vertauschen von 1 und 2 folgenlos.
//
//   Warum die Reihenfolge trägt: verschöbe sich 1 hinter 2, liefe ein
//   EINGESCHRÄNKTER Ordner über den raum-weiten MLS-Schlüssel — und wäre damit
//   für jeden im Raum lesbar, obwohl er eingeschränkt ist. Fiele 3 weg, läge
//   die Datei im kleinen Raum wieder im Klartext beim Anbieter.
//
//   Download (`decryptSpaceFileBlob`), Diskriminator an den Markern der
//   Datei-Zeile: folder_key_id → Ordner-Schlüssel; sonst mls_epoch → MLS;
//   sonst Alt-Klartext. Fehlt der Schlüssel zur folder_key_id, wird GEWORFEN —
//   nicht auf den Klartext-Zweig durchgefallen (sonst käme Ciphertext als
//   vermeintlicher Inhalt heraus).
//
// 1257ae: Bis hierher importierte dieser Test NULL Zeilen App-Code. Er KONNTE
// den echten Code nicht fahren: die Entscheidung sass als `useCallback` IN
// `SpaceCloudTab.tsx`, und die Komponente laesst sich nicht importieren (sie
// braucht ein DOM). Ein DOM-Shim waere das falsche Mittel gewesen — geprueft
// wird reine Rechnerei, keine Oberflaeche. Darum ist die Entscheidung mit 1257ae
// nach `space-cloud-crypto.ts` gezogen worden; die Komponente ruft sie nur noch
// auf, der TRANSPORT (direkt / ueber die Bruecke) bleibt dort.
//
// Nachgebaut ist ausschliesslich die Umgebung: localStorage, IndexedDB, DOM.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-cloud-upload-path.smoke.mjs

// ── Umgebung ────────────────────────────────────────────────────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) });

const { installIndexedDbShim } = await import('./indexeddb-shim.mjs');
installIndexedDbShim();

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const GRUENDER = 'devFounder';
const MITGLIED = 'devMember';
const SPACE_KLEIN = 'sKlein';     // kein MLS-State → Pfad 3
const ORDNER = 'ordner1';
const ts = '2026-01-01T00:00:00.000Z';

async function keyPaar() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    publicKeyJwk: await crypto.subtle.exportKey('jwk', kp.publicKey),
    privateKeyJwk: await crypto.subtle.exportKey('jwk', kp.privateKey),
  };
}
const mitglied = await keyPaar();

store.set('aregoland_identity', JSON.stringify({
  deviceId: GRUENDER, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
  keyType: 'jwk', displayName: 'Gruender', createdAt: ts,
}));
store.set('aregoland_learned_identity_keys', JSON.stringify({
  [MITGLIED]: { jwk: mitglied.publicKeyJwk, name: 'Mitglied', ts: 1 },
}));

const {
  resolveUploadEncryption,
  decryptSpaceFileBlob,
} = await import('../src/app/lib/space-cloud-crypto.ts');
const {
  generateFolderKey,
  encryptFileWithFolderKey,
  isFolderKeyBlob,
} = await import('../src/app/lib/space-cloud-folder-key.ts');
const { cacheFolderKey, loadLatestFolderKey } = await import('../src/app/lib/space-cloud-folder-key-cache.ts');

// UMGEBUNG: ein Haus MIT MLS-Gruppe. Ohne es waeren Pfad 2 und die REIHENFOLGE
// gar nicht messbar — ein Vertauschen von 1 und 2 bliebe folgenlos, weil Pfad 2
// mangels MLS-Zustand ohnehin durchfiele. Genau das ist die Falle: der Test saehe
// gruen aus und wuerde die tragende Aussage nicht pruefen.
const SPACE_MLS = 'sMls';
const MLS_EPOCH = 5;
{
  const { getMlsRegistrationId } = await import('../src/app/lib/mls/index.ts');
  const { saveMlsGroupRecord } = await import('../src/app/lib/mls/group-store.ts');
  const { cacheEpochSecret } = await import('../src/app/lib/mls/cloud-exporter-cache.ts');
  const { DEFAULT_MLS_CIPHERSUITE_NAME } = await import('../src/app/lib/mls/ciphersuite.ts');
  const registrationId = await getMlsRegistrationId();
  await saveMlsGroupRecord({
    spaceId: SPACE_MLS, registrationId, encodedState: '', encodedKeyPackage: '',
    epoch: MLS_EPOCH, memberCount: 2,
  });
  await cacheEpochSecret({
    spaceId: SPACE_MLS, epoch: MLS_EPOCH,
    exporterSecret: new Uint8Array(32).fill(3),
    ciphersuiteName: DEFAULT_MLS_CIPHERSUITE_NAME,
  });
}

const KLARTEXT = new TextEncoder().encode('GEHEIMER BEFUND').buffer;
const alsText = async (blob) => new TextDecoder().decode(await blob.arrayBuffer());

// ── Pfad 1: Ordner-Schlüssel im Cache gewinnt ───────────────────────────────
{
  const vorhandener = generateFolderKey();
  await cacheFolderKey({
    spaceId: SPACE_KLEIN, folderId: ORDNER, folderKey: vorhandener,
    setBy: GRUENDER, setAt: ts,
  });

  const enc = await resolveUploadEncryption({
    spaceId: SPACE_KLEIN, folderId: ORDNER, plaintext: KLARTEXT,
    founderDeviceId: GRUENDER, recipientDeviceIds: [MITGLIED], canDistribute: true,
  });
  expect('Pfad 1: nimmt den gecachten Ordner-Schlüssel', enc.folderKeyId, vorhandener.keyId);
  expect('Pfad 1: kein MLS-Stempel', enc.mlsEpoch, null);
  expect('Pfad 1: der Körper ist ein Ordner-Schlüssel-Blob',
    isFolderKeyBlob(new Uint8Array(await enc.body.arrayBuffer())), true);
  expect('Pfad 1: und er ist NICHT Klartext',
    (await alsText(enc.body)).includes('GEHEIMER BEFUND'), false);
}

// ── Pfad 2: MLS-Gruppe vorhanden, kein Ordner-Schlüssel → SCv1 ─────────────
{
  const enc = await resolveUploadEncryption({
    spaceId: SPACE_MLS, folderId: ORDNER, plaintext: KLARTEXT,
    founderDeviceId: GRUENDER, recipientDeviceIds: [MITGLIED], canDistribute: true,
  });
  expect('Pfad 2: nimmt die MLS-Epoche', enc.mlsEpoch, MLS_EPOCH);
  expect('Pfad 2: kein Ordner-Schlüssel', enc.folderKeyId, null);
  expect('Pfad 2: kein Klartext beim Anbieter',
    (await alsText(enc.body)).includes('GEHEIMER BEFUND'), false);
  expect('Pfad 2: der Körper ist KEIN Ordner-Schlüssel-Blob',
    isFolderKeyBlob(new Uint8Array(await enc.body.arrayBuffer())), false);
}

// ── DIE REIHENFOLGE: Ordner-Schlüssel schlägt MLS ──────────────────────────
// Der Kern von 418g. Dasselbe Haus, dieselbe MLS-Gruppe — aber für DIESEN
// Ordner liegt ein Ordner-Schlüssel. Er muss gewinnen: läuft ein
// EINGESCHRÄNKTER Ordner über den raum-weiten MLS-Schlüssel, ist er für jeden
// im Raum lesbar, obwohl er eingeschränkt ist.
{
  const engerSchluessel = generateFolderKey();
  await cacheFolderKey({
    spaceId: SPACE_MLS, folderId: 'engerOrdner', folderKey: engerSchluessel,
    setBy: GRUENDER, setAt: ts,
  });
  const enc = await resolveUploadEncryption({
    spaceId: SPACE_MLS, folderId: 'engerOrdner', plaintext: KLARTEXT,
    founderDeviceId: GRUENDER, recipientDeviceIds: [MITGLIED], canDistribute: true,
  });
  expect('Reihenfolge: der Ordner-Schlüssel schlägt die MLS-Gruppe',
    enc.folderKeyId, engerSchluessel.keyId);
  expect('Reihenfolge: und es wird KEINE MLS-Epoche gestempelt', enc.mlsEpoch, null);
}

// ── Pfad 3: kleiner Raum ohne alles → Schlüssel minten + verteilen ──────────
let gemintet;
{
  const ANDERER = 'ordner2'; // frischer Ordner, kein Schlüssel im Cache
  expect('Vorbedingung: für diesen Ordner liegt noch kein Schlüssel',
    await loadLatestFolderKey(SPACE_KLEIN, ANDERER), null);

  const enc = await resolveUploadEncryption({
    spaceId: SPACE_KLEIN, folderId: ANDERER, plaintext: KLARTEXT,
    founderDeviceId: GRUENDER, recipientDeviceIds: [MITGLIED], canDistribute: true,
  });
  expect('Pfad 3: es entsteht ein Ordner-Schlüssel', typeof enc.folderKeyId, 'string');
  expect('Pfad 3: kein MLS-Stempel', enc.mlsEpoch, null);
  expect('Pfad 3: kein Klartext beim Anbieter',
    (await alsText(enc.body)).includes('GEHEIMER BEFUND'), false);

  // Der frische Schlüssel liegt danach im Cache — sonst könnte der Gründer die
  // eigene Datei beim nächsten Öffnen nicht mehr lesen.
  gemintet = await loadLatestFolderKey(SPACE_KLEIN, ANDERER);
  expect('Pfad 3: der frische Schlüssel liegt im eigenen Cache',
    gemintet?.keyId, enc.folderKeyId);

  // Und beim zweiten Upload greift jetzt Pfad 1 — es wird NICHT neu gemintet.
  const zweiter = await resolveUploadEncryption({
    spaceId: SPACE_KLEIN, folderId: ANDERER, plaintext: KLARTEXT,
    founderDeviceId: GRUENDER, recipientDeviceIds: [MITGLIED], canDistribute: true,
  });
  expect('Pfad 3 ist einmalig: der zweite Upload nimmt denselben Schlüssel',
    zweiter.folderKeyId, enc.folderKeyId);
}

// ── Pfad 3 ohne Signier-Schlüssel: ehrlicher Fehler statt Klartext ──────────
{
  let geworfen = '';
  try {
    await resolveUploadEncryption({
      spaceId: SPACE_KLEIN, folderId: 'ordner3', plaintext: KLARTEXT,
      founderDeviceId: GRUENDER, recipientDeviceIds: [MITGLIED], canDistribute: false,
    });
  } catch (err) { geworfen = String(err.message ?? err); }
  expect('ohne Signier-Schlüssel wird geworfen, nicht Klartext abgelegt',
    geworfen, 'signing_key_required');
  expect('… und es entsteht auch kein Schlüssel',
    await loadLatestFolderKey(SPACE_KLEIN, 'ordner3'), null);
}

// ── Download-Diskriminator ──────────────────────────────────────────────────
{
  const fk = await loadLatestFolderKey(SPACE_KLEIN, ORDNER);
  const verschluesselt = await encryptFileWithFolderKey(fk, KLARTEXT);

  const klar = await decryptSpaceFileBlob({
    spaceId: SPACE_KLEIN, folderId: ORDNER, folderKeyId: fk.keyId,
    mlsEpoch: null, mimeType: 'application/pdf', raw: verschluesselt,
  });
  expect('Download: folder_key_id → Ordner-Schlüssel-Pfad, Klartext zurück',
    await alsText(klar), 'GEHEIMER BEFUND');
  expect('Download: der MIME-Typ der Datei-Zeile bleibt erhalten', klar.type, 'application/pdf');

  // Fehlender Schlüssel: werfen, NICHT auf den Klartext-Zweig durchfallen.
  let geworfen = '';
  try {
    await decryptSpaceFileBlob({
      spaceId: SPACE_KLEIN, folderId: ORDNER, folderKeyId: 'fk-gibtsnicht',
      mlsEpoch: null, mimeType: 'application/pdf', raw: verschluesselt,
    });
  } catch (err) { geworfen = String(err.message ?? err); }
  expect('Download: fehlender Ordner-Schlüssel wirft', geworfen, 'space_cloud_folder_key_missing');

  // Alt-Datei ohne beide Marker: unveraendert durchreichen.
  const alt = new Blob([new TextEncoder().encode('ALTE KLARTEXT-DATEI')]);
  const durch = await decryptSpaceFileBlob({
    spaceId: SPACE_KLEIN, folderId: ORDNER, folderKeyId: null,
    mlsEpoch: null, mimeType: 'text/plain', raw: alt,
  });
  expect('Download: Alt-Datei ohne Marker geht unveraendert durch',
    await alsText(durch), 'ALTE KLARTEXT-DATEI');

  // Der Ordner-Schlüssel gewinnt vor dem MLS-Stempel, wenn BEIDE dastehen.
  const beides = await decryptSpaceFileBlob({
    spaceId: SPACE_KLEIN, folderId: ORDNER, folderKeyId: fk.keyId,
    mlsEpoch: 7, mimeType: 'application/pdf', raw: verschluesselt,
  });
  expect('Download: folder_key_id gewinnt vor mls_epoch',
    await alsText(beides), 'GEHEIMER BEFUND');

  // MLS-Pfad: der Rundlauf über die echte Epoche.
  const mlsEnc = await resolveUploadEncryption({
    spaceId: SPACE_MLS, folderId: ORDNER, plaintext: KLARTEXT,
    founderDeviceId: GRUENDER, recipientDeviceIds: [MITGLIED], canDistribute: true,
  });
  const mlsKlar = await decryptSpaceFileBlob({
    spaceId: SPACE_MLS, folderId: ORDNER, folderKeyId: null,
    mlsEpoch: mlsEnc.mlsEpoch, mimeType: 'application/pdf', raw: mlsEnc.body,
  });
  expect('Download: mls_epoch → MLS-Pfad, Klartext zurück',
    await alsText(mlsKlar), 'GEHEIMER BEFUND');
}

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nAlle Prüfungen bestanden.');
process.exit(failed ? 1 : 0);
