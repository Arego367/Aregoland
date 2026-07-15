// Aufgabe 764 — Tagebuch-Medien in der Cloud-Sicherung.
//
// Geprüft wird die echte Binär-Quelle des Tagebuchs (`diaryBinarySource`) gegen
// den echten Sicherungs-Motor — nur Cloud und IndexedDB sind nachgebaut:
//   • listDiaryMediaMeta() zählt über den storedAt-Index auf, OHNE die DataURLs
//     zu laden (die Zusicherung, an der die ganze Speicher-Rechnung hängt).
//   • Die v2-Migration legt den Index auf einer v1-Datenbank nach.
//   • Voller Rundlauf: Foto + Sprachnotiz sichern → leeres Gerät → beide sind
//     mit Bytes, MIME und `kind` zurück („Handy weg" ist nicht mehr „weg").
//   • Gelöschtes Medium verschwindet auch aus der Sicherung (kein Zombie).
//
// Lauf:  npx tsx tests/diary-media-backup.smoke.mjs

// ── Eigenbau-IndexedDB (nur was diary-media.ts wirklich nutzt) ───────────────
// Bewusst kein fake-indexeddb: eine Fremd-Abhängigkeit braucht Aras' Freigabe,
// und für put/get/getKey/delete + einen Schlüssel-Cursor lohnt sie nicht.

function makeIndexedDB() {
  const dbs = new Map(); // name → { version, stores: Map<store, {keyPath, indexes:Set, rows:Map}> }
  const fire = (obj, ev) => queueMicrotask(() => obj[ev]?.());

  function request() { return { onsuccess: null, onerror: null, result: undefined, error: null }; }

  function objectStoreFor(store) {
    const api = {
      get indexNames() { return { contains: (n) => store.indexes.has(n) }; },
      createIndex: (name) => { store.indexes.add(name); },
      put: (value) => { store.rows.set(value[store.keyPath], value); return request(); },
      get: (key) => {
        const req = request();
        queueMicrotask(() => { req.result = store.rows.get(key); fire(req, 'onsuccess'); });
        return req;
      },
      getKey: (key) => {
        const req = request();
        queueMicrotask(() => { req.result = store.rows.has(key) ? key : undefined; fire(req, 'onsuccess'); });
        return req;
      },
      delete: (key) => { store.rows.delete(key); return request(); },
      index: (name) => {
        if (!store.indexes.has(name)) throw new Error(`no_index:${name}`);
        return {
          // Schlüssel-Cursor: liefert NUR key + primaryKey, nie den Wert —
          // genau das prüft der Test unten (`readsWithoutValue`).
          openKeyCursor: () => {
            const req = request();
            const rows = [...store.rows.values()].sort((a, b) => String(a[name]).localeCompare(String(b[name])));
            let i = 0;
            const step = () => {
              if (i >= rows.length) { req.result = null; fire(req, 'onsuccess'); return; }
              const row = rows[i++];
              req.result = { key: row[name], primaryKey: row[store.keyPath], continue: () => queueMicrotask(step) };
              fire(req, 'onsuccess');
            };
            queueMicrotask(step);
            return req;
          },
        };
      },
    };
    return api;
  }

  return {
    __dbs: dbs,
    open(name, version) {
      const req = request();
      queueMicrotask(() => {
        let db = dbs.get(name);
        if (!db) { db = { version: 0, stores: new Map() }; dbs.set(name, db); }
        const handle = {
          get objectStoreNames() { return { contains: (n) => db.stores.has(n) }; },
          createObjectStore: (n, opts) => {
            db.stores.set(n, { keyPath: opts.keyPath, indexes: new Set(), rows: new Map() });
            return objectStoreFor(db.stores.get(n));
          },
          transaction: (n) => {
            const tx = { objectStore: () => objectStoreFor(db.stores.get(n)), oncomplete: null, onerror: null };
            queueMicrotask(() => fire(tx, 'oncomplete'));
            return tx;
          },
        };
        req.result = handle;
        if (version > db.version) {
          // Ein anderer Tab hält die alte Fassung offen → blockiert.
          if (db.blocked) { fire(req, 'onblocked'); return; }
          req.transaction = { objectStore: (n) => objectStoreFor(db.stores.get(n)) };
          db.version = version;
          fire(req, 'onupgradeneeded');
        }
        queueMicrotask(() => fire(req, 'onsuccess'));
      });
      return req;
    },
  };
}

