// Aufgabe 1855 — die Verwalter-Unterschrift unter `POST /child-settings/update`
// deckt den WERT.
//
// ANLASS (gemessen vor dem Umbau, eigener Server auf Scratch-Port): Signiert
// war nur `child_id + kategorie + timestamp`. Ein Verwalter setzt sein Kind auf
// Stufe 6; derselbe Aufruf mit derselben Unterschrift und `fsk_level: 12` kam
// mit 200 durch, das Kind stand auf 12 — und ab 12 bestimmt es selbst, der
// Verwalter ist draussen. Die Unterschrift und der Zeitstempel reisen im Paket
// ans Kind: erreichbar war das Tripel also mindestens fuer das Kind selbst,
// fuenf Minuten lang. Dasselbe fuer den verschlossenen Umschlag, den jeder
// bauen kann, der den oeffentlichen Schluessel des Kindes kennt.
//
// Jetzt steht der Wert im String (`guardianSettingSignedData`, zeichengleich
// mit `src/app/lib/guardian-grant-signing.ts`). Die Kind-Seite misst
// `tests/guardian-setting-admission.smoke.mjs`, der Verwalter-Selbst-Check
// `tests/guardian-delivery-selfprune.smoke.mjs`.
//
// Geprueft wird:
//   0. Die Buehne: der Verwalter setzt 6, das Kind steht auf 6.
//   1. Dieselbe Unterschrift mit fremder Stufe (12)         → 403, bleibt 6.
//   2. Dieselbe Unterschrift mit fremdem Umschlag            → 403.
//   3. Die alte Fassung ohne Wert, echt unterschrieben        → 403 client_outdated
//      (ein anderer Grund als eine falsche Unterschrift, und er sagt, wer ihn
//      aufloest), bleibt 6.
//   4. Ein unlesbarer Zeitstempel                             → 400. `NaN > 5 min`
//      war falsch — die Unterschrift galt sonst fuer immer.
//   5. Die Gegenrichtung: eine gewoehnliche Kategorie mit Umschlag geht durch,
//      und der Verwalter setzt wieder 0.
//
// Lauf: node signaling-server/child-setting-value-signature.smoke.mjs

import { spawn } from 'child_process';
import { webcrypto } from 'crypto';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeChildIdentity, signChildLink, whoamiOwnerRequest, signGuardianSettingUpdate, guardianSettingSignedData, online,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-setting-value-signature-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const dbFiles = [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm'];
for (const p of dbFiles) { try { if (existsSync(p)) unlinkSync(p); } catch {} }

const kind = await makeChildIdentity();
const verwalter = await makeChildIdentity();

// Der Verwalter steht auf 18: nur ein bestaetigtes Konto setzt eine Stufe (1346).
const server = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [verwalter.id]: 18 }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const serverOutput = [];
server.stdout.on('data', (b) => serverOutput.push(['out', b.toString()]));
server.stderr.on('data', (b) => serverOutput.push(['err', b.toString()]));
let serverExit = null;
server.on('exit', (code, signal) => { serverExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (serverExit) throw new Error(`Server beim Start beendet (code=${serverExit.code}, signal=${serverExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function stufe() {
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(kind.id)}`, await whoamiOwnerRequest(kind));
  return (await r.json().catch(() => null))?.fsk_stufe;
}
async function unterschreibe(identity, daten) {
  const sig = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(daten));
  return Buffer.from(sig).toString('base64');
}

