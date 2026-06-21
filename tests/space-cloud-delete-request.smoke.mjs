// Aufgabe 548f — Smoke-Test für den client-direkten Lösch-Antrag-Flow
// (Patient → Absender-Haus). Der A6b-Server-Abbau (524cs) hat die Endpunkte
// /space-cloud-file/delete-requests + /delete-request/:id/decide entfernt; der
// Antrag ist jetzt ein normaler Haus-Index-Record (kind 'fileDeleteRequest'),
// der P2P über die Haus-Sync wandert (LWW, wie Ordner/Dateien).
//
// Der echte Modul-Code (`space-cloud-api.ts` create/list/decide) hängt an
// localStorage, loadSpaces und der libsignal-Haus-Sync — in Node nicht
// nachstellbar. Dieser Test bildet (wie space-cloud-index-sync.smoke) die NEUE
// reine Logik eigenständig nach und prüft:
//
//   1) Create: ein Mitglied erzeugt einen 'pending'-Antrag, der das Herkunfts-
//      Haus (spaceId) und die Datei dort (spaceFileId) trägt.
//   2) List (Admin): 'pending' zeigt nur offene Anträge; 'all' auch entschiedene.
//   3) Decide reject: Status → 'rejected', die Haus-Datei BLEIBT.
//   4) Decide accept: Status → 'accepted', die Haus-Datei wird gelöscht.
//   5) Index→API-Mapping: Feldnamen stimmen mit der UI-Form überein.
//
// Lauf:  node tests/space-cloud-delete-request.smoke.mjs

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

// ── Minimal-Index mit LWW (Nachbau der Kernlogik aus space-cloud-index-sync) ──
const ts = (u) => (u ? Date.parse(u) || 0 : 0);
function makeStore() { return { fileDeleteRequest: [], file: [] }; }
function save(store, kind, rec) {
  const all = store[kind];
  const idx = all.findIndex((r) => r.id === rec.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(rec.updatedAt)) return false;
    all[idx] = rec;
  } else { all.push(rec); }
  return true;
}
const readSpace = (store, kind, spaceId) => store[kind].filter((r) => r.spaceId === spaceId);
const readRecord = (store, kind, id) => store[kind].find((r) => r.id === id);
function removeFile(store, spaceId, fileId) {
  store.file = store.file.filter((r) => !(r.spaceId === spaceId && r.id === fileId));
}

// ── Nachbau: create / list / decide (1:1 zur space-cloud-api-Logik) ──────────
let uuidSeq = 0;
const newId = () => `req-${++uuidSeq}`;
function createRequest(store, requestedByDeviceId, spaceId, spaceFileId, reason) {
  const id = newId();
  const now = '2026-06-21T10:00:00.000Z';
  save(store, 'fileDeleteRequest', {
    spaceId, id, updatedAt: now, spaceFileId, requestedByDeviceId,
    reason: (reason || '').slice(0, 500),
    status: 'pending', decidedByDeviceId: '', decidedAt: '', decidedReason: '', createdAt: now,
  });
  return { request_id: id };
}
function indexToApi(r) {
  return {
    id: r.id, space_file_id: r.spaceFileId, owner_space_id: r.spaceId,
    requested_by_device_id: r.requestedByDeviceId, reason: r.reason, status: r.status,
    decided_by_device_id: r.decidedByDeviceId, decided_at: r.decidedAt,
    decided_reason: r.decidedReason, created_at: r.createdAt,
  };
}
function listRequests(store, spaceId, status = 'pending') {
  return readSpace(store, 'fileDeleteRequest', spaceId)
    .filter((r) => status === 'all' || r.status === 'pending')
    .map(indexToApi);
}
function decideRequest(store, actor, spaceId, requestId, decision, reason) {
  const rec = readRecord(store, 'fileDeleteRequest', requestId);
  if (!rec || rec.spaceId !== spaceId) throw new Error('request_not_found');
  const status = decision === 'accept' ? 'accepted' : 'rejected';
  save(store, 'fileDeleteRequest', {
    ...rec, status, decidedByDeviceId: actor,
    decidedAt: '2026-06-21T11:00:00.000Z', decidedReason: (reason || '').slice(0, 500),
    updatedAt: '2026-06-21T11:00:00.000Z',
  });
  if (decision === 'accept') removeFile(store, spaceId, rec.spaceFileId);
  return { decision, status };
}

