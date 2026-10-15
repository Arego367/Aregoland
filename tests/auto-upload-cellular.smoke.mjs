// Aufgabe 939 — „Auch im Mobilfunk hochladen": Standard ist WLAN, Mobilfunk
// schaltet der Nutzer selbst dazu.
//
// Geprüft wird genau das, was hier schiefgehen KANN:
//   • Unbekanntes Netz bremst NICHT. Die Netz-Erkennung fehlt auf vielen Geräten
//     (Desktop fast immer). Wer bei „weiß nicht" wartet, schaltet die Sicherung
//     auf genau den Geräten ab, die am zuverlässigsten sichern.
//   • Warten ist KEIN Fehlschlag. Was aufs WLAN wartet, darf nicht in `failed`
//     landen — sonst stünde dauerhaft „einiges konnte nicht gesichert werden",
//     obwohl alles in Ordnung ist.
//   • Bewusste Handlungen laufen immer. „Jetzt sichern" ist kein selbsttätiger
//     Lauf und wird nie gebremst.
//   • Nichts geht verloren: was diesmal wartet, geht beim nächsten WLAN-Lauf hoch.
//
// Lauf:  npx tsx tests/auto-upload-cellular.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.Event = class { constructor(type) { this.type = type; } };

/** Netz-Auskunft des Geräts stellen — `null` heißt „Gerät sagt gar nichts". */
function setConnection(connection) {
  Object.defineProperty(globalThis, 'navigator', {
    value: { userAgent: 'node', language: 'de', onLine: true, ...(connection ? { connection } : {}) },
    configurable: true,
  });
}
setConnection(null);

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) { console.log(`✗ ${label}  (erwartet ${e}, war ${a})`); failed = true; }
  else console.log(`✓ ${label}`);
};
const ok = (label, cond) => { if (!cond) { console.log(`✗ ${label}`); failed = true; } else console.log(`✓ ${label}`); };

const policy = await import('../src/app/lib/auto-upload-policy.ts');
const { isCellularAutoUploadAllowed, setCellularAutoUploadAllowed, shouldDeferAutoUpload } = policy;
const { isOnCellular } = await import('../src/app/lib/network-type.ts');
const { runCloudBackup, registerBackupBinarySource, __clearBackupBinarySources } =
  await import('../src/app/lib/cloud-backup-engine.ts');

// ── 1) Der Schalter selbst ───────────────────────────────────────────────────

ok('Standard ist aus (WLAN)', isCellularAutoUploadAllowed() === false);

// Kein `connection` am Gerät = unbekanntes Netz.
setConnection(null);
ok('unbekanntes Netz: kein Mobilfunk', isOnCellular() === false);
ok('unbekanntes Netz bremst NICHT', shouldDeferAutoUpload() === false);

// `effectiveType` allein ist keine Mobilfunk-Aussage — „3g" meldet auch ein
// lahmes WLAN. Also weiter „nicht Mobilfunk".
setConnection({ effectiveType: '3g' });
ok('nur effectiveType: keine Mobilfunk-Aussage → bremst nicht', shouldDeferAutoUpload() === false);

setConnection({ type: 'wifi' });
ok('WLAN erkannt: bremst nicht', shouldDeferAutoUpload() === false);

setConnection({ type: 'cellular' });
ok('Mobilfunk erkannt + Schalter aus: wartet', shouldDeferAutoUpload() === true);

setCellularAutoUploadAllowed(true);
ok('Schalter an: Mobilfunk lädt hoch', shouldDeferAutoUpload() === false);
ok('Schalter ist gemerkt', isCellularAutoUploadAllowed() === true);
setCellularAutoUploadAllowed(false);
ok('Schalter aus: wartet wieder', shouldDeferAutoUpload() === true);
setConnection(null);

// ── 2) Der Sicherungs-Motor ──────────────────────────────────────────────────

function mapStore(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    keys: () => Array.from(m.keys()),
  };
}

