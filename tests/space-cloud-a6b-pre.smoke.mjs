// Aufgabe 524ck — Smoke-Test für das client-seitige Seeding der Haus-Wolke-
// Schreibwege (A6b-pre). Der echte Modul-Code (`space-cloud-api.ts`) hängt an
// localStorage, crypto, libsignal-Haus-Sync und dem Geheimnis-Store — in Node
// nicht nachstellbar. Dieser Test bildet (wie die A5-/Secret-Sync-Smokes) die
// NEUE reine Entscheidungs-Logik 1:1 nach und prüft die Invarianten:
//
//   1) Seeding: nur ein BRÜCKEN-Gerät (hält Geheimnis-Slots) seedet; ein normales
//      Mitglied bekommt null → mintet die IDs lokal + relayt über die Brücke (856,
//      KEIN Server-Weg mehr). Nur direkt-fähige Slots, nach Position.
//   2) storage_key folgt dem Server-Muster (space-cloud/<spaceId>/<fileId>[/v-…]).
//   3) Seeded-Kandidat (leere upload_url) überspringt den Server-PUT (kein fetch('')).
//   4) commit-Diskriminator: direkt-fähig → index-only, onedrive → Server.
//   5) purge/deleteVersion: direkt-fähig ohne Adapter (Mitglied) → ehrlicher
//      Fehler, der Index-Record BLEIBT (kein verwaister Byte-Müll).
//
// Lauf:  node tests/space-cloud-a6b-pre.smoke.mjs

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
const expectThrow = (label, fn) => {
  try { fn(); console.error(`X ${label}\n  erwartet: throw, bekommen: kein Fehler`); failed = true; }
  catch { console.log(`OK ${label}`); }
};

// ── 1:1-Nachbau von isDirectTransferSupported (native HTTP hier = true) ───────
const isNativeHttpAvailable = () => true;
const isDirectTransferSupported = (provider) => {
  switch (provider) {
    case 's3': case 'custom-s3': case 'google-drive': return true;
    case 'webdav': case 'nextcloud': return isNativeHttpAvailable();
    default: return false; // onedrive/unbekannt → Server-Proxy bis A6b
  }
};

// ── storage-key-Helfer (1:1 wie space-cloud-api.ts) ──────────────────────────
const spaceCloudStorageKey = (spaceId, fileId) => `space-cloud/${spaceId}/${fileId}`;
const spaceCloudVersionStorageKey = (spaceId, fileId, versionId) =>
  `space-cloud/${spaceId}/${fileId}/v-${versionId}`;

expect('storage_key Datei-Muster',
  spaceCloudStorageKey('s1', 'scfile-abc'), 'space-cloud/s1/scfile-abc');
expect('storage_key Versions-Muster',
  spaceCloudVersionStorageKey('s1', 'scfile-abc', 'cfilever-xyz'),
  'space-cloud/s1/scfile-abc/v-cfilever-xyz');

// ── Nachbau seedSpaceFolderUploadLocally ─────────────────────────────────────
// secretSlots: alle lokalen Geheimnis-Slots dieses Geräts (leer = keine Brücke).
// hasAdapter(pos,provider): Adapter auflösbar (Geheimnis vollständig)?
function seedSpaceFolderUpload(spaceId, folderId, secretSlots, hasAdapter, mintId) {
  const prefix = `${spaceId}:${folderId}:`;
  const usable = secretSlots
    .filter((r) => r.id.startsWith(prefix))
    .map((r) => ({ position: r.position, provider: r.provider }))
    .filter((r) => isDirectTransferSupported(r.provider) && hasAdapter(r.position, r.provider))
    .sort((a, b) => a.position - b.position);
  if (!usable.length) return null;
  const fileId = mintId();
  const storageKey = spaceCloudStorageKey(spaceId, fileId);
  const candidates = usable.map((r) => ({
    position: r.position, provider: r.provider, storage_key: storageKey, upload_url: '',
  }));
  return { file_id: fileId, storage_key: storageKey, storage_provider: candidates[0].provider, upload_url: '', candidates };
}