let failed = false;
const sockets = [];
try {
  // Die Gestalt des Strings, woertlich wie in `tests/guardian-setting-admission.smoke.mjs`
  // Halt 5e: dieser Helfer geht an den echten Server (Halte unten), der Client
  // ist dort an dieselbe Zeichenkette genagelt — so haengen alle drei Kopien
  // aneinander, obwohl keine die andere importiert.
  assertEq(guardianSettingSignedData('K', 'fsk', 'T', 6, 'U'), 'Kguardian_settingfsk|T|6|U', 'Gestalt des signierten Strings');
  assertEq(guardianSettingSignedData('K', 'world', 'T', undefined, ''), 'Kguardian_settingworld|T||', 'Gestalt ohne Stufe und Umschlag');
  await waitForReady();
  sockets.push(await online(TEST_PORT, verwalter));
  sockets.push(await online(TEST_PORT, kind));
  // 2955ez: what the child's own line receives while the guardian sets values.
  const beimKind = [];
  sockets[sockets.length - 1].on('message', (m) => { try { beimKind.push(JSON.parse(m.toString())); } catch {} });
  assertEq((await post('/child-link', await signChildLink(kind, verwalter))).status, 200, '0 Vorbereitung: verknuepft');

  // 0) Die Buehne. Ohne sie bestuende jeder Angriffs-Halt darunter trivial.
  const echt = await signGuardianSettingUpdate(verwalter, kind.id, 'fsk', { fsk_level: 6, payload_encrypted: 'UFdDdjEAAAECHTsechs' });
  assertEq((await post('/child-settings/update', echt)).status, 200, '0 der Verwalter setzt 6');
  assertEq(await stufe(), 6, '0 das Kind steht auf 6');

  // 1) Das gemessene Loch: dieselbe Unterschrift, eine andere Stufe.
  const hoch = await post('/child-settings/update', { ...echt, fsk_level: 12 });
  assertEq(hoch.status, 403, '1 fremde Stufe unter echter Unterschrift');
  assertEq(hoch.json?.error, 'invalid_signature', '1 Fehlercode invalid_signature');
  assertEq(await stufe(), 6, '1 das Kind bleibt auf 6');

  // 2) Dieselbe Unterschrift, ein selbst gebauter Umschlag.
  const umschlag = await post('/child-settings/update', { ...echt, payload_encrypted: 'UFdDdjEAAAECHTselbst' });
  assertEq(umschlag.status, 403, '2 fremder Umschlag unter echter Unterschrift');
  assertEq(umschlag.json?.error, 'invalid_signature', '2 Fehlercode invalid_signature');

  // 3) Die alte Fassung — echt, nur ohne Wert. Sie kommt von einer App auf
  //    altem Stand und wird nicht angenommen: genau sie trug jede fremde Stufe.
  const ts = new Date().toISOString();
  const alt = await post('/child-settings/update', {
    guardian_id: verwalter.id, child_id: kind.id, kategorie: 'fsk', aktion: 'update',
    payload_encrypted: '', fsk_level: 0, timestamp: ts,
    signature: await unterschreibe(verwalter, kind.id + 'fsk' + ts),
  });
  assertEq(alt.status, 403, '3 alte Fassung ohne Wert');
  assertEq(alt.json?.error, 'client_outdated', '3 Fehlercode client_outdated');
  assertEq(typeof alt.json?.message, 'string', '3 mit Grund fuer den Menschen');
  assertEq(await stufe(), 6, '3 das Kind bleibt auf 6');

  // 4) Unlesbarer Zeitstempel — echt unterschrieben, also kein Signatur-Fall.
  const kaputt = 'kein-zeitpunkt';
  const ohneZeit = await post('/child-settings/update', {
    guardian_id: verwalter.id, child_id: kind.id, kategorie: 'world', aktion: 'update',
    payload_encrypted: '', timestamp: kaputt,
    signature: await unterschreibe(verwalter, guardianSettingSignedData(kind.id, 'world', kaputt, undefined, '')),
  });
  assertEq(ohneZeit.status, 400, '4 unlesbarer Zeitstempel');
  assertEq(ohneZeit.json?.error, 'timestamp_expired', '4 Fehlercode timestamp_expired');

  // 4b) 2955ez: Der Server reicht KEINE eigene Kopie ans Kind. Sie trug weder
  //     Unterschrift noch Format-Kopf, das Kind wies sie ab (`no-signature`);
  //     das unterschriebene Paket schickt das Verwalter-Geraet selbst.
  await new Promise((r) => setTimeout(r, 300));
  assertEq(beimKind.filter((f) => f.type === 'child_settings_update').length, 0, '4b keine unsignierte Server-Kopie beim Kind');

  // 5) Die Gegenrichtung: der Riegel riegelt die eigene App nicht ab.
  const links = await post('/child-settings/update',
    await signGuardianSettingUpdate(verwalter, kind.id, 'allow_links', { payload_encrypted: 'UFdDdjEAAAECHTlinks' }));
  assertEq(links.status, 200, '5 gewoehnliche Kategorie mit Umschlag');
  const null0 = await post('/child-settings/update',
    await signGuardianSettingUpdate(verwalter, kind.id, 'fsk', { fsk_level: 0, payload_encrypted: 'UFdDdjEAAAECHTnull' }));
  assertEq(null0.status, 200, '5 der Verwalter setzt wieder 0');
  assertEq(await stufe(), 0, '5 das Kind steht auf 0');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of serverOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  server.kill('SIGKILL');
  for (const p of dbFiles) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
  process.exit(failed ? 1 : 0);
}
