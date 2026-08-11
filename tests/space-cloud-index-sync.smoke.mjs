// Aufgabe 524a A5 — Smoke-Test für den Haus-Wolke-Metadaten-Index über die
// Haus-Sync. Der echte Modul-Code (`space-cloud-index-sync.ts`) hängt an
// localStorage, loadIdentity/loadSpaces und der libsignal-Haus-Sync — in Node
// nicht nachstellbar. Dieser Test prüft (wie die 418f-/418w-Smokes) die NEUE
// reine Logik, indem er sie eigenständig nachbildet:
//
//   1) Diskriminator: ein `space-cloud-index`-Payload wird erkannt, ein
//      Voll-Sync-, Ordner-Schlüssel- und Delegations-Payload NICHT.
//   2) LWW-Merge: ein jüngerer Record ersetzt den älteren, ein älterer wird
//      abgewiesen (kein Stale-Overwrite).
//   3) Tombstone/Resurrection: ein entfernter Record wird nicht durch einen
//      gleich-alten/älteren Schnappschuss wiederbelebt; ein nachweislich
//      jüngerer Record überholt die Lösch-Notiz und lebt wieder.
//   4) Schnappschuss-Merge: per-Haus gefiltert, Lösch-Notizen verdecken lokale
//      Einträge.
//
// ACHTUNG (944b): Punkt 3+4 modellieren die LOKALE Wirkung einer Lösch-Notiz.
// EINGEHENDE Lösch-Notizen nimmt das echte Modul seither NICHT mehr an — eine
// Löschung braucht auf dem Draht einen unterschriebenen Nachweis. Wer das
// Empfangs-Verhalten prüfen will, nimmt `space-cloud-index-tombstones.smoke.mjs`
// (fährt den echten Modul-Code).
//
// Lauf:  node tests/space-cloud-index-sync.smoke.mjs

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

// ── Diskriminator (1:1-Nachbau von isSpaceCloudIndexMessage) ─────────────────
const isSpaceCloudIndexMessage = (p) =>
  !!p && typeof p === 'object' && p.kind === 'space-cloud-index';

expect('Diskriminator: index-Payload erkannt',
  isSpaceCloudIndexMessage({ kind: 'space-cloud-index', op: 'add', space_id: 's1' }), true);
expect('Diskriminator: Voll-Sync NICHT (kein kind)',
  isSpaceCloudIndexMessage({ space_id: 's1', name: 'Haus' }), false);
expect('Diskriminator: Ordner-Schlüssel NICHT',
  isSpaceCloudIndexMessage({ kind: 'cloud-folder-key', space_id: 's1' }), false);
expect('Diskriminator: Delegation NICHT',
  isSpaceCloudIndexMessage({ kind: 'cloud-delegation', space_id: 's1' }), false);

// ── Minimal-Store mit LWW + Tombstones (Nachbau der Kernlogik) ───────────────
const ts = (u) => (u ? Date.parse(u) || 0 : 0);

function makeStore() {
  return { records: [], tombstones: {} }; // tombstones: id -> deletedAtMs
}
function isResurrection(store, id, recordTsMs) {
  const at = store.tombstones[id] ?? 0;
  return at > 0 && at >= recordTsMs;
}
function save(store, rec) {
  if (isResurrection(store, rec.id, ts(rec.updatedAt))) return false;
  const idx = store.records.findIndex((r) => r.id === rec.id);
  if (idx >= 0) {
    if (ts(store.records[idx].updatedAt) >= ts(rec.updatedAt)) return false;
    store.records[idx] = rec;
  } else {
    store.records.push(rec);
  }
  delete store.tombstones[rec.id];
  return true;
}
function remove(store, id, deletedAtMs) {
  if (!(store.tombstones[id] >= deletedAtMs)) store.tombstones[id] = deletedAtMs;
  const before = store.records.length;
  store.records = store.records.filter((r) => r.id !== id);
  return store.records.length !== before;
}
const readSpace = (store, spaceId) => store.records.filter((r) => r.spaceId === spaceId);

// 2) LWW
{
  const s = makeStore();
  save(s, { spaceId: 's1', id: 'f1', name: 'Alt', updatedAt: '2026-01-01T00:00:00.000Z' });
  const newerAccepted = save(s, { spaceId: 's1', id: 'f1', name: 'Neu', updatedAt: '2026-02-01T00:00:00.000Z' });
  const olderRejected = save(s, { spaceId: 's1', id: 'f1', name: 'Veraltet', updatedAt: '2025-12-01T00:00:00.000Z' });
  expect('LWW: jüngerer akzeptiert', newerAccepted, true);
  expect('LWW: älterer abgewiesen', olderRejected, false);
  expect('LWW: Endstand = Neu', readSpace(s, 's1')[0].name, 'Neu');
}

// 3) Tombstone / Resurrection
{
  const s = makeStore();
  save(s, { spaceId: 's1', id: 'f2', name: 'X', updatedAt: '2026-03-01T00:00:00.000Z' });
  remove(s, 'f2', Date.parse('2026-03-02T00:00:00.000Z'));
  // Gleich-alter/älterer Schnappschuss-Eintrag darf NICHT wiederbeleben.
  const resurrected = save(s, { spaceId: 's1', id: 'f2', name: 'X', updatedAt: '2026-03-01T00:00:00.000Z' });
  expect('Tombstone: keine Wiederbelebung durch alten Eintrag', resurrected, false);
  expect('Tombstone: Store bleibt leer', readSpace(s, 's1').length, 0);
  // Nachweislich jüngerer Eintrag überholt die Lösch-Notiz (legitimes Neu-Anlegen).
  const revived = save(s, { spaceId: 's1', id: 'f2', name: 'Y', updatedAt: '2026-03-03T00:00:00.000Z' });
  expect('Tombstone: jüngerer Eintrag lebt wieder', revived, true);
  expect('Tombstone: Endstand = Y', readSpace(s, 's1')[0].name, 'Y');
}

// 4) Schnappschuss-Merge: per-Haus-Filter + Lösch-Notiz verdeckt lokal
{
  const s = makeStore();
  save(s, { spaceId: 's1', id: 'a', name: 'A', updatedAt: '2026-01-01T00:00:00.000Z' });
  save(s, { spaceId: 's2', id: 'b', name: 'B', updatedAt: '2026-01-01T00:00:00.000Z' });
  // Fremder Schnappschuss von s1: neuer Record c + Lösch-Notiz für a.
  const snapshotRecords = [{ spaceId: 's1', id: 'c', name: 'C', updatedAt: '2026-04-01T00:00:00.000Z' }];
  const snapshotTombstones = { a: Date.parse('2026-05-01T00:00:00.000Z') };
  for (const [id, at] of Object.entries(snapshotTombstones)) {
    if (!(s.tombstones[id] >= at)) s.tombstones[id] = at;
  }
  for (const rec of snapshotRecords) save(s, rec);
  // Verdeckte lokale Einträge entfernen (pruneTombstoned-Nachbau).
  s.records = s.records.filter((r) => !isResurrection(s, r.id, ts(r.updatedAt)));
  expect('Snapshot: s1 hat c, a verdeckt', readSpace(s, 's1').map((r) => r.id).sort(), ['c']);
  expect('Snapshot: s2 unberührt', readSpace(s, 's2').map((r) => r.id), ['b']);
}

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Smoke-Checks bestanden.');
