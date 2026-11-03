// Smoke: CORS am Nest-Byte-Server (Aufgabe 2098br).
//
// DER BEFUND, den dieser Test festnagelt: die Oberfläche ist ein Browser. Vor
// jedem `fetch` mit eigenen Kopfzeilen — und das sind hier alle, schon wegen
// `Authorization` — schickt er eine Vorabfrage (`OPTIONS`), und zwar laut
// Spezifikation OHNE Anmeldung. Der Nest-Server ließ sie durch die
// Bearer-Prüfung laufen und antwortete 401; damit ging die eigentliche Anfrage
// nie los. Dazu trug KEINE Antwort eine `Access-Control-*`-Zeile — selbst eine
// durchgelassene Vorabfrage hätte nichts genützt, der Browser hätte die Antwort
// danach verworfen.
//
// Warum das so lange gesund aussah: `curl` und PowerShell schicken keine
// Vorabfrage und halten sich an keine CORS-Regel. Jeder Weg NEBEN dem Browser
// meldete „Gerät antwortet" — nur der Weg, den die App wirklich geht, scheiterte.
// Darum fährt dieser Test die Vorabfrage AUSDRÜCKLICH, mit genau dem
// Kopfzeilen-Satz, den der Upload der App schickt.
//
// Geprüft wird außerdem die Gegenrichtung: ein FREMDER Origin bekommt die Tür
// nicht auf (`*` wäre bei einem Gerät, das im eigenen Netz ohne TLS lauscht, die
// bequeme und die schlechte Antwort) — und er bekommt einen Grund ins Log, statt
// stumm abzuprallen (P14).

import assert from 'node:assert';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { startByteServer } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial } from '../daemon/nest/nest-byte-crypto.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const dir = mkdtempSync(join(tmpdir(), 'nest-cors-'));
const SECRET = 'account-secret-test-2098br';

/** Server + Store stehen HIER, damit sie auch nach einer gerissenen Pruefung
 *  zugemacht werden. Sonst horcht der Server weiter, der Prozess endet nie und
 *  aus einer roten Zeile wird ein Haenger — ein Ausfall, der wie „laeuft noch"
 *  aussieht statt wie „kaputt". (Gemessen beim ersten Gegenbeweis zu 2098br.) */
let handle = null;
let openStore = null;

/** Der Origin der eingebetteten Hülle auf Windows/Android — Aras' Fall (2098br). */
const APP_ORIGIN = 'http://tauri.localhost';
/** Eine beliebige fremde Seite, die der Besitzer nebenbei im Browser offen hat. */
const FOREIGN_ORIGIN = 'https://boese.example';
/** Eine eigene Adresse, die der Besitzer über NEST_ALLOWED_ORIGINS nachträgt. */
const EXTRA_ORIGIN = 'https://meine.aregoland.beispiel';

/** Genau die Kopfzeilen, die `uploadToNestDevice` (nest-byte-transport.ts) setzt.
 *  Fehlt eine davon in der Allow-Liste, lehnt der BROWSER ab — der Server sähe
 *  die Anfrage nie und hätte nichts zu melden. */
const UPLOAD_HEADERS = 'authorization,content-type,x-nest-area,x-nest-hash,x-nest-name,x-nest-mime';

function preflight(base, path, { origin, method = 'PUT', headers = UPLOAD_HEADERS }) {
  return fetch(`${base}${path}`, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': method,
      'Access-Control-Request-Headers': headers,
    },
  });
}