// Ein v1-Bestand, wie er auf einem Gerät von VOR dieser Änderung liegt: Store
// „media" mit dem alten `kind`-Index, ohne `storedAt`. Der erste Zugriff des
// echten Moduls öffnet mit Version 2 und muss den Index nachlegen.
const idb = makeIndexedDB();
idb.__dbs.set('aregoland-diary-media', {
  version: 1,
  stores: new Map([['media', { keyPath: 'id', indexes: new Set(['kind']), rows: new Map() }]]),
});
const v1Store = idb.__dbs.get('aregoland-diary-media').stores.get('media');
globalThis.indexedDB = idb;

const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => lsStore.set(k, String(v)),
  removeItem: (k) => lsStore.delete(k),
  key: (i) => [...lsStore.keys()][i] ?? null,
  get length() { return lsStore.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }

let failed = false;
const ok = (name, cond) => { console.log(`${cond ? '✓' : '✗'} ${name}`); if (!cond) failed = true; };
const expect = (name, actual, want) => ok(`${name}${actual === want ? '' : `  (erwartet ${JSON.stringify(want)}, war ${JSON.stringify(actual)})`}`, actual === want);

const media = await import('../src/app/lib/diary-media.ts');
const engine = await import('../src/app/lib/cloud-backup-engine.ts');
const { putDiaryMedia, getDiaryMedia, deleteDiaryMedia, listDiaryMediaMeta, hasDiaryMedia, diaryBinarySource } = media;
const { runCloudBackup, runCloudRestore, registerBackupBinarySource, __clearBackupBinarySources } = engine;

const FOTO = 'data:image/jpeg;base64,AAAABBBBCCCC';
const NOTIZ = 'data:audio/webm;codecs=opus;base64,DDDDEEEE';

// ── 1) v2-Migration auf einem echten v1-Bestand ──────────────────────────────
ok('v1-Bestand hat den storedAt-Index noch nicht', !v1Store.indexes.has('storedAt'));
// Erster Zugriff → das Modul öffnet mit Version 2 → onupgradeneeded muss den
// Index nachlegen, ohne den Store neu anzulegen (sonst wären die Medien weg).
await putDiaryMedia({ id: 'dm-foto', kind: 'photo', dataUrl: FOTO, storedAt: '2026-06-01T10:00:00Z' });
ok('v2-Migration legt den storedAt-Index auf dem Altbestand nach', v1Store.indexes.has('storedAt'));
ok('der alte kind-Index bleibt erhalten', v1Store.indexes.has('kind'));

// ── 2) Auflisten ohne die Bytes zu laden ─────────────────────────────────────
await putDiaryMedia({ id: 'dm-notiz', kind: 'voice', dataUrl: NOTIZ, storedAt: '2026-06-02T10:00:00Z' });

const metaList = await listDiaryMediaMeta();
expect('listDiaryMediaMeta findet beide Medien', metaList.length, 2);
ok('Meta trägt Id + Zeitstempel', metaList.every((m) => m.id && m.storedAt));
ok('Meta trägt KEINE Bytes (sonst läge die ganze Sammlung im Speicher)',
  metaList.every((m) => !('dataUrl' in m)));
expect('hasDiaryMedia sagt ja', await hasDiaryMedia('dm-foto'), true);
expect('hasDiaryMedia sagt nein bei Unbekanntem', await hasDiaryMedia('dm-weg'), false);

// ── 3) Voller Rundlauf: „Handy weg" ist nicht mehr „weg" ────────────────────
const cloud = new Map();
const deps = {
  store: {
    getItem: (k) => localStorage.getItem(k),
    setItem: (k, v) => localStorage.setItem(k, v),
    keys: () => [...lsStore.keys()],
  },
  now: () => Date.parse('2026-06-17T08:00:00Z'),
  context: () => ({ deviceId: 'PC-1', alId: 'al-x', signingKey: {} }),
  ready: () => true,
  encrypt: async (plain) => new Blob([new Uint8Array(plain)]),
  decrypt: async (blob) => await blob.arrayBuffer(),
  upload: async (key, blob) => { cloud.set(key, { bytes: await blob.arrayBuffer(), lm: '2026-06-17T08:00:01Z' }); },
  download: async (key) => {
    if (!cloud.has(key)) throw new Error('not_found');
    return new Blob([new Uint8Array(cloud.get(key).bytes)]);
  },
  list: async (prefix) => [...cloud.entries()]
    .filter(([k]) => k.startsWith(prefix))
    .map(([k, v]) => ({ storageKey: k, lastModified: v.lm, sizeBytes: v.bytes.byteLength })),
  remove: async (key) => { cloud.delete(key); },
  discover: async () => [],
};

__clearBackupBinarySources();
registerBackupBinarySource('diary', diaryBinarySource());

