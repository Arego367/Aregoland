// Regression Aufgabe 424l — /push/register und /push/call
// akzeptieren den mitgelieferten selbst-zertifizierenden Public-Key
// (verifyIdentityOwnership), nicht nur den live im WS bewiesenen Schlüssel.
//
// Der Bug: die drei Push-Endpoints prüften die Signatur mit bloßem
// verifyEcdsaSignature (nur onlineIdentityKeys). Die Wake-Token-Registrierung
// feuert aber beim Vordergrund-Return — oft BEVOR der WebSocket (wieder) steht.
// Lag der Schlüssel dann nicht im Arbeitsspeicher, scheiterte register mit
// invalid_signature (~jeder zweite Versuch), das Token landete nie in
// push_tokens, und der Anruf an die geschlossene App fand kein Ziel
// (call no_tokens). Fix: gleiche Mechanik wie /child-unlink (417r) — Client
// liefert public_key_jwk mit, Server prüft via verifyIdentityOwnership.
//
// Geprüft:
//   1. register OHNE offene WS, aber MIT public_key_jwk → 200 ok (der 424l-Fix;
//      vorher 403 invalid_signature).
//   2. Anschluss-/push/call OHNE WS, MIT public_key_jwk → 200, reason != no_tokens:
//      das in 1 registrierte Token wird gefunden und an FCM geroutet (Kette
//      komplett). Seit 538g zählt `pushed` nur echte FCM-Annahme; FCM ist im Test
//      nicht konfiguriert (sendFcmCall No-Op) → pushed=0 ist hier erwartet. Der
//      "Token gefunden"-Beweis läuft daher über das Fehlen von reason='no_tokens'.
//   3. register OHNE WS und OHNE public_key_jwk → 403 invalid_signature
//      (kein Key, kein Live-Schlüssel — der Server glaubt keiner ID blind).
//   7. 2943 (MED 10): höchstens 4 Push-Kanäle je Gerät, die neuesten bleiben.
//
// Lauf: node signaling-server/push-register-auth.smoke.mjs