async function main() {
  const backend = createFsStorage(dir);
  const store = openNestStore(dir);
  openStore = store;
  const nest = createNestStorage({ backend, store, limitBytes: null });
  const account = { eudiHash: 'eudi-test-2098br', deviceId: 'AC-2098-BR00-0000-0000-0000-0000', deviceName: 'Nest (test)' };
  const lines = [];
  const cfg = {
    bytePort: await smokePort(),
    byteHost: '127.0.0.1',
    byteMaxBytes: 1024,
    allowedOrigins: `  ${EXTRA_ORIGIN}/ , `, // mit Dreck drumherum — muss trotzdem greifen
  };

  handle = startByteServer({
    cfg, nestStorage: nest, accountSecret: SECRET, store, account,
    log: (m) => lines.push(String(m)),
  });
  assert.ok(handle.server, 'Server gestartet');
  // Waits for the server to listen, not a fixed 150 ms: under gate load the clock lost (2585).
  // A failed listen rejects here (`once` throws on 'error') instead of hanging.
  await once(handle.server, 'listening');

  const { authToken } = deriveNestByteMaterial(SECRET);
  const base = `http://127.0.0.1:${cfg.bytePort}`;

  // ── 1. Die Vorabfrage der App — der eigentliche Befund ─────────────────────
  // Vor der Reparatur: 401. Sie läuft OHNE Anmeldung und darf darum nicht durch
  // die Bearer-Prüfung.
  for (const [path, method] of [['/nest/settings', 'PUT'], ['/nest/object', 'PUT'], ['/nest/objects', 'GET'], ['/nest/recovery', 'GET']]) {
    const pre = await preflight(base, path, { origin: APP_ORIGIN, method });
    assert.strictEqual(pre.status, 204, `Vorabfrage ${method} ${path} → 204 (nicht 401)`);
    assert.strictEqual(pre.headers.get('access-control-allow-origin'), APP_ORIGIN,
      `Vorabfrage ${path} gibt den Origin zurück`);
    const allowed = (pre.headers.get('access-control-allow-headers') || '').toLowerCase();
    for (const h of UPLOAD_HEADERS.split(',')) {
      assert.ok(allowed.includes(h), `Vorabfrage ${path} erlaubt „${h}"`);
    }
    assert.ok((pre.headers.get('access-control-allow-methods') || '').includes(method),
      `Vorabfrage ${path} erlaubt ${method}`);
    assert.ok(Number(pre.headers.get('access-control-max-age') || 0) > 0,
      'Vorabfrage darf aufgehoben werden (sonst eine zweite Anfrage je Objekt)');
    assert.ok((pre.headers.get('vary') || '').toLowerCase().includes('origin'),
      'Vary: Origin — die Antwort hängt vom Origin ab');
  }
  // Und sie tut nichts: kein Body, keine Arbeit am Speicher.
  const preBody = await preflight(base, '/nest/recovery', { origin: APP_ORIGIN, method: 'GET' }).then((r) => r.text());
  assert.strictEqual(preBody, '', 'Vorabfrage gibt keinen Inhalt heraus');
  console.log('  ok  Vorabfrage der App: 204 mit allen Allow-Zeilen');

  // ── 2. Die ECHTEN Antworten tragen die Allow-Zeile ebenfalls ───────────────
  // Zweiter Teil des Befunds: ohne sie verwirft der Browser die Antwort,
  // nachdem sie angekommen ist.
  const ok = await fetch(`${base}/nest/settings`, {
    headers: { Origin: APP_ORIGIN, Authorization: `Bearer ${authToken}` },
  });
  assert.strictEqual(ok.status, 200, 'GET /nest/settings mit Token → 200');
  assert.strictEqual(ok.headers.get('access-control-allow-origin'), APP_ORIGIN,
    'die echte Antwort trägt Allow-Origin');

  // Auch die 401: sonst sieht die App statt „nicht angemeldet" einen
  // Netzwerk-Fehler und meldet „nicht erreichbar" — der Fehler, der den ganzen
  // Befund so schwer zu finden machte.
  const denied = await fetch(`${base}/nest/settings`, { headers: { Origin: APP_ORIGIN } });
  assert.strictEqual(denied.status, 401, 'ohne Token → 401');
  assert.strictEqual(denied.headers.get('access-control-allow-origin'), APP_ORIGIN,
    'auch die 401 trägt Allow-Origin (sonst wird sie zum Netzwerk-Fehler)');

  // Und der Health-Probe, über den die Erreichbarkeit läuft.
  const health = await fetch(`${base}/nest/health`, { headers: { Origin: APP_ORIGIN } });
  assert.strictEqual(health.status, 200, 'health → 200');
  assert.strictEqual(health.headers.get('access-control-allow-origin'), APP_ORIGIN,
    'health trägt Allow-Origin');
  console.log('  ok  echte Antworten (200/401/health) tragen Allow-Origin');

  // ── 3. Gegenrichtung: eine fremde Seite kommt nicht durch ──────────────────
  const foreignPre = await preflight(base, '/nest/settings', { origin: FOREIGN_ORIGIN });
  assert.strictEqual(foreignPre.status, 403, 'fremder Origin → 403, nicht 204');
  assert.strictEqual(foreignPre.headers.get('access-control-allow-origin'), null,
    'fremder Origin bekommt KEINE Allow-Zeile');
  assert.strictEqual(foreignPre.headers.get('access-control-allow-methods'), null,
    'fremder Origin bekommt keine Methoden-Liste');

  const foreignReal = await fetch(`${base}/nest/health`, { headers: { Origin: FOREIGN_ORIGIN } });
  assert.strictEqual(foreignReal.headers.get('access-control-allow-origin'), null,
    'auch die echte Antwort trägt für eine fremde Seite keine Allow-Zeile');

  // P14: der Grund steht im Log, nicht nur im Browser als stummer Fehler.
  assert.ok(lines.some((l) => l.includes('CORS') && l.includes(FOREIGN_ORIGIN)),
    'abgelehnter Origin steht mit Namen im Log');
  // Und er steht dort EINMAL, nicht je Anfrage.
  const before = lines.filter((l) => l.includes(FOREIGN_ORIGIN)).length;
  await preflight(base, '/nest/settings', { origin: FOREIGN_ORIGIN });
  assert.strictEqual(lines.filter((l) => l.includes(FOREIGN_ORIGIN)).length, before,
    'derselbe fremde Origin flutet das Log nicht');
  console.log('  ok  fremder Origin: 403, keine Allow-Zeile, ein Grund im Log');

  // ── 4. Eigene Adresse aus NEST_ALLOWED_ORIGINS ─────────────────────────────
  const extra = await preflight(base, '/nest/settings', { origin: EXTRA_ORIGIN });
  assert.strictEqual(extra.status, 204, 'nachgetragener Origin kommt durch');
  assert.strictEqual(extra.headers.get('access-control-allow-origin'), EXTRA_ORIGIN,
    'nachgetragener Origin bekommt seine Allow-Zeile');
  // Jede Adresse, unter der nginx die App ausliefert, kommt ohne Nachtrag durch
  // (2916m: dev.aregoland.de fehlte, obwohl es die kanonische Spielwiese ist).
  // 4238n: und jede Hülle — Tauri (Windows, Linux, Android) und die Apple-Hülle
  // (Mac, iPhone, iPad), deren Fehlen jedes Nest die Mac-App abweisen ließ.
  for (const host of ['https://app.aregoland.eu', 'https://app.aregoland.de', 'https://app.aregoland.com',
    'https://dev.aregoland.de', 'https://dev.aregoland.eu',
    'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost', 'aregoland://app.localhost']) {
    const r = await preflight(base, '/nest/settings', { origin: host });
    assert.strictEqual(r.status, 204, `„${host}" ist ein App-Origin`);
  }
  // Der Entwicklungs-Server läuft auf einem beliebigen localhost-Port.
  const dev = await preflight(base, '/nest/settings', { origin: 'http://localhost:5173' });
  assert.strictEqual(dev.status, 204, 'localhost auf beliebigem Port kommt durch');
  // Ein Name, der nur so AUSSIEHT wie localhost, nicht.
  for (const fake of ['http://localhost.boese.example', 'https://app.aregoland.eu.boese.example', 'http://tauri.localhost.boese.example',
    'aregoland://app.localhost.boese.example', 'aregoland://boese.example']) {
    const r = await preflight(base, '/nest/settings', { origin: fake });
    assert.strictEqual(r.status, 403, `„${fake}" ist kein erlaubter Origin`);
  }
  console.log('  ok  App-Adressen, Nachtrag + localhost erlaubt, Namens-Dopplung nicht');

  console.log('nest-cors.smoke: alles gruen');
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => {
    try { handle?.close(); } catch { /* egal */ }
    try { openStore?.close(); } catch { /* egal */ }
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* egal */ }
  });
