// Regression Aufgabe 412 — Öffentliche Auffindbarkeit ist Opt-in.
//
// Befund (vorher live ausnutzbar): Der WS-`auth`-Handshake schrieb den
// Anzeigenamen jedes angemeldeten (Nicht-Kind-)Kontos automatisch ins
// user_directory. Ein realer Client sendet seinen displayName beim Login mit
// (use-inbox-listener.ts) — damit landete JEDER je angemeldete Nutzer im
// öffentlichen Verzeichnis, unabhängig vom Schalter „Öffentlich auffindbar".
// /directory/name gab den Namen danach per exakter ID ohne Anmeldung heraus.
// Der Schalter (Opt-out via DELETE /directory) wurde beim nächsten Login wieder
// überschrieben.
//
// Jetzt:
//   1. Reiner WS-Login (mit displayName) erzeugt KEINEN Verzeichnis-Eintrag
//      → /directory/name = 404.
//   2. Erst das explizite POST /directory (Schalter an) legt den Eintrag an
//      → /directory/name = 200 mit Name.
//   3. DELETE /directory (Schalter aus) entfernt ihn, und ein erneuter Login
//      bringt ihn NICHT zurück → /directory/name bleibt 404.
//
// Lauf: node signaling-server/directory-optin.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import WebSocket from './websocket-client.js';
import { makeIdentity, signDirectory, signDirectoryRemoval } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('directory-optin-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1056b: Identitäten VOR dem Server-Start erzeugen — ihre Aregoland-IDs sind
// Fingerabdrücke frisch erzeugter Schlüssel und müssen in die Hand-Freischalt-
// Liste, die der Server beim Start einliest. Die im WS-Login gemeldete Stufe
// zählt nicht mehr (Selbstauskunft ist weg, P1).
// Der Nutzer ist freigeschaltet — das Verzeichnis verlangt FSK >= 16.
const user = await makeIdentity();

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [user.id]: 18 }),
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

let failed = false;
function assertEq(actual, expected, label) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`  ${ok ? 'ok' : 'FAIL'}: ${label} = ${JSON.stringify(actual)}`);
  if (!ok) { failed = true; console.log(`        erwartet: ${JSON.stringify(expected)}`); }
}

// Realer Login: WS-`auth` mit displayName — genau wie der Client (use-inbox-listener).
async function loginWithName(identity, displayName) {
  const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const ts = Date.now().toString();
  const sig = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, identity.priv,
    new TextEncoder().encode(identity.id + 'auth' + ts),
  );
  ws.send(JSON.stringify({
    type: 'auth', deviceId: identity.id, publicKeyJwk: identity.jwk, displayName,
    signature: Buffer.from(sig).toString('base64'), timestamp: ts, fsk_stufe: 18,
  }));
  await new Promise((res) => {
    const t = setTimeout(res, 1500);
    ws.on('message', (m) => {
      try { if (JSON.parse(m.toString()).type === 'auth_ok') { clearTimeout(t); res(); } } catch {}
    });
  });
  return ws;
}

async function getDirEntry(id) {
  const r = await fetch(`${BASE}/directory/name?device_id=${encodeURIComponent(id)}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function post(body) {
  const r = await fetch(`${BASE}/directory`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function del(body) {
  const r = await fetch(`${BASE}/directory`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

let sockets = [];
try {
  await waitForReady();
  console.log('server ready');


  // 1) Reiner Login mit displayName — KEIN Verzeichnis-Eintrag (Opt-in).
  sockets.push(await loginWithName(user, 'Anna'));
  const afterLogin = await getDirEntry(user.id);
  assertEq(afterLogin.status, 404, '1 Login allein legt KEINEN Verzeichnis-Eintrag an');

  // 2) Schalter an → POST /directory → Eintrag da, Name auslieferbar.
  const r2 = await post(await signDirectory(user, { displayName: 'Anna' }));
  assertEq(r2.status, 200, '2 Opt-in (POST /directory) Status');
  const afterOptIn = await getDirEntry(user.id);
  assertEq(afterOptIn.status, 200, '2 Eintrag liegt nach Opt-in im Verzeichnis');
  assertEq(afterOptIn.json?.display_name, 'Anna', '2 Name auslieferbar');

  // 3) Schalter aus → DELETE /directory → Eintrag weg.
  const r3 = await del(await signDirectoryRemoval(user, { deviceId: user.id }));
  assertEq(r3.status, 200, '3 Opt-out (DELETE /directory) Status');
  assertEq((await getDirEntry(user.id)).status, 404, '3 Eintrag nach Opt-out weg');

  // 4) Erneuter Login bringt den Eintrag NICHT zurück (Opt-out bleibt bestehen).
  sockets.push(await loginWithName(user, 'Anna'));
  assertEq((await getDirEntry(user.id)).status, 404, '4 Re-Login überschreibt den Opt-out NICHT');

} catch (err) {
  console.error('SMOKE-FEHLER:', err);
  failed = true;
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  if (failed) {
    console.log('\n--- Server-Ausgabe ---');
    for (const [s, l] of childOutput) process.stdout.write(`[${s}] ${l}`);
    console.log('\nSMOKE FEHLGESCHLAGEN');
    process.exit(1);
  }
  console.log('\nALL PASS');
  process.exit(0);
}
