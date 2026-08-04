// Aufgabe 524 A6b-pre — Smoke-Test für das client-seitige Seeding der
// NUTZER-Wolke-Schreibwege (cloud-api.ts). Der echte Modul-Code hängt an
// localStorage (cloud-index-sync) + den Eigenbau-StorageAdaptern — in Node nicht
// nachstellbar. Dieser Test bildet (wie die sibling-Smokes) die NEUE reine Logik
// 1:1 nach und prüft die A6b-pre-Kernentscheidungen:
//
//   1) topFolderIdLocal: läuft über den lokalen Ordner-Index zum Top-Ordner hoch
//      (die Provider-Kette wird auf dem Top-Ordner konfiguriert und vererbt sich).
//   2) seedFolderUploadLocally: baut Upload-Kandidaten LOKAL nur aus direkt-fähigen
//      Positionen mit auflösbarem Adapter; ohne client-seitigen Weg -> null
//      (Server-Fallback, onedrive/unkonfiguriert).
//   3) Diskriminator isDirectTransferSupported: direkt -> index-only (kein Server),
//      onedrive -> Server-Weg.
//   4) storage_key-Muster deterministisch wie der Server.
//   5) Misch-Kette: onedrive-Position fällt aus den client-Kandidaten, S3 bleibt.
//
// Lauf:  node tests/cloud-user-index-seed.smoke.mjs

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

// ── 1:1-Nachbau isDirectTransferSupported (cloud-storage-adapter.ts) ──────────
// S3/custom-s3/google-drive immer; webdav/nextcloud nur installierte App;
// aregoland-desktop (Wolke-Ordner auf dem eigenen PC) nur IN der Desktop-Hülle;
// sftp/onedrive -> false (Server-Weg).
const NATIVE_APP = true; // installierte App im Test
const DESKTOP_SHELL = true; // Test läuft als Desktop-Hülle
function isDirectTransferSupported(provider) {
  if (provider === 's3' || provider === 'custom-s3' || provider === 'google-drive') return true;
  if (provider === 'webdav' || provider === 'nextcloud') return NATIVE_APP;
  if (provider === 'aregoland-desktop') return DESKTOP_SHELL;
  return false;
}

// Geräte-Bindung eines „eigener PC"-Slots (cloud-storage-adapter.isDesktopSlotForDevice):
// ohne Feld = Altbestand/eigener PC, sonst muss die ID dieses Geräts stehen.
const MY_DEVICE = 'AL-PC1';
function isDesktopSlotForDevice(config, myDeviceId) {
  const bound = config && typeof config.desktop_device_id === 'string' && config.desktop_device_id
    ? config.desktop_device_id : null;
  return bound === null || bound === myDeviceId;
}

// ── In-Memory-Index (Nachbau cloud-index-sync readRecord/readRecords) ─────────
function makeIndex() {
  return { folder: new Map(), providerAccountRef: new Map(), file: new Map() };
}
const readRecord = (idx, kind, id) => idx[kind].get(id);
const readRecords = (idx, kind) => [...idx[kind].values()];

// Adapter ist auflösbar, wenn die non-secret-Config + das Geheimnis vollständig
// sind (hier vereinfacht: ein Flag `ready` am providerAccountRef-Record).
function buildAdapterResolvable(idx, fid, position, provider) {
  if (!isDirectTransferSupported(provider)) return false;
  const ref = readRecord(idx, 'providerAccountRef', `${fid}:${position}`);
  if (!ref || ref.ready !== true) return false;
  // „Eigener PC": nur der gebundene PC hat den Ordner — sonst kein Adapter.
  if (provider === 'aregoland-desktop' && !isDesktopSlotForDevice(ref.config, MY_DEVICE)) return false;
  return true;
}

// ── 1:1-Nachbau topFolderIdLocal ─────────────────────────────────────────────
function topFolderIdLocal(idx, folderId) {
  const first = readRecord(idx, 'folder', folderId);
  if (!first) return folderId;
  let current = first;
  const seen = new Set();
  while (current.parentFolderId && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = readRecord(idx, 'folder', current.parentFolderId);
    if (!parent) break;
    current = parent;
  }
  return current.id;
}