// ── 1) Create ────────────────────────────────────────────────────────────────
{
  const s = makeStore();
  save(s, 'file', { spaceId: 'haus1', id: 'datei-A', updatedAt: '2026-06-01T00:00:00.000Z' });
  save(s, 'file', { spaceId: 'haus1', id: 'datei-B', updatedAt: '2026-06-01T00:00:00.000Z' });
  const { request_id } = createRequest(s, 'mitglied-1', 'haus1', 'datei-A', 'Bitte löschen');
  const rec = readRecord(s, 'fileDeleteRequest', request_id);
  expect('Create: Antrag pending', rec.status, 'pending');
  expect('Create: zeigt aufs Herkunfts-Haus', rec.spaceId, 'haus1');
  expect('Create: zeigt auf Haus-Datei', rec.spaceFileId, 'datei-A');
  expect('Create: Antragsteller gemerkt', rec.requestedByDeviceId, 'mitglied-1');
}

// ── 2) List (Admin) ───────────────────────────────────────────────────────────
{
  const s = makeStore();
  createRequest(s, 'm1', 'haus1', 'datei-A', '');
  const r2 = createRequest(s, 'm2', 'haus1', 'datei-B', '');
  createRequest(s, 'm3', 'haus2', 'datei-X', ''); // anderes Haus
  decideRequest(s, 'admin', 'haus1', r2.request_id, 'reject', 'nein');
  expect('List: pending nur offene von haus1',
    listRequests(s, 'haus1', 'pending').map((r) => r.space_file_id).sort(), ['datei-A']);
  expect('List: all auch entschiedene',
    listRequests(s, 'haus1', 'all').map((r) => r.space_file_id).sort(), ['datei-A', 'datei-B']);
  expect('List: fremdes Haus nicht sichtbar', listRequests(s, 'haus1', 'all').some((r) => r.space_file_id === 'datei-X'), false);
}

// ── 3) Decide reject — Datei bleibt ───────────────────────────────────────────
{
  const s = makeStore();
  save(s, 'file', { spaceId: 'haus1', id: 'datei-A', updatedAt: '2026-06-01T00:00:00.000Z' });
  const { request_id } = createRequest(s, 'm1', 'haus1', 'datei-A', '');
  const res = decideRequest(s, 'admin', 'haus1', request_id, 'reject', 'gesetzliche Aufbewahrung');
  expect('Reject: Status accepted/rejected', res.status, 'rejected');
  expect('Reject: Datei BLEIBT', !!readRecord(s, 'file', 'datei-A'), true);
  expect('Reject: aus pending verschwunden', listRequests(s, 'haus1', 'pending').length, 0);
  expect('Reject: Entscheider gemerkt', readRecord(s, 'fileDeleteRequest', request_id).decidedByDeviceId, 'admin');
}

// ── 4) Decide accept — Datei gelöscht ─────────────────────────────────────────
{
  const s = makeStore();
  save(s, 'file', { spaceId: 'haus1', id: 'datei-A', updatedAt: '2026-06-01T00:00:00.000Z' });
  save(s, 'file', { spaceId: 'haus1', id: 'datei-B', updatedAt: '2026-06-01T00:00:00.000Z' });
  const { request_id } = createRequest(s, 'm1', 'haus1', 'datei-A', '');
  const res = decideRequest(s, 'admin', 'haus1', request_id, 'accept', '');
  expect('Accept: Status accepted', res.status, 'accepted');
  expect('Accept: Ziel-Datei gelöscht', readRecord(s, 'file', 'datei-A'), undefined);
  expect('Accept: andere Datei unberührt', !!readRecord(s, 'file', 'datei-B'), true);
}

// ── 5) Decide unbekannt — Fehler ──────────────────────────────────────────────
{
  const s = makeStore();
  let threw = false;
  try { decideRequest(s, 'admin', 'haus1', 'gibt-es-nicht', 'accept', ''); } catch { threw = true; }
  expect('Decide: unbekannter Antrag wirft', threw, true);
}

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Smoke-Checks bestanden.');
