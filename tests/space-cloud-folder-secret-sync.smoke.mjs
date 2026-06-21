// Aufgabe 524bi — Smoke-Test für den client-seitigen HAUS-Anbieter-Geheimnis-
// Speicher (space-cloud-folder-secret-sync.ts). Der echte Modul-Code hängt an
// localStorage + der Haus-Sync-P2P-Verteilung (ECIES) — in Node nicht nachstellbar.
// Dieser Test bildet (wie die sibling-Smokes) die NEUE reine Logik 1:1 nach:
//
//   1) Haus-skopierte id: `${spaceId}:${folderId}:${position}` (anders als die
//      Nutzer-Wolke, die nur `${folderId}:${position}` nutzt) — zwei Häuser mit
//      gleichem Ordner/Position kollidieren NICHT.
//   2) extractProviderSecrets (Wiederverwendung aus der Nutzer-Wolke): nur die
//      geheimen Felder; leeres/fehlendes Secret -> null (= behalten).
//   3) LWW-Merge + Tombstone/Resurrection (Brücken-Geräte gleichen ab).
//   4) Prune-on-shorten: fällt eine Kettenposition weg, wird ihr Geheimnis entfernt;
//      eine noch vorhandene Position bleibt; FREMDES Haus unberührt.
//   5) listBridgeDeviceIds: Gründer + CAP_MANAGE-Verwalter (issuedDeviceIds),
//      dedupliziert, ohne den Server-Pseudo ('aregoland').
//   6) Wire-Diskriminator: isSpaceFolderProviderSecretMessage erkennt nur `kind`.
//
// Lauf:  node tests/space-cloud-folder-secret-sync.smoke.mjs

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

// ── id-Schema (Haus-skopiert) ───────────────────────────────────────────────
const id = (spaceId, folderId, position) => `${spaceId}:${folderId}:${position}`;
expect('id: Haus-skopiert', id('sA', 'f1', 0), 'sA:f1:0');
expect('id: zweites Haus kollidiert nicht', id('sB', 'f1', 0) !== id('sA', 'f1', 0), true);

// ── 1:1-Nachbau extractProviderSecrets ───────────────────────────────────────
const FIELDS = { 'custom-s3': ['secretKey'], 'webdav': ['password'], 'sftp': ['password', 'privateKey', 'passphrase'] };
function extractProviderSecrets(provider, config) {
  const fields = FIELDS[provider];
  if (!fields || !config || typeof config !== 'object') return null;
  const out = {}; let any = false;
  for (const f of fields) {
    const v = config[f];
    if (v !== undefined && v !== null && v !== '') { out[f] = v; any = true; }
  }
  return any ? out : null;
}
expect('extract: s3 secretKey', extractProviderSecrets('custom-s3', { endpoint: 'e', accessKey: 'a', secretKey: 'S' }), { secretKey: 'S' });
expect('extract: leeres Passwort -> null (behalten)', extractProviderSecrets('webdav', { url: 'u', username: 'n', password: '' }), null);
expect('extract: Account-Provider ohne Cred -> null', extractProviderSecrets('aregoland-hetzner', {}), null);

// ── Minimal-Store mit LWW + Tombstones (Nachbau der Kernlogik) ───────────────
const ts = (u) => (u ? Date.parse(u) || 0 : 0);
function makeStore() { return { records: [], tombstones: {} }; }
function isResurrection(store, rid, recTsMs) {
  const at = store.tombstones[rid] ?? 0;
  return at > 0 && at >= recTsMs;
}
function save(store, rec) {
  if (isResurrection(store, rec.id, ts(rec.updatedAt))) return false;
  const idx = store.records.findIndex((r) => r.id === rec.id);
  if (idx >= 0) {
    if (ts(store.records[idx].updatedAt) >= ts(rec.updatedAt)) return false;
    store.records[idx] = rec;
  } else { store.records.push(rec); }
  delete store.tombstones[rec.id];
  return true;
}
function remove(store, rid, atMs) {
  store.tombstones[rid] = atMs;
  const before = store.records.length;
  store.records = store.records.filter((r) => r.id !== rid);
  return store.records.length !== before;
}
const mkRec = (spaceId, folderId, position, provider, secrets, updatedAt) =>
  ({ id: id(spaceId, folderId, position), spaceId, folderId, position, provider, secrets, updatedAt });

