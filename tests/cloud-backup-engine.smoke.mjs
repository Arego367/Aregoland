// Aufgabe 486n/486t — Unit-Tests für den Cloud-Backup-Sicherungs-Motor + Wiederherstellung.
//
// Geprüft wird der DETERMINISTISCHE Kern (ohne echten Cloud-Bucket / CORS / Server):
//   • collectCategory / applyCategory: lokale Schlüssel sammeln und zurückschreiben
//     (inkl. dynamischer Präfixe wie aregoland_msg_*).
//   • backupObjectKey / parseBackupObjectKey: sichtbarer, parsebarer Schlüssel-Pfad
//     pro (Kachel, Inhalts-Typ, Gerät) — Round-Trip, geräte-eindeutig.
//   • pickNewestPerContentType: „neueste Änderung gewinnt" über mehrere Geräte.
//   • Voller Rundlauf runCloudBackup → (neues Gerät) → runCloudRestore über
//     injizierte In-Memory-Ports, mit Server-loser Discovery (486t: discover()
//     listet die „Cloud", kein Server-Index): Daten landen verschlüsselt „in der
//     Cloud" und kommen auf einem leeren Gerät vollständig zurück (Aras' „PC verbrennt").
//   • Inkrementell: ein zweiter Backup-Lauf ohne Änderung lädt nichts erneut hoch.
//
// Lauf:  npx tsx tests/cloud-backup-engine.smoke.mjs

// ── Browser-Globals (vor dem Import setzen) ──────────────────────────────────
const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => lsStore.set(k, String(v)),
  removeItem: (k) => lsStore.delete(k),
  clear: () => lsStore.clear(),
  key: (i) => Array.from(lsStore.keys())[i] ?? null,
  get length() { return lsStore.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) { console.log(`✗ ${label}  (erwartet ${e}, war ${a})`); failed = true; }
  else console.log(`✓ ${label}`);
};
const ok = (label, cond) => { if (!cond) { console.log(`✗ ${label}`); failed = true; } else console.log(`✓ ${label}`); };

const mod = await import('../src/app/lib/cloud-backup-engine.ts');
// 3835ax (card 10): the engine's paths and versions run in the core's cards module (card 0.134.5).
await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const {
  collectCategory, applyCategory, backupObjectKey, parseBackupObjectKey, pickNewestPerContentType,
  runCloudBackup, runCloudRestore,
  binaryObjectKey, chunkedBinaryObjectKey, parseBinaryObjectKey, registerBackupBinarySource, __clearBackupBinarySources,
  backupObjectMetaFromListing,
} = mod;

// ── 1) Pure Helfer ───────────────────────────────────────────────────────────

function mapStore(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    // `true` = wirklich abgelegt (1409g). Ein Speicher, der ablehnt, meldet
    // `false` — daran haengt, ob ein Paket als wiederhergestellt gilt.
    setItem: (k, v) => { m.set(k, String(v)); return true; },
    keys: () => Array.from(m.keys()),
    _dump: () => Object.fromEntries(m),
  };
}

const s1 = mapStore({
  aregoland_contacts: '[1]',
  aregoland_blocked: '[]',
  aregoland_msg_room1: '{"a":1}',
  aregoland_msg_room2: '{"b":2}',
  unrelated_key: 'x',
});
expect('collectCategory statische Schlüssel', collectCategory(s1, { keys: ['aregoland_contacts', 'aregoland_blocked'] }), { aregoland_contacts: '[1]', aregoland_blocked: '[]' });
expect('collectCategory Präfix-Scan', collectCategory(s1, { keys: [], prefixes: ['aregoland_msg_'] }), { aregoland_msg_room1: '{"a":1}', aregoland_msg_room2: '{"b":2}' });
expect('collectCategory leer → null', collectCategory(s1, { keys: ['aregoland_does_not_exist'] }), null);

const dst = mapStore();
applyCategory(dst, { aregoland_contacts: '[1]', aregoland_profile: { name: 'A' }, evil_key: 'nope' });
expect('applyCategory schreibt nur aregoland*-Schlüssel zurück', dst._dump(), { aregoland_contacts: '[1]', aregoland_profile: '{"name":"A"}' });

// 662-Härtung: Ein Restore-Payload darf das Konto-Geheimnis NIE setzen (es reist
// nur über die E2E-Geräte-Kopplung), Identitäts-/Anker-Schlüssel nur aus dem
// account-Paket (allowAccountKeys) — sonst könnte ein gefälschtes Cloud-Paket
// Geheimnis/Identität ersetzen (Substitutions-Angriff über den Legacy-Fallback).
const dstGuard = mapStore();
applyCategory(dstGuard, { aregoland_account_secret: 'EVIL', aregoland_identity: '{"deviceId":"x"}', aregoland_profile: '{}' });
expect('applyCategory ohne allowAccountKeys: Geheimnis+Identität übersprungen', dstGuard._dump(), { aregoland_profile: '{}' });
const dstAcct = mapStore();
applyCategory(dstAcct, { aregoland_account_secret: 'EVIL', aregoland_identity: '{"deviceId":"x"}', aregoland_eudi_hash: 'H' }, { allowAccountKeys: true });
expect('applyCategory account-Paket: Identität+Anker ja, Geheimnis NIE', dstAcct._dump(), { aregoland_identity: '{"deviceId":"x"}', aregoland_eudi_hash: 'H' });
// 2941j: Ein Gerät MIT Identität behält sie — das account-Paket eines anderen
// Geräts darf Geräte-ID und privaten Schlüssel nicht überschreiben. Leere
// Anker-Plätze füllt es weiter.
const dstLive = mapStore({ aregoland_identity: '{"deviceId":"live"}', aregoland_al_id: 'al-live' });
const liveRes = applyCategory(dstLive, { aregoland_identity: '{"deviceId":"other"}', aregoland_al_id: 'al-old', aregoland_eudi_hash: 'H' }, { allowAccountKeys: true });
expect('applyCategory account-Paket: lebende Identität bleibt, leerer Anker wird gefüllt', dstLive._dump(), { aregoland_identity: '{"deviceId":"live"}', aregoland_al_id: 'al-live', aregoland_eudi_hash: 'H' });
expect('… und das ist weder abgelehnt noch verworfen', [liveRes.rejected, liveRes.dropped], [[], []]);

// 1409g: Was der Speicher NICHT annimmt, gilt nicht als geschrieben. Vorher
// meldete `applyCategory` jeden Schlüssel als `written`, obwohl `setItem` sein
// Ergebnis wegwarf — der Mensch las das beim Zurückholen als „wiederhergestellt".
const dstVoll = {
  getItem: () => null,
  setItem: () => false, // Speicher voll: nimmt nichts an
  keys: () => [],
};
const abgelehnt = applyCategory(dstVoll, { aregoland_contacts: '[1]', aregoland_profile: '{}' });
expect('applyCategory meldet abgelehnte Schlüssel getrennt',
  { written: abgelehnt.written, rejected: abgelehnt.rejected },
  { written: [], rejected: ['aregoland_contacts', 'aregoland_profile'] });
const dstOk = mapStore();
expect('und mit Platz stehen sie unter `written`',
  applyCategory(dstOk, { aregoland_contacts: '[1]' }).written, ['aregoland_contacts']);

// Sichtbarer, parsebarer Schlüssel-Pfad (486t).
const k = backupObjectKey('Menschen', 'people', 'dev-A_123');
ok('backupObjectKey sichtbarer Pfad', k === 'Aregoland/Menschen/people.' + k.split('.')[1] + '.bkv1');
ok('backupObjectKey stabil', backupObjectKey('Menschen', 'people', 'dev-A_123') === k);
ok('backupObjectKey pro Gerät verschieden', backupObjectKey('Menschen', 'people', 'dev-A_123') !== backupObjectKey('Menschen', 'people', 'dev-B'));
expect('parseBackupObjectKey Round-Trip', parseBackupObjectKey(k), { category: 'people', deviceId: 'dev-A_123' });
ok('parseBackupObjectKey fremder Pfad → null', parseBackupObjectKey('foo/bar.txt') === null);

