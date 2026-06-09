// Smoke-Test 84a — Anruf-Push /push/call + Kinderschutz (Erlaubnis-Schein, Variante A).
//
// Prüft die serverseitige Torwächter-Logik VOR dem Push (FCM ist im Test aus, also
// reflektiert pushed=0; getestet wird das Gating per Status/Fehlercode):
//   1. Erwachsenes Ziel (kein Verwalter)          → ok (kein Schein nötig).
//   2. Kind-Ziel, Anrufer kein Verwalter, kein Schein → 403 not_allowed_for_child.
//   3. Kind-Ziel, Anrufer ist Verwalter             → ok.
//   4. Kind-Ziel, gültiger Verwalter-Schein         → ok.
//   5. Verfälschte Anrufer-Signatur                 → 403 invalid_signature.
//   6. Abgelaufener Schein                          → 403 not_allowed_for_child.
//   7. Schein von Nicht-Verwalter signiert          → 403 not_allowed_for_child.
//
// Lauf: node signaling-server/call-push-childsafety.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeChildIdentity, makeIdentity, signChildLink, signDirectory, online } from './test-child-identity.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-call-push-smoke.db';
const TEST_PORT = '33881';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stderr.on('data', (b) => process.env.DEBUG && console.error(b.toString()));

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {}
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

// ── ECDSA-Identitäten — makeIdentity/signDirectory aus test-child-identity.mjs:
// die ID ist der Fingerabdruck des Public-Keys, /directory wird mit Inhaber-
// Signatur registriert (Aufgabe 282/288, sonst 401). ──
async function sign(ident, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function buildPermit(guardian, childId, contactId, expMs) {
  const exp = new Date(expMs).toISOString();
  const sig = await sign(guardian, `callpermit:v1:${childId}:${contactId}:${exp}`);
  return { v: 1, child: childId, contact: contactId, exp, guardian: guardian.id, sig };
}
async function callPush(caller, targetId, room, permit, tamper = false) {
  const timestamp = new Date().toISOString();
  let signature = await sign(caller, caller.id + targetId + room + timestamp);
  if (tamper) signature = signature.slice(0, -4) + 'AAAA';
  return post('/push/call', { device_id: caller.id, target_device_id: targetId, room, permit: permit ?? null, signature, timestamp });
}

let failed = false;
let sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  const guardian = await makeIdentity();
  const friend = await makeIdentity();     // freigegebener Kontakt
  const stranger = await makeIdentity();   // Fremder
  const adult = await makeIdentity();       // erwachsenes Ziel
  const childIdent = await makeChildIdentity();             // Kind (selbst-zertifizierende ID)
  const childId = childIdent.id;

  // Erwachsene Public-Keys ins Verzeichnis (Kinder dürfen nicht ins Verzeichnis).
  for (const u of [guardian, friend, stranger, adult]) {
    assertEq((await post('/directory', await signDirectory(u, { displayName: u.id }))).status, 200, `directory ${u.id}`);
  }
  // 374: /push/call prüft die Anrufer-Signatur gegen den live im WS-Login
  // bewiesenen Schlüssel. Jeder Anrufer (guardian/friend/stranger) muss online
  // sein — Erwachsene mit fsk 18. childIdent/adult sind reine Ziele und signieren
  // hier nichts → bleiben offline.
  sockets = [
    await online(TEST_PORT, guardian, { fsk: 18 }),
    await online(TEST_PORT, friend, { fsk: 18 }),
    await online(TEST_PORT, stranger, { fsk: 18 }),
  ];
  // Kind anlegen + Verwalter-Beziehung (guardian_1 = guardian) — Kind signiert.
  assertEq((await post('/child-link', await signChildLink(childIdent, guardian.id))).status, 200, 'child-link');

  const room = `${friend.id}:${childId}`;

  // 1) Erwachsenes Ziel — kein Verwalter, kein Schein nötig.
  const r1 = await callPush(stranger, adult.id, `${stranger.id}:${adult.id}`, null);
  assertEq(r1.status, 200, '1 adult target status');
  assertEq(r1.json?.ok, true, '1 adult target ok');

  // 2) Kind-Ziel, Fremder ohne Schein → 403.
  const r2 = await callPush(stranger, childId, room, null);
  assertEq(r2.status, 403, '2 stranger→child status');
  assertEq(r2.json?.error, 'not_allowed_for_child', '2 stranger→child error');

  // 3) Kind-Ziel, Verwalter klingelt durch.
  const r3 = await callPush(guardian, childId, `${guardian.id}:${childId}`, null);
  assertEq(r3.status, 200, '3 guardian→child status');
  assertEq(r3.json?.ok, true, '3 guardian→child ok');

  // 4) Kind-Ziel, gültiger Schein → durch.
  const goodPermit = await buildPermit(guardian, childId, friend.id, Date.now() + 60_000);
  const r4 = await callPush(friend, childId, room, goodPermit);
  assertEq(r4.status, 200, '4 friend+permit→child status');
  assertEq(r4.json?.ok, true, '4 friend+permit→child ok');

  // 5) Verfälschte Anrufer-Signatur → 403.
  const r5 = await callPush(friend, childId, room, goodPermit, true);
  assertEq(r5.status, 403, '5 tampered sig status');
  assertEq(r5.json?.error, 'invalid_signature', '5 tampered sig error');

  // 6) Abgelaufener Schein → 403.
  const expiredPermit = await buildPermit(guardian, childId, friend.id, Date.now() - 60_000);
  const r6 = await callPush(friend, childId, room, expiredPermit);
  assertEq(r6.status, 403, '6 expired permit status');
  assertEq(r6.json?.error, 'not_allowed_for_child', '6 expired permit error');

  // 7) Schein von Nicht-Verwalter (stranger) signiert → 403.
  const forgedPermit = await buildPermit(stranger, childId, friend.id, Date.now() + 60_000);
  forgedPermit.guardian = stranger.id;
  const r7 = await callPush(friend, childId, room, forgedPermit);
  assertEq(r7.status, 403, '7 forged permit status');
  assertEq(r7.json?.error, 'not_allowed_for_child', '7 forged permit error');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