// 3) LWW + Tombstone/Resurrection
{
  const s = makeStore();
  save(s, mkRec('sA', 'f1', 0, 'webdav', { password: 'old' }, '2026-06-20T10:00:00.000Z'));
  expect('LWW: jüngerer akzeptiert', save(s, mkRec('sA', 'f1', 0, 'webdav', { password: 'new' }, '2026-06-20T11:00:00.000Z')), true);
  expect('LWW: älterer abgewiesen', save(s, mkRec('sA', 'f1', 0, 'webdav', { password: 'stale' }, '2026-06-20T09:00:00.000Z')), false);
  expect('LWW: Endwert = neu', s.records[0].secrets.password, 'new');
  remove(s, 'sA:f1:0', Date.parse('2026-06-20T12:00:00.000Z'));
  expect('Tombstone: älterer Record bleibt gelöscht', save(s, mkRec('sA', 'f1', 0, 'webdav', { password: 'z' }, '2026-06-20T11:30:00.000Z')), false);
  expect('Resurrection: jüngerer Record überholt Lösch-Notiz', save(s, mkRec('sA', 'f1', 0, 'webdav', { password: 'rev' }, '2026-06-20T13:00:00.000Z')), true);
}

// 4) Prune-on-shorten (Nachbau pruneSpaceFolderProviderSecrets, Haus-skopiert)
function prune(store, spaceId, folderId, keepIds, atMs) {
  const prefix = `${spaceId}:${folderId}:`;
  for (const rec of [...store.records]) {
    if (rec.id.startsWith(prefix) && !keepIds.has(rec.id)) remove(store, rec.id, atMs);
  }
}
{
  const s = makeStore();
  save(s, mkRec('sA', 'f1', 0, 'custom-s3', { secretKey: 'S0' }, '2026-06-20T10:00:00.000Z'));
  save(s, mkRec('sA', 'f1', 1, 'webdav', { password: 'P1' }, '2026-06-20T10:00:00.000Z'));
  save(s, mkRec('sB', 'f1', 0, 'sftp', { password: 'PX' }, '2026-06-20T10:00:00.000Z')); // anderes Haus, gleiche f1/0
  prune(s, 'sA', 'f1', new Set(['sA:f1:0']), Date.parse('2026-06-20T12:00:00.000Z'));
  expect('Prune: gekürzte Position entfernt', s.records.find((r) => r.id === 'sA:f1:1'), undefined);
  expect('Prune: erhaltene Position bleibt', s.records.find((r) => r.id === 'sA:f1:0')?.secrets.secretKey, 'S0');
  expect('Prune: FREMDES Haus (gleiche f1/0) unberührt', s.records.find((r) => r.id === 'sB:f1:0')?.secrets.password, 'PX');
}

// 5) listBridgeDeviceIds (Nachbau: Gründer + issuedDeviceIds, dedup, ohne 'aregoland')
function listBridgeDeviceIds(founderId, issuedDeviceIds) {
  const ids = new Set();
  if (founderId) ids.add(founderId);
  for (const d of issuedDeviceIds ?? []) if (d) ids.add(d);
  ids.delete('aregoland');
  return Array.from(ids);
}
expect('Brücken: nur Gründer', listBridgeDeviceIds('F', []), ['F']);
expect('Brücken: Gründer + zwei Verwalter', listBridgeDeviceIds('F', ['M1', 'M2']), ['F', 'M1', 'M2']);
expect('Brücken: dedupliziert Gründer in der Verwalter-Liste', listBridgeDeviceIds('F', ['F', 'M1']), ['F', 'M1']);
expect('Brücken: Server-Pseudo entfernt', listBridgeDeviceIds('F', ['aregoland', 'M1']), ['F', 'M1']);

