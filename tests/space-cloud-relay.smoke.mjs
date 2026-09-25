// Aufgabe 524ca — Smoke-Test für das Mitglied→Brücke-Relay der HAUS-Wolke.
//
// Geprüft wird das ECHTE `src/app/lib/space-cloud-relay.ts` auf der
// BRÜCKEN-SEITE — dort sitzt das Tor:
//
//   1) Diskriminator: eine `space-cloud-relay`-Nutzlast wird erkannt, eine
//      fremde NICHT (und eine ohne `requestId` auch nicht).
//   2) Brücken-Gate: die Brücke lädt für ein Mitglied nur hoch, wenn dieses im
//      Ziel-Ordner „hochladen" darf. Ohne Rechte-Eintrag: verweigert.
//   3) Der Sicherheits-Kern (524ca): Das Gate prüft NICHT nur den vom Mitglied
//      BEHAUPTETEN Ordner, sondern auch die ECHTEN Ordner, zu denen der
//      Ziel-Schlüssel schon gehört — Datei UND archivierte Version. Sonst nennt
//      ein Mitglied mit Recht in Ordner A einen Speicher-Schlüssel aus Ordner B
//      und überschreibt dort eine Datei, in der es nie schreiben durfte.
//   4) Ohne Brücken-Slot für den Ordner (dieses Gerät hält kein Geheimnis) gibt
//      es eine Absage, keinen halben Transfer.
//   5) Stücke zählen nur vom Gerät, dem zugesagt wurde; erst wenn alle da sind,
//      geht es zum Speicher.
//
// BEOBACHTET wird am Speicher-Zugriff: die Brücke ist hier mit einem
// S3-Slot bestückt, also erreicht ein durchgelassener Transfer den
// HTTP-Aufruf zum Anbieter. Kommt keiner, hat das Gate gehalten. Die
// Relay-ANTWORTEN (accept/reject) reisen libsignal-verschlüsselt und sind im
// Test nicht lesbar — die Wirkung ist die härtere Beobachtung.
//
// 1257y: Bis hierher baute dieser Test Chunk-Planung, Gewinner-Auswahl und das
// Rechte-Gate im Testfile NACH und prüfte damit nur seine eigene Kopie — keine
// Änderung am Modul konnte ihn rot machen. Ein Test, der beim Kaputtmachen des
// Geprüften grün bleibt, belegt nichts (S7).
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-cloud-relay.smoke.mjs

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

// Jeder Netz-Zugriff wird mitgeschrieben. Ein Aufruf an den S3-Anbieter heisst:
// das Gate hat den Transfer DURCHGELASSEN.
const netz = [];
globalThis.fetch = async (url, init) => {
  netz.push(String(url));
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) };
};
const speicherZugriffe = () => netz.filter((u) => u.includes('bruecke-speicher')).length;
const netzLeeren = () => { netz.length = 0; };

// 1539: Vor sechs der Pruefungen unten stand je eine feste Wartezeit (20–30 ms).
// Gebraucht wurde keine davon: `applyIncomingSpaceCloudRelay` ist durchgehend
// gewartet und ruft den Speicherweg mit `await bridgeDoUpload(...)` — der Zaehler
// ist fertig, wenn der Aufruf zurueckkehrt. Gemessen unter Last (16 Kerne,
// load 64, 10 Laeufe parallel) waren sie auch mit Wartezeit 0 von 10 rot; die
// Bauform war hier also da, der Schaden noch nicht. Weg sind sie trotzdem: in
// zwei Nachbardateien hat genau diese Bauform den Deploy angehalten, und ein
// Wecker, der nur zufaellig nicht klingelt, bleibt ein Wecker.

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

const BRUECKE = 'devBridge';       // dieses Gerät
const MITGLIED = 'devMember';      // darf in ordnerA hochladen
const FREMD = 'devStranger';       // darf nirgends
const SPACE = 's1';

