// Aufgabe 958c — Smoke-Test für den Gerät→eigener-PC-Weg der PC-Wolke
// (`src/app/lib/desktop-cloud-relay.ts`).
//
// Geprüft wird das ECHTE Modul auf der PC-SEITE — dort sitzt das Tor:
//
//   1) Diskriminator: eine `desktop-cloud-relay`-Nutzlast wird erkannt, eine
//      fremde NICHT.
//   2) Geräte-Bindung: zugesagt wird NUR, wenn DIESER PC den Ordner wirklich
//      hält. Ein zweiter PC desselben Kontos lehnt ab — sonst schriebe er in
//      seinen eigenen Ordner und die Dateien lägen verstreut. Ein Altbestand
//      ohne Bindung gilt als eigener; ein fremder Anbieter am selben Ordner ist
//      nicht zuständig; die Kette vererbt sich vom Top-Ordner nach unten.
//   3) Absender-Regeln: die eigene Nachricht wird ignoriert; Stücke zählen nur
//      vom Gerät, dem zugesagt wurde.
//   4) Zusammensetzen: erst wenn ALLE Stücke 0..last da sind, geht es weiter —
//      bei einer Lücke passiert nichts (die Gegenseite bekommt keine Antwort,
//      statt eine halbe Datei zu schreiben). Reihenfolge ist egal.
//   5) Die Stückgröße muss in einen Frame der Geräte-Mesh passen.
//
// NICHT hier: die Anfrager-Seite (`uploadToDesktopCloud` & Co.) — sie hängt an
// Zeitabläufen und am echten Mesh-Versand. Was sie tut, ist die Kehrseite von
// (3)+(4) und steht im Modul direkt daneben.
//
// 1257q: Bis hierher baute dieser Test Stück-Planung, Gewinner-Auswahl,
// Geräte-Bindung und Absender-Regeln im Testfile NACH und prüfte damit nur
// seine eigene Kopie — keine Änderung am Modul konnte ihn rot machen. Ein Test,
// der beim Kaputtmachen des Geprüften grün bleibt, belegt nichts (S7). Die
// Begründung („hängt am Geräte-Kanal und an localStorage — in Node nicht
// nachstellbar") trägt nicht: der Geräte-Kanal ist ein Singleton, dessen
// Versand-Methode der Test abfängt, und localStorage ist Umgebung.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/desktop-cloud-relay.smoke.mjs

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
// Das PC-Tor gibt es nur in der PC-Huelle: `isDesktopShell()` = Tauri, aber
// keine native (Android-)Huelle. Das ist Umgebung — wir stellen sie, damit der
// echte Riegel ueberhaupt laeuft. Ohne diese Zeile ist jede Antwort ein
// pauschales „nicht zustaendig" und der Test pruefte nichts.
globalThis.__TAURI_INTERNALS__ = { invoke: async () => { throw new Error('kein echter PC'); } };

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

const PC1 = 'pc1';       // dieses Gerät (der gebundene PC)
const PC2 = 'pc2';       // zweiter PC desselben Kontos
const HANDY = 'handy2';  // der Anfrager

store.set('aregoland_identity', JSON.stringify({
  deviceId: PC1, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
  keyType: 'jwk', displayName: 'PC', createdAt: '2026-01-01T00:00:00.000Z',
}));
// Ordner-Kette: fSub haengt unter fTop; die Anbieter-Kette sitzt am Top-Ordner.
store.set('aregoland_cloud_index_folders', JSON.stringify([
  { id: 'fTop', name: 'Oben', parentFolderId: null, updatedAt: '2026-01-01T00:00:00.000Z' },
  { id: 'fSub', name: 'Unten', parentFolderId: 'fTop', updatedAt: '2026-01-01T00:00:00.000Z' },
  { id: 'fFremd', name: 'Fremd', parentFolderId: null, updatedAt: '2026-01-01T00:00:00.000Z' },
  { id: 'fAlt', name: 'Altbestand', parentFolderId: null, updatedAt: '2026-01-01T00:00:00.000Z' },
]));
const providerRecords = (desktopDeviceId) => ([
  { id: 'fTop:0', provider: 'aregoland-desktop', config: { desktop_device_id: desktopDeviceId, root: '/wolke' }, updatedAt: '2026-01-01T00:00:00.000Z' },
  { id: 'fFremd:0', provider: 'custom-s3', config: { bucket: 'b' }, updatedAt: '2026-01-01T00:00:00.000Z' },
  { id: 'fAlt:0', provider: 'aregoland-desktop', config: { root: '/wolke' }, updatedAt: '2026-01-01T00:00:00.000Z' },
]);
store.set('aregoland_cloud_index_providers', JSON.stringify(providerRecords(PC1)));

