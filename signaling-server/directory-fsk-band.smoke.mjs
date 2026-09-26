// Sicherheits-Regression Aufgabe 344d — GET /directory (Personen-Suche) ist
// nicht mehr anonym und trennt die Treffer nach FSK-Band.
//
// Regeln, die hier abgesichert werden:
//   1. Ohne Suchende-Nachweis (id/sig/ts)            → 401 auth_required, leer.
//   2. Abgelaufener Timestamp                         → 400 timestamp_expired.
//   3. Ungültige Signatur                             → 403 invalid_signature.
//   4. Erwachsener (FSK 18) findet nur Erwachsene — kein Kind/Jugendlicher.
//   5. Jugendlicher (FSK 16) findet nur Minderjährige — keinen Erwachsenen.
//   6. Sich selbst entdeckt man nie.
//
// Band-Regel: sichtbar nur, wenn Suchende:r UND Treffer auf derselben Seite der
// 18-Grenze liegen (6/12/16 unter sich, 18 unter sich). 18 ↔ (6/12/16) nie.
// Die FSK der Suchenden liest der Server autoritativ aus user_auth, nie aus dem
// Request — ein Erwachsener kann sich nicht als Kind ausgeben, um Kinder zu finden.
//
// Lauf: node signaling-server/directory-fsk-band.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import {
  makeIdentity, signDirectory, signEudiRegister, signDirectorySearchQuery, online, signWhoamiQuery,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('directory-fsk-band-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1056b: Identitäten VOR dem Server-Start — die Stufe kommt nicht mehr aus einer
// Selbstauskunft, sondern aus der hand-geprüften Freischalt-Liste, die der Server
// beim Start einliest.
const adultA = await makeIdentity();
const adultB = await makeIdentity();
const teenC = await makeIdentity();
const teenD = await makeIdentity();

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({
      [adultA.id]: 18, [adultB.id]: 18, [teenC.id]: 16, [teenD.id]: 16,
    }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
let childExit = null;
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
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
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function getSearch(query) {
  const r = await fetch(`${BASE}/directory?${new URLSearchParams({ q: query }).toString()}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function getSearchSigned(identity, query) {
  const r = await fetch(`${BASE}/directory${await signDirectorySearchQuery(identity, query)}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}
function ids(json) {
  return new Set((json?.profiles ?? []).map((p) => p.deviceId));
}

// Persona einrichten: user_auth-Zeile via /eudi/register, Stufe per WS-Login aus
// der Hand-Freischaltung, Verzeichnis-Eintrag via /directory — wie ein echtes
// Erwachsenen-/Jugendlichen-Konto. Der WS-Login bleibt danach offen: /directory
// prüft die Signatur gegen den live gebundenen Schlüssel (374).
async function setupPerson(identity, eudiHash, erwarteteStufe, displayName) {
  const reg = await post('/eudi/register', await signEudiRegister(identity, eudiHash));
  assert(reg.status === 200, `setup ${displayName}: /eudi/register 200 (got ${reg.status})`);
  sockets.push(await online(TEST_PORT, identity));
  const who = await (await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}${await signWhoamiQuery(identity)}`)).json();
  assert(who?.fsk_stufe === erwarteteStufe,
    `setup ${displayName}: FSK ${erwarteteStufe} aus Freischaltung (got ${who?.fsk_stufe})`);
  const dir = await post('/directory', await signDirectory(identity, { displayName }));
  assert(dir.status === 200, `setup ${displayName}: /directory 200 (got ${dir.status})`);
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  await setupPerson(adultA, 'eudi-band-a', 18, 'Anna Schmidt');
  await setupPerson(adultB, 'eudi-band-b', 18, 'Bernd Schmidt');
  await setupPerson(teenC, 'eudi-band-c', 16, 'Clara Schmidt');
  await setupPerson(teenD, 'eudi-band-d', 16, 'David Schmidt');

  // 1) Anonyme Suche (kein Nachweis) → 401, keine Treffer.
  const anon = await getSearch('schmidt');
  assertEq(anon.status, 401, '1 anonyme Suche Status');
  assertEq(anon.json?.error, 'auth_required', '1 anonyme Suche Fehler');
  assertEq((anon.json?.profiles ?? []).length, 0, '1 anonyme Suche keine Treffer');

  // 2) Abgelaufener Timestamp → 400.
  const staleTs = (Date.now() - 10 * 60 * 1000).toString();
  const staleData = adultA.id + 'directory-search' + staleTs;
  const staleSig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, adultA.priv,
    new TextEncoder().encode(staleData));
  const stale = await fetch(`${BASE}/directory?${new URLSearchParams({
    q: 'schmidt', id: adultA.id, sig: Buffer.from(staleSig).toString('base64'), ts: staleTs,
    pubkey: JSON.stringify(adultA.jwk),
  }).toString()}`);
  assertEq(stale.status, 400, '2 abgelaufener Timestamp Status');

  // 3) Ungültige Signatur (fremder Private-Key) → 403.
  const ts3 = Date.now().toString();
  const sig3 = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, adultB.priv,
    new TextEncoder().encode(adultA.id + 'directory-search' + ts3));
  const bad = await fetch(`${BASE}/directory?${new URLSearchParams({
    q: 'schmidt', id: adultA.id, sig: Buffer.from(sig3).toString('base64'), ts: ts3,
    pubkey: JSON.stringify(adultA.jwk),
  }).toString()}`);
  assertEq(bad.status, 403, '3 fremde Signatur Status');

  // 4) Erwachsener sucht → sieht nur Erwachsene, kein Kind/Jugendlicher, nicht sich selbst.
  const byAdult = await getSearchSigned(adultA, 'schmidt');
  assertEq(byAdult.status, 200, '4 Erwachsenen-Suche Status');
  const adultHits = ids(byAdult.json);
  assert(adultHits.has(adultB.id), '4 Erwachsener sieht anderen Erwachsenen');
  assert(!adultHits.has(teenC.id), '4 Erwachsener sieht KEINEN Jugendlichen (C)');
  assert(!adultHits.has(teenD.id), '4 Erwachsener sieht KEINEN Jugendlichen (D)');
  assert(!adultHits.has(adultA.id), '4 Erwachsener sieht sich selbst NICHT');

  // 5) Jugendlicher sucht → sieht nur Minderjährige, keinen Erwachsenen, nicht sich selbst.
  const byTeen = await getSearchSigned(teenC, 'schmidt');
  assertEq(byTeen.status, 200, '5 Jugendlichen-Suche Status');
  const teenHits = ids(byTeen.json);
  assert(teenHits.has(teenD.id), '5 Jugendlicher sieht anderen Jugendlichen');
  assert(!teenHits.has(adultA.id), '5 Jugendlicher sieht KEINEN Erwachsenen (A)');
  assert(!teenHits.has(adultB.id), '5 Jugendlicher sieht KEINEN Erwachsenen (B)');
  assert(!teenHits.has(teenC.id), '5 Jugendlicher sieht sich selbst NICHT');

  // 6) Browse-Modus (358e): leere Query listet alle Band-Genossen — auch ohne
  //    Such-Begriff bleibt der Identitäts-Nachweis Pflicht und das FSK-Band greift.
  const anonBrowse = await getSearch('');
  assertEq(anonBrowse.status, 401, '6 anonymes Browsen Status');
  assertEq(anonBrowse.json?.error, 'auth_required', '6 anonymes Browsen Fehler');

  const adultBrowse = await getSearchSigned(adultA, '');
  assertEq(adultBrowse.status, 200, '6 Erwachsenen-Browse Status');
  const adultBrowseHits = ids(adultBrowse.json);
  assert(adultBrowseHits.has(adultB.id), '6 Erwachsener browst anderen Erwachsenen');
  assert(!adultBrowseHits.has(teenC.id), '6 Erwachsener browst KEINEN Jugendlichen (C)');
  assert(!adultBrowseHits.has(teenD.id), '6 Erwachsener browst KEINEN Jugendlichen (D)');
  assert(!adultBrowseHits.has(adultA.id), '6 Erwachsener browst sich selbst NICHT');

  const teenBrowse = await getSearchSigned(teenC, '');
  assertEq(teenBrowse.status, 200, '6 Jugendlichen-Browse Status');
  const teenBrowseHits = ids(teenBrowse.json);
  assert(teenBrowseHits.has(teenD.id), '6 Jugendlicher browst anderen Jugendlichen');
  assert(!teenBrowseHits.has(adultA.id), '6 Jugendlicher browst KEINEN Erwachsenen (A)');
  assert(!teenBrowseHits.has(teenC.id), '6 Jugendlicher browst sich selbst NICHT');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