store.set('aregoland_identity', JSON.stringify({
  deviceId: BRUECKE, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
  keyType: 'jwk', displayName: 'Bruecke', createdAt: '2026-01-01T00:00:00.000Z',
}));
store.set('aregoland_spaces', JSON.stringify([{
  id: SPACE, name: 'Haus', founderId: 'devFounder',
  rooms: [
    { id: 'roomA', name: 'Raum A', cloudFolderId: 'ordnerA' },
    { id: 'roomB', name: 'Raum B', cloudFolderId: 'ordnerB' },
  ],
}]));
store.set('aregoland_space_index_folders', JSON.stringify([
  { spaceId: SPACE, id: 'ordnerA', name: 'A', parentFolderId: null, updatedAt: '2026-01-01T00:00:00.000Z' },
  { spaceId: SPACE, id: 'ordnerB', name: 'B', parentFolderId: null, updatedAt: '2026-01-01T00:00:00.000Z' },
]));
// In ordnerB liegt bereits eine Datei unter dem Schluessel `key-aus-B`.
store.set('aregoland_space_index_files', JSON.stringify([
  {
    spaceId: SPACE, id: 'dateiB', folderId: 'ordnerB', name: 'geheim.pdf',
    storageProvider: 'custom-s3', storageKey: 'key-aus-B', updatedAt: '2026-01-01T00:00:00.000Z',
  },
]));
// 2373: an archived VERSION of that file (its own `fileVersion` pot), and a file
// with an archived version in ordnerA, the member's own folder (counter-probe).
store.set('aregoland_space_index_files', JSON.stringify([
  ...JSON.parse(store.get('aregoland_space_index_files')),
  {
    spaceId: SPACE, id: 'dateiA', folderId: 'ordnerA', name: 'eigen.pdf',
    storageProvider: 'custom-s3', storageKey: 'key-aus-A', updatedAt: '2026-01-01T00:00:00.000Z',
  },
]));
const version = (id, fileId, storageKey) => ({
  spaceId: SPACE, id, fileId, storageProvider: 'custom-s3', storageKey, mimeType: 'application/pdf',
  sizeBytes: 4, mlsEpoch: null, folderKeyId: null, createdByDeviceId: 'devFounder',
  createdAt: '2025-12-01T00:00:00.000Z', archivedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
});
store.set('aregoland_space_index_versions', JSON.stringify([
  version('verB1', 'dateiB', 'key-alt-aus-B'),
  version('verA1', 'dateiA', 'key-alt-aus-A'),
]));
// Das Mitglied darf NUR in ordnerA hochladen.
store.set('aregoland_space_room_rights', JSON.stringify([
  {
    spaceId: SPACE, id: `roomA:${MITGLIED}`, updatedAt: '2026-01-01T00:00:00.000Z',
    roomId: 'roomA', memberDeviceId: MITGLIED, canSee: true, canUpload: true, canDelete: false,
  },
]));
// Diese Bruecke haelt fuer beide Ordner einen direkt-faehigen Slot.
const slot = (folderId) => ({
  id: `${SPACE}:${folderId}:0`, spaceId: SPACE, folderId, position: 0, provider: 'custom-s3',
  config: { endpoint: 'https://bruecke-speicher.example', bucket: 'haus', region: 'eu' },
  secrets: { accessKey: 'AK', secretKey: 'SK' },
  updatedAt: '2026-01-01T00:00:00.000Z',
});
store.set('aregoland_space_cloud_folder_secrets', JSON.stringify([slot('ordnerA'), slot('ordnerB')]));

const { isSpaceCloudRelayMessage, applyIncomingSpaceCloudRelay } = await import(
  '../src/app/lib/space-cloud-relay.ts'
);

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
let rid = 0;
const neueId = () => `req-${++rid}`;

/** Ein vollständiger Upload-Versuch eines Mitglieds über die Brücke. */
async function versuch({ von, folderId, storageKey }) {
  const requestId = neueId();
  netzLeeren();
  await applyIncomingSpaceCloudRelay({
    kind: 'space-cloud-relay', space_id: SPACE, requestId, op: 'upload-offer',
    folderId, storageKey, contentType: 'application/pdf', totalBytes: 4,
  }, von);
  await applyIncomingSpaceCloudRelay({
    kind: 'space-cloud-relay', space_id: SPACE, requestId, op: 'upload-chunk',
    seq: 0, data: b64('DATA'), last: true,
  }, von);
  return { requestId, speicher: speicherZugriffe() };
}

// ── 1) Diskriminator ────────────────────────────────────────────────────────
expect('Diskriminator: eigene Nutzlast erkannt',
  isSpaceCloudRelayMessage({ kind: 'space-cloud-relay', requestId: 'r', op: 'accept' }), true);
expect('Diskriminator: fremde Nutzlast NICHT',
  isSpaceCloudRelayMessage({ kind: 'desktop-cloud-relay', requestId: 'r', op: 'accept' }), false);
expect('Diskriminator: ohne requestId NICHT',
  isSpaceCloudRelayMessage({ kind: 'space-cloud-relay', op: 'accept' }), false);
expect('Diskriminator: null NICHT', isSpaceCloudRelayMessage(null), false);

// ── 2) Brücken-Gate ─────────────────────────────────────────────────────────
{
  const ok = await versuch({ von: MITGLIED, folderId: 'ordnerA', storageKey: 'neuer-key' });
  expect('Mitglied MIT Hochladen-Recht kommt bis zum Speicher', ok.speicher > 0, true);

  const nein = await versuch({ von: FREMD, folderId: 'ordnerA', storageKey: 'neuer-key-2' });
  expect('Mitglied OHNE Rechte-Eintrag erreicht den Speicher nicht', nein.speicher, 0);
}

