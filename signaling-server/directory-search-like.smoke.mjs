// 2941d — die Tipp-Suche (GET /directory?q=…) sucht nur über NAMEN, und `%`/`_`
// im Suchbegriff sind Zeichen, keine Platzhalter.
//
// Vorher lief `ud.device_id LIKE '%<q>%'` mit, und der Suchbegriff ging roh in
// das LIKE-Muster: Präfix für Präfix ließen sich die Kennungen aller auffindbaren
// Konten abzählen (auch jenseits der 100 des Blätterns), und `q=__` traf jede
// Zeile. Geprüft:
//   1. Ein Stück der Kennung findet den Menschen NICHT mehr.
//   2. `__` und `%%` treffen niemanden (vorher: alle).
//   3. `_` ist ein Zeichen: `Ann_` trifft „Anna" nicht, `a_P` trifft „Anna_Probe".
//   4. Gegenprobe: die Namens-Suche geht wie vorher.
//
// Gegenprobe am Code: alte Filter-Zeile zurückgesetzt → rot bei 1 (Kennungs-Stück trifft).
//
// Lauf: node signaling-server/directory-search-like.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, online, signDirectory, signDirectorySearchQuery } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('directory-search-like-smoke.db');
const TEST_PORT = String(await smokePort());
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
}

const sucher = await makeIdentity();
const anna = await makeIdentity();
const bernd = await makeIdentity();

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [sucher.id]: 18, [anna.id]: 18, [bernd.id]: 18 }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
let childExit = null;
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 10000) {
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
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return r.status;
}
async function suche(q) {
  const r = await fetch(`${BASE}/directory${await signDirectorySearchQuery(sucher, q)}`);
  const json = await r.json().catch(() => null);
  if (r.status !== 200) throw new Error(`FAIL Suche "${q}": Status ${r.status}`);
  return (json?.profiles ?? []).map((p) => p.deviceId);
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  for (const who of [sucher, anna, bernd]) sockets.push(await online(TEST_PORT, who));
  assertEq(await post('/directory', await signDirectory(anna, { displayName: 'Anna_Probe', firstName: 'Anna_Probe' })), 200, 'Eintrag Anna');
  assertEq(await post('/directory', await signDirectory(bernd, { displayName: 'Bernd Beispiel' })), 200, 'Eintrag Bernd');

  console.log('--- 1) ein Stück der Kennung findet niemanden ---');
  const stueck = bernd.id.slice(2, 12);
  assertEq((await suche(stueck)).includes(bernd.id), false, `1 Suche nach "${stueck}" liefert Bernd nicht`);
  assertEq((await suche(bernd.id)).length, 0, '1 auch die ganze Kennung nicht');

  console.log('--- 2) Platzhalter im Suchbegriff treffen niemanden ---');
  assertEq((await suche('__')).length, 0, '2 "__"');
  assertEq((await suche('%%')).length, 0, '2 "%%"');

  console.log('--- 3) "_" ist ein Zeichen ---');
  assertEq((await suche('Ann_')).length, 0, '3 "Ann_" trifft „Anna_Probe" nicht über den Platzhalter');
  const treffer = await suche('a_P');
  assertEq(treffer.length === 1 && treffer[0] === anna.id, true, '3 "a_P" trifft „Anna_Probe" wörtlich');

  console.log('--- 4) Gegenprobe: Namens-Suche wie vorher ---');
  const b = await suche('beispiel');
  assertEq(b.length === 1 && b[0] === bernd.id, true, '4 "beispiel" findet Bernd');

  console.log('\nALL PASS');
} catch (err) {
  failed = true;
  console.error(`\n${err.message}`);
  if (childOutput.length) {
    console.error('--- Server-Ausgabe (letzte 20) ---');
    for (const [k, v] of childOutput.slice(-20)) console.error(`[${k}] ${v.trim()}`);
  }
} finally {
  for (const ws of sockets) { try { ws.close(); } catch { /* egal */ } }
  try { child.kill('SIGTERM'); } catch { /* egal */ }
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
  process.exit(failed ? 1 : 0);
}