const newest = pickNewestPerContentType([
  { storageKey: 'k1', category: 'people', deviceId: 'a', updatedAt: '2026-01-01T00:00:00Z', sizeBytes: 1 },
  { storageKey: 'k2', category: 'people', deviceId: 'b', updatedAt: '2026-06-01T00:00:00Z', sizeBytes: 1 },
  { storageKey: 'k3', category: 'calendar', deviceId: 'a', updatedAt: '2026-03-01T00:00:00Z', sizeBytes: 1 },
]);
expect('pickNewest people = jüngste (über Geräte)', newest.get('people').storageKey, 'k2');
expect('pickNewest calendar', newest.get('calendar').storageKey, 'k3');

// ── 2) Voller Rundlauf über injizierte In-Memory-Ports (Server-lose Discovery) ─
//
// „Cloud" = Map storageKey → { bytes, updatedAt }. discover() listet sie direkt
// (wie S3 ListObjects), parst Kategorie + Gerät aus dem Pfad — KEIN Server-Index.

function makeCloud() {
  const objects = new Map();
  const p2pHidden = new Set(); // Pakete, die eine P2P-Antwort NICHT kennt (486u-Test)
  let clock = Date.parse('2026-06-17T00:00:00Z');
  return { objects, p2pHidden, tick: () => new Date(clock += 1000).toISOString() };
}

function depsFor(cloud, store, ctx, nowRef) {
  return {
    store,
    now: () => nowRef.t,
    context: () => ctx,
    ready: () => true,
    encrypt: async (plain) => new Blob([new Uint8Array(plain)]),
    decrypt: async (blob) => await blob.arrayBuffer(),
    upload: async (storageKey, blob) => { cloud.objects.set(storageKey, { bytes: await blob.arrayBuffer(), updatedAt: cloud.tick() }); },
    download: async (storageKey) => {
      if (!cloud.objects.has(storageKey)) throw new Error('not_found');
      return new Blob([new Uint8Array(cloud.objects.get(storageKey).bytes)]);
    },
    // Präfix-Listing am Anbieter (wie S3 ListObjectsV2) — findet die einzeln
    // abgelegten großen Elemente einer Kategorie.
    list: async (prefix) => {
      const out = [];
      for (const [storageKey, obj] of cloud.objects) {
        if (!storageKey.startsWith(prefix)) continue;
        out.push({ storageKey, lastModified: obj.updatedAt, sizeBytes: obj.bytes.byteLength });
      }
      return out;
    },
    remove: async (storageKey) => { cloud.objects.delete(storageKey); },
    // 486u: `full` = direkte Cloud-Liste (Vollquelle). Ohne `full` simulieren wir die
    // P2P-Abkürzung, die nur einen UNVOLLSTÄNDIGEN Ausschnitt (online Geräte) kennt.
    discover: async (_ctx, opts) => {
      const full = !!opts?.full;
      const out = [];
      for (const [storageKey, obj] of cloud.objects) {
        const parsed = parseBackupObjectKey(storageKey);
        if (!parsed) continue;
        if (!full && cloud.p2pHidden?.has(storageKey)) continue; // P2P sieht dieses Paket nicht
        // 1629x: Die beiden Uebergangs-Fenster kommen aus DEM Bauer, den auch die
        // echte Discovery nimmt — von Hand nachgebaut liefe der Stub sonst
        // auseinander, und dieser Lauf misst dann eine Lage, die es nicht gibt.
        // Ohne `full` (P2P-Abkuerzung) traegt die Antwort den Zeitstempel des
        // ANTWORTENDEN Geraets; sie beantwortet die Fenster-Frage also nicht und
        // bekommt beide Erlaubnisse nicht — genau wie in der echten Discovery.
        const meta = backupObjectMetaFromListing({ storageKey, lastModified: obj.updatedAt, sizeBytes: obj.bytes.byteLength });
        out.push(full ? meta : { ...meta, legacyEudiEligible: false, preZettelEligible: false });
      }
      return out;
    },
  };
}

const cloud = makeCloud();
const pcCtx = { deviceId: 'PC-device-123456', alId: 'al-xyz', signingKey: { keyType: 'jwk' } };
const pcStore = mapStore({
  aregoland_identity: '{"deviceId":"PC-device-123456"}',
  aregoland_eudi_hash: 'EUDIHASH',
  aregoland_al_id: 'al-xyz',
  aregoland_profile: '{"name":"Aras"}',
  aregoland_contacts: '[{"id":"c1"}]',
  aregoland_calendar_events: '[{"id":"e1"}]',
  aregoland_msg_room1: '["hi"]',
  // Chat-Medien liegen inline in den Nachrichten — sie reisen über `chats` mit.
  aregoland_msg_room2: '[{"id":"m2","type":"image","fileData":"BILD-BASE64"}]',
  // Haus-Chat-Verläufe (samt ihrer Medien) — standen bisher in KEINER Kategorie.
  aregoland_space_chats: '{"ch1":[{"id":"s1","fileData":"HAUS-BILD"}]}',
  aregoland_language: '"de"',
  // Wolke: der Index (Namen/Ordner/Zuordnung). Ohne ihn sind die Bytes beim
  // Anbieter unbrauchbar — niemand wüsste mehr, welcher Blob welche Datei ist.
  aregoland_cloud_index_folders: '[{"id":"f1","name":"Urlaub"}]',
  aregoland_cloud_index_files: '[{"id":"file1","storage_key":"abc"}]',
  aregoland_cloud_index_providers: '[{"id":"p1","kind":"custom-s3"}]',
  // Laufzeit-Buchführung, wer was vorhält — darf NICHT mitreisen.
  aregoland_cloud_index_replicas: '[{"device_id":"PC-device-123456","status":"cached"}]',
  aregoland_pocket_money_config: '{"kid1":{"amountCents":500}}',
  aregoland_pocket_money_ledger: '[{"id":"pm-kid1-2026-06-01"}]',
  aregoland_pocket_money_requests: '[{"id":"rq1"}]',
  // Outbox — darf NICHT mitreisen (sonst sendet ein wiederhergestelltes Gerät erneut).
  aregoland_pocket_money_pending_room1: '[{"msgId":"m1"}]',
});
const nowRef = { t: Date.parse('2026-06-17T08:00:00Z') };
const pcDeps = depsFor(cloud, pcStore, pcCtx, nowRef);

const backup = await runCloudBackup(pcDeps, { respectScope: false });
ok('Backup lief', backup.ran && backup.failed.length === 0);
ok('Backup lud account + Kategorien hoch', backup.uploaded.includes('account') && backup.uploaded.includes('people') && backup.uploaded.includes('chats'));
ok('Cloud enthält Objekte', cloud.objects.size === backup.uploaded.length);

// Inkrementell: zweiter Lauf ohne Änderung lädt nichts erneut hoch.
const backup2 = await runCloudBackup(pcDeps, { respectScope: false });
ok('Zweiter Backup-Lauf unverändert (inkrementell)', backup2.uploaded.length === 0 && backup2.unchanged.includes('people'));

// ── 3) „PC verbrennt" → neues, leeres Gerät stellt wieder her ────────────────
const freshStore = mapStore();
const freshCtx = { deviceId: 'NEW-device-999999', alId: 'al-xyz', signingKey: { keyType: 'jwk' } };
const freshDeps = depsFor(cloud, freshStore, freshCtx, { t: Date.parse('2026-06-18T08:00:00Z') });

