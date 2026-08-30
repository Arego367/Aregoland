// Aufgabe 548f — Smoke-Test für den client-direkten Lösch-Antrag-Flow
// (Patient → Absender-Haus). Der A6b-Server-Abbau (524cs) hat die Endpunkte
// /space-cloud-file/delete-requests + /delete-request/:id/decide entfernt; der
// Antrag ist jetzt ein normaler Haus-Index-Record (kind 'fileDeleteRequest'),
// der P2P über die Haus-Sync wandert (LWW, wie Ordner/Dateien).
//
// Geprüft wird der ECHTE Code aus `src/app/lib/space-cloud-api.ts`
// (`createSpaceCloudFileDeleteRequest`, `listSpaceCloudFileDeleteRequests`,
// `decideSpaceCloudFileDeleteRequest`) gegen den echten Haus-Index:
//
//   1) Create: ein Mitglied erzeugt einen 'pending'-Antrag, der das Herkunfts-
//      Haus (`owner_space_id`) und die Datei dort (`space_file_id`) trägt.
//   2) List (Admin): 'pending' zeigt nur offene Anträge; 'all' auch entschiedene.
//   3) Decide reject: Status → 'rejected', die Haus-Datei BLEIBT.
//   4) Decide accept: Status → 'accepted', die Haus-Datei wird gelöscht.
//   5) DER TRAGENDE RIEGEL: ein Antrag aus einem FREMDEN Haus lässt sich von
//      hier aus nicht entscheiden. Ohne die Haus-Bindung entschiede ein Admin
//      über Anträge, die einem anderen Haus gehören — und löschte dort Dateien.
//   6) Der Antrag bleibt als Nachweis liegen: eine Entscheidung stempelt den
//      Record um, sie löscht ihn nicht (die Entscheidung muss nachlesbar sein).
//
// 1257ab: Bis hierher importierte dieser Test NULL Zeilen App-Code — er baute
// Create/List/Decide im Testfile nach und prüfte damit nur seine eigene Kopie.
// Keine Änderung am Modul konnte ihn rot machen (S7). Die Kopf-Begründung
// („hängt an localStorage, loadSpaces und der libsignal-Haus-Sync — in Node
// nicht nachstellbar") trug nicht: `npx tsx` lädt das Modul, der Haus-Index IST
// localStorage, und der wird als UMGEBUNG gestellt. Der P2P-Push laeuft echt ins
// Leere — er ist fire-and-forget, die INDEX-Wirkung ist die geprueffte Arbeit.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-cloud-delete-request.smoke.mjs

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

const HAUS = 's1';
const FREMDES_HAUS = 's2';
const PATIENT = 'devPatient';
const ADMIN = 'devAdmin';
const ts = '2026-01-01T00:00:00.000Z';

store.set('aregoland_identity', JSON.stringify({
  deviceId: ADMIN, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
  keyType: 'jwk', displayName: 'Admin', createdAt: ts,
}));
store.set('aregoland_spaces', JSON.stringify([
  { id: HAUS, name: 'Praxis', founderId: ADMIN, rooms: [] },
  { id: FREMDES_HAUS, name: 'Andere Praxis', founderId: 'devFremd', rooms: [] },
]));
// Zwei Haus-Dateien: eine wird beantragt, die andere darf nichts abbekommen.
store.set('aregoland_space_index_files', JSON.stringify([
  { spaceId: HAUS, id: 'dateiA', folderId: 'ordner', name: 'befund.pdf', storageProvider: 'custom-s3', storageKey: 'k-a', updatedAt: ts },
  { spaceId: HAUS, id: 'dateiB', folderId: 'ordner', name: 'anderes.pdf', storageProvider: 'custom-s3', storageKey: 'k-b', updatedAt: ts },
]));
store.set('aregoland_space_index_delete_requests', '[]');

const {
  createSpaceCloudFileDeleteRequest,
  listSpaceCloudFileDeleteRequests,
  decideSpaceCloudFileDeleteRequest,
} = await import('../src/app/lib/space-cloud-api.ts');

/**
 * Wartet, bis die Millisekunde weiterspringt.
 *
 * NICHT Bequemlichkeit, sondern Umgehung eines GEMELDETEN Fehlers: `updatedAt`
 * hat Millisekunden-Auflösung, und der LWW-Riegel in `internalSaveSpaceRecord`
 * verwirft bei GLEICHEM Stempel (`>=`). Fällt eine Entscheidung in dieselbe
 * Millisekunde wie das Anlegen, wird sie still verworfen — die Datei ist
 * trotzdem weg und die Rückgabe sagt „accepted". Ohne dieses Warten wäre dieser
 * Test von der Maschinen-Geschwindigkeit abhängig (genau so ist der Fehler
 * aufgefallen). Der Fehler selbst gehört nicht hierher, er ist als Befund
 * gemeldet; dieser Test prüft die Entscheidungs-Logik, nicht das Wettrennen.
 */
