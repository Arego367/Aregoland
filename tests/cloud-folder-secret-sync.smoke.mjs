// Aufgabe 524ax — Smoke-Test für den client-seitigen Ordner-Anbieter-Geheimnis-
// Speicher (cloud-folder-secret-sync.ts). Der echte Modul-Code hängt an
// localStorage + der device-sync-P2P-Verteilung — in Node nicht nachstellbar.
// Dieser Test bildet (wie die sibling-Smokes) die NEUE reine Logik 1:1 nach:
//
//   1) extractProviderSecrets: nur die geheimen Felder je Provider; leeres/fehlendes
//      Secret -> null (= „behalten", kein Überschreiben); Nicht-Cred-Provider -> null.
//   2) LWW-Merge: jüngerer Record ersetzt, älterer wird abgewiesen (kein Stale-Overwrite).
//   3) Tombstone/Resurrection: ein entferntes Geheimnis wird nicht durch einen
//      gleich-alten/älteren Schnappschuss wiederbelebt; ein jüngerer Record überholt.
//   4) Prune-on-shorten: fällt eine Kettenposition weg, wird ihr Geheimnis entfernt;
//      eine noch vorhandene Position (ohne Neu-Eingabe) bleibt erhalten.
//   5) Snapshot-Merge: Lösch-Notizen verdecken lokale Einträge.
//
// Lauf:  node tests/cloud-folder-secret-sync.smoke.mjs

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

// ── 1:1-Nachbau extractProviderSecrets ───────────────────────────────────────
const FIELDS = {
  'custom-s3': ['secretKey'],
  'webdav': ['password'],
  'sftp': ['password', 'privateKey', 'passphrase'],
};
function extractProviderSecrets(provider, config) {
  const fields = FIELDS[provider];
  if (!fields || !config || typeof config !== 'object') return null;
  const out = {};
  let any = false;
  for (const f of fields) {
    const v = config[f];
    if (v !== undefined && v !== null && v !== '') { out[f] = v; any = true; }
  }
  return any ? out : null;
}

expect('extract: s3 secretKey',
  extractProviderSecrets('custom-s3', { endpoint: 'e', accessKey: 'a', secretKey: 'S' }), { secretKey: 'S' });
expect('extract: webdav password',
  extractProviderSecrets('webdav', { url: 'u', username: 'n', password: 'P' }), { password: 'P' });
expect('extract: sftp alle Secret-Felder',
  extractProviderSecrets('sftp', { host: 'h', username: 'n', password: 'P', privateKey: 'K', passphrase: 'X' }),
  { password: 'P', privateKey: 'K', passphrase: 'X' });
expect('extract: leeres Passwort -> null (behalten)',
  extractProviderSecrets('webdav', { url: 'u', username: 'n', password: '' }), null);
expect('extract: kein Secret-Feld -> null',
  extractProviderSecrets('custom-s3', { endpoint: 'e', accessKey: 'a' }), null);
expect('extract: Account-/OAuth-Provider ohne Cred -> null',
  extractProviderSecrets('google-drive', { account_id: 'x' }), null);