const restore = await runCloudRestore(freshDeps, { respectScope: false, force: true });
ok('Restore lief ohne Fehler', restore.ran && restore.failed.length === 0);
ok('Restore holte account + people + calendar + chats', ['account', 'people', 'calendar', 'chats'].every((c) => restore.restored.includes(c)));
expect('neues Gerät hat Kontakte zurück', freshStore.getItem('aregoland_contacts'), '[{"id":"c1"}]');
expect('neues Gerät hat Profil zurück', freshStore.getItem('aregoland_profile'), '{"name":"Aras"}');
expect('neues Gerät hat Chat-Nachricht zurück', freshStore.getItem('aregoland_msg_room1'), '["hi"]');
expect('neues Gerät hat Konto-Anker (AL-ID) zurück', freshStore.getItem('aregoland_al_id'), 'al-xyz');

// Chat-Medien: liegen inline in den Nachrichten und kommen über `chats` mit —
// samt der Haus-Chat-Verläufe, die vorher in keiner Kategorie standen.
expect('Chat-Medien kommen mit dem Verlauf zurück',
  freshStore.getItem('aregoland_msg_room2'), '[{"id":"m2","type":"image","fileData":"BILD-BASE64"}]');
expect('Haus-Chat-Verläufe (samt Medien) kommen zurück',
  freshStore.getItem('aregoland_space_chats'), '{"ch1":[{"id":"s1","fileData":"HAUS-BILD"}]}');

// Wolke: der Index kommt zurück (sonst liegen die Bytes beim Anbieter, aber
// niemand weiß mehr, welcher Blob welche Datei ist). Die Replica-Buchführung
// bleibt draußen — auf einem neuen Gerät wäre sie schlicht falsch.
ok('Wolke-Index gesichert', backup.uploaded.includes('cloudFiles'));
ok('Wolke-Index wiederhergestellt', restore.restored.includes('cloudFiles'));
expect('neues Gerät kennt seine Ordner wieder', freshStore.getItem('aregoland_cloud_index_folders'), '[{"id":"f1","name":"Urlaub"}]');
expect('neues Gerät kennt seine Dateien wieder', freshStore.getItem('aregoland_cloud_index_files'), '[{"id":"file1","storage_key":"abc"}]');
expect('neues Gerät kennt seine Anbieter-Zuordnung wieder', freshStore.getItem('aregoland_cloud_index_providers'), '[{"id":"p1","kind":"custom-s3"}]');
expect('die Replica-Buchführung reist NICHT mit', freshStore.getItem('aregoland_cloud_index_replicas'), null);

// Taschengeld: Kassenbuch + Einstellung + Anfragen kommen zurück, die Outbox NICHT.
ok('Taschengeld gesichert', backup.uploaded.includes('pocketMoney'));
ok('Taschengeld wiederhergestellt', restore.restored.includes('pocketMoney'));
expect('neues Gerät hat das Kassenbuch zurück', freshStore.getItem('aregoland_pocket_money_ledger'), '[{"id":"pm-kid1-2026-06-01"}]');
expect('neues Gerät hat die Taschengeld-Einstellung zurück', freshStore.getItem('aregoland_pocket_money_config'), '{"kid1":{"amountCents":500}}');
expect('neues Gerät hat die offenen Anfragen zurück', freshStore.getItem('aregoland_pocket_money_requests'), '[{"id":"rq1"}]');
expect('Taschengeld-Outbox reist NICHT mit', freshStore.getItem('aregoland_pocket_money_pending_room1'), null);

// Zweiter Restore ohne force: nichts Neues → alles übersprungen.
const restore2 = await runCloudRestore(freshDeps, { respectScope: false });
ok('Zweiter Restore inkrementell übersprungen', restore2.restored.length === 0);

// ── 4) 486u: Cloud ist Vollquelle — Voll-Abgleich überspringt die P2P-Abkürzung ──
//
// Ein Paket eines OFFLINE-Geräts liegt in der Cloud, ist aber für die P2P-Abkürzung
// unsichtbar (nur online Geräte antworten). Der Voll-Abgleich (respectScope=false)
// muss es trotzdem laden, weil er direkt das Cloud-Schließfach als Vollquelle listet.
const offlineKey = backupObjectKey('Profil', 'profile', 'OFFLINE-device-42');
cloud.objects.set(offlineKey, {
  bytes: new TextEncoder().encode(JSON.stringify({ aregoland_profile: '{"name":"Aras-NEU"}' })).buffer,
  updatedAt: '2026-06-20T00:00:00Z', // neuer als das PC-Paket
});
cloud.p2pHidden.add(offlineKey); // P2P-Abkürzung kennt dieses Offline-Paket NICHT

const freshStore2 = mapStore();
const freshDeps2 = depsFor(cloud, freshStore2, { deviceId: 'NEW2-device-777', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }, { t: Date.parse('2026-06-21T08:00:00Z') });
const restore3 = await runCloudRestore(freshDeps2, { respectScope: false, force: true });
ok('Voll-Abgleich holte das P2P-unsichtbare Offline-Paket aus der Cloud', restore3.restored.includes('profile'));
expect('Profil kommt aus dem neuesten Cloud-Paket (Vollquelle)', freshStore2.getItem('aregoland_profile'), '{"name":"Aras-NEU"}');

// ── 5) Die GROSSEN Sachen: Binär-Quelle (Fotos/Sprachnotizen/Dateien) ────────
//
// Fundament-Test: ein Modul hängt sich mit einer Binär-Quelle an seine Kategorie.
// Geprüft wird, was der Motor dafür zusichert:
//   • jedes Element wird ein EIGENES Cloud-Objekt (Stückelung — ein Abbruch
//     verwirft nur das laufende Element, nie den Rest),
//   • unveränderte Elemente gehen NICHT erneut hoch (inkrementell),
//   • lokal gelöscht → auch in der Cloud weg (kein Zombie beim Zurückholen),
//   • ein leeres Gerät bekommt die Bytes an ihren Platz zurück,
//   • schon vorhandene Elemente werden beim Zurückholen übersprungen.

/** In-Memory-Binär-Quelle — steht für IndexedDB-Medien eines Moduls. */
function makeBinarySource(initial = {}) {
  const items = new Map(Object.entries(initial)); // id → { updatedAt, text }
  return {
    items,
    list: async () => Array.from(items, ([id, v]) => ({ id, updatedAt: v.updatedAt })),
    read: async (id) => (items.has(id) ? new Blob([items.get(id).text]) : null),
    has: async (id) => items.has(id),
    write: async (item, blob) => { items.set(item.id, { updatedAt: item.updatedAt, text: await blob.text() }); },
  };
}

const mediaCloud = makeCloud();
const mediaCtx = { deviceId: 'PC-device-123456', alId: 'al-xyz', signingKey: { keyType: 'jwk' } };
const mediaStore = mapStore({
  aregoland_identity: '{"deviceId":"PC-device-123456"}',
  aregoland_al_id: 'al-xyz',
  aregoland_diary_entries: '[{"id":"d1","photos":["dm-a"]}]',
});
const source = makeBinarySource({
  'dm-a': { updatedAt: '2026-06-01T10:00:00Z', text: 'FOTO-BYTES-A' },
  'dm-b': { updatedAt: '2026-06-02T10:00:00Z', text: 'SPRACHNOTIZ-B' },
});
__clearBackupBinarySources();
registerBackupBinarySource('diary', source);

const mediaDeps = depsFor(mediaCloud, mediaStore, mediaCtx, { t: Date.parse('2026-06-17T08:00:00Z') });
const bBackup = await runCloudBackup(mediaDeps, { respectScope: false });
ok('Binär-Backup lief ohne Fehler', bBackup.ran && bBackup.failed.length === 0);
expect('beide Elemente hochgeladen', bBackup.binary.uploaded, 2);

