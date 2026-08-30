// Aufgabe 524 A6b-pre — Smoke-Test für das client-seitige Seeding der
// NUTZER-Wolke-Schreibwege.
//
// Geprüft wird der ECHTE Code aus `src/app/lib/cloud-api.ts` und
// `src/app/lib/cloud-storage-adapter.ts`:
//
//   1) `topFolderIdLocal`: läuft über den lokalen Ordner-Index zum Top-Ordner
//      hoch (die Provider-Kette wird am Top-Ordner konfiguriert und vererbt
//      sich) — und bleibt bei einem ZYKLUS stehen, statt ewig zu laufen. Der
//      Zyklus-Fall laeuft gegen ein Lese-Budget: ohne den Schutz im Modul haengt
//      die Schleife, und ein Haenger ist im Gate schlimmer als ein Rot.
//   2) `seedFolderUploadLocally`: baut Upload-Kandidaten LOKAL nur aus
//      direkt-fähigen Positionen mit auflösbarem Adapter. Ohne client-seitigen
//      Weg → `null`, und der Aufrufer nimmt den Server-Weg.
//   3) Diskriminator `isDirectTransferSupported`: s3/custom-s3/google-drive
//      direkt, onedrive/unbekannt → Server-Weg.
//   4) `storage_key`-Muster deterministisch wie der Server
//      (`user-cloud/<owner>/<fileId>`), und für ALLE Kandidaten derselbe —
//      die Kette legt dieselbe Datei an mehrere Orte, nicht mehrere Dateien.
//   5) Misch-Kette: die onedrive-Position fällt aus den Kandidaten, S3 bleibt.
//   6) DER TRAGENDE RIEGEL: ein direkt-fähiger Anbieter allein genügt NICHT —
//      ohne auflösbaren Adapter (Geheimnis noch nicht da) darf die Position
//      kein Kandidat werden. Sonst schriebe der Client ins Leere statt über
//      den Server.
//
// 1257x: Bis hierher importierte dieser Test NULL Zeilen App-Code — er baute
// `isDirectTransferSupported`, die Top-Ordner-Suche und die Kandidaten-Auswahl
// im Testfile 1:1 nach und prüfte damit nur seine eigene Kopie. Keine Änderung
// am Modul konnte ihn rot machen (S7). Die Kopf-Begründung („hängt an
// localStorage (cloud-index-sync) + den Eigenbau-StorageAdaptern — in Node nicht
// nachstellbar") trug nicht: `npx tsx` lädt die Module, der lokale Index IST
// localStorage, und der wird als UMGEBUNG gestellt.
//
// `topFolderIdLocal` und `seedFolderUploadLocally` waren modul-intern; sie sind
// mit 1257x exportiert, damit hier die echte Funktion läuft (kein Aufrufer
// ausserhalb von cloud-api.ts).
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/cloud-user-index-seed.smoke.mjs

// ── Umgebung ────────────────────────────────────────────────────────────────
// Lese-Budget: der Zyklus-Fall unten wuerde ohne den Schutz im Modul ENDLOS
// laufen. Ein haengender Test ist im Gate schlimmer als ein roter — das Gate
// meldet einen Haenger als „nicht widerlegt, einfach neu anstossen" und tarnt
// damit einen echten Rueckfall als Flackern. Das Budget macht daraus ein Rot.
let leseBudget = Infinity;
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => { if (--leseBudget < 0) throw new Error('LESE_BUDGET_ERSCHOEPFT'); return store.has(k) ? store.get(k) : null; },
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
globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => '' });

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

const OWNER = 'AL-OWNER';
const ts = '2026-01-01T00:00:00.000Z';

const setzeOrdner = (rows) => store.set('aregoland_cloud_index_folders', JSON.stringify(rows));
const setzePositionen = (rows) => store.set('aregoland_cloud_index_providers', JSON.stringify(rows));
const setzeGeheimnisse = (rows) => store.set('aregoland_cloud_folder_secrets', JSON.stringify(rows));

// Ordner-Baum: unter → mitte → oben (oben ist der Top-Ordner).
setzeOrdner([
  { id: 'oben', name: 'Oben', parentFolderId: null, updatedAt: ts },
  { id: 'mitte', name: 'Mitte', parentFolderId: 'oben', updatedAt: ts },
  { id: 'unten', name: 'Unten', parentFolderId: 'mitte', updatedAt: ts },
]);

const s3Config = { endpoint: 'https://speicher.example', bucket: 'eimer', region: 'eu' };
const s3Geheimnis = { accessKey: 'AK', secretKey: 'SK' };

const {
  topFolderIdLocal,
  seedFolderUploadLocally,
} = await import('../src/app/lib/cloud-api.ts');
const { isDirectTransferSupported } = await import('../src/app/lib/cloud-storage-adapter.ts');

