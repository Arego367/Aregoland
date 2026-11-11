// Smoke-Test 84a/550a/4703f — Anruf-Push /push/call und Kinderschutz.
//
// 550a: Der Server gatet NICHT nach Kontakt (er weiß nichts über „wer mit wem");
// das Anruf-Gate liegt allein auf dem Empfänger-Gerät (Kontaktliste). 4703f: Der
// frühere Verwalter-Hauptschalter `calls_enabled` ist weg (Aras 4703d) — auch
// dieses Gate gibt es nicht mehr.
//
// Prüft die serverseitige Logik VOR dem Push (FCM ist im Test aus → pushed=0):
//   1. Erwachsenes Ziel (kein Verwalter)                    → 200 ok.
//   2. Kind-Ziel, Fremder ruft an                           → 200 ok (Server-Gate weg).
//   3. Kind-Ziel, Verwalter ruft an                         → 200 ok.
//   4. Verfälschte Anrufer-Signatur                         → 403 invalid_signature.
//   5. Alter Verwalter-Client sendet calls_enabled=false    → 200, Kind klingelt weiter.
//   6. Dasselbe Kind ruft selbst an                         → 200 ok.
//   7. Erwachsener ruft Erwachsenen an                      → 200 ok.
//
// `POST /child-settings` ist ECDSA-signiert (`signChildSettings`, 986); dass ein
// UNsignierter Aufruf hart abgewiesen wird, klagt
// `signaling-server/child-settings-signature.smoke.mjs` ein.
//
// Lauf: node signaling-server/call-push-childsafety.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeChildIdentity, makeIdentity, signChildLink, signChildSettings, online, pushSignedStringV2 } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('call-push-smoke.db');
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

// ── ECDSA-Identitäten — makeIdentity aus test-child-identity.mjs:
// die ID ist der Fingerabdruck des Public-Keys, /directory wird mit Inhaber-
// Signatur registriert (Aufgabe 282/288, sonst 401). ──
async function sign(ident, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function callPush(caller, targetId, room, tamper = false) {
  const timestamp = new Date().toISOString();
  let signature = await sign(caller, pushSignedStringV2('push-call', [caller.id, targetId, room, 'audio', timestamp]));
  if (tamper) signature = signature.slice(0, -4) + 'AAAA';
  return post('/push/call', { device_id: caller.id, target_device_id: targetId, room, signature, timestamp, sig_v: 2 });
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

  // 1701e: Die Verzeichnis-Einträge dieser Personas sind raus. Sie waren
  // Beiwerk — geprüft wird hier das Gating von /push/call per Status und
  // Fehlercode, und die Anrufer-Signatur hängt seit 374 am live im WS-Login
  // bewiesenen Schlüssel, nicht am Verzeichnis.
  // Das öffentliche Personen-Verzeichnis ist inzwischen ganz entfallen.
  // 374: /push/call prüft die Anrufer-Signatur gegen den live im WS-Login
  // bewiesenen Schlüssel. Jeder Anrufer (guardian/friend/stranger) muss online
  // sein — Erwachsene mit fsk 18. 786: childIdent ruft in 7/8 SELBST an und muss
  // darum ebenfalls online sein (fsk 0, sonst hebt der MAX-Server die Kontostufe
  // an). `adult` ist reines Ziel, signiert nichts → bleibt offline.
  sockets = [
    await online(TEST_PORT, guardian, { fsk: 18 }),
    await online(TEST_PORT, friend, { fsk: 18 }),
    await online(TEST_PORT, stranger, { fsk: 18 }),
    await online(TEST_PORT, childIdent, { fsk: 0 }),
  ];
  // Kind anlegen + Verwalter-Beziehung (guardian_1 = guardian) — Kind signiert.
  assertEq((await post('/child-link', await signChildLink(childIdent, guardian))).status, 200, 'child-link');

  const room = `${friend.id}:${childId}`;

  // 1) Erwachsenes Ziel — kein Verwalter, kein Gate.
  const r1 = await callPush(stranger, adult.id, `${stranger.id}:${adult.id}`);
  assertEq(r1.status, 200, '1 adult target status');
  assertEq(r1.json?.ok, true, '1 adult target ok');

  // 2) Kind-Ziel, Fremder ruft an — 550a: der Server gatet NICHT mehr nach Kontakt
  //    (er weiß nichts über „wer mit wem"). Das Anruf-Gate liegt allein auf dem
  //    Empfänger-Gerät (Kontaktliste). Solange der Verwalter Anrufe nicht ganz
  //    abgeschaltet hat, weckt der Server bedingungslos → 200 ok.
  const r2 = await callPush(stranger, childId, room);
  assertEq(r2.status, 200, '2 stranger→child status (550a: Server-Gate weg)');
  assertEq(r2.json?.ok, true, '2 stranger→child ok');

  // 3) Kind-Ziel, Verwalter ruft an → durch.
  const r3 = await callPush(guardian, childId, `${guardian.id}:${childId}`);
  assertEq(r3.status, 200, '3 guardian→child status');
  assertEq(r3.json?.ok, true, '3 guardian→child ok');

  // 4) Verfälschte Anrufer-Signatur → 403.
  const r4 = await callPush(friend, childId, room, true);
  assertEq(r4.status, 403, '4 tampered sig status');
  assertEq(r4.json?.error, 'invalid_signature', '4 tampered sig error');

  // 5) 4703f: the guardian switch „Anrufe" is gone. An old guardian app that
  //    still sends `calls_enabled=false` is answered 200 (the signed form is
  //    unchanged), but nothing is stored — the child is woken as before.
  assertEq(
    (await post('/child-settings', await signChildSettings(guardian, childId, { calls_enabled: false }))).status,
    200, '5a old client sends calls_enabled=false',
  );
  const logBefore5 = childOutput.length;
  const r5 = await callPush(guardian, childId, `${guardian.id}:${childId}`);
  assertEq(r5.status, 200, '5 child still rings status');
  assertEq(r5.json?.ok, true, '5 child still rings ok');
  await new Promise((r) => setTimeout(r, 200));
  assertEq(
    childOutput.slice(logBefore5).some(([, l]) => l.includes('reason=calls_disabled')),
    false, '5 no push held back for a switch',
  );

  // 6) The same child calls out itself — no caller gate any more.
  const r6 = await callPush(childIdent, adult.id, `${childId}:${adult.id}`);
  assertEq(r6.status, 200, '6 child as caller status');
  assertEq(r6.json?.ok, true, '6 child as caller ok');
  assertEq(r6.json?.error, undefined, '6 no calls_disabled');

  // 7) Gegenprobe: ein ERWACHSENER Anrufer ruft einen Erwachsenen an.
  const r7 = await callPush(stranger, adult.id, `${stranger.id}:${adult.id}`);
  assertEq(r7.status, 200, '7 adult caller unaffected status');
  assertEq(r7.json?.ok, true, '7 adult caller unaffected ok');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
