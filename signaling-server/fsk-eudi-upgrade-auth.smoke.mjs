// Sicherheits-Regression Aufgabe 284 + Auto-Loslösung Aufgabe 555c —
// /fsk/eudi-upgrade verlangt einen kryptografischen Nachweis, dass der
// KONTOINHABER selbst hochstuft. Eine gültige, vom Inhaber signierte
// Hochstufung auf FSK 18 löst die Verwalter-Verknüpfung AUTOMATISCH und SOFORT
// (Aras 555c: mit 18 volljährig → eigenständig). Der Sicherheits-Anker bleibt
// die Signatur: ein Fremder ohne den privaten Schlüssel des Kontos kann weder
// hochstufen noch lösen.
//
// Angriff (vorher live ausnutzbar): Wer eine fremde Kind-ID kennt, schickte
// { device_id: CHILD, verified_age: 18 } und der Server setzte FSK 18 UND
// löschte beide Verwalter (guardian_1/2 = NULL) — das Kind/der Fremde war die
// komplette Eltern-Aufsicht per Knopfdruck los. Jetzt blockiert/geändert:
//   1. Ohne Signatur/Timestamp                          → 400.
//   2. Falscher Public-Key (passt nicht zur ID)          → 403 key_id_mismatch.
//   3. Signatur mit fremdem Schlüssel (Angreifer)        → 403 invalid_signature.
//   4. Abgelaufener Timestamp                            → 400 timestamp_expired.
//   5. Gültige, vom Inhaber signierte Hochstufung auf 18 → 200, FSK 18,
//      detached:true — Verwalter-Verknüpfung wird automatisch gelöst.
//
// Lauf: node signaling-server/fsk-eudi-upgrade-auth.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeChildIdentity, signChildLink, signEudiUpgrade, signWhoamiQuery } from './test-child-identity.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-fsk-eudi-upgrade-auth-smoke.db';
const TEST_PORT = '30803';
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
async function whoami(id, signer) {
  const q = signer ? await signWhoamiQuery(signer) : '';
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(id)}${q}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const victim = await makeChildIdentity();  // Kind, dessen ID öffentlich ist
  const PARENT = 'are-real-parent-284';

  // Vorbereitung: Verwalter sauber (vom Kind signiert) verknüpfen → FSK 0.
  const link = await post('/child-link', await signChildLink(victim, PARENT));
  assertEq(link.status, 200, '0 Vorbereitung: Verwalter verknüpft');
  const linked = await whoami(victim.id, victim);
  assertEq(linked.json?.guardian_1, PARENT, '0 Verwalter gesetzt');

  // 1) Roher Angriff von früher: nur ID + verified_age, kein Nachweis → 400.
  const r1 = await post('/fsk/eudi-upgrade', { device_id: victim.id, verified_age: 18 });
  assertEq(r1.status, 400, '1 unsignierter Angriff abgelehnt');

  // 2) Angreifer legt eigenen Schlüssel bei (passt nicht zur Opfer-ID) → 403.
  const attackerKp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const attackerJwk = await subtle.exportKey('jwk', attackerKp.publicKey);
  const ts2 = new Date().toISOString();
  const sig2Raw = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attackerKp.privateKey,
    new TextEncoder().encode(victim.id + 'eudi_upgrade' + 18 + ts2));
  const r2 = await post('/fsk/eudi-upgrade', {
    device_id: victim.id, verified_age: 18,
    public_key_jwk: attackerJwk,
    signature: Buffer.from(sig2Raw).toString('base64'), timestamp: ts2,
  });
  assertEq(r2.status, 403, '2 fremder Public-Key Status');
  assertEq(r2.json?.error, 'key_id_mismatch', '2 fremder Public-Key Fehler');

  // 3) Angreifer legt den ECHTEN Opfer-Key bei, signiert aber mit eigenem
  //    Private-Key (hat den privaten Schlüssel des Opfers nicht) → 403.
  const ts3 = new Date().toISOString();
  const sig3Raw = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attackerKp.privateKey,
    new TextEncoder().encode(victim.id + 'eudi_upgrade' + 18 + ts3));
  const r3 = await post('/fsk/eudi-upgrade', {
    device_id: victim.id, verified_age: 18,
    public_key_jwk: victim.jwk,
    signature: Buffer.from(sig3Raw).toString('base64'), timestamp: ts3,
  });
  assertEq(r3.status, 403, '3 fremde Signatur Status');
  assertEq(r3.json?.error, 'invalid_signature', '3 fremde Signatur Fehler');

  // 4) Gültige Signatur, aber Timestamp 10 Minuten alt → 400.
  const staleTs = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const staleSig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, victim.priv,
    new TextEncoder().encode(victim.id + 'eudi_upgrade' + 18 + staleTs));
  const r4 = await post('/fsk/eudi-upgrade', {
    device_id: victim.id, verified_age: 18,
    public_key_jwk: victim.jwk,
    signature: Buffer.from(staleSig).toString('base64'), timestamp: staleTs,
  });
  assertEq(r4.status, 400, '4 abgelaufener Timestamp Status');
  assertEq(r4.json?.error, 'timestamp_expired', '4 abgelaufener Timestamp Fehler');

  // Bis hierhin darf KEINE Hochstufung und KEINE Loslösung passiert sein.
  const beforeValid = await whoami(victim.id, victim);
  assertEq(beforeValid.json?.fsk_stufe, 0, '4b FSK nach Angriffen unverändert 0');
  assertEq(beforeValid.json?.guardian_1, PARENT, '4b Verwalter nach Angriffen unverändert');

  // 5) Echte, vom Inhaber selbst signierte Hochstufung auf 18 → 200, FSK 18,
  //    detached:true. Verwalter-Verknüpfung wird automatisch gelöst (555c).
  const r5 = await post('/fsk/eudi-upgrade', await signEudiUpgrade(victim, 18));
  assertEq(r5.status, 200, '5 gültige Hochstufung Status');
  assertEq(r5.json?.fsk_stufe, 18, '5 FSK auf 18 hochgestuft');
  assertEq(r5.json?.detached, true, '5 automatische Loslösung bei FSK 18');

  const after = await whoami(victim.id, victim);
  assertEq(after.json?.fsk_stufe, 18, '5 FSK 18 persistiert');
  assertEq(after.json?.guardian_1, null, '5 Verwalter-Verknüpfung automatisch gelöst');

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