// Stückelung: ein Objekt PRO Element, nicht ein Sammel-Paket. Gezählt wird die
// MARKE (`.bcv1`): seit 1753 geht jedes Element im versiegelten Stück-Format hoch,
// auch ein kleines — seine Stücke liegen im eigenen Wurzel-Ordner daneben.
const binKeys = [...mediaCloud.objects.keys()].filter((k) => k.endsWith('.bcv1'));
expect('ein eigenes Cloud-Objekt je Element', binKeys.length, 2);
ok('Element-Objekte liegen getrennt von den Paketen', binKeys.every((k) => k.startsWith('Aregoland-Dateien/Tagebuch/diary/')));
ok('Paket-Discovery ignoriert die Element-Objekte', binKeys.every((k) => parseBackupObjectKey(k) === null));
expect('Element-Pfad ist rückparsebar (inkl. Änderungs-Zeitstempel)',
  parseBinaryObjectKey(binaryObjectKey('Tagebuch', 'diary', 'dm-a', '2026-06-01T10:00:00Z', 'PC-device-123456')),
  { itemId: 'dm-a', updatedAt: '2026-06-01T10:00:00.000Z', deviceId: 'PC-device-123456' });
ok('Element-Pfad mit kaputtem Zeitstempel wirft, statt NaN einzubauen', (() => {
  try { binaryObjectKey('Tagebuch', 'diary', 'dm-a', 'kein-datum', 'dev'); return false; } catch { return true; }
})());

// Inkrementell: unverändert → kein erneuter Upload.
const bBackup2 = await runCloudBackup(mediaDeps, { respectScope: false });
expect('zweiter Lauf lädt kein Element erneut hoch', bBackup2.binary.uploaded, 0);
expect('zweiter Lauf erkennt beide als unverändert', bBackup2.binary.unchanged, 2);

// Geändertes Element geht wieder hoch.
source.items.set('dm-a', { updatedAt: '2026-06-05T10:00:00Z', text: 'FOTO-BYTES-A2' });
const bBackup3 = await runCloudBackup(mediaDeps, { respectScope: false });
expect('geändertes Element geht erneut hoch', bBackup3.binary.uploaded, 1);

// ── „PC verbrennt" → leeres Gerät holt die großen Sachen zurück ──────────────
const freshSource = makeBinarySource();
__clearBackupBinarySources();
registerBackupBinarySource('diary', freshSource);
const freshMediaStore = mapStore();
const freshMediaDeps = depsFor(mediaCloud, freshMediaStore, { deviceId: 'NEW-device-999', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }, { t: Date.parse('2026-06-18T08:00:00Z') });

const bRestore = await runCloudRestore(freshMediaDeps, { respectScope: false, force: true });
ok('Binär-Restore lief ohne Fehler', bRestore.failed.length === 0);
expect('beide Elemente zurückgeholt', bRestore.binary.restored, 2);
expect('Foto liegt wieder an seinem Platz', freshSource.items.get('dm-a')?.text, 'FOTO-BYTES-A2');
expect('Sprachnotiz liegt wieder an ihrem Platz', freshSource.items.get('dm-b')?.text, 'SPRACHNOTIZ-B');

// Zweiter Restore ohne force: gleicher Stand → übersprungen, nichts doppelt geladen.
const bRestore2 = await runCloudRestore(freshMediaDeps, { respectScope: false });
expect('Elemente auf gleichem Stand werden übersprungen', bRestore2.binary.restored, 0);
expect('beide als aktuell erkannt', bRestore2.binary.skipped, 2);

// ── Eine Änderung muss ein Gerät erreichen, das das Element SCHON HAT ────────
//
// Der gefährliche Denkfehler: nur „hab ich das?" zu fragen statt „hab ich das
// in DIESER Fassung?". Sonst gewinnt auf jedem Gerät, das die Datei kennt,
// für immer die alte lokale Kopie und die Bearbeitung kommt nie an.
// Die Registrier-Stelle ist global (in der App läuft genau ein Gerät je
// Prozess) — für die Zwei-Geräte-Simulation vor jedem Lauf umschalten.
const useSource = (s) => { __clearBackupBinarySources(); registerBackupBinarySource('diary', s); };

useSource(source);
source.items.set('dm-a', { updatedAt: '2026-06-09T10:00:00Z', text: 'FOTO-BYTES-A3' });
await runCloudBackup(mediaDeps, { respectScope: false });
useSource(freshSource);
const bRestore3 = await runCloudRestore(freshMediaDeps, { respectScope: false });
expect('veraltetes Element wird ersetzt', bRestore3.binary.restored, 1);
expect('das Gerät hat jetzt die neue Fassung', freshSource.items.get('dm-a')?.text, 'FOTO-BYTES-A3');
expect('die unveränderte Sprachnotiz bleibt unangetastet', bRestore3.binary.skipped, 1);

// Umgekehrt: die eigene Fassung ist NEUER → sie wird nicht überschrieben.
freshSource.items.set('dm-a', { updatedAt: '2026-06-30T10:00:00Z', text: 'LOKAL-NEUER' });
const bRestore4 = await runCloudRestore(freshMediaDeps, { respectScope: false });
expect('neuere eigene Fassung bleibt stehen', freshSource.items.get('dm-a')?.text, 'LOKAL-NEUER');
expect('nichts wurde zurückgeholt', bRestore4.binary.restored, 0);

// „Neueste gewinnt" heißt zuletzt GEÄNDERT, nicht zuletzt hochgeladen: ein
// spät hochgeladenes altes Foto darf ein früher hochgeladenes neues nicht schlagen.
const lateCloud = makeCloud();
const lateSource = makeBinarySource();
__clearBackupBinarySources();
registerBackupBinarySource('diary', lateSource);
const lateDeps = depsFor(lateCloud, mapStore(), { deviceId: 'X', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }, { t: 0 });
// Gerät A: neu geändert (t=20), FRÜH hochgeladen.
lateCloud.objects.set(binaryObjectKey('Tagebuch', 'diary', 'dm-z', '2026-06-20T00:00:00Z', 'GERAET-A'),
  { bytes: new TextEncoder().encode('NEUER-INHALT').buffer, updatedAt: '2026-06-21T00:00:00Z' });
// Gerät B: alt geändert (t=10), SPÄT hochgeladen (war lange offline).
lateCloud.objects.set(binaryObjectKey('Tagebuch', 'diary', 'dm-z', '2026-06-10T00:00:00Z', 'GERAET-B'),
  { bytes: new TextEncoder().encode('AELTERER-INHALT').buffer, updatedAt: '2026-06-30T00:00:00Z' });
await runCloudRestore(lateDeps, { respectScope: false, force: true });
expect('zuletzt GEÄNDERT gewinnt (nicht zuletzt hochgeladen)', lateSource.items.get('dm-z')?.text, 'NEUER-INHALT');
expect('der echte Änderungs-Zeitstempel kommt zurück, nicht der Hochlade-Zeitpunkt',
  lateSource.items.get('dm-z')?.updatedAt, '2026-06-20T00:00:00.000Z');

// force repariert eine lokal kaputte Fassung, obwohl der Stand gleich ist.
lateSource.items.set('dm-z', { updatedAt: '2026-06-20T00:00:00.000Z', text: 'HALB-GESCHRIEBEN' });
await runCloudRestore(lateDeps, { respectScope: false, force: true });
expect('force lädt auch bei gleichem Stand neu (repariert Kaputtes)', lateSource.items.get('dm-z')?.text, 'NEUER-INHALT');

// Zurück zum Tagebuch-Aufbau für die folgenden Fälle.
__clearBackupBinarySources();
registerBackupBinarySource('diary', freshSource);

