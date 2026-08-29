// Aufgabe 524a A5 — Smoke-Test für den Haus-Wolke-Metadaten-Index über die
// Haus-Sync.
//
// Geprüft wird das ECHTE `src/app/lib/space-cloud-index-sync.ts`:
//
//   1) Diskriminator: ein `space-cloud-index`-Payload wird erkannt, ein
//      Voll-Sync-, Ordner-Schlüssel- und Delegations-Payload NICHT.
//   2) LWW: ein jüngerer Record ersetzt den älteren, ein älterer wird
//      abgewiesen (kein Stale-Overwrite).
//   3) Tombstone/Resurrection: ein entfernter Record wird nicht durch einen
//      gleich-alten oder älteren Stand wiederbelebt; ein nachweislich
//      jüngerer überholt die Lösch-Notiz (legitimes Neu-Anlegen).
//   4) Haus-Grenze (1051a): die Töpfe sind hausübergreifend nach `id`
//      geschlüsselt — ein Record aus Haus A überschreibt NIE einen
//      gleichnamigen aus Haus B, und eine Löschung aus dem falschen Haus
//      greift nicht.
//
// ACHTUNG (944b): Punkt 2-4 prüfen die LOKALE Ablage-Logik. EINGEHENDE
// Lösch-Notizen nimmt das Modul seither NICHT mehr ungeprüft an — eine Löschung
// braucht auf dem Draht einen unterschriebenen Nachweis. Wer das
// Empfangs-Verhalten prüfen will, nimmt `space-cloud-index-tombstones.smoke.mjs`.
//
// 1257n: Bis hierher baute dieser Test einen eigenen Mini-Store mit eigener
// LWW- und Tombstone-Rechnung und prüfte damit nur seine eigene Kopie — keine
// Änderung am Modul konnte ihn rot machen. Ein Test, der beim Kaputtmachen des
// Geprüften grün bleibt, belegt nichts (S7). Die Begründung („hängt an
// localStorage, loadIdentity/loadSpaces und der libsignal-Haus-Sync — in Node
// nicht nachstellbar") trägt nicht: das Modul lädt über `npx tsx` sauber,
// localStorage ist Umgebung.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// ZEITZÜNDER: Abschnitt 3 rechnet mit der Uhr des Laufs, nicht mit festen
// Datums-Angaben — der Grund steht dort. Wer in DIESER Datei irgendwo ein festes
// Datum einträgt, das in eine Lösch-Notiz fließt, baut die Falle neu: sie hält,
// bis der Kalender sie um 180 Tage überholt, und wird dann von allein rot.
//
// Lauf:  npx tsx tests/space-cloud-index-sync.smoke.mjs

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
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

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

const {
  isSpaceCloudIndexMessage,
  internalSaveSpaceRecord,
  internalRemoveSpaceRecord,
  readSpaceRecords,
  readSpaceRecord,
  stampUpdatedAt,
} = await import('../src/app/lib/space-cloud-index-sync.ts');

const KIND = 'folder';
const rec = (spaceId, id, name, updatedAt) => ({ spaceId, id, name, updatedAt });

// ── 1) Diskriminator ────────────────────────────────────────────────────────
expect('Diskriminator: index-Payload erkannt',
  isSpaceCloudIndexMessage({ kind: 'space-cloud-index', op: 'add', space_id: 's1' }), true);
expect('Diskriminator: Voll-Sync NICHT (kein kind)',
  isSpaceCloudIndexMessage({ space_id: 's1', name: 'Haus' }), false);
expect('Diskriminator: Ordner-Schlüssel NICHT',
  isSpaceCloudIndexMessage({ kind: 'cloud-folder-key', space_id: 's1' }), false);
expect('Diskriminator: Delegation NICHT',
  isSpaceCloudIndexMessage({ kind: 'cloud-delegation', space_id: 's1' }), false);
expect('Diskriminator: null/undefined NICHT', isSpaceCloudIndexMessage(null), false);

// ── 2) LWW ──────────────────────────────────────────────────────────────────
{
  store.clear();
  internalSaveSpaceRecord(KIND, rec('s1', 'f1', 'Alt', '2026-01-01T00:00:00.000Z'));
  expect('LWW: jüngerer akzeptiert',
    internalSaveSpaceRecord(KIND, rec('s1', 'f1', 'Neu', '2026-02-01T00:00:00.000Z')), true);
  expect('LWW: älterer abgewiesen',
    internalSaveSpaceRecord(KIND, rec('s1', 'f1', 'Veraltet', '2025-12-01T00:00:00.000Z')), false);
  expect('LWW: Gleichstand abgewiesen',
    internalSaveSpaceRecord(KIND, rec('s1', 'f1', 'Gleich', '2026-02-01T00:00:00.000Z')), false);
  expect('LWW: Endstand = Neu', readSpaceRecords(KIND, 's1')[0].name, 'Neu');
}

