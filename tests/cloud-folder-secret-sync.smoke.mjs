// Aufgabe 524ax — Smoke-Test für den client-seitigen Ordner-Anbieter-Geheimnis-
// Speicher (`src/app/lib/cloud-folder-secret-sync.ts`).
//
// Geprüft wird das ECHTE Modul:
//
//   1) `extractProviderSecrets` / `stripProviderSecretFields`: was ein Geheimnis
//      ist und was nicht. Ein leeres Secret-Feld zählt NICHT als Geheimnis
//      (= „behalten", kein Überschreiben mit Nichts); ein Anbieter ohne
//      Zugangsdaten (OAuth/Konto-Verweis) hat gar keins.
//   2) Trennung: der geheime Teil landet im Geheimnis-Speicher, der Rest bleibt
//      als Klartext-Config — die beiden dürfen sich nicht überschneiden.
//   3) Setzen/Lesen/Entfernen über die echte Ablage.
//   4) Prune-on-shorten: fällt eine Ketten-Position weg, verschwindet ihr
//      Geheimnis; eine erhaltene Position bleibt, ein fremder Ordner bleibt
//      unberührt.
//
// 1257u: Bis hierher baute dieser Test `extractProviderSecrets` und einen
// eigenen Mini-Store im Testfile NACH und prüfte damit nur seine eigene Kopie —
// keine Änderung am Modul konnte ihn rot machen. Ein Test, der beim
// Kaputtmachen des Geprüften grün bleibt, belegt nichts (S7). Die Begründung
// („hängt an localStorage + der device-sync-P2P-Verteilung — in Node nicht
// nachstellbar") trägt nicht: das Modul lädt über `npx tsx`, localStorage ist
// Umgebung, und der Verteiler sendet nur — die Ablage-Entscheidungen fällt das
// Modul selbst.
//
// Die LWW- und Tombstone-Rechnung liegt NICHT in diesem Modul, sondern im
// gemeinsamen Daten-Verteiler (`sync-engine.ts`); dort ist sie seit 1257s gegen
// echten Code geprüft (`tests/sync-engine.smoke.mjs`). Sie hier zu spiegeln war
// doppelt falsch — falsche Stelle UND Nachbau.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/cloud-folder-secret-sync.smoke.mjs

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

const {
  extractProviderSecrets,
  stripProviderSecretFields,
  folderProviderSecretId,
  setFolderProviderSecret,
  getFolderProviderSecret,
  removeFolderProviderSecret,
  pruneFolderProviderSecrets,
  readFolderProviderSecrets,
} = await import('../src/app/lib/cloud-folder-secret-sync.ts');

// ── 1) Was ist ein Geheimnis? ───────────────────────────────────────────────
expect('extract: s3 secretKey',
  extractProviderSecrets('custom-s3', { endpoint: 'e', accessKey: 'a', secretKey: 'S' }), { secretKey: 'S' });
expect('extract: webdav password',
  extractProviderSecrets('webdav', { url: 'u', username: 'n', password: 'P' }), { password: 'P' });
expect('extract: leeres Passwort -> null (behalten, nicht mit Nichts überschreiben)',
  extractProviderSecrets('webdav', { url: 'u', username: 'n', password: '' }), null);
expect('extract: kein Secret-Feld -> null',
  extractProviderSecrets('custom-s3', { endpoint: 'e', accessKey: 'a' }), null);
expect('extract: Account-/OAuth-Provider ohne Zugangsdaten -> null',
  extractProviderSecrets('google-drive', { account_id: 'x' }), null);
expect('extract: ohne Config -> null', extractProviderSecrets('webdav', null), null);

// ── 2) Trennung: geheim raus, Rest bleibt ───────────────────────────────────
{
  const config = { endpoint: 'e', bucket: 'b', accessKey: 'a', secretKey: 'S' };
  const geheim = extractProviderSecrets('custom-s3', config);
  const offen = stripProviderSecretFields('custom-s3', config);
  expect('strip: das Geheimnis ist raus', Object.prototype.hasOwnProperty.call(offen, 'secretKey'), false);
  expect('strip: der Rest bleibt vollständig', offen, { endpoint: 'e', bucket: 'b', accessKey: 'a' });
  // Die beiden Hälften dürfen sich nicht überschneiden — sonst läge ein Geheimnis
  // doppelt, und die offene Hälfte reist unverschlüsselt mit.
  const doppelt = Object.keys(geheim ?? {}).filter((k) => k in offen);
  expect('strip/extract überschneiden sich nicht', doppelt, []);
  expect('unbekannter Anbieter: nichts wird herausgeschnitten',
    stripProviderSecretFields('onedrive', { a: 1, password: 'P' }), { a: 1, password: 'P' });
}

// ── 3) Setzen / Lesen / Entfernen ───────────────────────────────────────────
{
  store.clear();
  expect('id ist Ordner + Position', folderProviderSecretId('f1', 0), 'f1:0');

  setFolderProviderSecret('f1', 0, 'webdav', { url: 'u', username: 'n', password: 'P' });
  expect('gesetztes Geheimnis ist lesbar', getFolderProviderSecret('f1', 0), { password: 'P' });
  expect('nur der geheime Teil liegt im Speicher',
    Object.keys(getFolderProviderSecret('f1', 0) ?? {}), ['password']);

  // Ein leeres Passwort loescht das Geheimnis NICHT — sonst raeumte ein Formular,
  // das das Feld leer laesst, den Zugang weg.
  setFolderProviderSecret('f1', 0, 'webdav', { url: 'u', username: 'n', password: '' });
  expect('leeres Feld überschreibt das Geheimnis nicht', getFolderProviderSecret('f1', 0), { password: 'P' });

  removeFolderProviderSecret('f1', 0);
  expect('entferntes Geheimnis ist weg', getFolderProviderSecret('f1', 0), null);
}

// ── 4) Prune-on-shorten ─────────────────────────────────────────────────────
{
  store.clear();
  setFolderProviderSecret('f1', 0, 'custom-s3', { endpoint: 'e', accessKey: 'a', secretKey: 'S0' });
  setFolderProviderSecret('f1', 1, 'webdav', { url: 'u', username: 'n', password: 'P1' });
  setFolderProviderSecret('f2', 0, 'webdav', { url: 'u', username: 'n', password: 'PX' });
  expect('Aufbau: drei Geheimnisse', readFolderProviderSecrets().length, 3);

  // Die Kette von f1 wurde auf eine Position gekürzt.
  pruneFolderProviderSecrets('f1', new Set(['f1:0']));
  expect('Prune: gekürzte Position entfernt', getFolderProviderSecret('f1', 1), null);
  expect('Prune: erhaltene Position bleibt', getFolderProviderSecret('f1', 0), { secretKey: 'S0' });
  expect('Prune: fremder Ordner unberührt', getFolderProviderSecret('f2', 0), { password: 'PX' });
}

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Geheimnis-Speicher-Checks bestanden.');
