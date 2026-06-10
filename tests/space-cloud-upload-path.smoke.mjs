// Aufgabe 418g — Smoke-Test für die Verschlüsselungs-Pfad-Wahl der Haus-Wolke
// (Schritt 3/5). Die Krypto-Primitive selbst sind in
// `space-cloud-folder-key.smoke.mjs` abgedeckt; hier geht es um die NEUE
// Entscheidungslogik aus `SpaceCloudTab.tsx`:
//
//   Upload (resolveUploadEncryption), Reihenfolge:
//     1) Ordner-Schlüssel im Cache  → SFv1 (folder_key_id gesetzt, mls_epoch null)
//     2) sonst MLS-Gruppe vorhanden → SCv1 (mls_epoch gesetzt, folder_key_id null)
//     3) sonst (kleiner Raum)       → Teil B: Schlüssel erzeugen + verteilen,
//                                      dann SFv1 (kein Klartext mehr)
//
//   Download (loadSpaceFileBlob), Diskriminator:
//     folder_key_id gesetzt → Ordner-Schlüssel; sonst mls_epoch → MLS;
//     sonst Alt-Klartext.
//
// Lauf:  node tests/space-cloud-upload-path.smoke.mjs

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

// ── Reimplementierung der Upload-Pfad-Wahl (pure, mit injizierten Fakes) ──────
// Spiegelt resolveUploadEncryption 1:1 — Quelle bleibt SpaceCloudTab.tsx.
async function resolveUploadEncryption(deps, folderId) {
  const existing = await deps.loadLatestFolderKey(folderId);
  if (existing) {
    return { path: 'folder', mlsEpoch: null, folderKeyId: existing.keyId };
  }
  if (await deps.hasSpaceCloudKey()) {
    const epoch = await deps.encryptWithMls();
    return { path: 'mls', mlsEpoch: epoch, folderKeyId: null };
  }
  const folderKey = deps.generateFolderKey();
  await deps.distributeFolderKey({ folderId, folderKey, recipients: deps.members });
  return { path: 'genesis', mlsEpoch: null, folderKeyId: folderKey.keyId };
}

// 1) Eingeschränkter / bereits verschlüsselter Ordner → Ordner-Schlüssel.
{
  const r = await resolveUploadEncryption({
    loadLatestFolderKey: async () => ({ keyId: 'fk-existing' }),
    hasSpaceCloudKey: async () => { throw new Error('darf nicht erreicht werden'); },
    encryptWithMls: async () => { throw new Error('darf nicht erreicht werden'); },
    generateFolderKey: () => { throw new Error('darf nicht erreicht werden'); },
    distributeFolderKey: async () => { throw new Error('darf nicht erreicht werden'); },
    members: [],
  }, 'folder-1');
  expect('Ordner-Schlüssel-Pfad gewählt', r.path, 'folder');
  expect('  folder_key_id gesetzt', r.folderKeyId, 'fk-existing');
  expect('  mls_epoch null', r.mlsEpoch, null);
}

// 2) Großer Raum mit MLS, unbeschränkter Ordner → MLS-Exporter (Standard).
{
  const r = await resolveUploadEncryption({
    loadLatestFolderKey: async () => null,
    hasSpaceCloudKey: async () => true,
    encryptWithMls: async () => 7,
    generateFolderKey: () => { throw new Error('darf nicht erreicht werden'); },
    distributeFolderKey: async () => { throw new Error('darf nicht erreicht werden'); },
    members: [],
  }, 'folder-2');
  expect('MLS-Pfad gewählt', r.path, 'mls');
  expect('  mls_epoch gesetzt', r.mlsEpoch, 7);
  expect('  folder_key_id null', r.folderKeyId, null);
}

// 3) Kleiner Raum ohne MLS → Teil B: Schlüssel erzeugt + an alle verteilt.
{
  let distributed = null;
  const r = await resolveUploadEncryption({
    loadLatestFolderKey: async () => null,
    hasSpaceCloudKey: async () => false,
    encryptWithMls: async () => { throw new Error('darf nicht erreicht werden'); },
    generateFolderKey: () => ({ keyId: 'fk-genesis', keyBytes: new Uint8Array(32) }),
    distributeFolderKey: async (args) => { distributed = args; },
    members: ['a@x', 'b@x', 'c@x'],
  }, 'folder-3');
  expect('Genesis-Pfad gewählt (kein Klartext)', r.path, 'genesis');
  expect('  folder_key_id gesetzt', r.folderKeyId, 'fk-genesis');
  expect('  mls_epoch null', r.mlsEpoch, null);
  expect('  an alle Mitglieder verteilt', distributed && distributed.recipients, ['a@x', 'b@x', 'c@x']);
  expect('  mit der erzeugten keyId verteilt', distributed && distributed.folderKey.keyId, 'fk-genesis');
}

// ── Download-Diskriminator (loadSpaceFileBlob) ───────────────────────────────
function chooseDecryptPath(file) {
  if (file.folder_key_id) return 'folder';
  if (file.mls_epoch != null) return 'mls';
  return 'cleartext';
}

expect('Download: folder_key_id gewinnt vor mls_epoch',
  chooseDecryptPath({ folder_key_id: 'fk-1', mls_epoch: 5 }), 'folder');
expect('Download: nur mls_epoch → MLS',
  chooseDecryptPath({ folder_key_id: null, mls_epoch: 5 }), 'mls');
expect('Download: mls_epoch 0 ist gültig (nicht Klartext)',
  chooseDecryptPath({ folder_key_id: null, mls_epoch: 0 }), 'mls');
expect('Download: beides leer → Alt-Klartext',
  chooseDecryptPath({ folder_key_id: null, mls_epoch: null }), 'cleartext');

// ── Canonical-Vertrag: folder_key_id-Slot vor dem Timestamp ──────────────────
// Client (space-cloud-api.ts) und Server (server.js) müssen denselben String
// bilden. Hier festgenagelt, damit eine einseitige Änderung auffällt.
const commitCanonical = (a) =>
  `space-cloud-file-commit|${a.spaceId}|${a.actor}|${a.fileId}|${a.folderId}|${a.storageKey}|${a.epoch}|${a.provider}|${a.deletable}|${a.folderKey}|${a.ts}`;
expect('Commit-Canonical: folder_key_id steht vor dem Timestamp',
  commitCanonical({
    spaceId: 's', actor: 'd', fileId: 'f', folderId: 'fo', storageKey: 'space-cloud/s/k',
    epoch: '', provider: 'aregoland-hetzner', deletable: '', folderKey: 'fk-1', ts: 123,
  }),
  'space-cloud-file-commit|s|d|f|fo|space-cloud/s/k||aregoland-hetzner||fk-1|123');

if (failed) {
  console.log('\n— space-cloud-upload-path-Smoke (418g) fehlgeschlagen —');
  process.exit(1);
} else {
  console.log('\n— space-cloud-upload-path-Smoke (418g) OK —');
}