/** In-Memory-Binär-Quelle — steht für die großen Sachen (Fotos, Videos). */
function makeBinarySource(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    onRead: null,
    list: async () => Array.from(items, ([id, v]) => ({ id, updatedAt: v.updatedAt })),
    read: async function (id) {
      if (this.onRead) this.onRead(id);
      return items.has(id) ? new Blob([items.get(id).text]) : null;
    },
    has: async (id) => items.has(id),
    write: async (item, blob) => { items.set(item.id, { updatedAt: item.updatedAt, text: await blob.text() }); },
  };
}

/** Ports mit steuerbarer Netz-Antwort (`state.defer`). */
function depsFor(cloud, store, state) {
  return {
    store,
    now: () => Date.parse('2026-08-04T08:00:00Z'),
    context: () => ({ deviceId: 'PC-device-123456', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }),
    ready: () => true,
    encrypt: async (plain) => new Blob([new Uint8Array(plain)]),
    decrypt: async (blob) => await blob.arrayBuffer(),
    upload: async (storageKey, blob) => { cloud.set(storageKey, await blob.arrayBuffer()); },
    download: async (storageKey) => new Blob([new Uint8Array(cloud.get(storageKey))]),
    list: async () => [],
    remove: async (storageKey) => { cloud.delete(storageKey); },
    discover: async () => [],
    deferUpload: () => state.defer,
  };
}

const baseStore = () => mapStore({
  aregoland_identity: '{"deviceId":"PC-device-123456"}',
  aregoland_al_id: 'al-xyz',
  aregoland_profile: '{"name":"Aras"}',
  aregoland_diary_entries: '[{"id":"d1","photos":["dm-a"]}]',
});

// 2a) Selbsttätiger Lauf im Mobilfunk: gar nicht erst losgehen.
{
  const cloud = new Map();
  const state = { defer: true };
  __clearBackupBinarySources();
  registerBackupBinarySource('diary', makeBinarySource({
    'dm-a': { updatedAt: '2026-06-01T10:00:00Z', text: 'VIDEO-BYTES-A' },
  }));
  const res = await runCloudBackup(depsFor(cloud, baseStore(), state), { respectScope: false, auto: true });
  expect('Mobilfunk: Lauf wartet, statt zu laufen', res.ran, false);
  expect('Grund steht dran', res.reason, 'cellular');
  expect('nichts hochgeladen', cloud.size, 0);
  expect('WARTEN IST KEIN FEHLSCHLAG', res.failed, []);
}

// 2b) Dieselbe Lage, aber der Nutzer drückt „Jetzt sichern": bewusste Handlung
//     → läuft. Ein Schalter, der eine gerade gedrückte Taste stumm blockiert,
//     versteht niemand.
{
  const cloud = new Map();
  const state = { defer: true };
  __clearBackupBinarySources();
  registerBackupBinarySource('diary', makeBinarySource({
    'dm-a': { updatedAt: '2026-06-01T10:00:00Z', text: 'VIDEO-BYTES-A' },
  }));
  const res = await runCloudBackup(depsFor(cloud, baseStore(), state), { respectScope: false });
  ok('„Jetzt sichern" läuft auch im Mobilfunk', res.ran && res.failed.length === 0);
  expect('und lädt das große Element hoch', res.binary.uploaded, 1);
  expect('nichts wurde zurückgestellt', res.deferred, 0);
}

