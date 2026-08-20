// Aufgabe 524bv — Smoke-Test für den client-direkten Byte-Transfer der HAUS-Wolke
// (Brücken-Modell, Weg B).
//
// Geprüft wird der ECHTE Modul-Code:
//
//   1) `extractNonSecretConfig` (space-cloud-folder-secret-sync.ts) — das
//      Komplement zu `extractProviderSecrets`: alle Config-Felder OHNE die
//      geheimen, leere Werte fallen raus.
//   2) `getSpaceFolderProviderFullConfig` — non-secret Config + Geheimnis
//      gemerged; kein Record (= dieses Gerät ist keine Brücke) → null.
//   3) `buildSpaceDirectAdapterByProvider` (space-cloud-api.ts) — das Gating:
//      einen Direkt-Adapter gibt es NUR für einen direkt-fähigen Anbieter MIT
//      vollem Zugang an diesem Gerät. Ohne Geheimnis (Nicht-Brücke) oder bei
//      einem nicht direkt-fähigen Anbieter (onedrive) kommt `null` — und das ist
//      der Rückfall auf Server-Weg bzw. Brücken-Relay.
//
// Warum das Gating zählt: ein `null` zu viel schickt Bytes über den Server, den
// es dafür nicht mehr gibt; ein Adapter zu viel lässt ein Gerät ohne Zugang
// direkt an den Speicher gehen und der Transfer stirbt mitten drin.
//
// 1257ad: Bis hierher baute dieser Test die drei Funktionen im Testfile NACH und
// prüfte damit nur seine eigene Kopie — keine Änderung am Modul konnte ihn rot
// machen. Ein Test, der beim Kaputtmachen des Geprüften grün bleibt, belegt
// nichts (S7).
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-cloud-direct-transfer.smoke.mjs

// ── Umgebung ────────────────────────────────────────────────────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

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

const SPACE = 's1';
store.set('aregoland_identity', JSON.stringify({
  deviceId: 'devBridge', publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
  keyType: 'jwk', displayName: 'Bruecke', createdAt: '2026-01-01T00:00:00.000Z',
}));
store.set('aregoland_spaces', JSON.stringify([{ id: SPACE, name: 'Haus', founderId: 'devBridge', rooms: [] }]));

const {
  extractNonSecretConfig,
  getSpaceFolderProviderFullConfig,
  setSpaceFolderProviderSecret,
} = await import('../src/app/lib/space-cloud-folder-secret-sync.ts');
const { buildSpaceDirectAdapterByProvider } = await import('../src/app/lib/space-cloud-api.ts');

// ── 1) extractNonSecretConfig ───────────────────────────────────────────────
expect('non-secret: s3 ohne secretKey',
  extractNonSecretConfig('custom-s3', { endpoint: 'e', region: 'r', bucket: 'b', accessKey: 'a', secretKey: 'S' }),
  { endpoint: 'e', region: 'r', bucket: 'b', accessKey: 'a' });
expect('non-secret: webdav ohne password',
  extractNonSecretConfig('webdav', { url: 'u', username: 'n', password: 'P' }), { url: 'u', username: 'n' });
expect('non-secret: leere Werte fallen raus',
  extractNonSecretConfig('webdav', { url: 'u', username: '', password: 'P' }), { url: 'u' });
expect('non-secret: nur Geheimnis → undefined',
  extractNonSecretConfig('webdav', { password: 'P' }), undefined);
expect('non-secret: ohne Config → undefined', extractNonSecretConfig('webdav', null), undefined);

// ── 2) Volle Config nur mit lokalem Geheimnis ───────────────────────────────
{
  store.delete('aregoland_space_cloud_folder_secrets');
  expect('ohne Record → keine volle Config (kein Brücken-Gerät)',
    getSpaceFolderProviderFullConfig(SPACE, 'f1', 0), null);

  setSpaceFolderProviderSecret(SPACE, 'f1', 0, 'custom-s3', {
    endpoint: 'https://s3.example', region: 'eu', bucket: 'haus', accessKey: 'AK', secretKey: 'SK',
  });
  expect('mit Record → offen + geheim zusammengesetzt',
    getSpaceFolderProviderFullConfig(SPACE, 'f1', 0),
    { endpoint: 'https://s3.example', region: 'eu', bucket: 'haus', accessKey: 'AK', secretKey: 'SK' });
}

