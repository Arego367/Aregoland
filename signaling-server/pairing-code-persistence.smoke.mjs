// Smoke-Test 358n — Kurzcodes überleben einen Server-Neustart/Deploy.
//
// Ausgangslage (der Bug): Der Kurzcode aus „Mein Code" lebte nur in einer
// In-Memory-Map. Jeder Server-Neustart (z. B. beim automatischen Deploy auf dev)
// wischte ALLE offenen Codes — der Empfänger tippte den Code in „+ Kontakt" und
// sah „Code nicht gefunden oder bereits abgelaufen" (HTTP 404), obwohl der Code
// noch eine Stunde gültig sein sollte.
//
// Prüft:
//   1. POST /code → Code wird vergeben.
//   2. Server killen + mit DERSELBEN DB neu starten (= Deploy/Neustart).
//   3. GET /code/:code → 200, Payload kommt zurück (überlebt den Neustart).
//   4. GET /code/:code erneut → 404 (single-use, nach dem ersten Einlösen weg).
//
// Lauf: node signaling-server/pairing-code-persistence.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-pairing-code-persistence.db';
const TEST_PORT = '30810';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const childOutput = [];
let childExit = null;
function startServer() {
  childExit = null; // frischer Start: alter Merker gilt nicht mehr
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
  return child;
}

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
    // wird weder die Gesamtfrist noch childExit je wieder geprueft.
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

function stopServer(child) {
  // Ist der Server schon tot (Fehlstart, z. B. EADDRINUSE), kommt kein
  // 'exit' mehr — ohne diese Abkuerzung haengt das Warten fuer immer und der
  // Smoke endet mit "unsettled top-level await" statt mit dem echten Grund.
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((res) => {
    child.once('exit', () => res());
    child.kill('SIGKILL');
  });
}

function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}

let child = startServer();
let failed = false;
try {
  await waitForReady();
  console.log('server gestartet (1. Lauf)');

  const PAYLOAD = 'contact-share-payload-358n';
  const postRes = await fetch(`${BASE}/code`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload: PAYLOAD }),
  });
  assertEq(postRes.status, 200, 'POST /code Status');
  const { code } = await postRes.json();
  assert(/^[A-Z2-9]{6}$/.test(code), `Code-Format ${code}`);

  // ── Deploy/Neustart simulieren: killen + mit derselben DB neu starten ──
  await stopServer(child);
  console.log('server gekillt (Deploy/Neustart)');
  child = startServer();
  await waitForReady();
  console.log('server neu gestartet (2. Lauf, gleiche DB)');

  // Vorher (Bug): hier 404, weil die Map leer war. Jetzt aus der DB nachgeladen.
  const getRes = await fetch(`${BASE}/code/${code}`);
  assertEq(getRes.status, 200, 'GET /code nach Neustart Status');
  const got = await getRes.json();
  assertEq(got.payload, PAYLOAD, 'Payload nach Neustart');

  // Single-use: zweites Einlösen muss 404 geben.
  const getRes2 = await fetch(`${BASE}/code/${code}`);
  assertEq(getRes2.status, 404, 'GET /code zweites Mal (single-use)');

  console.log('\nPASS: Kurzcode überlebt Neustart und bleibt single-use.');
} catch (err) {
  failed = true;
  console.error('\n' + err.message);
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  await stopServer(child);
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