const naechsteMillisekunde = () => { const t = Date.now(); while (Date.now() === t) { /* warten */ } };

const hausDateien = () => JSON.parse(store.get('aregoland_space_index_files') ?? '[]').map((f) => f.id).sort();
const antraege = () => JSON.parse(store.get('aregoland_space_index_delete_requests') ?? '[]');

// ── 1) Create ───────────────────────────────────────────────────────────────
const { request_id: antragA } = createSpaceCloudFileDeleteRequest(PATIENT, HAUS, 'dateiA', 'Bitte löschen (DSGVO)');
naechsteMillisekunde();
{
  const offen = listSpaceCloudFileDeleteRequests(HAUS, 'pending');
  expect('Create: ein offener Antrag', offen.length, 1);
  expect('Create: Status pending', offen[0]?.status, 'pending');
  expect('Create: trägt das Herkunfts-Haus', offen[0]?.owner_space_id, HAUS);
  expect('Create: trägt die Datei dort', offen[0]?.space_file_id, 'dateiA');
  expect('Create: trägt den Antragsteller', offen[0]?.requested_by_device_id, PATIENT);
  expect('Create: Grund übernommen', offen[0]?.reason, 'Bitte löschen (DSGVO)');
}

// ── 5) Der tragende Riegel: fremdes Haus ────────────────────────────────────
{
  let geworfen = '';
  try {
    await decideSpaceCloudFileDeleteRequest(ADMIN, FREMDES_HAUS, antragA, 'accept', 'egal');
  } catch (err) { geworfen = String(err.message ?? err); }
  expect('Antrag eines fremden Hauses lässt sich hier nicht entscheiden',
    geworfen.includes('request_not_found'), true);
  expect('… und die Haus-Datei ist unangetastet', hausDateien(), ['dateiA', 'dateiB']);
  expect('… und der Antrag ist unverändert offen',
    listSpaceCloudFileDeleteRequests(HAUS, 'pending')[0]?.status, 'pending');
}

// ── 3) Decide reject: die Datei bleibt ──────────────────────────────────────
{
  const res = await decideSpaceCloudFileDeleteRequest(ADMIN, HAUS, antragA, 'reject', 'Aufbewahrungsfrist läuft noch');
  expect('reject: Rückgabe sagt rejected', res.status, 'rejected');
  expect('reject: die Haus-Datei BLEIBT', hausDateien(), ['dateiA', 'dateiB']);
  expect('reject: kein offener Antrag mehr', listSpaceCloudFileDeleteRequests(HAUS, 'pending').length, 0);

  const alle = listSpaceCloudFileDeleteRequests(HAUS, 'all');
  expect('reject: der Antrag bleibt als Nachweis liegen', alle.length, 1);
  expect('reject: mit dem Entscheider', alle[0]?.decided_by_device_id, ADMIN);
  expect('reject: mit dem Grund', alle[0]?.decided_reason, 'Aufbewahrungsfrist läuft noch');
  expect('reject: und mit einem Zeitpunkt', (alle[0]?.decided_at ?? '').length > 0, true);
}

// ── 4) Decide accept: die Datei geht ────────────────────────────────────────
{
  const { request_id: antragB } = createSpaceCloudFileDeleteRequest(PATIENT, HAUS, 'dateiB', 'Auch weg');
  naechsteMillisekunde();
  const res = await decideSpaceCloudFileDeleteRequest(ADMIN, HAUS, antragB, 'accept', 'Einverstanden');
  expect('accept: Rückgabe sagt accepted', res.status, 'accepted');
  expect('accept: NUR die beantragte Datei ist weg', hausDateien(), ['dateiA']);
  const alle = listSpaceCloudFileDeleteRequests(HAUS, 'all');
  expect('accept: beide Anträge liegen als Nachweis', alle.length, 2);
  expect('accept: der neue steht auf accepted',
    alle.find((r) => r.id === antragB)?.status, 'accepted');
}

// ── 2) List trennt sauber ───────────────────────────────────────────────────
{
  expect('List: nichts mehr offen', listSpaceCloudFileDeleteRequests(HAUS, 'pending').length, 0);
  expect('List: das fremde Haus sieht keinen unserer Anträge',
    listSpaceCloudFileDeleteRequests(FREMDES_HAUS, 'all').length, 0);
  expect('Index-Records tragen das Haus mit',
    antraege().every((r) => r.spaceId === HAUS), true);
}

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nAlle Prüfungen bestanden.');
process.exit(failed ? 1 : 0);