// ── Minimal-Store mit LWW + Tombstones (Nachbau der Kernlogik) ───────────────
const ts = (u) => (u ? Date.parse(u) || 0 : 0);
function makeStore() { return { records: [], tombstones: {} }; }
function isResurrection(store, id, recTsMs) {
  const at = store.tombstones[id] ?? 0;
  return at > 0 && at >= recTsMs;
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
function remove(store, id, atMs) {
  store.tombstones[id] = atMs;
  const before = store.records.length;
  store.records = store.records.filter((r) => r.id !== id);
  return store.records.length !== before;
}
const mkRec = (folderId, position, provider, secrets, updatedAt) =>
  ({ id: `${folderId}:${position}`, folderId, position, provider, secrets, updatedAt });

// 2) LWW
{
  const s = makeStore();
  save(s, mkRec('f1', 0, 'webdav', { password: 'old' }, '2026-06-20T10:00:00.000Z'));
  const younger = save(s, mkRec('f1', 0, 'webdav', { password: 'new' }, '2026-06-20T11:00:00.000Z'));
  const older = save(s, mkRec('f1', 0, 'webdav', { password: 'stale' }, '2026-06-20T09:00:00.000Z'));
  expect('LWW: jüngerer akzeptiert', younger, true);
  expect('LWW: älterer abgewiesen', older, false);
  expect('LWW: Endwert = neu', s.records[0].secrets.password, 'new');
}

// 3) Tombstone / Resurrection
{
  const s = makeStore();
  save(s, mkRec('f1', 0, 'custom-s3', { secretKey: 'S' }, '2026-06-20T10:00:00.000Z'));
  remove(s, 'f1:0', Date.parse('2026-06-20T12:00:00.000Z'));
  const stale = save(s, mkRec('f1', 0, 'custom-s3', { secretKey: 'S' }, '2026-06-20T11:00:00.000Z'));
  expect('Tombstone: älterer Record bleibt gelöscht', stale, false);
  expect('Tombstone: Store leer', s.records.length, 0);
  const revive = save(s, mkRec('f1', 0, 'custom-s3', { secretKey: 'S2' }, '2026-06-20T13:00:00.000Z'));
  expect('Resurrection: jüngerer Record überholt Lösch-Notiz', revive, true);
  expect('Resurrection: Wert wieder da', s.records[0]?.secrets.secretKey, 'S2');
}

// 4) Prune-on-shorten (Nachbau pruneFolderProviderSecrets)
function prune(store, folderId, keepIds, atMs) {
  const prefix = `${folderId}:`;
  for (const rec of [...store.records]) {
    if (rec.id.startsWith(prefix) && !keepIds.has(rec.id)) remove(store, rec.id, atMs);
  }
}
{
  const s = makeStore();
  save(s, mkRec('f1', 0, 'custom-s3', { secretKey: 'S0' }, '2026-06-20T10:00:00.000Z'));
  save(s, mkRec('f1', 1, 'webdav', { password: 'P1' }, '2026-06-20T10:00:00.000Z'));
  save(s, mkRec('f2', 0, 'sftp', { password: 'PX' }, '2026-06-20T10:00:00.000Z'));
  // Kette von f1 auf eine Position gekürzt -> nur f1:0 bleibt; f2 ist ein anderer Ordner.
  prune(s, 'f1', new Set(['f1:0']), Date.parse('2026-06-20T12:00:00.000Z'));
  expect('Prune: gekürzte Position entfernt', s.records.find((r) => r.id === 'f1:1'), undefined);
  expect('Prune: erhaltene Position bleibt', s.records.find((r) => r.id === 'f1:0')?.secrets.secretKey, 'S0');
  expect('Prune: fremder Ordner unberührt', s.records.find((r) => r.id === 'f2:0')?.secrets.password, 'PX');
}

// 5) Snapshot-Merge: fremde Lösch-Notiz verdeckt lokalen Eintrag
{
  const s = makeStore();
  save(s, mkRec('f1', 0, 'webdav', { password: 'local' }, '2026-06-20T10:00:00.000Z'));
  // Eingehender Snapshot trägt eine Lösch-Notiz, die jünger ist als der lokale Record.
  const incomingTombstones = { 'cloud_folder_secret': { 'f1:0': Date.parse('2026-06-20T11:00:00.000Z') } };
  for (const [, set] of Object.entries(incomingTombstones)) {
    for (const [id, at] of Object.entries(set)) {
      store_merge_tombstone(s, id, at);
    }
  }
  // pruneTombstoned: lokale Einträge entfernen, die eine Lösch-Notiz verdecken.
  s.records = s.records.filter((r) => !isResurrection(s, r.id, ts(r.updatedAt)));
  expect('Snapshot: lokaler Eintrag von fremder Lösch-Notiz verdeckt entfernt', s.records.length, 0);
}
function store_merge_tombstone(store, id, at) {
  store.tombstones[id] = Math.max(store.tombstones[id] ?? 0, at);
}

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALLE GRÜN');
process.exit(failed ? 1 : 0);
