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
// 1349e: Ein Kontakt-Code trägt jetzt zwei Dinge mehr — den Anwesenheits-Nachweis
// aus dem QR und die Marke, dass er NUR über ihn einlösbar ist (`qr_only`, gesetzt
// für jeden Aussteller unter 12). Beide leben in derselben Zeile und müssen den
// Neustart genauso überleben wie der Code selbst. **Ohne diese Prüfung wäre der
// gefährlichste Ausfall still:** fielen die zwei Spalten aus dem Nachlade-Weg
// heraus, käme ein Kind-Code nach jedem Deploy als ganz normaler tippbarer
// Kurzcode zurück — das Gegenteil dessen, wofür er gebaut ist (**R1**, **R4**).
// Grün wäre dabei alles: die In-Memory-Prüfungen in `fsk-feature-gates.smoke.mjs`
// laufen ohne Neustart und sähen davon nichts.
//
// 1057c: Der Kontakt-Kurzcode trägt jetzt eine Altersstufe (zeigen ab 12,
// einlösen ab 16) und verlangt dafür den Session-Token. Der lebt NUR im Speicher
// des Servers — nach dem Neustart ist er weg, und das Gerät muss sich neu
// anmelden (die App tut das von selbst per WS-Reconnect). Genau dieser Ablauf
// wird hier mitgeprüft: Token holen → registrieren → Neustart → NEUEN Token
// holen → einlösen.
//
// 1349e — Gegenprobe vor dem Eintragen, gemessen: faellt `presence, qr_only`
// aus dem Nachlade-SELECT heraus, faellt dieser Lauf um („getippt nicht
// auffindbar: expected 404, got 200") — waehrend
// `fsk-feature-gates.smoke.mjs` bei DEMSELBEN Mutanten 53 von 53 gruen bleibt.
// Genau dafuer stehen die zwei Faelle hier.
//
// Lauf: node signaling-server/pairing-code-persistence.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeChildIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('pairing-code-persistence.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const childOutput = [];
let childExit = null;
function startServer() {
  childExit = null; // frischer Start: alter Merker gilt nicht mehr
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      // 1057c: Kurzcode zeigen braucht 12, einlösen 16 — ein Konto reicht für beides.
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [user.id]: 16, [kid.id]: 6 }),
    },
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

// 1057c: Identität VOR dem Start — ihre ID muss in die Hand-Freischalt-Liste,
// die der Server beim Hochfahren einliest.
const user = await makeChildIdentity();
// 1349e: ein Konto unter 12 — sein Code ist an den QR gebunden.
const kid = await makeChildIdentity();

let child = startServer();
let failed = false;
const sockets = [];

// Holt einen frischen Session-Token (Ausweis für die gegateten /code-Wege).
async function freshToken(who = user) {
  let token = null;
  sockets.push(await online(TEST_PORT, who, { onAuthOk: (msg) => { token = msg.session_token; } }));
  if (!token) throw new Error('FAIL kein Session-Token aus auth_ok');
  return token;
}
try {
  await waitForReady();
  console.log('server gestartet (1. Lauf)');

  // Echter Kontakt-Payload (`v: 1`) — daran erkennt der Server den gegateten Weg.
  const PAYLOAD = Buffer.from(JSON.stringify({
    v: 1, deviceId: user.id, displayName: '', publicKeyJwk: user.jwk,
    exp: Date.now() + 300_000, n: 'abc',
  })).toString('base64');
  const postRes = await fetch(`${BASE}/code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': await freshToken() },
    body: JSON.stringify({ payload: PAYLOAD }),
  });
  assertEq(postRes.status, 200, 'POST /code Status');
  const { code } = await postRes.json();
  assert(/^[A-Z2-9]{6}$/.test(code), `Code-Format ${code}`);

  // 1349e: derselbe Vorgang für ein Konto unter 12 — dessen Code ist QR-gebunden.
  const KID_PAYLOAD = Buffer.from(JSON.stringify({
    v: 1, deviceId: kid.id, displayName: '', publicKeyJwk: kid.jwk,
    exp: Date.now() + 300_000, n: 'kid',
  })).toString('base64');
  const kidRes = await fetch(`${BASE}/code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': await freshToken(kid) },
    body: JSON.stringify({ payload: KID_PAYLOAD }),
  });
  assertEq(kidRes.status, 200, 'POST /code (Konto unter 12) Status');
  const { code: kidCode, presence: kidPresence } = await kidRes.json();
  assert(/^[A-Z2-9]{28}$/.test(kidPresence ?? ''), `Nachweis-Format ${kidPresence}`);

  // ── Deploy/Neustart simulieren: killen + mit derselben DB neu starten ──
  await stopServer(child);
  console.log('server gekillt (Deploy/Neustart)');
  child = startServer();
  await waitForReady();
  console.log('server neu gestartet (2. Lauf, gleiche DB)');

  // 1057c: Der alte Token starb mit dem Server — neu anmelden, wie es die App tut.
  const tokenAfterRestart = await freshToken();

  // Vorher (Bug): hier 404, weil die Map leer war. Jetzt aus der DB nachgeladen.
  const getRes = await fetch(`${BASE}/code/${code}`, { headers: { 'x-session-token': tokenAfterRestart } });
  assertEq(getRes.status, 200, 'GET /code nach Neustart Status');
  const got = await getRes.json();
  assertEq(got.payload, PAYLOAD, 'Payload nach Neustart');

  // Single-use: zweites Einlösen muss 404 geben.
  const getRes2 = await fetch(`${BASE}/code/${code}`, { headers: { 'x-session-token': tokenAfterRestart } });
  assertEq(getRes2.status, 404, 'GET /code zweites Mal (single-use)');

  // ── 1349e: Nachweis und QR-Bindung haben den Neustart überlebt? ──
  // Erst der Tipp-Weg: er darf den Code nach dem Neustart genauso wenig finden
  // wie davor. Ginge die `qr_only`-Marke beim Nachladen verloren, stünde hier
  // 200 — und ein Kind-Code wäre nach jedem Deploy frei abtippbar.
  const kidTyped = await fetch(`${BASE}/code/${kidCode}`, { headers: { 'x-session-token': tokenAfterRestart } });
  assertEq(kidTyped.status, 404, 'QR-gebundener Code nach Neustart: getippt nicht auffindbar');

  // Und die Gegenrichtung, sonst wäre auch ein Server grün, der die Zeile beim
  // Neustart schlicht verliert: mit dem Nachweis von vorhin geht sie auf.
  const kidScanned = await fetch(`${BASE}/code/${kidCode}`, {
    headers: { 'x-session-token': tokenAfterRestart, 'x-arego-presence': kidPresence },
  });
  assertEq(kidScanned.status, 200, 'QR-gebundener Code nach Neustart: mit Nachweis auffindbar');

  console.log('\nPASS: Kurzcode überlebt Neustart, bleibt single-use, und Nachweis + QR-Bindung überleben mit.');
} catch (err) {
  failed = true;
  console.error('\n' + err.message);
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  await stopServer(child);
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
