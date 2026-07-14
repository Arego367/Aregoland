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
const {
  collectCategory, applyCategory, backupObjectKey, parseBackupObjectKey, pickNewestPerContentType,
  runCloudBackup, runCloudRestore,
} = mod;

// ── 1) Pure Helfer ───────────────────────────────────────────────────────────

function mapStore(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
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
    // 486u: `full` = direkte Cloud-Liste (Vollquelle). Ohne `full` simulieren wir die
    // P2P-Abkürzung, die nur einen UNVOLLSTÄNDIGEN Ausschnitt (online Geräte) kennt.
    discover: async (_ctx, opts) => {
      const full = !!opts?.full;
      const out = [];
      for (const [storageKey, obj] of cloud.objects) {
        const parsed = parseBackupObjectKey(storageKey);
        if (!parsed) continue;
        if (!full && cloud.p2pHidden?.has(storageKey)) continue; // P2P sieht dieses Paket nicht
        out.push({ storageKey, category: parsed.category, deviceId: parsed.deviceId, updatedAt: obj.updatedAt, sizeBytes: obj.bytes.byteLength });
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
  aregoland_language: '"de"',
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

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALLE TESTS GRÜN');
process.exit(failed ? 1 : 0);