// ── 3) Sicherheits-Kern: der ECHTE Ordner des Schlüssels zählt mit ──────────
{
  // Das Mitglied darf in ordnerA — nennt aber einen Schlüssel, der zu einer
  // Datei in ordnerB gehört. Ohne den Riegel überschriebe es geheim.pdf.
  const angriff = await versuch({ von: MITGLIED, folderId: 'ordnerA', storageKey: 'key-aus-B' });
  expect('Überschreiben einer Datei aus einem fremden Ordner wird verweigert', angriff.speicher, 0);

  // 2373: the same attack on an archived VERSION of that file. Until 2373 no
  // version was in the fixture, and with the `fileVersion` loop of
  // `resolveFoldersForStorageKeyAny` commented out the test stayed green (1352h).
  const alt = await versuch({ von: MITGLIED, folderId: 'ordnerA', storageKey: 'key-alt-aus-B' });
  expect('overwriting an archived version from a foreign folder is refused', alt.speicher, 0);
  // Counter-probe: an archived version in the member's OWN folder goes through,
  // so the refusal above is the foreign folder, not the version as such.
  const eigen = await versuch({ von: MITGLIED, folderId: 'ordnerA', storageKey: 'key-alt-aus-A' });
  expect('counter-probe: an archived version in the member\'s own folder reaches the store', eigen.speicher > 0, true);
}

// ── 4) Kein Brücken-Slot für den Ordner → Absage ────────────────────────────
{
  store.set('aregoland_space_cloud_folder_secrets', JSON.stringify([slot('ordnerB')]));
  const ohne = await versuch({ von: MITGLIED, folderId: 'ordnerA', storageKey: 'noch-ein-key' });
  expect('ohne Brücken-Slot passiert nichts', ohne.speicher, 0);
  store.set('aregoland_space_cloud_folder_secrets', JSON.stringify([slot('ordnerA'), slot('ordnerB')]));
}

// ── 5) Stücke zählen nur vom zugesagten Gerät ───────────────────────────────
{
  const requestId = neueId();
  netzLeeren();
  await applyIncomingSpaceCloudRelay({
    kind: 'space-cloud-relay', space_id: SPACE, requestId, op: 'upload-offer',
    folderId: 'ordnerA', storageKey: 'key-fremdstueck', contentType: 'application/pdf', totalBytes: 4,
  }, MITGLIED);
  // Ein FREMDES Gerät schiebt das Stück nach.
  await applyIncomingSpaceCloudRelay({
    kind: 'space-cloud-relay', space_id: SPACE, requestId, op: 'upload-chunk',
    seq: 0, data: b64('BOESE'), last: true,
  }, FREMD);
  expect('Stück von einem fremden Gerät erreicht den Speicher nicht', speicherZugriffe(), 0);

  // Dasselbe Stück vom zugesagten Gerät läuft durch.
  await applyIncomingSpaceCloudRelay({
    kind: 'space-cloud-relay', space_id: SPACE, requestId, op: 'upload-chunk',
    seq: 0, data: b64('DATA'), last: true,
  }, MITGLIED);
  expect('vom zugesagten Gerät läuft es durch', speicherZugriffe() > 0, true);
}

// ── 6) Reihenfolge egal: das LETZTE Stück darf zuerst kommen ────────────────
// Wichtig, weil daran ein Riegel haengt, der leicht wie eine Formalitaet
// aussieht: erst wenn ALLE Stuecke da sind, geht es weiter. Wer stattdessen
// schon beim `last`-Stueck losgeht, raeumt den Transfer ab — das spaeter
// eintreffende erste Stueck findet dann keinen Vorgang mehr und die Datei kommt
// nie an, ohne dass irgendwo ein Fehler steht.
{
  const requestId = neueId();
  netzLeeren();
  await applyIncomingSpaceCloudRelay({
    kind: 'space-cloud-relay', space_id: SPACE, requestId, op: 'upload-offer',
    folderId: 'ordnerA', storageKey: 'key-verdreht', contentType: 'application/pdf', totalBytes: 4,
  }, MITGLIED);
  await applyIncomingSpaceCloudRelay({
    kind: 'space-cloud-relay', space_id: SPACE, requestId, op: 'upload-chunk',
    seq: 1, data: b64('CD'), last: true,
  }, MITGLIED);
  expect('letztes Stück allein → noch nichts zum Speicher', speicherZugriffe(), 0);
  await applyIncomingSpaceCloudRelay({
    kind: 'space-cloud-relay', space_id: SPACE, requestId, op: 'upload-chunk',
    seq: 0, data: b64('AB'), last: false,
  }, MITGLIED);
  expect('nachgereichtes erstes Stück vollendet den Transfer', speicherZugriffe() > 0, true);
}

// ── 7) Unvollständig bleibt unvollständig ───────────────────────────────────
{
  const requestId = neueId();
  netzLeeren();
  await applyIncomingSpaceCloudRelay({
    kind: 'space-cloud-relay', space_id: SPACE, requestId, op: 'upload-offer',
    folderId: 'ordnerA', storageKey: 'key-luecke', contentType: 'application/pdf', totalBytes: 8,
  }, MITGLIED);
  await applyIncomingSpaceCloudRelay({
    kind: 'space-cloud-relay', space_id: SPACE, requestId, op: 'upload-chunk',
    seq: 1, data: b64('CD'), last: true,
  }, MITGLIED);
  expect('Lücke bei seq 0 → nichts geht zum Speicher', speicherZugriffe(), 0);
}

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Haus-Wolke-Relay-Smokes grün.');
process.exit(0);
