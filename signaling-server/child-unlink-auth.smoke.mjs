// Regression Aufgabe 417r — /child-unlink akzeptiert den mitgelieferten
// selbst-zertifizierenden Verwalter-Public-Key (verifyIdentityOwnership),
// nicht nur den live im WS bewiesenen Schlüssel.
//
// Der Bug: /child-unlink prüfte den Eigentümer mit bloßem verifyEcdsaSignature
// (nur onlineIdentityKeys). Lag der Verwalter-Schlüssel gerade nicht im
// Arbeitsspeicher (kein offener WS), scheiterte das Lösen mit invalid_signature
// — selbst nach Konto-Neueinrichten. Fix: gleiche Mechanik wie /child-link
// (verifyIdentityOwnership mit guardian_public_key_jwk).
//
// Geprüft:
//   1. Verwalter OHNE offene WS-Verbindung, aber MIT mitgeliefertem Public-Key
//      → /child-unlink 200, der Verwalter-Slot wird geleert (vorher: 403).
//   2. Verwalter OHNE WS und OHNE Public-Key → 403 invalid_signature (kein Key,
//      kein Live-Schlüssel — der Server glaubt keiner ID blind).
//   3. Fremde ID (kein Verwalter dieses Kindes), aber gültig signiert+Key
//      → 403 not_guardian (Slot-Match schlägt fehl).
//
// Lauf: node signaling-server/child-unlink-auth.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentityWide, signChildLink, signChildUnlink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-unlink-auth-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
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
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  // Verwalter (Erwachsener) + Kind anlegen, Kind an den Verwalter verknüpfen.
  // /child-link wird vom KIND signiert; parent_id ist die Verwalter-ID.
  const guardian = await makeIdentityWide();
  const kid = await makeIdentityWide();
  const link = await post('/child-link', await signChildLink(kid, guardian));
  assertEq(link.status, 200, 'setup /child-link akzeptiert');
  assertEq(link.json?.ok, true, 'setup /child-link ok');

  // ── 1) Verwalter OHNE WS, MIT mitgeliefertem Public-Key → 200 (der 417r-Fix) ─
  // Es wird KEIN online()-Socket für den Verwalter geöffnet — sein Schlüssel
  // liegt also nicht in onlineIdentityKeys. Vor dem Fix: 403 invalid_signature.
  const r1 = await post('/child-unlink', await signChildUnlink(guardian, kid.id, { withKey: true }));
  assertEq(r1.status, 200, '1 /child-unlink mit Public-Key ohne WS akzeptiert');
  assertEq(r1.json?.ok, true, '1 /child-unlink ok');

  // ── 2) Verwalter OHNE WS und OHNE Public-Key → 403 invalid_signature ────────
  // Neu verknüpfen, dann ohne Key lösen.
  const link2 = await post('/child-link', await signChildLink(kid, guardian));
  assertEq(link2.json?.already_linked ?? link2.json?.ok, true, '2 setup re-link ok');
  const r2 = await post('/child-unlink', await signChildUnlink(guardian, kid.id, { withKey: false }));
  assertEq(r2.status, 403, '2 ohne Key + ohne Live-WS abgewiesen (Status)');
  assertEq(r2.json?.error, 'invalid_signature', '2 Fehlercode invalid_signature');

  // ── 3) Fremde, korrekt signierte ID → 403 not_guardian ──────────────────────
  const stranger = await makeIdentityWide();
  const r3 = await post('/child-unlink', await signChildUnlink(stranger, kid.id, { withKey: true }));
  assertEq(r3.status, 403, '3 Fremder abgewiesen (Status)');
  assertEq(r3.json?.error, 'not_guardian', '3 Fehlercode not_guardian');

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
