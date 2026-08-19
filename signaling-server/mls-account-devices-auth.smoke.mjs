// Sicherheits-Regression Aufgabe 1171L — `POST /mls/account-devices` beantwortet
// die Frage „welche Kennungen gehören derselben Person" nur noch einem
// ausgewiesenen Aufrufer.
//
// Wozu der Endpunkt da ist: Ein Raum-Mitglied steht mit genau EINER Geräte-ID in
// der Mitglieder-Liste; der MLS-Bootstrap muss aber alle Geräte des Kontos als
// Leaf aufnehmen. Der Server löst darum Geräte-ID → Anker → Geschwister-IDs auf.
//
// Der Befund: Der Pfad stand über nginx (`location /mls`) für JEDEN offen — kein
// Token, keine Signatur, nur `{ device_ids: [...] }`. Eine einzelne Aregoland-ID
// ist öffentlich (Verzeichnis, Kontakt, QR); ihre GRUPPIERUNG zu einem Konto ist
// es nicht — die gibt es sonst nirgends her. Wer öffentliche IDs einsammelte,
// konnte hier den Konto-Graphen daraus bauen, ohne selbst ein Konto zu haben.
//
// EHRLICH (S7): Das hier prüft eine VERENGUNG, keinen Verschluss. Ein
// ausgewiesener Fragender — auch ein abgespaltenes Profil — bekommt die
// Geschwister-IDs weiter (Fall 4 nagelt genau das fest, damit niemand den
// Endpunkt für dicht hält). Zu wäre er erst, wenn der Server prüfte, ob
// Fragender und Ziel wirklich zusammen in einem Raum sind — und das weiß er
// nicht und soll es nicht wissen (S2, private Häuser liegen nicht auf dem
// Server). Der saubere Weg (jedes Mitglied teilt seine Geräte selbst signiert
// P2P mit) ist ein Umbau am MLS-Kern und liegt als eigene Entscheidung beim CEO.
//
// Geprüft:
//   1. Ohne Token → 401 session_token_required (der frühere offene Weg).
//   2. Erfundener Token → 401.
//   3. Mit Token aus signiertem WS-Handshake → 200, Geschwister-Geräte aufgelöst,
//      das abgespaltene Profil NICHT dabei.
//   4. Ein ausgewiesenes abgespaltenes Profil bekommt die Auflösung weiterhin —
//      die bewusst offen gebliebene Hälfte, festgenagelt statt zugeschrieben.
//   5. Eine ID ohne Anker steht für sich selbst (unveränderte Zusage).
//
// Lauf: node signaling-server/mls-account-devices-auth.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeIdentity, online, signEudiRegister, signIdentityLink, signIdentitySeparate,
} from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-mls-account-devices-auth-smoke.db';
// Eigener Horch-Port. Der vorherige gehoert seit 963a turn-credentials.smoke.mjs
// (dessen zweiter Server). Die Doppel-Vergabe liess die Port-Wache in Phase 1b des
// Gates rot laufen, und zwar noch vor dem ersten Test — kein Deploy kam durch
// (aufgefallen bei 1177). Beim Aendern: die Wache vergleicht ueber ALLE Smokes.
const TEST_PORT = '30829';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
}