const allAdapters = () => true;
const noAdapters = () => false;

// Mitglied: keine Geheimnis-Slots → null (der Aufrufer mintet dann lokal + relayt
// über die Brücke; kein Server-Weg mehr, 856).
expect('Mitglied (keine Slots) seedet nicht',
  seedSpaceFolderUpload('s1', 'f1', [], allAdapters, () => 'scfile-x'), null);

// Brücke: zwei direkt-fähige Slots → Kandidaten nach Position, alle upload_url leer.
const bridgeSlots = [
  { id: 's1:f1:1', position: 1, provider: 'webdav' },
  { id: 's1:f1:0', position: 0, provider: 's3' },
  { id: 's1:f2:0', position: 0, provider: 's3' }, // anderer Ordner → ignoriert
  { id: 's1:f1:2', position: 2, provider: 'onedrive' }, // nicht direkt → raus
];
const seeded = seedSpaceFolderUpload('s1', 'f1', bridgeSlots, allAdapters, () => 'scfile-fix');
expect('Brücke seedet file_id', seeded?.file_id, 'scfile-fix');
expect('Brücke seedet storage_key', seeded?.storage_key, 'space-cloud/s1/scfile-fix');
expect('Kandidaten nach Position sortiert, onedrive/anderer-Ordner raus',
  seeded?.candidates.map((c) => `${c.position}:${c.provider}`), ['0:s3', '1:webdav']);
expect('alle Kandidaten ohne Server-URL (leer)',
  seeded?.candidates.every((c) => c.upload_url === ''), true);

// Brücke, aber Geheimnis noch nicht synct (kein Adapter) → null.
expect('Brücke ohne auflösbaren Adapter seedet nicht',
  seedSpaceFolderUpload('s1', 'f1', bridgeSlots, noAdapters, () => 'scfile-x'), null);

// ── Seeded-Kandidat-Guard (uploadBlobToSpaceChain) ───────────────────────────
// Direkt-Upload scheitert → kein Server-PUT auf leere URL, nächster Kandidat.
function pickServerPut(candidate) {
  if (!candidate.upload_url) return 'skip'; // Guard: kein fetch('')
  return 'put';
}
expect('seeded-Kandidat überspringt Server-PUT', pickServerPut({ provider: 's3', upload_url: '' }), 'skip');
expect('Server-Kandidat nutzt PUT', pickServerPut({ provider: 'onedrive', upload_url: 'https://x/y' }), 'put');

// ── commit-Diskriminator ─────────────────────────────────────────────────────
const commitTarget = (provider) => (isDirectTransferSupported(provider) ? 'index-only' : 'server');
expect('commit s3 → index-only', commitTarget('s3'), 'index-only');
expect('commit webdav → index-only', commitTarget('webdav'), 'index-only');
expect('commit onedrive → server', commitTarget('onedrive'), 'server');

// ── purge/deleteVersion Geheimnis-Guard ──────────────────────────────────────
// Direkt-fähig + kein Adapter (Mitglied) → werfen, Record BLEIBT.
function purgeDirect(provider, adapter, removeRecord) {
  if (!isDirectTransferSupported(provider)) return 'server';
  if (!adapter) throw new Error('purge_secret_missing'); // Record NICHT entfernen
  removeRecord();
  return 'removed';
}
let removed = false;
expectThrow('Mitglied-purge (kein Adapter) wirft', () => purgeDirect('s3', null, () => { removed = true; }));
expect('Mitglied-purge entfernt den Record NICHT', removed, false);
expect('Brücken-purge (Adapter da) entfernt', purgeDirect('s3', {}, () => { removed = true; }), 'removed');
expect('purge onedrive → Server-Weg', purgeDirect('onedrive', null, () => {}), 'server');

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALLE OK');
process.exit(failed ? 1 : 0);