import { spawn } from 'child_process';
import { webcrypto } from 'crypto';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { makeIdentityWide, pushSignedStringV2 } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('push-register-auth-smoke.db');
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
/** 2943: the reason of the next `[push/call]` log line after `mark` ('' when it names none). */
async function callLogReason(mark) {
  for (let i = 0; i < 40; i += 1) {
    const line = childOutput.slice(mark).map(([, l]) => l).join('').split('\n').find((l) => l.includes('[push/call]'));
    if (line) return /reason=(\w+)/.exec(line)?.[1] ?? '';
    await new Promise((r) => setTimeout(r, 50));
  }
  return 'no_log_line';
}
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
function assertNe(a, forbidden, label) {
  if (a === forbidden) throw new Error(`FAIL ${label}: did not expect ${JSON.stringify(forbidden)}`);
  console.log(`  ok: ${label} != ${JSON.stringify(forbidden)} (got ${JSON.stringify(a)})`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function sign(identity, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}

// Spiegelbild von registerPushToken (push-wakeup.ts): v2-Signatur (2955 C) über
// `aregoland/push-register/v2|id|provider|ts|token`; withKey hängt den
// self-zert. Public-Key an. Ohne `sig_v: 2` weist der Server seit 2955br ab.
async function signPushRegister(identity, token, { withKey = true } = {}) {
  const timestamp = new Date().toISOString();
  const body = {
    device_id: identity.id, token, provider: 'fcm', sig_v: 2,
    signature: await sign(identity, pushSignedStringV2('push-register', [identity.id, 'fcm', timestamp, token])), timestamp,
  };
  if (withKey) body.public_key_jwk = identity.jwk;
  return body;
}
// Aufgabe 876v: Spiegelbild von sendWakeup (push-wakeup.ts): v2-Signatur über
// `aregoland/push-wakeup/v2|id|target|ts|kind|test|delay_ms` (2955 C: `kind`
// ist mitsigniert). withKey hängt den self-zertifizierenden Public-Key an.
async function signWakeup(sender, targetId, kind, { withKey = true } = {}) {
  const timestamp = new Date().toISOString();
  const body = {
    device_id: sender.id, target_device_id: targetId, kind, sig_v: 2,
    signature: await sign(sender, pushSignedStringV2('push-wakeup', [sender.id, targetId, timestamp, kind, '0', 0])), timestamp,
  };
  if (withKey) body.public_key_jwk = sender.jwk;
  return body;
}
// Spiegelbild von sendCallPush (push-wakeup.ts): v2-Signatur über
// `aregoland/push-call/v2|id|target|room|callType|ts` (hier audio).
async function signCallPush(caller, targetId, room, { withKey = true } = {}) {
  const timestamp = new Date().toISOString();
  const body = {
    device_id: caller.id, target_device_id: targetId, room, permit: null, sig_v: 2,
    signature: await sign(caller, pushSignedStringV2('push-call', [caller.id, targetId, room, 'audio', timestamp])), timestamp,
  };
  if (withKey) body.public_key_jwk = caller.jwk;
  return body;
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const callee = await makeIdentityWide();
  const caller = await makeIdentityWide();
  const token = 'fcm-test-token-' + callee.id.slice(3, 11);

  // ── 1) register OHNE WS, MIT public_key_jwk → 200 (der 424l-Fix) ─────────────
  // Es wird KEIN online()-Socket geöffnet — der Schlüssel liegt nicht in
  // onlineIdentityKeys. Vor dem Fix: 403 invalid_signature.
  const r1 = await post('/push/register', await signPushRegister(callee, token, { withKey: true }));
  assertEq(r1.status, 200, '1 register mit Public-Key ohne WS akzeptiert');
  assertEq(r1.json?.ok, true, '1 register ok');

  // ── 2) /push/call OHNE WS, MIT Key → 200, NICHT no_tokens ──────────────────
  // Beweist die ganze Kette: das in 1 registrierte Token wird gefunden und an FCM
  // geroutet. Seit 538g zählt `pushed` nur die echte FCM-Annahme (200); FCM ist im
  // Test nicht konfiguriert (sendFcmCall = No-Op) → pushed=0 ist hier erwartet.
  // Der "Token gefunden"-Beweis ist das Ausbleiben von reason='no_tokens': bei
  // gefundenem Token trägt die Antwort nur { ok, pushed } (kein reason).
  // 2912v: /push/call answers every caller the same `{ ok: true }` (no
  // `reason`, no `pushed` — they told a stranger whether the target registered
  // a device). The proof "token found" is the server's data-sparse log line.
  const callLine = async (body) => {
    const from = childOutput.length;
    const r = await post('/push/call', body);
    await new Promise((res) => setTimeout(res, 300));
    const line = childOutput.slice(from).map(([, l]) => l).join('').split('\n').find((l) => l.includes('[push/call]')) ?? '';
    return { r, line };
  };
  const { r: r2, line: l2 } = await callLine(await signCallPush(caller, callee.id, 'room-424l', { withKey: true }));
  assertEq(r2.status, 200, '2 call akzeptiert (Anrufer-Key ohne WS)');
  assertEq(r2.json?.ok, true, '2 call ok');
  assertEq(r2.json?.reason, undefined, '2 keine Auskunft in der Antwort (2912v)');
  assertEq(l2.includes('tokens=1'), true, `2 Ziel-Token gefunden (an FCM geroutet): ${l2.trim()}`);

  // ── 3) register OHNE WS und OHNE Public-Key → 403 invalid_signature ─────────
  const other = await makeIdentityWide();
  const r3 = await post('/push/register', await signPushRegister(other, 'fcm-x', { withKey: false }));
  assertEq(r3.status, 403, '3 ohne Key + ohne Live-WS abgewiesen (Status)');
  assertEq(r3.json?.error, 'invalid_signature', '3 Fehlercode invalid_signature');

  // ── 4) Aufgabe 876: Ein Push-Kanal gehört der NEUESTEN Anmeldung ────────────
  // Fall aus der Praxis: Ein Handy wird zurückgesetzt und richtet sich neu ein —
  // neue Geräte-ID, aber DASSELBE FCM-Token (gleiche App-Installation). Ohne
  // Übernahme blieb der Anspruch der alten, toten Identität stehen: der Server
  // weckte weiter sie, das Handy zeigte „Es liegt etwas für dich an", während die
  // App gar kein Konto hatte. Abmelden ging nicht — der dafür nötige Schlüssel
  // ging beim Zurücksetzen verloren.
  const reborn = await makeIdentityWide();
  const r4 = await post('/push/register', await signPushRegister(reborn, token, { withKey: true }));
  assertEq(r4.status, 200, '4 neue Identität meldet dasselbe Token an');

  const { line: altTot } = await callLine(await signCallPush(caller, callee.id, 'room-876-alt', { withKey: true }));
  assertEq(altTot.includes('reason=no_tokens'), true, `4 alte Identität hat keinen Push-Kanal mehr: ${altTot.trim()}`);

  const { line: neuLebt } = await callLine(await signCallPush(caller, reborn.id, 'room-876-neu', { withKey: true }));
  assertEq(neuLebt.includes('tokens=1'), true, `4 der Kanal gehört jetzt der neuen Identität: ${neuLebt.trim()}`);

  // ── 5) Aufgabe 876v: /push/wakeup OHNE offene WS, MIT Public-Key ───────────
  // /push/wakeup war als EINZIGER Push-Endpunkt auf dem alten strengen Pfad
  // (verifyEcdsaSignature — Schlüssel nur aus onlineIdentityKeys) stehen geblieben.
  // Ein Weck-Ruf geht aber genau dann raus, wenn die Live-Zustellung NICHT griff,
  // also oft ohne stehenden eigenen WS: Aras' Diagnose zeigte Dauer-403 bei
  // `typ=family`, dazwischen 200, wenn der WS zufällig stand.
  const waker = await makeIdentityWide();
  const ok5 = await post('/push/wakeup', await signWakeup(waker, callee.id, 'family', { withKey: true }));
  assertEq(ok5.status, 200, '5 wakeup mit Public-Key ohne WS akzeptiert (vorher 403)');
  assertEq(ok5.json?.ok, true, '5 wakeup ok');

  // Gegenprobe: ohne Public-Key UND ohne Live-WS bleibt es abgewiesen — der
  // Server glaubt keiner behaupteten ID blind.
  const waker2 = await makeIdentityWide();
  const bad5 = await post('/push/wakeup', await signWakeup(waker2, callee.id, 'family', { withKey: false }));
  assertEq(bad5.status, 403, '5 wakeup ohne Key + ohne WS abgewiesen (Status)');
  assertEq(bad5.json?.error, 'invalid_signature', '5 Fehlercode invalid_signature');

  // Fremder Schlüssel zu fremder ID: der mitgelieferte Key MUSS zur device_id
  // hashen, sonst könnte jeder im Namen einer fremden ID wecken.
  const impostor = await makeIdentityWide();
  const spoof = await signWakeup(impostor, callee.id, 'family', { withKey: true });
  spoof.device_id = waker.id; // fremde ID behaupten, eigener Key/Signatur
  const bad6 = await post('/push/wakeup', spoof);
  assertEq(bad6.status, 403, '5 fremder Schlüssel zu fremder ID abgewiesen');

  // ── 6) 2943 (B LOW 14c): the v2 strings of /push/register (POST/DELETE) ────
  // The client signs `aregoland/push-register/v2|id|provider|ts|token` and, for
  // DELETE, `aregoland/push-deregister/v2|id|ts|token` (the legacy deregister
  // string bound no token at all).
  {
    const v2dev = await makeIdentityWide();
    const tok = 'fcm-v2-' + v2dev.id.slice(3, 11);
    const ts = new Date().toISOString();
    const sig = await sign(v2dev, `aregoland/push-register/v2|${v2dev.id}|fcm|${ts}|${tok}`);
    const ok = await post('/push/register', { device_id: v2dev.id, token: tok, provider: 'fcm', signature: sig, timestamp: ts, sig_v: 2, public_key_jwk: v2dev.jwk });
    assertEq(ok.status, 200, '6 v2 register accepted');
    const swapped = await post('/push/register', { device_id: v2dev.id, token: tok + '-other', provider: 'fcm', signature: sig, timestamp: ts, sig_v: 2, public_key_jwk: v2dev.jwk });
    assertEq(swapped.status, 403, '6 v2 register signature does not carry over to another token');
    const crossSig = await sign(v2dev, `aregoland/push-deregister/v2|${v2dev.id}|${ts}|${tok}`);
    const cross = await post('/push/register', { device_id: v2dev.id, token: tok, provider: 'fcm', signature: crossSig, timestamp: ts, sig_v: 2, public_key_jwk: v2dev.jwk });
    assertEq(cross.status, 403, '6 a deregister v2 signature is no register signature');
    const del = await fetch(`${BASE}/push/register`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: v2dev.id, token: tok, signature: crossSig, timestamp: ts, sig_v: 2, public_key_jwk: v2dev.jwk }),
    });
    assertEq(del.status, 200, '6 v2 deregister accepted');
  }

  // ── 7) 2943 (MED 10, 3041l): at most 4 push channels per device ───────────
  // Every wake-up walks all of a device's tokens, one request each; one key
  // pair must not pile them up. The newest four stay.
  {
    const many = await makeIdentityWide();
    const toks = [1, 2, 3, 4, 5, 6].map((n) => `fcm-many-${n}-${many.id.slice(3, 11)}`);
    for (const t of toks) {
      assertEq((await post('/push/register', await signPushRegister(many, t, { withKey: true }))).status, 200, `7 register ${t.slice(0, 10)}`);
      await new Promise((r) => setTimeout(r, 5)); // distinct updated_at
    }
    const sdb = new Database(TEST_DB, { readonly: true });
    const kept = sdb.prepare('SELECT token FROM push_tokens WHERE device_id = ? ORDER BY updated_at').all(many.id).map((r) => r.token);
    sdb.close();
    assertEq(kept.length, 4, '7 six registered → four kept');
    assertEq(JSON.stringify(kept), JSON.stringify(toks.slice(2)), '7 the newest four stay, the oldest two go');
  }

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