// ── Lokal gelöscht → auch aus der eigenen Cloud raus (kein Zombie) ───────────
__clearBackupBinarySources();
registerBackupBinarySource('diary', source);
source.items.delete('dm-b');
const bBackup4 = await runCloudBackup(mediaDeps, { respectScope: false });
expect('gelöschtes Element auch in der Cloud entfernt', bBackup4.binary.removed, 1);
expect('nur noch ein Element-Objekt in der Cloud',
  [...mediaCloud.objects.keys()].filter((k) => k.endsWith('.bcv1')).length, 1);

const zombieSource = makeBinarySource();
__clearBackupBinarySources();
registerBackupBinarySource('diary', zombieSource);
const zombieDeps = depsFor(mediaCloud, mapStore(), { deviceId: 'NEW3-device-5', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }, { t: Date.parse('2026-06-19T08:00:00Z') });
await runCloudRestore(zombieDeps, { respectScope: false, force: true });
ok('gelöschte Sprachnotiz kommt NICHT als Zombie zurück', !zombieSource.items.has('dm-b'));
ok('das übrige Foto kommt sehr wohl zurück', zombieSource.items.has('dm-a'));

// ── Härtung: eine lückenhafte Liste darf die Sicherung NICHT wegräumen ───────
//
// Der gefährlichste Fall: `list()` liefert (Datenbank halb offen, Modul-Fehler)
// weniger Elemente als wirklich da sind. Ohne Gegenprobe würde der Motor die
// „fehlenden" Elemente aus der Cloud löschen — Sicherung weg, obwohl die Fotos
// lokal noch liegen. Die Gegenprobe `has()` muss das abfangen.
const liarCloud = makeCloud();
const liarStore = mapStore({ aregoland_identity: '{"deviceId":"LIAR-1"}', aregoland_al_id: 'al-xyz' });
const liarDeps = depsFor(liarCloud, liarStore, { deviceId: 'LIAR-1', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }, { t: Date.parse('2026-06-22T08:00:00Z') });
const liar = makeBinarySource({
  'dm-1': { updatedAt: '2026-06-01T10:00:00Z', text: 'WICHTIG-1' },
  'dm-2': { updatedAt: '2026-06-01T10:00:00Z', text: 'WICHTIG-2' },
});
__clearBackupBinarySources();
registerBackupBinarySource('diary', liar);
await runCloudBackup(liarDeps, { respectScope: false });
expect('beide Elemente sind gesichert', [...liarCloud.objects.keys()].filter((k) => k.endsWith('.bcv1')).length, 2);

// Jetzt lügt die Liste: sie verschweigt dm-2, obwohl has()/read() es noch kennen.
liar.list = async () => [{ id: 'dm-1', updatedAt: '2026-06-01T10:00:00Z' }];
const liarBackup = await runCloudBackup(liarDeps, { respectScope: false });
expect('lückenhafte Liste löscht NICHTS aus der Sicherung', liarBackup.binary.removed, 0);
expect('beide Elemente liegen weiterhin in der Cloud', [...liarCloud.objects.keys()].filter((k) => k.endsWith('.bcv1')).length, 2);

// Und wenn die Quelle beim Aufzählen WIRFT, bleibt die Sicherung ebenfalls unangetastet.
liar.list = async () => { throw new Error('indexeddb_kaputt'); };
const liarBackup2 = await runCloudBackup(liarDeps, { respectScope: false });
expect('kaputte Quelle löscht NICHTS aus der Sicherung', liarBackup2.binary.removed, 0);
expect('Sicherung bleibt vollständig', [...liarCloud.objects.keys()].filter((k) => k.endsWith('.bcv1')).length, 2);
ok('kaputte Quelle wird als Fehler gemeldet, nicht verschluckt', liarBackup2.failed.some((f) => f.category === 'diary'));

// ── Scheitert das Aufräumen der alten Fassung, darf sie nicht verwaisen ──────
//
// Weil der Änderungs-Zeitstempel im Pfad steckt, erzeugt jede Änderung ein NEUES
// Objekt. Klappt das Wegräumen des alten nicht (Netz-Blip), darf es nicht
// vergessen werden: sonst bleibt eine Waise liegen, die niemand mehr kennt —
// und nach dem Löschen des Fotos käme sie als Zombie mit VERALTETEM Inhalt zurück.
const orphanCloud = makeCloud();
const orphanStore = mapStore({ aregoland_identity: '{"deviceId":"ORPH-1"}', aregoland_al_id: 'al-xyz' });
const orphanDeps = depsFor(orphanCloud, orphanStore, { deviceId: 'ORPH-1', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }, { t: Date.parse('2026-06-23T08:00:00Z') });
const orphanSource = makeBinarySource({ 'dm-o': { updatedAt: '2026-06-01T00:00:00Z', text: 'FOTO-V1' } });
useSource(orphanSource);
await runCloudBackup(orphanDeps, { respectScope: false });

// Foto geändert — und ausgerechnet jetzt scheitert das Löschen der alten Fassung.
const realRemove = orphanDeps.remove;
orphanDeps.remove = async () => { throw new Error('netz_weg'); };
orphanSource.items.set('dm-o', { updatedAt: '2026-06-02T00:00:00Z', text: 'FOTO-V2' });
await runCloudBackup(orphanDeps, { respectScope: false });
expect('alte Fassung liegt noch da (Löschen scheiterte)', [...orphanCloud.objects.keys()].filter((k) => k.endsWith('.bcv1')).length, 2);

// Netz wieder da: der nächste Lauf muss die vorgemerkte alte Fassung nachräumen.
orphanDeps.remove = realRemove;
const orphanBackup = await runCloudBackup(orphanDeps, { respectScope: false });
expect('nächster Lauf räumt die alte Fassung nach', orphanBackup.binary.removed, 1);
expect('nur noch die neue Fassung liegt in der Cloud', [...orphanCloud.objects.keys()].filter((k) => k.endsWith('.bcv1')).length, 1);

// Und die Härte-Probe: Foto löschen, während eine Waise vorgemerkt ist →
// BEIDE Fassungen müssen weg, sonst kommt die alte als Zombie zurück.
const orphan2Cloud = makeCloud();
const orphan2Deps = depsFor(orphan2Cloud, mapStore({ aregoland_identity: '{"deviceId":"ORPH-2"}', aregoland_al_id: 'al-xyz' }), { deviceId: 'ORPH-2', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }, { t: Date.parse('2026-06-24T08:00:00Z') });
const orphan2Source = makeBinarySource({ 'dm-p': { updatedAt: '2026-06-01T00:00:00Z', text: 'FOTO-V1' } });
useSource(orphan2Source);
await runCloudBackup(orphan2Deps, { respectScope: false });
const realRemove2 = orphan2Deps.remove;
orphan2Deps.remove = async () => { throw new Error('netz_weg'); };
orphan2Source.items.set('dm-p', { updatedAt: '2026-06-02T00:00:00Z', text: 'FOTO-V2' });
await runCloudBackup(orphan2Deps, { respectScope: false });
orphan2Deps.remove = realRemove2;
orphan2Source.items.delete('dm-p'); // Nutzer löscht das Foto
await runCloudBackup(orphan2Deps, { respectScope: false });
expect('beim Löschen gehen ALLE Fassungen weg', [...orphan2Cloud.objects.keys()].filter((k) => k.endsWith('.bcv1')).length, 0);

const zombie2 = makeBinarySource();
useSource(zombie2);
await runCloudRestore(depsFor(orphan2Cloud, mapStore(), { deviceId: 'ZZ', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }, { t: 0 }), { respectScope: false, force: true });
ok('keine veraltete Fassung kommt als Zombie zurück', !zombie2.items.has('dm-p'));