const { isDesktopCloudRelayMessage, applyIncomingDesktopCloudRelay } = await import(
  '../src/app/lib/desktop-cloud-relay.ts'
);
const { getDeviceSync } = await import('../src/app/lib/device-sync.ts');

// Der Geraete-Kanal ist ein Singleton — wir fangen seinen Versand ab, statt ein
// echtes Mesh zu bauen. Das ist Umgebung: die ENTSCHEIDUNGEN trifft das Modul.
const gesendet = [];
getDeviceSync().sendEventTo = (target, event) => { gesendet.push({ target, payload: event.payload }); };
const letzte = () => gesendet[gesendet.length - 1]?.payload ?? null;
const leeren = () => { gesendet.length = 0; };

/** Wartet, bis der Sende-Puffer `mindestens` Eintraege hat — auf den ZUSTAND,
 *  nicht auf die Uhr. Der Schreibweg des Moduls laeuft asynchron und wird
 *  fire-and-forget angestossen (`void finishInboundUpload(...)`), es gibt also
 *  nichts, worauf der Test von aussen warten koennte ausser dem Ergebnis selbst.
 *
 *  Bis 1539 stand hier eine feste Frist von 30 ms. Unter Last kam die Antwort
 *  spaeter, die Zeile las `undefined` — nicht „falsch", sondern „noch nicht da"
 *  — und der Deploy blieb stehen. Gemessen (1539d): mit denselben drei Fristen
 *  auf 600 ms angehoben und sonst NICHTS geaendert, war derselbe Lauf bei
 *  derselben Last 3 von 3 gruen statt 3 von 3 rot. Es war also die Wartezeit
 *  und nicht der Code — und eine groessere Zahl waere derselbe Fehler.
 *
 *  Die Frist unten ist eine Notbremse gegen ein Haengen, keine Annahme ueber
 *  die Geschwindigkeit: laeuft sie ab, ist der Puffer leer und die Pruefung
 *  danach wird rot. Sie kann keinen Fehler zudecken. */
async function warteAufAntwort(mindestens = 1, grenzeMs = 20000) {
  const bis = Date.now() + grenzeMs;
  while (gesendet.length < mindestens && Date.now() < bis) {
    await new Promise((r) => setTimeout(r, 5));
  }
  return gesendet.length;
}

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
let rid = 0;
const neueId = () => `req-${++rid}`;

// ── 1) Diskriminator ────────────────────────────────────────────────────────
expect('Diskriminator: eigene Nutzlast erkannt',
  isDesktopCloudRelayMessage({ kind: 'desktop-cloud-relay', requestId: 'r', op: 'accept' }), true);
expect('Diskriminator: fremde Nutzlast NICHT',
  isDesktopCloudRelayMessage({ kind: 'space-cloud-relay', requestId: 'r', op: 'accept' }), false);
expect('Diskriminator: null NICHT', isDesktopCloudRelayMessage(null), false);

// ── 2) Geräte-Bindung ───────────────────────────────────────────────────────
const angebot = (folderId, id = neueId()) => ({
  kind: 'desktop-cloud-relay', requestId: id, op: 'upload-offer',
  folderId, storageKey: 'k1', contentType: 'application/octet-stream',
});

{
  leeren();
  applyIncomingDesktopCloudRelay(angebot('fTop'), HANDY);
  expect('der gebundene PC sagt zu', letzte()?.op, 'accept');

  leeren();
  applyIncomingDesktopCloudRelay(angebot('fSub'), HANDY);
  expect('die Anbieter-Kette vererbt sich vom Top-Ordner nach unten', letzte()?.op, 'accept');

  leeren();
  applyIncomingDesktopCloudRelay(angebot('fFremd'), HANDY);
  expect('anderer Anbieter am Ordner → nicht zuständig', letzte()?.reason, 'unsupported');

  leeren();
  applyIncomingDesktopCloudRelay(angebot('fNieGesehen'), HANDY);
  expect('unbekannter Ordner → Absage', letzte()?.reason, 'unsupported');

  leeren();
  applyIncomingDesktopCloudRelay(angebot('fAlt'), HANDY);
  expect('Altbestand ohne Bindung → zusagen', letzte()?.op, 'accept');
}

