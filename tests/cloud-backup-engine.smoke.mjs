// Aufgabe 486n — Unit-Tests für den Cloud-Backup-Sicherungs-Motor + Wiederherstellung.
//
// Geprüft wird der DETERMINISTISCHE Kern (ohne echten Cloud-Bucket / CORS):
//   • collectCategory / applyCategory: lokale Schlüssel sammeln und zurückschreiben
//     (inkl. dynamischer Präfixe wie aregoland_msg_*).
//   • backupFileId: stabile, geräte-eigene id pro Inhalts-Typ.
//   • pickNewestPerContentType: „neueste Änderung gewinnt" über mehrere Geräte,
//     Grabsteine (deleted_at) ausgeschlossen.
//   • Voller Rundlauf runCloudBackup → (neues Gerät) → runCloudRestore über
//     injizierte In-Memory-Ports: Daten landen verschlüsselt „in der Cloud" und
//     kommen auf einem leeren Gerät vollständig zurück (Aras' „PC verbrennt").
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
  collectCategory, applyCategory, backupFileId, pickNewestPerContentType,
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

ok('backupFileId stabil', backupFileId('devA', 'people') === backupFileId('devA', 'people'));
ok('backupFileId pro Gerät verschieden', backupFileId('devA', 'people') !== backupFileId('devB', 'people'));

const newest = pickNewestPerContentType([
  { id: 'f1', content_type: 'people', updated_at: '2026-01-01T00:00:00Z', storage_key: 'k1', size_bytes: 1, deleted_at: null },
  { id: 'f2', content_type: 'people', updated_at: '2026-06-01T00:00:00Z', storage_key: 'k2', size_bytes: 1, deleted_at: null },
  { id: 'f3', content_type: 'calendar', updated_at: '2026-03-01T00:00:00Z', storage_key: 'k3', size_bytes: 1, deleted_at: null },
  { id: 'f4', content_type: 'calendar', updated_at: '2026-09-01T00:00:00Z', storage_key: 'k4', size_bytes: 1, deleted_at: '2026-09-02T00:00:00Z' },
]);
expect('pickNewest people = jüngste', newest.get('people').id, 'f2');
expect('pickNewest calendar ignoriert Grabstein', newest.get('calendar').id, 'f3');

// ── 2) Voller Rundlauf über injizierte In-Memory-Ports ───────────────────────
//
// „Cloud" = Map storageKey → Bytes. „Index" = Map fileId → BackupFile. Verschlüsselung
// wird hier durch ein simples Reversibel-Wrap ersetzt (der echte Pfad nutzt
// encryptBackupBlob; die Reichweite/Schlüssel-Linie ist in cloud-crypto getestet).

function makeCloud() {
  const objects = new Map();   // storageKey -> ArrayBuffer
  const index = new Map();     // fileId -> BackupFile
  const folders = new Map();   // name -> id
  let serverClock = Date.parse('2026-06-17T00:00:00Z');
  return { objects, index, folders, tick: () => new Date(serverClock += 1000).toISOString() };
}

function depsFor(cloud, store, ctx, nowRef) {
  return {
    store,
    now: () => nowRef.t,
    context: () => ctx,
    ready: () => true,
    encrypt: async (plain) => new Blob([new Uint8Array(plain)]),
    decrypt: async (blob) => await blob.arrayBuffer(),
    upload: async (storageKey, blob) => { cloud.objects.set(storageKey, await blob.arrayBuffer()); },
    download: async (storageKey) => {
      if (!cloud.objects.has(storageKey)) throw new Error('not_found');
      return new Blob([new Uint8Array(cloud.objects.get(storageKey))]);
    },
    ensureFolders: async (_ctx, names) => {
      for (const n of names) if (!cloud.folders.has(n)) cloud.folders.set(n, `fld-${n}`);
      return new Map(names.map((n) => [n, cloud.folders.get(n)]));
    },
    commit: async (_ctx, args) => {
      const ts = cloud.tick();
      cloud.index.set(args.fileId, {
        id: args.fileId, content_type: args.contentType, storage_key: args.storageKey,
        size_bytes: args.sizeBytes, updated_at: ts, deleted_at: null,
      });
    },
    fetchIndex: async () => ({ folders: [], files: Array.from(cloud.index.values()), server_time: cloud.tick() }),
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

// Zweiter Restore ohne force: nichts Neues → alles übersprungen.
const restore2 = await runCloudRestore(freshDeps, { respectScope: false });
ok('Zweiter Restore inkrementell übersprungen', restore2.restored.length === 0);

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALLE TESTS GRÜN');
process.exit(failed ? 1 : 0);
