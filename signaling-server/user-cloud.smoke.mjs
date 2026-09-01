// Smoke-Test für den Geräte-Speicher-Modus der Nutzer-Wolke (Aufgabe 1226a).
//
// Seit dem 524-A6b-Server-Abbau läuft die Nutzer-Wolke (Ordner/Dateien/Anbieter)
// client-direkt — die früheren Server-Endpunkte /user-cloud-folder,
// /user-cloud-file, /user-cloud-test-connection und /user-cloud-proxy gibt es
// nicht mehr (ihre Smoke-Blöcke wurden mit Aufgabe 545 entfernt). Der EINZIGE
// noch server-seitige Wolke-Pfad ist der Geräte-Speicher-Modus: welches Gerät
// die Cloud-Dateien des Nutzers HÄLT (`storage`) und welches sie nur SPIEGELT
// (`mirror`). Den setzt der Server, weil er auch fern von einem anderen Gerät
// gesetzt werden kann.
//
// Geprüft wird `POST /identity/cloud-device-mode` plus die Default-Auflösung
// über `listLinkedIdentities`:
//   1) Default pro Gerät — Hauptgerät = 'storage', Rest = 'mirror'
//   2) POST setzt den Modus, die Antwort spiegelt ihn
//   3) Validierung: ungültiger Modus → 400
//   4) Caller nicht in der EUDI-Gruppe → 403
//
// Lauf: `node signaling-server/user-cloud.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, signIdentityLink, signIdentityList, signIdentityCloudMode } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('user-cloud-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env,
    DB_PATH: TEST_DB,
    PORT: TEST_PORT,
    NODE_ENV: 'test',
    S3_BUCKET: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
    // wird weder die Gesamtfrist noch childExit je wieder geprueft.
    try {
      const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not become ready in time');
}

function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`assertion failed: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function assertJsonContentType(res, label) {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`assertion failed: ${label} — expected application/json, got "${ct}"`);
  }
}

async function run() {
  await waitForReady();

  const EUDI = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  // Echte selbst-zertifizierende Geräte-IDs: /identity/link verlangt beim
  // Anhängen eines neuen Geräts eine Geräte-Signatur (Aufgabe 289), die ID muss
  // also der Fingerabdruck eines echten Schlüssels sein.
  const devAIdent = await makeIdentity();
  const devBIdent = await makeIdentity();
  const DEV_A = devAIdent.id;
  const DEV_B = devBIdent.id;

  // Beide Geräte zur EUDI-Gruppe verknüpfen — jedes signiert selbst.
  let res = await fetch(`${BASE}/identity/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(await signIdentityLink(devAIdent, EUDI, { device_name: 'DevA' })),
  });
  assertEq(res.status, 200, 'EUDI link DEV_A');
  res = await fetch(`${BASE}/identity/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(await signIdentityLink(devBIdent, EUDI, { device_name: 'DevB' })),
  });
  assertEq(res.status, 200, 'EUDI link DEV_B');

  // ── 1) Server liefert für ungesetzte Personen-Geräte KEINEN Default ─────
  // 717: Die Hauptgerät-Wahl (und damit der storage/mirror-Default) ist rein
  // client-seitig (resolveCloudDeviceMode). Der Server hält nur den AUSDRÜCKLICH
  // gesetzten Wert — sonst null.
  res = await fetch(`${BASE}/identity/list`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(await signIdentityList(devAIdent, EUDI)),
  });
  assertEq(res.status, 200, 'list linked');
  let linked = (await res.json()).linked_identities;
  const devARow = linked.find((d) => d.device_id === DEV_A);
  const devBRow = linked.find((d) => d.device_id === DEV_B);
  assertEq(devARow.cloud_device_mode ?? null, null, 'DEV_A ungesetzt (Default client-seitig)');
  assertEq(devBRow.cloud_device_mode ?? null, null, 'DEV_B ungesetzt (Default client-seitig)');
  console.log('  ✓ 1226a/717: Server hält nur den ausdrücklichen Wert, kein Default');

  // ── 2) Modus explizit setzen ────────────────────────────────────────────
  // 1171k: signatur-pflichtig — die bloß behauptete `device_id` zählt nicht mehr.
  res = await fetch(`${BASE}/identity/cloud-device-mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(await signIdentityCloudMode(devAIdent, EUDI, DEV_B, 'storage')),
  });
  assertJsonContentType(res, 'cloud-device-mode set');
  assertEq(res.status, 200, 'set cloud-device-mode status');
  linked = (await res.json()).linked_identities;
  const devBNow = linked.find((d) => d.device_id === DEV_B);
  assertEq(devBNow.cloud_device_mode, 'storage', 'DEV_B now storage');
  console.log('  ✓ 1226a: Modus-Wechsel via POST persistiert + Antwort spiegelt');

  // ── 3) Ungültiger Modus → 400 ───────────────────────────────────────────
  res = await fetch(`${BASE}/identity/cloud-device-mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: EUDI, device_id: DEV_A, target_device_id: DEV_B, mode: 'beides',
    }),
  });
  assertEq(res.status, 400, 'invalid mode → 400');
  assertEq((await res.json()).error, 'mode_must_be_storage_or_mirror', 'invalid mode error');
  console.log('  ✓ 1226a: Negativ — ungültiger Modus → 400');

  // ── 4) Caller nicht verknüpft → 403 ─────────────────────────────────────
  res = await fetch(`${BASE}/identity/cloud-device-mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: EUDI, device_id: 'aid-foreign', target_device_id: DEV_B, mode: 'mirror',
    }),
  });
  assertEq(res.status, 403, 'caller not linked → 403');
  console.log('  ✓ 1226a: Negativ — Caller nicht verknüpft → 403');
}

let failed = false;
try {
  await run();
  console.log('\nAlle Checks erfolgreich.');
} catch (err) {
  failed = true;
  console.error('\nFAIL:', err.message);
  if (childOutput.length) {
    process.stderr.write('--- server output ---\n');
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  }
} finally {
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