const backup = await runCloudBackup(deps, { respectScope: false });
ok('Sicherung lief ohne Fehler', backup.ran && backup.failed.length === 0);
expect('beide Medien sind gesichert', backup.binary.uploaded, 2);
ok('sie liegen als eigene Objekte im Dateien-Ordner',
  [...cloud.keys()].filter((k) => k.startsWith('Aregoland-Dateien/Tagebuch/diary/')).length === 2);

// Zweiter Lauf: ein Medium ändert sich nie → kein erneuter Upload.
const backup2 = await runCloudBackup(deps, { respectScope: false });
expect('unveränderte Medien gehen nicht erneut hoch', backup2.binary.uploaded, 0);

// Das Handy ist weg — neues, leeres Gerät.
for (const id of ['dm-foto', 'dm-notiz']) await deleteDiaryMedia([id]);
expect('das neue Gerät hat keine Medien', (await listDiaryMediaMeta()).length, 0);
lsStore.delete('aregoland_cloud_backup_binary_state');

const restore = await runCloudRestore(deps, { respectScope: false, force: true });
ok('Wiederherstellung lief ohne Fehler', restore.failed.length === 0);
expect('beide Medien sind zurück', restore.binary.restored, 2);

const foto = await getDiaryMedia('dm-foto');
const notiz = await getDiaryMedia('dm-notiz');
expect('das Foto hat exakt seine Bytes zurück', foto?.dataUrl, FOTO);
expect('die Sprachnotiz hat exakt ihre Bytes zurück', notiz?.dataUrl, NOTIZ);
expect('das Foto ist wieder als Foto erkannt', foto?.kind, 'photo');
expect('die Sprachnotiz ist wieder als Sprachnotiz erkannt', notiz?.kind, 'voice');
expect('der echte Zeitstempel kommt zurück, nicht der Hochlade-Zeitpunkt',
  foto?.storedAt, '2026-06-01T10:00:00.000Z');

// ── 4) Gelöschtes Medium verschwindet auch aus der Sicherung ─────────────────
// Erst sichern, damit dieses Gerät seine eigenen Objekte kennt — nur die räumt
// es später weg (der Zustand ist gerätelokal).
await runCloudBackup(deps, { respectScope: false });
await deleteDiaryMedia(['dm-notiz']);
const backup3 = await runCloudBackup(deps, { respectScope: false });
expect('das gelöschte Medium fliegt aus der Sicherung', backup3.binary.removed, 1);

// Der Beweis, der zählt: ein leeres Gerät bekommt die Notiz nicht zurück.
await deleteDiaryMedia(['dm-foto']);
lsStore.delete('aregoland_cloud_backup_binary_state');
const restore2 = await runCloudRestore(deps, { respectScope: false, force: true });
expect('nur das Foto kommt zurück', restore2.binary.restored, 1);
ok('die gelöschte Sprachnotiz kommt NICHT als Zombie zurück', !(await hasDiaryMedia('dm-notiz')));
ok('das Foto ist sehr wohl wieder da', await hasDiaryMedia('dm-foto'));

// ── 5) Blockierte Datenbank: scheitern statt ewig warten ────────────────────
//
// Diese Datenbank ist die einzige im Code, die je eine Version anhebt — der
// Blockier-Fall (alter Tab hält die alte Fassung offen) tritt also erstmals hier
// auf. Ohne `onblocked` würde das Öffnen NIE fertig, `list()` nie zurückkehren,
// der Sicherungs-Lauf nie enden — und der Zeitgeber hielte sich für immer für
// „läuft noch" und sicherte danach GAR NICHTS mehr, auch Profil und Kontakte nicht.
{
  const blockedIdb = makeIndexedDB();
  blockedIdb.__dbs.set('aregoland-diary-media', {
    version: 1, blocked: true,
    stores: new Map([['media', { keyPath: 'id', indexes: new Set(['kind']), rows: new Map() }]]),
  });
  const realIdb = globalThis.indexedDB;
  globalThis.indexedDB = blockedIdb;
  // Frischer Modul-Import, damit die zwischengespeicherte Verbindung nicht greift.
  const fresh = await import('../src/app/lib/diary-media.ts?blocked');
  const outcome = await Promise.race([
    fresh.listDiaryMediaMeta().then(() => 'fertig').catch(() => 'gescheitert'),
    new Promise((r) => setTimeout(() => r('HÄNGT'), 300)),
  ]);
  ok('blockierte Datenbank scheitert ehrlich, statt ewig zu hängen', outcome === 'gescheitert');
  globalThis.indexedDB = realIdb;
}

__clearBackupBinarySources();
console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALLE TESTS GRÜN');
process.exit(failed ? 1 : 0);
