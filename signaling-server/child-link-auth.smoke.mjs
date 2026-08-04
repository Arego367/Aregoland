// Sicherheits-Regression Aufgabe 281 — /child-link verlangt kryptografischen
// Nachweis, dass das KIND die Verwalter-Verknüpfung autorisiert hat.
//
// Angriff (vorher live ausnutzbar): Wer eine fremde Aregoland-ID kennt, trug
// sich blind als Verwalter ein UND setzte das Opfer auf FSK 0. Jetzt blockiert:
//   1. Ohne Signatur/Timestamp                       → 400.
//   2. Falscher Public-Key (passt nicht zur child_id) → 403 key_id_mismatch.
//   3. Signatur mit fremdem Schlüssel (Angreifer)     → 403 invalid_signature.
//   4. Abgelaufener Timestamp                          → 400 timestamp_expired.
//   5. Gültige, vom Kind signierte Verknüpfung         → 200 + Verwalter gesetzt.
//   6. Kein FSK-0-Nebeneffekt ohne gültige Verknüpfung (Opfer ohne Eintrag
//      bleibt ohne Eintrag, kein heimliches Anlegen).
//
// Lauf: node signaling-server/child-link-auth.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeChildIdentity, signChildLink, signWhoamiQuery } from './test-child-identity.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-child-link-auth-smoke.db';
const TEST_PORT = '30889';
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
// Aufgabe 280: sensible Felder gibt es nur gegen Eigentümer-Nachweis. `signer`
// (Identität mit priv/jwk) signiert die Anfrage; ohne `signer` unsigniert.
async function whoami(id, signer) {
  const q = signer ? await signWhoamiQuery(signer) : '';
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(id)}${q}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const ATTACKER = 'are-attacker-281';      // will sich als Verwalter eintragen
  const victim = await makeChildIdentity();  // Opfer-Kind, dessen ID öffentlich ist

  // 1) Roher Angriff von früher: nur die beiden IDs, kein Nachweis → 400.
  const r1 = await post('/child-link', { child_id: victim.id, parent_id: ATTACKER });
  assertEq(r1.status, 400, '1 unsignierter Angriff abgelehnt');

  // 2) Angreifer legt eigenen Schlüssel bei (passt nicht zur Opfer-ID) → 403.
  const attackerKp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const attackerJwk = await subtle.exportKey('jwk', attackerKp.publicKey);
  const ts2 = new Date().toISOString();
  const sig2Raw = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attackerKp.privateKey,
    new TextEncoder().encode(victim.id + 'child_link' + ATTACKER + ts2));
  const r2 = await post('/child-link', {
    child_id: victim.id, parent_id: ATTACKER,
    child_public_key_jwk: attackerJwk,
    signature: Buffer.from(sig2Raw).toString('base64'), timestamp: ts2,
  });
  assertEq(r2.status, 403, '2 fremder Public-Key Status');
  assertEq(r2.json?.error, 'key_id_mismatch', '2 fremder Public-Key Fehler');

  // 3) Angreifer legt den ECHTEN Opfer-Key bei, signiert aber mit eigenem
  //    Private-Key (hat den privaten Schlüssel des Opfers nicht) → 403.
  const ts3 = new Date().toISOString();
  const sig3Raw = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attackerKp.privateKey,
    new TextEncoder().encode(victim.id + 'child_link' + ATTACKER + ts3));
  const r3 = await post('/child-link', {
    child_id: victim.id, parent_id: ATTACKER,
    child_public_key_jwk: victim.jwk,
    signature: Buffer.from(sig3Raw).toString('base64'), timestamp: ts3,
  });
  assertEq(r3.status, 403, '3 fremde Signatur Status');
  assertEq(r3.json?.error, 'invalid_signature', '3 fremde Signatur Fehler');

  // 4) Gültige Signatur, aber Timestamp 10 Minuten alt → 400.
  const staleTs = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const staleSig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, victim.priv,
    new TextEncoder().encode(victim.id + 'child_link' + ATTACKER + staleTs));
  const r4 = await post('/child-link', {
    child_id: victim.id, parent_id: ATTACKER,
    child_public_key_jwk: victim.jwk,
    signature: Buffer.from(staleSig).toString('base64'), timestamp: staleTs,
  });
  assertEq(r4.status, 400, '4 abgelaufener Timestamp Status');
  assertEq(r4.json?.error, 'timestamp_expired', '4 abgelaufener Timestamp Fehler');

  // 6a) Bis hierhin darf KEIN Eintrag fürs Opfer entstanden sein (kein FSK-0-
  //     Nebeneffekt, kein heimliches Anlegen durch fehlgeschlagene Versuche).
  const beforeValid = await whoami(victim.id);
  assertEq(beforeValid.status, 404, '6a Opfer hat nach Angriffen KEINEN Eintrag');

  // 5) Echte, vom Kind selbst signierte Verknüpfung → 200, Verwalter gesetzt.
  const PARENT = 'are-real-parent-281';
  const r5 = await post('/child-link', await signChildLink(victim, PARENT));
  assertEq(r5.status, 200, '5 gültige Verknüpfung Status');
  assertEq(r5.json?.ok, true, '5 gültige Verknüpfung ok');

  const after = await whoami(victim.id, victim);
  assertEq(after.json?.guardian_1, PARENT, '5 Verwalter ist der ECHTE Elternteil, nicht der Angreifer');
  assertEq(after.json?.fsk_stufe, 0, '5 FSK 0 nur als Folge der autorisierten Verknüpfung');

  // Aufgabe 280: UNSIGNIERT darf /whoami die sensiblen Felder NICHT mehr
  // herausgeben — guardian_1/2, is_child, linked_children fehlen, FSK bleibt.
  const leak = await whoami(victim.id);
  assertEq(leak.status, 200, '280 unsigniert weiter 200 (kein Fehler)');
  assertEq(leak.json?.guardian_1, undefined, '280 unsigniert KEIN guardian_1');
  assertEq(leak.json?.is_child, undefined, '280 unsigniert KEIN is_child');
  assertEq(leak.json?.linked_children, undefined, '280 unsigniert KEIN linked_children');
  assertEq(leak.json?.fsk_stufe, 0, '280 unsensibles Feld FSK bleibt sichtbar');

  // Fremder Signaturversuch (Angreifer-Schlüssel, der NICHT zur Opfer-ID hasht)
  // bleibt unautorisiert — sensible Felder fehlen weiter.
  const forgedTs = Date.now().toString();
  const forgedSig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attackerKp.privateKey,
    new TextEncoder().encode(victim.id + 'whoami' + forgedTs));
  const forgedParams = new URLSearchParams({
    sig: Buffer.from(forgedSig).toString('base64'), ts: forgedTs, pubkey: JSON.stringify(attackerJwk),
  });
  const forged = await fetch(`${BASE}/whoami/${encodeURIComponent(victim.id)}?${forgedParams.toString()}`);
  const forgedJson = await forged.json().catch(() => null);
  assertEq(forgedJson?.guardian_1, undefined, '280 fremde Signatur bleibt unautorisiert');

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