// 2c) Netz wechselt MITTEN im Lauf (WLAN verlassen): der Rest wartet, ohne dass
//     etwas als kaputt gemeldet wird — und geht beim nächsten WLAN-Lauf hoch.
//     Seit 2949s hält auch das angefangene Element an (der Stück-Upload fragt vor
//     jedem Stück, `chunk_deferred`): es zählt als wartend, nicht als fertig.
{
  const cloud = new Map();
  const state = { defer: false };
  const store = baseStore();
  const source = makeBinarySource({
    'dm-a': { updatedAt: '2026-06-01T10:00:00Z', text: 'VIDEO-BYTES-A' },
    'dm-b': { updatedAt: '2026-06-02T10:00:00Z', text: 'VIDEO-BYTES-B' },
    'dm-c': { updatedAt: '2026-06-03T10:00:00Z', text: 'VIDEO-BYTES-C' },
  });
  // Beim ersten gelesenen Element geht das WLAN weg.
  source.onRead = () => { state.defer = true; };
  __clearBackupBinarySources();
  registerBackupBinarySource('diary', source);
  const deps = depsFor(cloud, store, state);

  const res = await runCloudBackup(deps, { respectScope: false, auto: true });
  ok('Lauf hat begonnen (WLAN war da)', res.ran);
  expect('auch das angefangene Element hält an', res.binary.uploaded, 0);
  expect('alle drei warten', res.deferred, 3);
  expect('und NICHTS gilt als gescheitert', res.failed, []);

  // WLAN ist zurück → der nächste selbsttätige Lauf holt die Wartenden nach.
  state.defer = false;
  source.onRead = null;
  const res2 = await runCloudBackup(deps, { respectScope: false, auto: true });
  expect('nachgeholt: alle drei Wartenden', res2.binary.uploaded, 3);
  expect('nichts galt schon als gesichert', res2.binary.unchanged, 0);
  expect('nichts gescheitert', res2.failed, []);
  expect('nichts mehr zurückgestellt', res2.deferred, 0);
  ok('alle drei Elemente liegen jetzt in der eigenen Cloud',
    // Gezählt wird je Element seine Marke unter `Aregoland-Dateien/` — seit 1753 geht
    // jedes Element im Stück-Format hoch, seine Stücke liegen unter `Aregoland-Teile/`.
    [...cloud.keys()].filter((k) => k.startsWith('Aregoland-Dateien/') && k.includes('/diary/')).length === 3);
}

// 2d) Ohne Netz-Auskunft (Desktop) läuft der selbsttätige Lauf ganz normal.
{
  const cloud = new Map();
  __clearBackupBinarySources();
  registerBackupBinarySource('diary', makeBinarySource({
    'dm-a': { updatedAt: '2026-06-01T10:00:00Z', text: 'VIDEO-BYTES-A' },
  }));
  const deps = depsFor(cloud, baseStore(), { defer: false });
  delete deps.deferUpload; // Port fehlt ganz — darf nie bremsen
  const res = await runCloudBackup(deps, { respectScope: false, auto: true });
  ok('ohne Netz-Auskunft läuft der selbsttätige Lauf', res.ran && res.failed.length === 0);
  expect('und sichert das große Element', res.binary.uploaded, 1);
}

// 2e) The WIRING: the engine's real default ports carry the cellular policy.
//     2a–2d hand in their own `deferUpload` stub, so the port the app really
//     runs with was never exercised — a `deferUpload: () => false` behind the
//     real one in `defaultCloudBackupDeps()` stayed green (1352h). Here the
//     port is taken from `defaultCloudBackupDeps()` itself and driven through
//     `runCloudBackup` on a detected cellular network; the other ports stay the
//     test's in-memory ones. Counter-probe: the same port on Wi-Fi and with the
//     switch on lets the run go, so the port really reads the network.
{
  const { defaultCloudBackupDeps } = await import('../src/app/lib/cloud-backup-engine.ts');
  const realPort = defaultCloudBackupDeps().deferUpload;
  ok('stage: the default ports carry a deferUpload port', typeof realPort === 'function');
  const runWithRealPort = async () => {
    const cloud = new Map();
    __clearBackupBinarySources();
    registerBackupBinarySource('diary', makeBinarySource({
      'dm-a': { updatedAt: '2026-06-01T10:00:00Z', text: 'VIDEO-BYTES-A' },
    }));
    const deps = { ...depsFor(cloud, baseStore(), { defer: false }), deferUpload: realPort };
    const res = await runCloudBackup(deps, { respectScope: false, auto: true });
    return { res, cloud };
  };

  setConnection({ type: 'cellular' });
  {
    const { res, cloud } = await runWithRealPort();
    expect('real port, cellular, switch off: the automatic run waits', res.ran, false);
    expect('real port: the reason is cellular', res.reason, 'cellular');
    expect('real port: nothing uploaded', cloud.size, 0);
  }
  setCellularAutoUploadAllowed(true);
  {
    const { res } = await runWithRealPort();
    ok('counter-probe real port: with the switch on the run goes on cellular', res.ran && res.binary.uploaded === 1);
  }
  setCellularAutoUploadAllowed(false);
  setConnection({ type: 'wifi' });
  {
    const { res } = await runWithRealPort();
    ok('counter-probe real port: on Wi-Fi the run goes', res.ran && res.binary.uploaded === 1);
  }
  setConnection(null);
}