// 1057c: Abspalten verlangt FSK 18 beim Aufrufer — die ID muss VOR dem Start in
// der Hand-Freischalt-Liste stehen, die der Server einliest.
const A = await makeIdentity();

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [A.id]: 18 }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
let childExit = null;
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch { /* weiter */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function post(path, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const sorted = (a) => (Array.isArray(a) ? [...a].sort() : a);

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  const HASH = 'eudi-hash-1171L-mls-auflösung';
  const B = await makeIdentity();      // Geschwister-Gerät von A
  const S = await makeIdentity();      // abgespaltenes Profil
  const FREMD = await makeIdentity();  // steht unter keinem Anker

  assertEq((await post('/eudi/register', await signEudiRegister(A, HASH))).status, 200, 'setup: A registriert');
  assertEq((await post('/identity/link', await signIdentityLink(A, HASH, { device_name: 'Gerät A' }))).status, 200, 'setup: A verknüpft');
  assertEq((await post('/identity/link', await signIdentityLink(B, HASH, { device_name: 'Gerät B' }))).status, 200, 'setup: B verknüpft');

  // Die Hand-Freischaltung landet beim WS-Login in der Konto-Zeile.
  const aSocket = await online(TEST_PORT, A, {});
  sockets.push(aSocket);
  assertEq((await post('/identity/separate', await signIdentitySeparate(A, HASH, 'create', S.id, { device_name: 'Zweitprofil' }))).status, 200, 'setup: S abgespalten');

  const GESCHWISTER = sorted([A.id, B.id]);

  console.log('--- 1) ohne Ausweis: die Auflösung gibt es nicht mehr ---');
  const r1 = await post('/mls/account-devices', { device_ids: [A.id] });
  assertEq(r1.status, 401, '1 ohne Token Status');
  assertEq(r1.json?.error, 'session_token_required', '1 ohne Token Fehler');
  assertEq(r1.json?.accounts === undefined, true, '1 und keine Auflösung in der Abfuhr');

  console.log('--- 2) erfundener Token trägt nicht ---');
  const r2 = await post('/mls/account-devices', { device_ids: [A.id] }, { 'x-session-token': 'aa'.repeat(32) });
  assertEq(r2.status, 401, '2 erfundener Token Status');

  console.log('--- 3) ausgewiesenes Mitglied löst weiter auf ---');
  let tokenB = null;
  sockets.push(await online(TEST_PORT, B, { onAuthOk: (m) => { tokenB = m.session_token ?? null; } }));
  assertEq(typeof tokenB === 'string' && tokenB.length > 0, true, '3 B hat einen Session-Token');
  const r3 = await post('/mls/account-devices', { device_ids: [A.id] }, { 'x-session-token': tokenB });
  assertEq(r3.status, 200, '3 mit Token Status');
  assertEq(JSON.stringify(sorted(r3.json?.accounts?.[A.id])), JSON.stringify(GESCHWISTER), '3 Geschwister-Geräte aufgelöst');
  assertEq((r3.json?.accounts?.[A.id] || []).includes(S.id), false, '3 das abgespaltene Profil ist nicht dabei');

  console.log('--- 4) offen geblieben: ein ausgewiesenes abgespaltenes Profil fragt auch ---');
  // Kein Verschluss, sondern eine Verengung — hier festgenagelt, damit niemand
  // den Endpunkt für dicht hält (S7). Zumachen ginge nur über eine Beziehungs-
  // Prüfung, die der Server nicht hat und nicht haben soll (S2).
  let tokenS = null;
  sockets.push(await online(TEST_PORT, S, { onAuthOk: (m) => { tokenS = m.session_token ?? null; } }));
  const r4 = await post('/mls/account-devices', { device_ids: [A.id] }, { 'x-session-token': tokenS });
  assertEq(r4.status, 200, '4 abgespaltenes Profil Status');
  assertEq(JSON.stringify(sorted(r4.json?.accounts?.[A.id])), JSON.stringify(GESCHWISTER), '4 bekommt die Gruppierung weiter — bewusst offen');

  console.log('--- 5) ID ohne Anker steht für sich selbst ---');
  const r5 = await post('/mls/account-devices', { device_ids: [FREMD.id] }, { 'x-session-token': tokenB });
  assertEq(r5.status, 200, '5 ankerlose ID Status');
  assertEq(JSON.stringify(r5.json?.accounts?.[FREMD.id]), JSON.stringify([FREMD.id]), '5 ankerlose ID bleibt allein');

  console.log('\nALL PASS');
} catch (err) {
  failed = true;
  console.error(String(err && err.message ? err.message : err));
  for (const [k, v] of childOutput.slice(-25)) console.error(`[server ${k}] ${v.trim()}`);
} finally {
  for (const s of sockets) { try { s.close(); } catch { /* egal */ } }
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
  process.exit(failed ? 1 : 0);
}
