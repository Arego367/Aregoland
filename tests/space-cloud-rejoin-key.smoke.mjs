// Aufgabe 418n — Smoke-Test für die Ordner-Schlüssel-Nachverteilung bei Beitritt
// (Klein-Raum-Pendant zum MLS-Welcome).
//
// `redistributeFolderKeysToMember` ist Orchestrierung über IndexedDB-Cache +
// localStorage-Freigabe-Merker + 1:1-libsignal-Sync — in Node nicht nachstellbar.
// Dieser Test reimplementiert die NEUE reine Auswahl-Logik (wie der 418f-Smoke)
// und prüft die drei Eigenschaften, die unabhängig von den Schichten gelten:
//
//   1) Jüngste-Generation-pro-Ordner-Auswahl (loadLatestFolderKeysForSpace):
//      mehrere keyId-Generationen pro Ordner → der Neue bekommt nur die jüngste.
//   2) Eingeschränkte Ordner (Freigabe-Merker mode==='restricted', 418h) werden
//      übersprungen; der Namens-Schlüssel (SPACE_NAME_FOLDER_ID) NIE.
//   3) Kein Schlüssel-Wechsel: der Neue erhält denselben keyBytes/keyId wie die
//      Bestandsmitglieder (er soll die ALTEN Dateien lesen) — anders als beim
//      Entziehen (das rotiert).
//
// Lauf:  node tests/space-cloud-rejoin-key.smoke.mjs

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

const SPACE_NAME_FOLDER_ID = '__space-names__';

function fk(keyId, byte) {
  return { keyId, keyBytes: new Uint8Array(32).fill(byte) };
}

// ── loadLatestFolderKeysForSpace: jüngste Generation pro Ordner ──────────────
// Cache-Zeilen (spaceId, folderId, keyId, setAt). Die echte Funktion gruppiert
// pro folderId und wählt das höchste setAt.
function latestFolderKeysForSpace(rows, spaceId) {
  const latestByFolder = new Map();
  for (const r of rows) {
    if (r.spaceId !== spaceId) continue;
    const cur = latestByFolder.get(r.folderId);
    if (!cur || cur.setAt < r.setAt) latestByFolder.set(r.folderId, r);
  }
  const out = new Map();
  for (const [folderId, rec] of latestByFolder) out.set(folderId, { keyId: rec.keyId, keyBytes: rec.keyBytes });
  return out;
}

// ── redistributeFolderKeysToMember: Auswahl-Schleife ────────────────────────
// policy: (folderId) → { mode } | null  (loadFolderSharePolicy)
function planRedistribution(keysByFolder, policyOf, newMemberId, founderId) {
  const delivered = []; // { folderId, keyId, keyBytes }
  const skippedRestricted = [];
  if (!newMemberId || newMemberId === founderId) return { delivered, skippedRestricted };
  for (const [folderId, key] of keysByFolder) {
    if (folderId !== SPACE_NAME_FOLDER_ID && policyOf(folderId)?.mode === 'restricted') {
      skippedRestricted.push(folderId);
      continue;
    }
    delivered.push({ folderId, keyId: key.keyId, keyBytes: key.keyBytes });
  }
  return { delivered, skippedRestricted };
}

const spaceId = 'space-1';
const founderId = 'founder@aregoland';
const newMember = 'newbie@aregoland';

// Cache des Annehmenden: Root-Ordner mit zwei Generationen, ein eingeschränkter
// Ordner, der Namens-Schlüssel.
const rows = [
  { spaceId, folderId: 'root', keyId: 'fk-root-1', keyBytes: fk('fk-root-1', 1).keyBytes, setAt: '2026-06-01T10:00:00.000Z' },
  { spaceId, folderId: 'root', keyId: 'fk-root-2', keyBytes: fk('fk-root-2', 2).keyBytes, setAt: '2026-06-05T10:00:00.000Z' },
  { spaceId, folderId: 'geheim', keyId: 'fk-geheim-1', keyBytes: fk('fk-geheim-1', 9).keyBytes, setAt: '2026-06-02T10:00:00.000Z' },
  { spaceId, folderId: SPACE_NAME_FOLDER_ID, keyId: 'fk-names-1', keyBytes: fk('fk-names-1', 7).keyBytes, setAt: '2026-06-03T10:00:00.000Z' },
  { spaceId: 'other-space', folderId: 'root', keyId: 'fk-foreign', keyBytes: fk('fk-foreign', 5).keyBytes, setAt: '2026-06-09T10:00:00.000Z' },
];

const keysByFolder = latestFolderKeysForSpace(rows, spaceId);

// 1) Jüngste Generation + Raum-Isolation.
expect('Root: jüngste Generation (fk-root-2)', keysByFolder.get('root')?.keyId, 'fk-root-2');
expect('Fremder Raum nicht enthalten', keysByFolder.has('root') && [...keysByFolder.values()].some(k => k.keyId === 'fk-foreign'), false);
expect('Drei Ordner des Raums', [...keysByFolder.keys()].sort(), ['__space-names__', 'geheim', 'root']);

// 2) Eingeschränkter Ordner wird übersprungen, Namens-Schlüssel nie.
const policyOf = (folderId) => (folderId === 'geheim' ? { mode: 'restricted' } : null);
const plan = planRedistribution(keysByFolder, policyOf, newMember, founderId);
expect('Eingeschränkter Ordner „geheim" übersprungen', plan.skippedRestricted, ['geheim']);
const deliveredFolders = plan.delivered.map(d => d.folderId).sort();
expect('Verteilt: Root + Namens-Schlüssel (nicht geheim)', deliveredFolders, ['__space-names__', 'root']);

// 3) Kein Schlüssel-Wechsel: der Neue bekommt exakt den Bestands-Schlüssel.
const rootForNew = plan.delivered.find(d => d.folderId === 'root');
expect('Neuer bekommt die JÜNGSTE keyId (kein neuer Schlüssel)', rootForNew.keyId, 'fk-root-2');
expect('Neuer bekommt identisches Schlüsselmaterial', Array.from(rootForNew.keyBytes), Array.from(fk('x', 2).keyBytes));

// 4) Selbst-/Leer-Empfänger: No-op.
expect('Gründer an sich selbst → nichts verteilt', planRedistribution(keysByFolder, policyOf, founderId, founderId).delivered.length, 0);
expect('Leerer Empfänger → nichts verteilt', planRedistribution(keysByFolder, policyOf, '', founderId).delivered.length, 0);

if (failed) {
  console.log('\n— space-cloud-rejoin-key-Smoke (418n) fehlgeschlagen —');
  process.exit(1);
} else {
  console.log('\n— space-cloud-rejoin-key-Smoke (418n) OK —');
}