// Stirbt der Lauf MITTEN im Löschversuch (App zu während des Netz-Timeouts —
// genau der Offline-Fall, für den die Vormerkung existiert), muss sie schon auf
// der Platte stehen. Sonst wüsste danach niemand mehr von der alten Fassung.
const crashCloud = makeCloud();
const crashStore = mapStore({ aregoland_identity: '{"deviceId":"CRASH-1"}', aregoland_al_id: 'al-xyz' });
const crashDeps = depsFor(crashCloud, crashStore, { deviceId: 'CRASH-1', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }, { t: Date.parse('2026-06-26T08:00:00Z') });
const crashSource = makeBinarySource({ 'dm-c': { updatedAt: '2026-06-01T00:00:00Z', text: 'V1' } });
useSource(crashSource);
await runCloudBackup(crashDeps, { respectScope: false });
// Der Prozess stirbt im remove — kein catch, kein Nachspiel.
crashDeps.remove = async () => { throw { fatal: true }; };
crashSource.items.set('dm-c', { updatedAt: '2026-06-02T00:00:00Z', text: 'V2' });
try { await runCloudBackup(crashDeps, { respectScope: false }); } catch { /* Absturz */ }
ok('die alte Fassung ist auf der Platte vorgemerkt, bevor gelöscht wird',
  (JSON.parse(crashStore.getItem('aregoland_cloud_backup_binary_state')).diary['dm-c'].stale ?? []).length === 1);

// Springt ein Zeitstempel zurück (Modul-Fehler, eingespielter Alt-Stand), darf
// das Aufräumen NIEMALS die gerade hochgeladene Fassung treffen.
const backCloud = makeCloud();
const backDeps = depsFor(backCloud, mapStore({ aregoland_identity: '{"deviceId":"BACK-1"}', aregoland_al_id: 'al-xyz' }), { deviceId: 'BACK-1', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }, { t: Date.parse('2026-06-25T08:00:00Z') });
const backSource = makeBinarySource({ 'dm-b': { updatedAt: '2026-06-01T00:00:00Z', text: 'FASSUNG-ALT' } });
useSource(backSource);
await runCloudBackup(backDeps, { respectScope: false }); // Fassung t1
const realRemove3 = backDeps.remove;
backDeps.remove = async () => { throw new Error('netz_weg'); };
backSource.items.set('dm-b', { updatedAt: '2026-06-02T00:00:00Z', text: 'FASSUNG-NEU' });
await runCloudBackup(backDeps, { respectScope: false }); // t2, t1 bleibt vorgemerkt
backDeps.remove = realRemove3;
// Jetzt springt der Stempel zurück auf t1 — der Pfad ist wieder der vorgemerkte.
backSource.items.set('dm-b', { updatedAt: '2026-06-01T00:00:00Z', text: 'ZURUECK-AUF-ALT' });
await runCloudBackup(backDeps, { respectScope: false });
const backKey = chunkedBinaryObjectKey('Tagebuch', 'diary', 'dm-b', '2026-06-01T00:00:00Z', 'BACK-1');
ok('die gerade hochgeladene Fassung wird nicht selbst weggeräumt', backCloud.objects.has(backKey));

// Ein unlesbarer lokaler Zeitstempel darf die eigene Fassung nicht still ersetzen.
const nanCloud = makeCloud();
const nanSource = makeBinarySource();
useSource(nanSource);
const nanDeps = depsFor(nanCloud, mapStore(), { deviceId: 'NAN-1', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }, { t: 0 });
nanCloud.objects.set(binaryObjectKey('Tagebuch', 'diary', 'dm-n', '2026-06-01T00:00:00Z', 'GERAET-A'),
  { bytes: new TextEncoder().encode('CLOUD-ALT').buffer, updatedAt: '2026-06-01T00:00:00Z' });
nanSource.items.set('dm-n', { updatedAt: 'gestern', text: 'LOKAL-KAPUTTER-STEMPEL' });
const nanRestore = await runCloudRestore(nanDeps, { respectScope: false });
expect('lokale Fassung bleibt bei unlesbarem Zeitstempel unangetastet', nanSource.items.get('dm-n')?.text, 'LOKAL-KAPUTTER-STEMPEL');
ok('und es wird gemeldet statt verschwiegen', nanRestore.failed.some((f) => f.error === 'local_bad_updatedAt'));

// Abwahl greift: Kategorie nicht zum Sichern gewählt → kein Element geht hoch.
// Die Umfang-Auswahl liest `cloud-backup-scope` direkt aus dem echten
// localStorage (nicht aus deps.store) — genau wie beim Paket-Weg. Also dort setzen.
__clearBackupBinarySources();
registerBackupBinarySource('diary', makeBinarySource({ 'dm-x': { updatedAt: '2026-06-01T10:00:00Z', text: 'X' } }));
localStorage.setItem('aregoland_cloud_backup_scope', JSON.stringify({ diary: { backup: false, load: false } }));
const scopedStore = mapStore({
  aregoland_identity: '{"deviceId":"SCOPED-1"}',
  aregoland_al_id: 'al-xyz',
});
const scopedCloud = makeCloud();
const scopedDeps = depsFor(scopedCloud, scopedStore, { deviceId: 'SCOPED-1', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }, { t: Date.parse('2026-06-20T08:00:00Z') });
const scopedBackup = await runCloudBackup(scopedDeps, { respectScope: true });
expect('abgewählte Kategorie sichert keine Elemente', scopedBackup.binary.uploaded, 0);

// …und Zurückholen ebenso: abgewählt → kein Element wird geschrieben.
const scopedRestoreSource = makeBinarySource();
__clearBackupBinarySources();
registerBackupBinarySource('diary', scopedRestoreSource);
mediaCloud.objects.forEach((v, k) => { if (k.startsWith('Aregoland-Dateien/') || k.startsWith('Aregoland-Teile/')) scopedCloud.objects.set(k, v); });
const scopedRestore = await runCloudRestore(scopedDeps, { respectScope: true });
expect('abgewählte Kategorie holt keine Elemente zurück', scopedRestore.binary.restored, 0);
localStorage.removeItem('aregoland_cloud_backup_scope');

// ── 1772: Ein Lauf, der weniger geschafft hat, sieht nicht aus wie ein Erfolg ──
//
// Fall B aus dem Befund: ein Zugang OHNE Löschrecht. Das bearbeitete Foto geht
// neu hoch, die alte Fassung bleibt liegen — und das Wegräumen scheiterte bisher
// still: `failed` leer, der Knopf grün, bei jedem Lauf neu und vergeblich
// versucht. Jetzt steht es in `failed`, mit dem Grund, den der Speicher nannte.
{
  const denyCloud = makeCloud();
  const denyDeps = depsFor(denyCloud, mapStore(), { deviceId: 'DENY-1', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }, { t: Date.parse('2026-06-27T08:00:00Z') });
  const denySource = makeBinarySource({ 'dm-d': { updatedAt: '2026-06-01T00:00:00Z', text: 'V1' } });
  __clearBackupBinarySources();
  registerBackupBinarySource('diary', denySource);
  await runCloudBackup(denyDeps, { respectScope: false });
  denyDeps.remove = async () => { throw new Error('backup_transfer_s3_delete_403: AccessDenied'); };
  denySource.items.set('dm-d', { updatedAt: '2026-06-02T00:00:00Z', text: 'V2' });
  const denied = await runCloudBackup(denyDeps, { respectScope: false });
  expect('ohne Löschrecht: neue Fassung hoch, nichts weggeräumt', [denied.binary.uploaded, denied.binary.removed], [1, 0]);
  ok('ohne Löschrecht: das gescheiterte Wegräumen steht in failed', denied.failed.some((f) => f.category === 'diary/dm-d' && f.error.includes('_403')));
  const deniedAgain = await runCloudBackup(denyDeps, { respectScope: false });
  ok('…und bei jedem weiteren Lauf wieder, solange es nicht geht', deniedAgain.binary.unchanged === 1 && deniedAgain.failed.some((f) => f.category === 'diary/dm-d'));

  // Gegenprobe: MIT Löschrecht bleibt `failed` leer und die alte Fassung ist weg.
  const allowCloud = makeCloud();
  const allowDeps = depsFor(allowCloud, mapStore(), { deviceId: 'ALLOW-1', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }, { t: Date.parse('2026-06-27T08:00:00Z') });
  const allowSource = makeBinarySource({ 'dm-a': { updatedAt: '2026-06-01T00:00:00Z', text: 'V1' } });
  __clearBackupBinarySources();
  registerBackupBinarySource('diary', allowSource);
  await runCloudBackup(allowDeps, { respectScope: false });
  allowSource.items.set('dm-a', { updatedAt: '2026-06-02T00:00:00Z', text: 'V2' });
  const allowed = await runCloudBackup(allowDeps, { respectScope: false });
  expect('Gegenprobe mit Löschrecht: weggeräumt, failed leer', [allowed.binary.removed, allowed.failed.length], [1, 0]);
}