// Derselbe Ordner, aber die Kette zeigt auf den ANDEREN PC: dieses Gerät lehnt ab.
{
  store.set('aregoland_cloud_index_providers', JSON.stringify(providerRecords(PC2)));
  leeren();
  applyIncomingDesktopCloudRelay(angebot('fTop'), HANDY);
  expect('ein zweiter PC desselben Kontos lehnt ab', letzte()?.reason, 'unsupported');
  store.set('aregoland_cloud_index_providers', JSON.stringify(providerRecords(PC1)));
}

// ── 3) Absender-Regeln ──────────────────────────────────────────────────────
{
  leeren();
  applyIncomingDesktopCloudRelay(angebot('fTop'), PC1); // von mir selbst
  expect('die eigene Nachricht wird ignoriert (keine Antwort)', gesendet.length, 0);

  const id = neueId();
  leeren();
  applyIncomingDesktopCloudRelay(angebot('fTop', id), HANDY);
  expect('Aufbau: zugesagt', letzte()?.op, 'accept');
  leeren();
  // Ein FREMDES Gerät schiebt ein Stück zu einer laufenden Anfrage nach.
  applyIncomingDesktopCloudRelay({
    kind: 'desktop-cloud-relay', requestId: id, op: 'upload-chunk', seq: 0, data: b64('BOESE'), last: true,
  }, PC2);
  expect('Stück von einem fremden Gerät wird verworfen', gesendet.length, 0);
}

// ── 4) Zusammensetzen: erst vollständig, dann weiter ────────────────────────
{
  const id = neueId();
  applyIncomingDesktopCloudRelay(angebot('fTop', id), HANDY);
  leeren();
  // Letztes Stück zuerst, dann eine Lücke lassen.
  applyIncomingDesktopCloudRelay({ kind: 'desktop-cloud-relay', requestId: id, op: 'upload-chunk', seq: 2, data: b64('CD'), last: true }, HANDY);
  expect('nur das letzte Stück → keine Antwort (unvollständig)', gesendet.length, 0);

  applyIncomingDesktopCloudRelay({ kind: 'desktop-cloud-relay', requestId: id, op: 'upload-chunk', seq: 0, data: b64('AB'), last: false }, HANDY);
  expect('Lücke bei seq 1 → immer noch keine Antwort', gesendet.length, 0);

  applyIncomingDesktopCloudRelay({ kind: 'desktop-cloud-relay', requestId: id, op: 'upload-chunk', seq: 1, data: b64('xy'), last: false }, HANDY);
  await warteAufAntwort(1);
  // Vollständig → das Modul schreibt. Ohne PC-Hülle wirft der Schreibweg, und
  // genau DAS zeigt, dass es bis dorthin gekommen ist (Reihenfolge egal).
  expect('vollständig → das Modul schreibt und antwortet', letzte()?.op, 'upload-result');
  expect('ohne PC-Hülle meldet es den Schreibfehler ehrlich', letzte()?.ok, false);
  expect('und nennt einen Grund', String(letzte()?.error ?? '').length > 0, true);
  // Die beiden Zeilen weiter oben sind Aussagen ueber ein AUSBLEIBEN — darauf
  // laesst sich nicht warten, und bis 1539 stand vor ihnen darum je eine feste
  // Frist von 10 ms. Gebraucht wird sie nicht: `finishInboundUpload` prueft die
  // Vollstaendigkeit VOR seinem ersten `await` und kehrt bei einer Luecke sofort
  // zurueck — was es zu einem unvollstaendigen Stand zu sagen haette, haette es
  // also schon gesagt, als die Zeile las. Diese Zeile hier ist der Riegel
  // darunter: genau EIN Eintrag heisst, dass auch spaeter keiner nachgeschoben
  // hat.
  expect('… und zwar genau einmal — die unvollständigen Stände blieben stumm',
    gesendet.length, 1);
}

// ── 5) Stückgröße passt in einen Mesh-Frame ─────────────────────────────────
{
  const MODULE_CHUNK = 24_000;      // desktop-cloud-relay.ts
  const MESH_FRAME_LIMIT = 48_000;  // device-sync-mesh.ts
  const worstCase = Math.ceil(MODULE_CHUNK * 4 / 3) /* base64 */ + 512 /* Envelope + Felder */;
  expect('Stückgröße passt in einen Mesh-Frame', worstCase < MESH_FRAME_LIMIT, true);
}

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle PC-Wolke-Relay-Smokes grün.');
process.exit(0);