// ── 3) Adapter-Gating ───────────────────────────────────────────────────────
{
  expect('direkt-fähiger Anbieter MIT vollem Zugang → Adapter',
    buildSpaceDirectAdapterByProvider(SPACE, 'f1', 'custom-s3')?.kind, 's3');

  // Der Gegen-Anbieter muss selbst DIREKT-FAEHIG sein, sonst prueft die Zeile
  // nichts: `webdav` scheitert in Node schon an `isNativeHttpAvailable()`, und
  // die Zusicherung waere auch dann gruen, wenn der Anbieter-Filter fehlte.
  // `google-drive` ist unbedingt direkt-faehig — hier zaehlt wirklich der Filter.
  expect('anderer direkt-fähiger Anbieter am selben Ordner → kein Adapter',
    buildSpaceDirectAdapterByProvider(SPACE, 'f1', 'google-drive'), null);

  // Und die Gegenrichtung: ein google-drive-Slot gibt keinen S3-Adapter her.
  // google-drive hat keine Geheimnis-Felder (der Zugang haengt am Konto-Verweis),
  // also legt `setSpaceFolderProviderSecret` dafuer nichts an — der Slot wird
  // hier direkt in die Ablage gestellt. Das ist Umgebung, nicht das Geprüfte.
  {
    const vorhanden = JSON.parse(localStorage.getItem('aregoland_space_cloud_folder_secrets') ?? '[]');
    vorhanden.push({
      id: `${SPACE}:f3:0`, spaceId: SPACE, folderId: 'f3', position: 0, provider: 'google-drive',
      config: { accountId: 'gd-1' }, secrets: {}, updatedAt: '2026-01-01T00:00:00.000Z',
    });
    localStorage.setItem('aregoland_space_cloud_folder_secrets', JSON.stringify(vorhanden));
  }
  expect('google-drive-Slot → Adapter für google-drive',
    !!buildSpaceDirectAdapterByProvider(SPACE, 'f3', 'google-drive'), true);
  expect('google-drive-Slot gibt KEINEN S3-Adapter her',
    buildSpaceDirectAdapterByProvider(SPACE, 'f3', 'custom-s3'), null);

  // Der Fall, den der Slot-Anbieter-Riegel wirklich meint (Kommentar im Modul):
  // ein Anbieter, dessen Adapter GAR KEINE Config braucht — „eigener PC". Ohne
  // den Riegel baute die Auflösung aus dem S3-Slot einen PC-Adapter, und die
  // Bytes lägen woanders, als die Datei-Zeile behauptet. Ein
  // Konfigurations-Fehler faengt das hier NICHT ab: der PC-Adapter nimmt alles.
  globalThis.__TAURI_INTERNALS__ = { invoke: async () => { throw new Error('kein echter PC'); } };
  expect('S3-Slot gibt KEINEN „eigener PC"-Adapter her',
    buildSpaceDirectAdapterByProvider(SPACE, 'f1', 'aregoland-desktop'), null);
  delete globalThis.__TAURI_INTERNALS__;

  expect('fremder Ordner → kein Adapter',
    buildSpaceDirectAdapterByProvider(SPACE, 'fAndere', 'custom-s3'), null);

  expect('fremdes Haus, gleicher Ordner → kein Adapter',
    buildSpaceDirectAdapterByProvider('s2', 'f1', 'custom-s3'), null);

  // onedrive ist nicht direkt-faehig: auch MIT Slot gibt es keinen Adapter.
  setSpaceFolderProviderSecret(SPACE, 'f2', 0, 'onedrive', { refreshToken: 'X' });
  expect('nicht direkt-fähiger Anbieter → kein Adapter (Server-/Relay-Rückfall)',
    buildSpaceDirectAdapterByProvider(SPACE, 'f2', 'onedrive'), null);
}

// ── 4) Ohne Geheimnis kein Adapter — auch wenn der Ordner bekannt ist ───────
{
  store.delete('aregoland_space_cloud_folder_secrets');
  expect('Nicht-Brücke bekommt keinen Direkt-Adapter',
    buildSpaceDirectAdapterByProvider(SPACE, 'f1', 'custom-s3'), null);
}

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Direkt-Transfer-Checks bestanden.');