// 6) Wire-Diskriminator
function isSpaceFolderProviderSecretMessage(p) {
  return !!p && typeof p === 'object' && p.kind === 'space-folder-secret';
}
expect('Diskriminator: eigene Nachricht', isSpaceFolderProviderSecretMessage({ kind: 'space-folder-secret', op: 'upsert' }), true);
expect('Diskriminator: Ordner-Schlüssel abgelehnt', isSpaceFolderProviderSecretMessage({ kind: 'cloud-folder-key' }), false);
expect('Diskriminator: Voll-Sync (kein kind) abgelehnt', isSpaceFolderProviderSecretMessage({ space_id: 's' }), false);

// ── 524bw: Catch-up Empfänger-Gating (isEligibleBridgeRequester, 1:1-Nachbau) ──
// SICHERHEITS-KERN: nur der Gründer antwortet, und nur an ein Gerät aus seiner
// eigenen issuedDeviceIds-Liste mit nicht abgelaufenem Grant. Ein normales Mitglied
// (nicht gelistet / Grant abgelaufen) wird abgewiesen → kann das Speicher-Geheimnis
// NICHT per request abgreifen.
function isEligibleBridgeRequester(space, policy, requesterId, myDeviceId, now) {
  if (!requesterId || requesterId === 'aregoland' || requesterId === myDeviceId) return false;
  if (!space || !space.founderId || space.founderId !== myDeviceId) return false; // nur Gründer
  if (!policy) return false;
  if (!policy.issuedDeviceIds.includes(requesterId)) return false;
  if (!(policy.expiresAt > now)) return false; // abgelaufen
  return true;
}
{
  const NOW = Date.parse('2026-06-21T12:00:00.000Z');
  const FUTURE = Date.parse('2026-07-01T00:00:00.000Z');
  const PAST = Date.parse('2026-06-01T00:00:00.000Z');
  const space = { id: 'sA', founderId: 'F' };
  const policy = { issuedDeviceIds: ['M1', 'M2'], expiresAt: FUTURE };

  // Gründer (me=F) beantwortet eine echte Brücke (M1) mit gültigem Grant.
  expect('Gating: gültige Brücke (M1) wird beantwortet',
    isEligibleBridgeRequester(space, policy, 'M1', 'F', NOW), true);
  // Normales Mitglied (X, nicht in issuedDeviceIds) wird ABGEWIESEN.
  expect('Gating: Nicht-Brücke (X) abgewiesen',
    isEligibleBridgeRequester(space, policy, 'X', 'F', NOW), false);
  // Abgelaufener Grant → ABGEWIESEN, auch wenn M1 gelistet ist.
  expect('Gating: abgelaufener Grant abgewiesen',
    isEligibleBridgeRequester(space, { issuedDeviceIds: ['M1'], expiresAt: PAST }, 'M1', 'F', NOW), false);
  // Antworter ist NICHT der Gründer (me=M2) → niemand wird beantwortet.
  expect('Gating: Nicht-Gründer antwortet nicht',
    isEligibleBridgeRequester(space, policy, 'M1', 'M2', NOW), false);
  // Selbst-Anfrage (requester === me) → abgewiesen.
  expect('Gating: Selbst-Anfrage abgewiesen',
    isEligibleBridgeRequester(space, policy, 'F', 'F', NOW), false);
  // Kein Policy-Merker beim Gründer → niemand wird beantwortet.
  expect('Gating: ohne Policy keine Antwort',
    isEligibleBridgeRequester(space, null, 'M1', 'F', NOW), false);
  // Server-Pseudo als Anfrager → abgewiesen.
  expect('Gating: Server-Pseudo (aregoland) abgewiesen',
    isEligibleBridgeRequester(space, { issuedDeviceIds: ['aregoland'], expiresAt: FUTURE }, 'aregoland', 'F', NOW), false);
}

// ── 524bw: Wire-Diskriminator erkennt auch die request-Nachricht ──────────────
expect('Diskriminator: request-Nachricht erkannt',
  isSpaceFolderProviderSecretMessage({ kind: 'space-folder-secret', op: 'request', space_id: 'sA', requester_id: 'M1' }), true);

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALLE GRÜN');
process.exit(failed ? 1 : 0);