// ── 3) Tombstone / Resurrection ─────────────────────────────────────────────
//
// DIE DREI ZEITPUNKTE HÄNGEN AN DER UHR DES LAUFS, NICHT AM KALENDER — und das
// ist hier keine Kosmetik. Eine Lösch-Notiz verfällt nach 180 Tagen
// (`RETENTION_MS`, `device-sync-tombstones.ts`), und `markTombstone` räumt
// gleich im selben Aufruf auf, in dem es schreibt. Eine feste Datums-Angabe
// hält diesen Abschnitt darum nur so lange grün, bis der Kalender sie überholt:
// Die vorher hier eingetragene Notiz vom 2026-03-02 wurde am 2026-08-29 exakt
// 180 Tage alt, verschwand im Moment ihres Entstehens, und der Prüflauf hielt
// den Deploy an — ohne dass an der App irgendetwas geändert worden wäre
// (gemessen: `markTombstone('p','x', Date.parse('2026-03-02…'))` gefolgt von
// `tombstonedAt('p','x')` ⇒ 0, mit einem 28 Tage alten Datum ⇒ der Wert).
// Ein Prüflauf, der von allein rot wird, ist schlimmer als keiner: der nächste
// Leser sucht die Ursache in einem Commit, in dem sie nicht steckt. Wer hier
// wieder feste Datums-Angaben einträgt, stellt genau diese Falle neu.
//
// Gemessen wird nur die REIHENFOLGE (Eintrag < Löschung < jüngerer Eintrag) —
// die absoluten Werte tragen nichts bei. Drei Tage Abstand, damit der Lauf auch
// über einen Tageswechsel hinweg eindeutig bleibt.
{
  store.clear();
  const TAG = 24 * 60 * 60 * 1000;
  const jetzt = Date.now();
  const ALT = new Date(jetzt - 3 * TAG).toISOString();
  const GELOESCHT_MS = jetzt - 2 * TAG;
  const JUENGER = new Date(jetzt - 1 * TAG).toISOString();

  internalSaveSpaceRecord(KIND, rec('s1', 'f2', 'X', ALT));
  expect('Entfernen meldet die Änderung',
    internalRemoveSpaceRecord(KIND, 's1', 'f2', GELOESCHT_MS), true);
  expect('nach dem Entfernen ist der Topf leer', readSpaceRecords(KIND, 's1').length, 0);

  expect('Tombstone: keine Wiederbelebung durch alten Eintrag',
    internalSaveSpaceRecord(KIND, rec('s1', 'f2', 'X', ALT)), false);
  expect('Tombstone: Store bleibt leer', readSpaceRecords(KIND, 's1').length, 0);

  expect('Tombstone: jüngerer Eintrag lebt wieder',
    internalSaveSpaceRecord(KIND, rec('s1', 'f2', 'Y', JUENGER)), true);
  expect('Tombstone: Endstand = Y', readSpaceRecords(KIND, 's1')[0].name, 'Y');
}

// ── 4) Haus-Grenze (1051a) ──────────────────────────────────────────────────
// Die Töpfe sind hausübergreifend nach `id` geschlüsselt. Ohne diesen Riegel
// böge ein Mitglied von Haus A Name und Speicher-Ort einer Datei aus Haus B um,
// ohne je in B gewesen zu sein — die Id allein genügte.
{
  store.clear();
  internalSaveSpaceRecord(KIND, rec('s2', 'gemeinsam', 'gehört zu s2', '2026-01-01T00:00:00.000Z'));
  expect('Haus-Grenze: fremdes Haus überschreibt nicht, auch nicht mit jüngerem Stempel',
    internalSaveSpaceRecord(KIND, rec('s1', 'gemeinsam', 'geklaut nach s1', '2026-09-01T00:00:00.000Z')), false);
  expect('Haus-Grenze: der Eintrag gehört weiter s2',
    readSpaceRecord(KIND, 'gemeinsam').name, 'gehört zu s2');
  expect('Haus-Grenze: s1 sieht ihn gar nicht', readSpaceRecords(KIND, 's1').length, 0);

  expect('Haus-Grenze: Löschung aus dem falschen Haus greift nicht',
    internalRemoveSpaceRecord(KIND, 's1', 'gemeinsam', Date.parse('2026-09-01T00:00:00.000Z')), false);
  expect('Haus-Grenze: der Eintrag steht noch', readSpaceRecords(KIND, 's2').length, 1);
}

// ── 5) stampUpdatedAt ───────────────────────────────────────────────────────
{
  const gestempelt = stampUpdatedAt({ id: 'x', name: 'N' });
  expect('stampUpdatedAt setzt einen ISO-Zeitstempel',
    typeof gestempelt.updatedAt === 'string' && !Number.isNaN(Date.parse(gestempelt.updatedAt)), true);
  expect('stampUpdatedAt lässt die übrigen Felder stehen', gestempelt.name, 'N');
}

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Smoke-Checks bestanden.');
