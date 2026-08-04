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

// ── 524ct: Reorder-robuste Capture (planSpaceProviderChainSecrets, 1:1-Nachbau) ──
// BUG (Befund Review 524cs): Der Haus-Geheimnis-Store ist die EINZIGE client-seitige
// Quelle der Haus-Provider-Kette (getSpaceFolderProviderChain + Seeding lesen ihn).
// Bisher wurde ein Slot nur geschrieben, wenn ein Secret eingegeben war — beim Reorder
// einer Mehr-Anbieter-Kette mit MASKIERTEN (leeren) Secrets blieb die Position↔Anbieter-
// Zuordnung stale und die bewegte Position verlor Config+Secret. FIX: ein nicht neu
// eingetipptes Geheimnis FOLGT seinem Anbieter (Identität endpoint/bucket bzw.
// url/username) auf die neue Position; die Soll-Records werden UNBEDINGT geschrieben.
function extractNonSecretConfig(provider, config) {
  if (!config || typeof config !== 'object') return undefined;
  const secretFields = new Set(FIELDS[provider] ?? []);
  const out = {};
  for (const [k, v] of Object.entries(config)) {
    if (secretFields.has(k)) continue;
    if (v === undefined || v === null || v === '') continue;
    out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}
function spaceProviderIdentity(provider, config) {
  const c = config && typeof config === 'object' ? config : {};
  const s = (v) => (v === undefined || v === null ? '' : String(v));
  switch (provider) {
    case 'custom-s3': return `custom-s3|${s(c.endpoint)}|${s(c.region)}|${s(c.bucket)}|${s(c.accessKey)}`;
    case 'webdav': return `webdav|${s(c.url)}|${s(c.username)}`;
    default: return `${provider}|${Object.keys(c).sort().map((k) => `${k}=${s(c[k])}`).join('&')}`;
  }
}
function findCarrySecret(existing, consumed, provider, nonSecretConfig, position) {
  const wantId = spaceProviderIdentity(provider, nonSecretConfig);
  for (const r of existing) {
    if (consumed.has(r.id) || r.provider !== provider) continue;
    if (spaceProviderIdentity(r.provider, r.config) === wantId) return r;
  }
  for (const r of existing) {
    if (consumed.has(r.id) || r.provider !== provider) continue;
    if (r.position === position) return r;
  }
  return null;
}
// Anbieter ohne Zugangsdaten bekommen trotzdem einen Slot — sonst verschwände ihr
// Ketten-Eintrag beim Speichern (dieser Store IST die Haus-Kette). „Eigener PC"
// speichert in einen Ordner auf der Platte des Verwalter-PCs.
const SECRETLESS_PROVIDERS = new Set(['aregoland-desktop']);
function planSpaceProviderChainSecrets({ spaceId, folderId, existing, inputProviders, resultProviders, nowIso }) {
  const consumed = new Set();
  const keep = new Set();
  const save = [];
  for (const p of resultProviders) {
    const recId = id(spaceId, folderId, p.position);
    const input = inputProviders[p.position];
    const nonSecret = extractNonSecretConfig(p.provider, input?.config);
    const freshSecret = extractProviderSecrets(p.provider, input?.config);
    const match = findCarrySecret(existing, consumed, p.provider, nonSecret, p.position);
    if (match) consumed.add(match.id);
    const secrets = freshSecret ?? match?.secrets ?? (SECRETLESS_PROVIDERS.has(p.provider) ? {} : null);
    if (!secrets) continue;
    keep.add(recId);
    save.push({ id: recId, spaceId, folderId, position: p.position, provider: p.provider, secrets, config: nonSecret ?? match?.config, updatedAt: nowIso });
  }
  const removeIds = [];
  const removed = [];
  for (const rec of existing) {
    if (keep.has(rec.id)) continue;
    removeIds.push(rec.id);
    removed.push({ folderId: rec.folderId, position: rec.position });
  }
  return { save, removeIds, removed };
}
const mkFull = (spaceId, folderId, position, provider, secrets, config, updatedAt) =>
  ({ id: id(spaceId, folderId, position), spaceId, folderId, position, provider, secrets, config, updatedAt });

{
  const T0 = '2026-06-20T10:00:00.000Z';
  const NOW = '2026-06-21T12:00:00.000Z';
  // Zwei-Anbieter-Kette: S3 (bucketA) @0, WebDAV (nc1) @1.
  const s3Cfg = { endpoint: 'https://s3.example', region: 'eu', bucket: 'bucketA', accessKey: 'AK' };
  const davCfg = { url: 'https://nc.example/dav', username: 'nc1' };
  const existing = [
    mkFull('sA', 'f1', 0, 'custom-s3', { secretKey: 'S3SECRET' }, s3Cfg, T0),
    mkFull('sA', 'f1', 1, 'webdav', { password: 'DAVPASS' }, davCfg, T0),
  ];

  // REORDER mit MASKIERTEN Secrets: WebDAV nach @0, S3 nach @1 — Editor sendet die
  // non-secret Config (Identitäts-Felder vorhanden), aber KEIN Secret.
  const plan = planSpaceProviderChainSecrets({
    spaceId: 'sA', folderId: 'f1', existing,
    inputProviders: [{ provider: 'webdav', config: { ...davCfg } }, { provider: 'custom-s3', config: { ...s3Cfg } }],
    resultProviders: [{ position: 0, provider: 'webdav' }, { position: 1, provider: 'custom-s3' }],
    nowIso: NOW,
  });
  const at = (pos) => plan.save.find((r) => r.position === pos);
  expect('Reorder: @0 ist jetzt WebDAV', at(0)?.provider, 'webdav');
  expect('Reorder: WebDAV-Secret folgt auf @0', at(0)?.secrets.password, 'DAVPASS');
  expect('Reorder: WebDAV-Config folgt auf @0', at(0)?.config.username, 'nc1');
  expect('Reorder: @1 ist jetzt S3', at(1)?.provider, 'custom-s3');
  expect('Reorder: S3-Secret folgt auf @1', at(1)?.secrets.secretKey, 'S3SECRET');
  expect('Reorder: S3-Config folgt auf @1', at(1)?.config.bucket, 'bucketA');
  expect('Reorder: nichts entfernt (beide Positionen bleiben)', plan.removeIds, []);
  expect('Reorder: Records unbedingt geschrieben (2)', plan.save.length, 2);

  // Single-Provider-Re-Save mit maskiertem Secret → Secret bleibt erhalten, Config aktuell.
  const single = planSpaceProviderChainSecrets({
    spaceId: 'sA', folderId: 'f1',
    existing: [mkFull('sA', 'f1', 0, 'webdav', { password: 'KEEP' }, davCfg, T0)],
    inputProviders: [{ provider: 'webdav', config: { url: davCfg.url, username: 'nc1-renamed' } }],
    resultProviders: [{ position: 0, provider: 'webdav' }],
    nowIso: NOW,
  });
  expect('Re-Save: Secret behalten', single.save[0]?.secrets.password, 'KEEP');
  expect('Re-Save: Config aktualisiert', single.save[0]?.config.username, 'nc1-renamed');

  // Kette kürzen [S3@0, DAV@1] → [S3@0]: DAV-Slot entfernt, S3 bleibt.
  const shorten = planSpaceProviderChainSecrets({
    spaceId: 'sA', folderId: 'f1', existing,
    inputProviders: [{ provider: 'custom-s3', config: { ...s3Cfg } }],
    resultProviders: [{ position: 0, provider: 'custom-s3' }],
    nowIso: NOW,
  });
  expect('Kürzen: S3 @0 bleibt mit Secret', shorten.save.find((r) => r.position === 0)?.secrets.secretKey, 'S3SECRET');
  expect('Kürzen: WebDAV-Slot entfernt', shorten.removeIds, ['sA:f1:1']);

  // Neu-Eingabe für bewegten Anbieter: frisches Secret gewinnt, alte Position aufgeräumt.
  const retyped = planSpaceProviderChainSecrets({
    spaceId: 'sA', folderId: 'f1', existing,
    inputProviders: [{ provider: 'webdav', config: { ...davCfg, password: 'NEWPASS' } }, { provider: 'custom-s3', config: { ...s3Cfg } }],
    resultProviders: [{ position: 0, provider: 'webdav' }, { position: 1, provider: 'custom-s3' }],
    nowIso: NOW,
  });
  expect('Neu-Eingabe: frisches WebDAV-Secret @0', retyped.save.find((r) => r.position === 0)?.secrets.password, 'NEWPASS');
  expect('Neu-Eingabe: S3-Secret folgt @1', retyped.save.find((r) => r.position === 1)?.secrets.secretKey, 'S3SECRET');

  // Brand-neuer Anbieter ohne Secret → kein Record (keine Phantom-Kette).
  const noSecret = planSpaceProviderChainSecrets({
    spaceId: 'sA', folderId: 'f2', existing: [],
    inputProviders: [{ provider: 'custom-s3', config: { endpoint: 'e', bucket: 'b', accessKey: 'a' } }],
    resultProviders: [{ position: 0, provider: 'custom-s3' }],
    nowIso: NOW,
  });
  expect('Ohne Secret: kein Record geschrieben', noSecret.save.length, 0);

  // „Eigener PC": kein Geheimnis, aber trotzdem ein Slot — sonst wäre der
  // Ketten-Eintrag nach dem Speichern weg (dieser Store ist die Haus-Kette).
  // Die Geräte-Bindung reist als non-secret Config mit.
  const desktopNew = planSpaceProviderChainSecrets({
    spaceId: 'sA', folderId: 'f3', existing: [],
    inputProviders: [{ provider: 'aregoland-desktop', config: { desktop_device_id: 'AL-PC1' } }],
    resultProviders: [{ position: 0, provider: 'aregoland-desktop' }],
    nowIso: NOW,
  });
  expect('Eigener PC: Slot entsteht ohne Geheimnis', desktopNew.save.length, 1);
  expect('Eigener PC: leerer Geheimnis-Topf', desktopNew.save[0]?.secrets, {});
  expect('Eigener PC: Bindung in der Config', desktopNew.save[0]?.config?.desktop_device_id, 'AL-PC1');

  // Re-Save derselben Kette (Editor schickt die Config zurück): Slot bleibt,
  // Bindung bleibt — nichts wird weggeprunt.
  const desktopAgain = planSpaceProviderChainSecrets({
    spaceId: 'sA', folderId: 'f3', existing: desktopNew.save,
    inputProviders: [{ provider: 'aregoland-desktop', config: { desktop_device_id: 'AL-PC1' } }],
    resultProviders: [{ position: 0, provider: 'aregoland-desktop' }],
    nowIso: NOW,
  });
  expect('Eigener PC: Re-Save behält den Slot', desktopAgain.removeIds, []);
  expect('Eigener PC: Re-Save behält die Bindung', desktopAgain.save[0]?.config?.desktop_device_id, 'AL-PC1');

  // Gemischte Kette [eigener PC @0, S3 @1]: beide Slots stehen.
  const mixed = planSpaceProviderChainSecrets({
    spaceId: 'sA', folderId: 'f4', existing: [],
    inputProviders: [
      { provider: 'aregoland-desktop', config: { desktop_device_id: 'AL-PC1' } },
      { provider: 'custom-s3', config: { ...s3Cfg, secretKey: 'S3SECRET' } },
    ],
    resultProviders: [{ position: 0, provider: 'aregoland-desktop' }, { position: 1, provider: 'custom-s3' }],
    nowIso: NOW,
  });
  expect('Misch-Kette: beide Slots', mixed.save.map((r) => r.provider), ['aregoland-desktop', 'custom-s3']);
}

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALLE GRÜN');
process.exit(failed ? 1 : 0);