// ── 1772: Der Status-Merker — der Leser, der bisher fehlte ───────────────────
{
  const st = await import('../src/app/lib/cloud-backup-status.ts');
  const { recordCloudBackupRun, loadCloudBackupStatus, shouldTellCloudBackupTrouble, markCloudBackupTroubleTold, classifyBackupErrors,
    TROUBLE_RUNS_BEFORE_TELLING, TROUBLE_AGE_BEFORE_TELLING_MS, TELL_AGAIN_AFTER_MS } = st;
  const asStatusStore = (m) => ({ read: m.getItem, write: m.setItem });
  const store = asStatusStore(mapStore());
  const H = 60 * 60 * 1000;
  const run = (over = {}) => ({ ran: true, uploaded: [], failed: [], deferred: 0, binary: { uploaded: 0 }, ...over });

  expect('leerer Merker', loadCloudBackupStatus(store), { lastCompleteAt: null, trouble: null, toldAt: null });
  recordCloudBackupRun(run({ ran: false }), 1000, store);
  expect('ein Lauf, der nicht startete (not-ready), ändert nichts', loadCloudBackupStatus(store).lastCompleteAt, null);
  recordCloudBackupRun(run({ uploaded: ['people'] }), 2000, store);
  expect('vollständiger Lauf setzt „zuletzt vollständig gesichert"', loadCloudBackupStatus(store).lastCompleteAt, 2000);

  // Fall A: toter Zugang — alles scheitert am Netz.
  const dead = run({ failed: [{ category: 'account', error: 'backup_transfer_network: Failed to fetch' }] });
  let s1 = recordCloudBackupRun(dead, 10 * H, store);
  expect('toter Zugang: Ausgang failed, Grund unreachable', [s1.trouble.outcome, s1.trouble.cause, s1.trouble.runs], ['failed', 'unreachable', 1]);
  expect('…und „zuletzt vollständig" bleibt beim alten Stand', s1.lastCompleteAt, 2000);
  ok('ein einzelner Fehlschlag ist noch kein Anlass für einen Hinweis', !shouldTellCloudBackupTrouble(s1, 10 * H));
  ok('…auch nicht, wenn er schon lange her ist — es braucht Läufe in Folge', !shouldTellCloudBackupTrouble(s1, 10 * H + TROUBLE_AGE_BEFORE_TELLING_MS * 5));
  for (let i = 1; i < TROUBLE_RUNS_BEFORE_TELLING; i++) s1 = recordCloudBackupRun(dead, 10 * H + i * 5 * 60 * 1000, store);
  expect('Fehlschläge in Folge werden gezählt, `since` bleibt der erste', [s1.trouble.runs, s1.trouble.since], [TROUBLE_RUNS_BEFORE_TELLING, 10 * H]);
  ok('genug Läufe, aber noch zu kurz → kein Hinweis', !shouldTellCloudBackupTrouble(s1, 10 * H + 10 * 60 * 1000));
  const later = 10 * H + TROUBLE_AGE_BEFORE_TELLING_MS;
  ok('erwiesen (Läufe UND Dauer) → Hinweis', shouldTellCloudBackupTrouble(s1, later));
  markCloudBackupTroubleTold(later, store);
  ok('gleich danach nicht noch einmal', !shouldTellCloudBackupTrouble(loadCloudBackupStatus(store), later + H));
  ok('am nächsten Tag wieder, solange es nicht geht', shouldTellCloudBackupTrouble(loadCloudBackupStatus(store), later + TELL_AGAIN_AFTER_MS));

  // Ein Lauf, der nur aufs WLAN wartet, ist weder kaputt noch vollständig.
  const waiting = recordCloudBackupRun(run({ deferred: 3 }), later + 2 * H, store);
  ok('wartet aufs WLAN: Fehlschlag bleibt stehen, „zuletzt vollständig" rückt nicht vor', waiting.trouble !== null && waiting.lastCompleteAt === 2000);

  // Fall B: etwas kam an, das Wegräumen scheiterte am fehlenden Recht.
  const partial = recordCloudBackupRun(run({ binary: { uploaded: 1 }, failed: [{ category: 'diary/dm-d', error: 'backup_transfer_s3_delete_403: AccessDenied' }] }), later + 3 * H, store);
  expect('ohne Löschrecht: Ausgang partial, Grund denied', [partial.trouble.outcome, partial.trouble.cause], ['partial', 'denied']);

  // Ein geworfener Lauf ist ebenfalls ein Fehlschlag, nicht Stille.
  const thrown = recordCloudBackupRun({ thrown: new Error('boom') }, later + 4 * H, store);
  expect('geworfener Lauf: failed, Grund other', [thrown.trouble.outcome, thrown.trouble.cause], ['failed', 'other']);

  // Heilung: ein vollständiger Lauf räumt den Fehlschlag und den Hinweis-Stempel.
  const healed = recordCloudBackupRun(run(), later + 5 * H, store);
  expect('vollständiger Lauf heilt', [healed.trouble, healed.toldAt, healed.lastCompleteAt], [null, null, later + 5 * H]);

  expect('Grund-Einordnung: Netz vor Recht vor Rest',
    [classifyBackupErrors(['x', 'backup_transfer_s3_put_403: no', 'backup_transfer_network']), classifyBackupErrors(['backup_transfer_s3_get_401: no']), classifyBackupErrors(['backup_transfer_s3_put_500: no'])],
    ['unreachable', 'denied', 'other']);
  // 2941j: eine falsch gehende Uhr ist auch ein 403 — aber kein fehlendes Recht.
  expect('Grund-Einordnung: Uhr falsch (RequestTimeTooSkewed) ist nicht „abgelehnt"',
    [classifyBackupErrors(['backup_transfer_s3_put_403: <?xml version="1.0"?><Error><Code>RequestTimeTooSkewed</Code>']),
      loadCloudBackupStatus(asStatusStore(mapStore({ aregoland_cloud_backup_status: JSON.stringify({ trouble: { since: 1, lastAt: 2, runs: 1, failedCount: 1, outcome: 'failed', cause: 'clock' } }) }))).trouble?.cause],
    ['clock', 'clock']);

  // Kaputter Merker → leer statt Absturz.
  const broken = asStatusStore(mapStore({ aregoland_cloud_backup_status: '{nope' }));
  expect('unlesbarer Merker gilt als leer', loadCloudBackupStatus(broken).trouble, null);
}

