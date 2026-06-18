// Aufgabe 486v — Unit-Test für den nativen HTTP-Pfad des Cloud-Backup-Transfers.
//
// Hintergrund: In der nativen Hülle (Tauri/Android) laufen die S3-Anfragen über
// den nativen HTTP-Client statt über WebView-fetch — damit unterliegen sie NICHT
// der Browser-CORS-Policy und brauchen kein CORS am Bucket. Hier abgesichert (über
// die Android-Form der Brücke, asynchrone Antwort als 'aregolandnative:http-
// response'-Event):
//
//   • Ist window.AregoNative.httpRequest gesetzt, geht der Transfer über den
//     nativen Pfad statt über fetch (fetch wird hier bewusst NICHT bereitgestellt;
//     ein Aufruf würde den Test fehlschlagen lassen).
//   • Die native Brücke bekommt Methode/URL/Header/Body korrekt übergeben (PUT mit
//     base64-Body, GET ohne Body).
//   • Die native Antwort wird in ein Standard-Response-Objekt verpackt, sodass die
//     höheren Funktionen (upload/download/list) unverändert funktionieren.
//   • Ein 204 (DELETE) erzeugt keinen verbotenen Response-Body.
//
// Lauf:  npx tsx tests/native-http.smoke.mjs

// ── Browser-Globals + funktionierendes Event-System (vor dem Import setzen) ───
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

const listeners = new Map();
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = (type, fn) => {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
};
globalThis.removeEventListener = (type, fn) => { listeners.get(type)?.delete(fn); };
globalThis.dispatchEvent = (ev) => {
  for (const fn of listeners.get(ev.type) ?? []) fn(ev);
  return true;
};
globalThis.CustomEvent = class CustomEvent {
  constructor(type, init) { this.type = type; this.detail = init?.detail; }
};

// fetch ABSICHTLICH nicht setzen — der native Pfad darf es nie anfassen.
globalThis.fetch = () => { throw new Error('fetch DARF im nativen Pfad nicht aufgerufen werden'); };

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) { console.log(`✗ ${label}  (erwartet ${e}, war ${a})`); failed = true; }
  else console.log(`✓ ${label}  (erwartet ${e}, war ${a})`);
};

// ── Gemockte native Brücke (Android-Form) ────────────────────────────────────
const calls = [];
// Vorgaben für die nächste Antwort, vom jeweiligen Test gesetzt.
let nextResponse = { status: 200, headersJson: '{}', bodyB64: '' };

globalThis.AregoNative = {
  httpRequest(requestId, method, url, headersJson, bodyB64) {
    calls.push({ requestId, method, url, headers: JSON.parse(headersJson), bodyB64 });
    // Asynchron antworten — wie die echte native Hülle (Netz auf Worker-Thread).
    setTimeout(() => {
      globalThis.dispatchEvent(new CustomEvent('aregolandnative:http-response', {
        detail: { requestId, ok: true, ...nextResponse },
      }));
    }, 0);
  },
};

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

// ── Modul + Zugang ───────────────────────────────────────────────────────────
const { isNativeHttpAvailable } = await import('../src/app/lib/native/http.ts');
const { uploadBackupObject, downloadBackupObject, deleteBackupObject, listBackupObjects } =
  await import('../src/app/lib/cloud-backup-transfer.ts');

expect('isNativeHttpAvailable erkennt Android-Brücke', isNativeHttpAvailable(), true);

const access = {
  provider: 'custom-s3',
  config: {
    endpoint: 'https://nbg1.your-objectstorage.com',
    region: 'eu-central',
    bucket: 'aregoland',
    accessKey: 'AKIAEXAMPLE',
    secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  },
};

// 1) Upload (PUT) — geht über die native Brücke, mit base64-Body.
calls.length = 0;
nextResponse = { status: 200, headersJson: '{}', bodyB64: '' };
const payload = new Blob([new TextEncoder().encode('verschlüsseltes-paket')]);
await uploadBackupObject('Aregoland/Menschen/people.bkv1', payload, access);
expect('Upload nutzt native Brücke (1 Aufruf)', calls.length, 1);
expect('Upload-Methode PUT', calls[0].method, 'PUT');
expect('Upload-URL Pfad-Stil',
  calls[0].url, 'https://nbg1.your-objectstorage.com/aregoland/Aregoland/Menschen/people.bkv1');
expect('Upload-Body als base64 übergeben',
  Buffer.from(calls[0].bodyB64, 'base64').toString('utf8'), 'verschlüsseltes-paket');
expect('Upload signiert (Authorization-Header gesetzt)',
  typeof calls[0].headers.Authorization === 'string' && calls[0].headers.Authorization.startsWith('AWS4-HMAC-SHA256'), true);

// 2) Download (GET) — ohne Body, Antwort-Bytes kommen als Blob zurück.
calls.length = 0;
nextResponse = { status: 200, headersJson: '{}', bodyB64: b64('heruntergeladene-bytes') };
const blob = await downloadBackupObject('Aregoland/Menschen/people.bkv1', access);
const text = await blob.text();
expect('Download-Methode GET', calls[0].method, 'GET');
expect('Download ohne Body', calls[0].bodyB64, null);
expect('Download liefert die nativen Bytes', text, 'heruntergeladene-bytes');

// 3) Delete (204) — darf keinen verbotenen Response-Body erzeugen.
calls.length = 0;
nextResponse = { status: 204, headersJson: '{}', bodyB64: '' };
let deleteOk = true;
try { await deleteBackupObject('Aregoland/Menschen/people.bkv1', access); }
catch { deleteOk = false; }
expect('Delete über native Brücke ohne Wurf (204)', deleteOk, true);
expect('Delete-Methode DELETE', calls[0].method, 'DELETE');

// 4) List (ListObjectsV2) — XML-Antwort über die native Brücke geparst.
calls.length = 0;
const xml = `<?xml version="1.0"?><ListBucketResult>
  <Contents><Key>Aregoland/Chats/a.bkv1</Key><LastModified>2026-06-17T00:00:00Z</LastModified><Size>42</Size></Contents>
  <IsTruncated>false</IsTruncated></ListBucketResult>`;
nextResponse = { status: 200, headersJson: '{}', bodyB64: b64(xml) };
const objects = await listBackupObjects('Aregoland/', access);
expect('List liefert ein Objekt', objects.length, 1);
expect('List-Objektschlüssel', objects[0].storageKey, 'Aregoland/Chats/a.bkv1');
expect('List-Größe', objects[0].sizeBytes, 42);

console.log(failed ? '\nTESTS FEHLGESCHLAGEN' : '\nAlle Tests bestanden.');
process.exit(failed ? 1 : 0);