function buildFolderDirectAdapter(idx, folderId, position, provider) {
  if (!isDirectTransferSupported(provider)) return null;
  const topId = topFolderIdLocal(idx, folderId);
  const ids = topId === folderId ? [folderId] : [folderId, topId];
  for (const fid of ids) {
    if (buildAdapterResolvable(idx, fid, position, provider)) return { fid, position, provider };
  }
  return null;
}

// ── 1:1-Nachbau seedFolderUploadLocally ──────────────────────────────────────
const userCloudStorageKey = (owner, fileId) => `user-cloud/${owner}/${fileId}`;
function seedFolderUploadLocally(idx, owner, folderId, fileId) {
  const topId = topFolderIdLocal(idx, folderId);
  const prefix = `${topId}:`;
  const usable = readRecords(idx, 'providerAccountRef')
    .filter((r) => r.id.startsWith(prefix))
    .map((r) => ({ position: Number(r.id.slice(prefix.length)), provider: r.provider }))
    .filter((r) => Number.isFinite(r.position) && isDirectTransferSupported(r.provider)
      && buildFolderDirectAdapter(idx, topId, r.position, r.provider) !== null)
    .sort((a, b) => a.position - b.position);
  if (!usable.length) return null;
  const storageKey = userCloudStorageKey(owner, fileId);
  const candidates = usable.map((r) => ({ position: r.position, provider: r.provider, storage_key: storageKey, upload_url: '' }));
  return { file_id: fileId, storage_key: storageKey, storage_provider: candidates[0].provider, upload_url: '', candidates };
}

// ── Szenario A: einfacher S3-Ordner -> client-seed ───────────────────────────
const owner = 'al-owner';
const idxA = makeIndex();
idxA.folder.set('top', { id: 'top', parentFolderId: null });
idxA.providerAccountRef.set('top:0', { id: 'top:0', provider: 'custom-s3', ready: true });
const seedA = seedFolderUploadLocally(idxA, owner, 'top', 'cfile-A');
expect('A: storage_key-Muster', seedA && seedA.storage_key, 'user-cloud/al-owner/cfile-A');
expect('A: ein direkter Kandidat (kein upload_url)', seedA && seedA.candidates, [
  { position: 0, provider: 'custom-s3', storage_key: 'user-cloud/al-owner/cfile-A', upload_url: '' },
]);

// ── Szenario B: Upload in Unterordner -> Kette vom Top-Ordner geerbt ──────────
const idxB = makeIndex();
idxB.folder.set('top', { id: 'top', parentFolderId: null });
idxB.folder.set('sub', { id: 'sub', parentFolderId: 'top' });
idxB.folder.set('subsub', { id: 'subsub', parentFolderId: 'sub' });
idxB.providerAccountRef.set('top:0', { id: 'top:0', provider: 'custom-s3', ready: true });
expect('B: topFolderIdLocal(subsub) = top', topFolderIdLocal(idxB, 'subsub'), 'top');
const seedB = seedFolderUploadLocally(idxB, owner, 'subsub', 'cfile-B');
expect('B: Unterordner-Upload seedbar (erbt Top-Kette)', !!seedB, true);
expect('B: Adapter für Unterordner auflösbar', buildFolderDirectAdapter(idxB, 'subsub', 0, 'custom-s3') !== null, true);

// ── Szenario C: onedrive-Ordner -> kein client-Weg -> null (Server) ──────────
const idxC = makeIndex();
idxC.folder.set('top', { id: 'top', parentFolderId: null });
idxC.providerAccountRef.set('top:0', { id: 'top:0', provider: 'onedrive', ready: true });
expect('C: onedrive nicht direkt-fähig', isDirectTransferSupported('onedrive'), false);
expect('C: onedrive-Ordner -> kein Seed (Server-Fallback)', seedFolderUploadLocally(idxC, owner, 'top', 'cfile-C'), null);

// ── Szenario D: Geheimnis fehlt (ready=false) -> null (Server) ───────────────
const idxD = makeIndex();
idxD.folder.set('top', { id: 'top', parentFolderId: null });
idxD.providerAccountRef.set('top:0', { id: 'top:0', provider: 'custom-s3', ready: false });
expect('D: S3 ohne Geheimnis -> kein Seed (Server-Fallback)', seedFolderUploadLocally(idxD, owner, 'top', 'cfile-D'), null);