// ── 1772: The timer reads the result instead of throwing it away ─────────────
//
// Until 2373 this was held on the source text only, and a `return;` at the top
// of `noteRun` — no run ever recorded, no trouble hint ever shown — stayed
// green (1352h). `runOnce` hangs on `defaultCloudBackupDeps()` and on timers,
// so it is not called through the module: `runOnce` and `noteRun` are cut out
// of the scheduler and DRIVEN. `runCloudBackup` hands back a result the test
// chooses; the status recorder, the trouble rule and the told-stamp are the
// real ones the scheduler imports (`importsFor`), writing to the real default
// store. Measured is what the status store holds afterwards and whether the
// toast was raised — not how the lines are worded. The clock is handed in as
// `Date`, so the hint's age rule is met without waiting.
{
  const { cut, drive, spy, importsFor } = await import('./harness/source-reader.mjs');
  const { loadCloudBackupStatus, TROUBLE_RUNS_BEFORE_TELLING, TROUBLE_AGE_BEFORE_TELLING_MS } =
    await import('../src/app/lib/cloud-backup-status.ts');
  const SCHED = 'src/app/lib/cloud-backup-scheduler.ts';
  const noteCut = cut(SCHED, 'noteRun');
  const runCut = cut(SCHED, 'runOnce');
  ok('stage: noteRun and runOnce are cut out of the scheduler', !!noteCut.node && !!runCut.node);
  const log = [];
  let clock = Date.parse('2026-07-01T08:00:00Z');
  const net = { onLine: true };
  const noteScope = {
    ...(await importsFor(SCHED, ['recordCloudBackupRun', 'shouldTellCloudBackupTrouble', 'markCloudBackupTroubleTold'])),
    showAppToast: spy('showAppToast', () => {}, log),
    i18n: { t: (k) => k },
    Date: { now: () => clock },
    navigator: net,
  };
  const noteRun = noteCut.node ? drive(noteCut.text, noteScope, { strict: true, name: SCHED }).value : () => {};
  let next = null;
  const runScope = {
    running: false,
    isCloudBackupEnabled: () => true,
    shouldDeferAutoUpload: () => false,
    defaultCloudBackupDeps: () => ({}),
    runCloudBackup: spy('runCloudBackup', async () => { if (next instanceof Error) throw next; return next; }, log),
    noteRun,
    window: { dispatchEvent: () => true },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
  };
  const runOnce = runCut.node ? drive(runCut.text, runScope, { strict: true, name: SCHED }).value : async () => {};
  const toasts = () => log.filter((e) => e.name === 'showAppToast' && e.call).length;
  const result = (over = {}) => ({ ran: true, uploaded: [], failed: [], deferred: 0, binary: { uploaded: 0 }, ...over });
  const dead = result({ failed: [{ category: 'account', error: 'backup_transfer_network: Failed to fetch' }] });
  const H = 60 * 60 * 1000;

  // A complete run first: the counter-probe that the driven path writes at all.
  next = result({ uploaded: ['people'] });
  await runOnce();
  ok('counter-probe driven: the timer ran the engine as an automatic run',
    log.some((e) => e.name === 'runCloudBackup' && e.call && e.args[1]?.auto === true));
  ok('driven: a complete run is recorded as "last complete"', loadCloudBackupStatus().lastCompleteAt === clock);

  // Case A: a dead access, run after run.
  const since = clock + H;
  for (let i = 0; i < TROUBLE_RUNS_BEFORE_TELLING; i++) {
    clock = since + i * 5 * 60 * 1000;
    next = dead;
    await runOnce();
  }
  const s = loadCloudBackupStatus();
  ok(`driven: failed runs are recorded, not dropped (${s.trouble?.runs ?? 0} of ${TROUBLE_RUNS_BEFORE_TELLING} in the store)`,
    s.trouble?.outcome === 'failed' && s.trouble?.runs === TROUBLE_RUNS_BEFORE_TELLING && s.trouble?.since === since);
  ok('driven: enough runs but not yet long enough → no toast', toasts() === 0);
  clock = since + TROUBLE_AGE_BEFORE_TELLING_MS;
  next = dead;
  await runOnce();
  ok('driven: proven trouble (runs AND age) raises the toast once', toasts() === 1);
  ok('driven: …and the told-stamp is written', loadCloudBackupStatus().toldAt === clock);
  clock += H;
  await runOnce();
  ok('driven: right after that, not again', toasts() === 1);

  // A thrown run is a failure, not silence.
  next = new Error('boom');
  clock += H;
  const before = loadCloudBackupStatus().trouble?.runs ?? 0;
  await runOnce();
  ok('driven: a thrown run is recorded as a failure (no silent catch)',
    loadCloudBackupStatus().trouble?.runs === before + 1 && loadCloudBackupStatus().trouble?.cause === 'other');

  // Offline: a failure is not recorded, a complete run still is.
  net.onLine = false;
  next = dead;
  clock += H;
  const offBefore = loadCloudBackupStatus().trouble?.runs;
  await runOnce();
  ok('driven: offline, a failed run is not counted as trouble', loadCloudBackupStatus().trouble?.runs === offBefore);
  next = result();
  clock += H;
  await runOnce();
  const healed = loadCloudBackupStatus();
  ok('driven: offline, a complete run is still recorded and heals', healed.trouble === null && healed.lastCompleteAt === clock);
  net.onLine = true;
}

// ── 2912w) Runs never overlap; a state drop during a run is repeated after it ──
// (the drop itself on a new account secret is account-secret.ts, cloud-rekey-2949)
{
  const { repeatAfterActiveCloudRun } = await import('../src/app/lib/cloud-backup-state.ts');
  const cloud = makeCloud();
  const ctx = { deviceId: 'PC-device-2912w', alId: 'al-2912w', signingKey: { keyType: 'jwk' } };
  const store = mapStore({ aregoland_diary_entries: '[{"id":"d1"}]' });
  const src = makeBinarySource({ 'dm-k': { updatedAt: '2026-06-01T10:00:00Z', text: 'FOTO-K' } });
  __clearBackupBinarySources();
  registerBackupBinarySource('diary', src);
  const deps = depsFor(cloud, store, ctx, { t: Date.parse('2026-06-17T08:00:00Z') });
  const first = await runCloudBackup(deps, { respectScope: false });
  ok('2912w: element uploaded', first.binary.uploaded === 1);

  // Drop requested while a run is in flight: not now, once after the run.
  let drops = 0;
  const drop = () => { drops++; };
  repeatAfterActiveCloudRun(drop);
  ok('2912w: without a run in flight nothing is queued', drops === 0);
  let release;
  const gate = new Promise((r) => { release = r; });
  const heldDeps = { ...deps, upload: async (k, b) => { await gate; await deps.upload(k, b); } };
  src.items.set('dm-k', { updatedAt: '2026-06-02T10:00:00Z', text: 'FOTO-K1' });
  const held = runCloudBackup(heldDeps, { respectScope: false });
  await new Promise((r) => setTimeout(r, 5));
  repeatAfterActiveCloudRun(drop);
  repeatAfterActiveCloudRun(drop);
  ok('2912w: during the run the repeat waits', drops === 0);
  release();
  await held;
  ok('2912w: after the run it runs exactly once', drops === 1);

  // Two callers at once (scheduler + „Jetzt sichern"): the second waits.
  let inFlight = 0;
  let maxInFlight = 0;
  const slowDeps = { ...deps, upload: async (k, b) => {
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    await deps.upload(k, b);
    inFlight--;
  } };
  src.items.set('dm-k', { updatedAt: '2026-06-03T10:00:00Z', text: 'FOTO-K2' });
  const [a, b] = await Promise.all([
    runCloudBackup(slowDeps, { respectScope: false }),
    runCloudBackup(slowDeps, { respectScope: false }),
  ]);
  ok('2912w: overlapping calls never upload at the same time', maxInFlight === 1);
  ok('2912w: the second run waits and finds the element unchanged', a.binary.uploaded === 1 && b.binary.uploaded === 0 && b.binary.unchanged === 1);
}

__clearBackupBinarySources();

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALLE TESTS GRÜN');
process.exit(failed ? 1 : 0);