__clearBackupBinarySources();

// ── 3) Nest-Auto-Aufnahme ────────────────────────────────────────────────────
//
// Die dritte selbsttätige Stelle läuft unter DEMSELBEN Schalter. Gebremst wird
// erst die Verteil-Stufe — alles davor ist rein örtlich. Das Heikle daran ist
// das SICHERE LÖSCHEN: bei „nicht auf diesem Gerät" wird lokal weggeworfen,
// sobald ein Halter bestätigt hat. Ein wartendes Element darf darum niemals als
// verteilt zählen, sonst wäre das einzige Exemplar weg.

/** Minimales IndexedDB für den Nest-Byte-Speicher (Eigenbau, kein Fremd-Baustein). */
function installFakeIndexedDb() {
  const stores = new Map(); // storeName → Map(key → value)
  const later = (fn) => queueMicrotask(fn);
  const makeRequest = (compute) => {
    const req = {};
    later(() => { req.result = compute(); req.onsuccess?.(); });
    return req;
  };
  const objectStore = (name) => {
    const rows = stores.get(name);
    return {
      put: (obj) => makeRequest(() => { rows.set(obj.hash, obj); return undefined; }),
      get: (key) => makeRequest(() => rows.get(key) ?? undefined),
      getKey: (key) => makeRequest(() => (rows.has(key) ? key : undefined)),
      delete: (key) => makeRequest(() => { rows.delete(key); return undefined; }),
      createIndex: () => {},
      index: () => ({ getAll: (area) => makeRequest(() => [...rows.values()].filter((r) => r.area === area)) }),
    };
  };
  const db = {
    objectStoreNames: { contains: (n) => stores.has(n) },
    createObjectStore: (n) => { stores.set(n, new Map()); return objectStore(n); },
    transaction: (name) => {
      const tx = { objectStore: () => objectStore(name) };
      later(() => later(() => tx.oncomplete?.()));
      return tx;
    },
  };
  globalThis.indexedDB = {
    open: () => {
      const req = { result: db };
      later(() => { req.onupgradeneeded?.(); req.onsuccess?.(); });
      return req;
    },
  };
  return stores;
}

installFakeIndexedDb();

const { getNestByteTransport } = await import('../src/app/lib/nest/nest-byte-transport.ts');
const transport = getNestByteTransport();
transport.ownDeviceId = 'me'; // sonst würde `start()` gebraucht (Mesh, Konto-Geheimnis)

/** Die eigene Bereichs-Wahl setzen — dieselbe Ablage, die die App liest. */
function setPlacement(area, placement) {
  localStorage.setItem('aregoland_nest_placements', JSON.stringify({
    me: { deviceId: 'me', placements: { [area]: placement }, updatedAt: '2026-08-04T00:00:00Z' },
  }));
}

/** `distribute` beobachtbar machen — der Test braucht kein echtes Netz. */
let distributeCalls = 0;
let distributeConfirms = 1;
transport.distribute = async () => { distributeCalls++; return distributeConfirms; };