// ── Szenario E: Misch-Kette S3 + onedrive -> nur S3 als client-Kandidat ──────
const idxE = makeIndex();
idxE.folder.set('top', { id: 'top', parentFolderId: null });
idxE.providerAccountRef.set('top:0', { id: 'top:0', provider: 'custom-s3', ready: true });
idxE.providerAccountRef.set('top:1', { id: 'top:1', provider: 'onedrive', ready: true });
const seedE = seedFolderUploadLocally(idxE, owner, 'top', 'cfile-E');
expect('E: nur die S3-Position bleibt client-Kandidat', seedE && seedE.candidates.map((c) => c.provider), ['custom-s3']);

// ── Szenario F: Diskriminator beim Commit (client-seitig = index-only) ───────
// commitFile/commitFileVersion/purge entscheiden allein über den Anbieter der
// Datei — und zwar über `isClientSideProvider`, NICHT über die Plattform-Frage:
// die Bytes können über eine Brücke bzw. den eigenen PC gelaufen sein, die
// Datei-Zeile entsteht trotzdem client-seitig. onedrive/sftp -> Server.
function isClientSideProvider(provider) {
  return ['s3', 'custom-s3', 'google-drive', 'webdav', 'nextcloud', 'aregoland-desktop'].includes(provider);
}
expect('F: custom-s3 commit index-only', isClientSideProvider('custom-s3'), true);
expect('F: webdav commit index-only', isClientSideProvider('webdav'), true);
expect('F: google-drive commit index-only', isClientSideProvider('google-drive'), true);
expect('F: eigener PC commit index-only (auch ohne Hülle)', isClientSideProvider('aregoland-desktop'), true);
expect('F: onedrive commit -> Server', isClientSideProvider('onedrive'), false);
expect('F: sftp commit -> Server', isClientSideProvider('sftp'), false);

// ── Szenario H: „eigener PC" — nur der gebundene PC ist Kandidat ─────────────
// Der Ketten-Eintrag reist zu allen eigenen Geräten. Schreiben darf nur der PC,
// auf dem der Wolke-Ordner liegt; ein zweiter PC würde sonst in seinen eigenen
// Ordner schreiben und die Dateien über zwei Platten verstreuen.
const idxH = makeIndex();
idxH.folder.set('top', { id: 'top', parentFolderId: null });
idxH.providerAccountRef.set('top:0', {
  id: 'top:0', provider: 'aregoland-desktop', ready: true, config: { desktop_device_id: MY_DEVICE },
});
const seedH = seedFolderUploadLocally(idxH, owner, 'top', 'cfile-H');
expect('H: eigener PC ist Kandidat', seedH && seedH.candidates.map((c) => c.provider), ['aregoland-desktop']);

const idxH2 = makeIndex();
idxH2.folder.set('top', { id: 'top', parentFolderId: null });
idxH2.providerAccountRef.set('top:0', {
  id: 'top:0', provider: 'aregoland-desktop', ready: true, config: { desktop_device_id: 'AL-PC2' },
});
expect('H: fremd gebundener PC -> kein Seed', seedFolderUploadLocally(idxH2, owner, 'top', 'cfile-H2'), null);

// Misch-Kette: der fremde PC fällt raus, S3 dahinter trägt weiter.
const idxH3 = makeIndex();
idxH3.folder.set('top', { id: 'top', parentFolderId: null });
idxH3.providerAccountRef.set('top:0', {
  id: 'top:0', provider: 'aregoland-desktop', ready: true, config: { desktop_device_id: 'AL-PC2' },
});
idxH3.providerAccountRef.set('top:1', { id: 'top:1', provider: 'custom-s3', ready: true });
const seedH3 = seedFolderUploadLocally(idxH3, owner, 'top', 'cfile-H3');
expect('H: fremder PC raus, S3 bleibt', seedH3 && seedH3.candidates.map((c) => c.provider), ['custom-s3']);

// ── Szenario G: Versions-storage_key-Muster ──────────────────────────────────
const userCloudVersionStorageKey = (owner, fileId, versionId) => `user-cloud/${owner}/${fileId}/v-${versionId}`;
expect('G: Versions-storage_key-Muster', userCloudVersionStorageKey(owner, 'cfile-A', 'cfilever-1'),
  'user-cloud/al-owner/cfile-A/v-cfilever-1');

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Seeding-Smoke-Checks bestanden.');