// ── 1) Top-Ordner-Suche ─────────────────────────────────────────────────────
expect('Top-Ordner aus dem tiefsten Unterordner', topFolderIdLocal('unten'), 'oben');
expect('Top-Ordner ist sein eigener Top', topFolderIdLocal('oben'), 'oben');
expect('unbekannter Ordner bleibt er selbst', topFolderIdLocal('gibtsnicht'), 'gibtsnicht');
{
  // Ein Zyklus entsteht durch verdrehte Sync-Reihenfolge, die niemand steuert.
  setzeOrdner([
    { id: 'a', name: 'A', parentFolderId: 'b', updatedAt: ts },
    { id: 'b', name: 'B', parentFolderId: 'a', updatedAt: ts },
  ]);
  // Ohne den `seen`-Schutz im Modul liefe die Schleife endlos; das Budget
  // bricht sie ab und macht daraus ein Rot statt eines Haengers.
  leseBudget = 50;
  let ausgang;
  try { ausgang = topFolderIdLocal('a'); } catch { ausgang = 'HAENGT'; }
  leseBudget = Infinity;
  expect('Zyklus im Ordner-Baum hängt nicht fest', ausgang, 'a');
  setzeOrdner([
    { id: 'oben', name: 'Oben', parentFolderId: null, updatedAt: ts },
    { id: 'mitte', name: 'Mitte', parentFolderId: 'oben', updatedAt: ts },
    { id: 'unten', name: 'Unten', parentFolderId: 'mitte', updatedAt: ts },
  ]);
}

// ── 2)+3) Diskriminator ─────────────────────────────────────────────────────
expect('s3 ist direkt-fähig', isDirectTransferSupported('s3'), true);
expect('custom-s3 ist direkt-fähig', isDirectTransferSupported('custom-s3'), true);
expect('google-drive ist direkt-fähig', isDirectTransferSupported('google-drive'), true);
expect('onedrive geht über den Server', isDirectTransferSupported('onedrive'), false);
expect('unbekannter Anbieter geht über den Server', isDirectTransferSupported('was-auch-immer'), false);

// ── 4) Seeding aus dem Unterordner über den Top-Ordner ──────────────────────
{
  setzePositionen([{ id: 'oben:0', provider: 'custom-s3', config: s3Config, updatedAt: ts }]);
  setzeGeheimnisse([{ id: 'oben:0', folderId: 'oben', position: 0, secrets: s3Geheimnis, updatedAt: ts }]);

  const seed = seedFolderUploadLocally(OWNER, 'unten');
  expect('Unterordner erbt den direkten Weg vom Top-Ordner', seed !== null, true);
  expect('genau ein Kandidat', seed?.candidates.length, 1);
  expect('Kandidat ist die S3-Position', seed?.candidates[0].provider, 'custom-s3');
  expect('storage_key folgt dem Server-Muster',
    seed?.storage_key, `user-cloud/${OWNER}/${seed?.file_id}`);
  expect('der Kandidat trägt denselben storage_key wie die Datei',
    seed?.candidates[0].storage_key, seed?.storage_key);
}

// ── 5) Misch-Kette: onedrive fällt raus, S3 bleibt ──────────────────────────
{
  setzePositionen([
    { id: 'oben:0', provider: 'onedrive', config: { drive: 'x' }, updatedAt: ts },
    { id: 'oben:1', provider: 'custom-s3', config: s3Config, updatedAt: ts },
  ]);
  setzeGeheimnisse([{ id: 'oben:1', folderId: 'oben', position: 1, secrets: s3Geheimnis, updatedAt: ts }]);

  const seed = seedFolderUploadLocally(OWNER, 'oben');
  expect('onedrive-Position fällt aus den client-Kandidaten',
    seed?.candidates.map((c) => c.provider), ['custom-s3']);
  expect('… und der gewählte Anbieter ist der verbliebene',
    seed?.storage_provider, 'custom-s3');
}

// ── 6) Der tragende Riegel: direkt-fähig OHNE Adapter zählt NICHT ───────────
{
  // Dieselbe S3-Position, aber das Geheimnis ist noch nicht angekommen. Der
  // Anbieter ist weiterhin direkt-fähig — nur der Adapter löst nicht auf.
  setzePositionen([{ id: 'oben:0', provider: 'custom-s3', config: s3Config, updatedAt: ts }]);
  setzeGeheimnisse([]);

  const seed = seedFolderUploadLocally(OWNER, 'oben');
  expect('ohne auflösbaren Adapter gibt es keinen client-Weg (Server-Fallback)',
    seed, null);
}

// ── 7) Gar keine Positionen → Server-Weg ────────────────────────────────────
{
  setzePositionen([]);
  setzeGeheimnisse([]);
  expect('unkonfigurierter Ordner → null', seedFolderUploadLocally(OWNER, 'oben'), null);
}

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nAlle Prüfungen bestanden.');
process.exit(failed ? 1 : 0);