const objectLiesLocal = async (hash) => {
  const { hasNestByteObject } = await import('../src/app/lib/nest/nest-byte-store.ts');
  return await hasNestByteObject(hash);
};
const offer = (bytesText, opts) => transport.offerObject(
  { name: 'clip.mp4', mime: 'video/mp4', blob: new Blob([bytesText], { type: 'video/mp4' }), area: 'videos' },
  opts,
);

// 3a) „nicht auf diesem Gerät" + Mobilfunk + selbsttätig: nichts geht raus, und
//     das Volloriginal bleibt liegen (sicheres Löschen unangetastet).
setConnection({ type: 'cellular' });
setPlacement('videos', 'not-this');
distributeCalls = 0;
{
  const res = await offer('NEST-VIDEO-WARTET', { auto: true });
  expect('Mobilfunk: gar nicht erst verteilt', distributeCalls, 0);
  expect('als wartend gemeldet', res.deferred, true);
  expect('kein Halter bestätigt', res.confirmed, 0);
  expect('NICHTS lokal weggeworfen', res.droppedLocal, false);
  ok('das Volloriginal liegt lokal', await objectLiesLocal(res.hash));
}

// 3b) Gleiche Lage, aber der Nutzer legt die Datei selbst ins Nest: läuft.
distributeCalls = 0;
{
  const res = await offer('NEST-VIDEO-BEWUSST', {});
  expect('„In mein Nest legen" verteilt auch im Mobilfunk', distributeCalls, 1);
  expect('hat nicht gewartet', res.deferred, false);
  expect('Halter hat bestätigt', res.confirmed, 1);
  expect('erst DANN wird lokal weggeworfen', res.droppedLocal, true);
}

// 3c) „nur auf diesem Gerät behalten": geht nie ins Netz — darf also nie warten.
setPlacement('videos', 'only-this');
distributeCalls = 0;
{
  const res = await offer('NEST-VIDEO-NUR-HIER', { auto: true });
  expect('nichts zu verteilen', distributeCalls, 0);
  expect('und NICHT als wartend gemeldet', res.deferred, false);
  expect('lokal abgelegt, sofort', res.heldLocal, true);
  ok('die Bytes liegen lokal', await objectLiesLocal(res.hash));
}

// 3d) „alle Geräte" + Mobilfunk + selbsttätig: das Spiegeln wartet, die Bytes
//     liegen aber schon lokal — nichts geht verloren.
setPlacement('videos', 'all');
distributeCalls = 0;
{
  const res = await offer('NEST-VIDEO-SPIEGELN', { auto: true });
  expect('Mobilfunk: nicht gespiegelt', distributeCalls, 0);
  expect('als wartend gemeldet', res.deferred, true);
  expect('lokal gehalten', res.heldLocal, true);
  ok('die Bytes liegen lokal', await objectLiesLocal(res.hash));
}

// 3e) Zurück im WLAN läuft dasselbe Angebot durch.
setConnection({ type: 'wifi' });
distributeCalls = 0;
{
  const res = await offer('NEST-VIDEO-SPIEGELN', { auto: true });
  expect('im WLAN wird gespiegelt', distributeCalls, 1);
  expect('nichts wartet mehr', res.deferred, false);
}

// 3f) Schalter an: auch im Mobilfunk wird verteilt.
setConnection({ type: 'cellular' });
setCellularAutoUploadAllowed(true);
distributeCalls = 0;
{
  const res = await offer('NEST-VIDEO-MIT-SCHALTER', { auto: true });
  expect('mit Schalter wird auch im Mobilfunk verteilt', distributeCalls, 1);
  expect('nichts wartet', res.deferred, false);
}
setCellularAutoUploadAllowed(false);
setConnection(null);

console.log(failed ? '\nTESTS ROT' : '\nALLE TESTS GRÜN');
process.exit(failed ? 1 : 0);
