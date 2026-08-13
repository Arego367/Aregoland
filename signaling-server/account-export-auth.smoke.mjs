// DSGVO-Befund 535f — GET /account/export/:device_id gibt dem Inhaber die
// server-seitig zu SEINEM Gerät gespeicherten Konto-/Geräte-Daten heraus
// (Art. 15 + 20). Abgesichert wie der Kind-Export: nur die eigene, signierte
// Anfrage; fremde IDs und falsche Signaturen werden abgewiesen.
//
// Geprüft:
//   1. Ohne Signatur/Timestamp                              → 400.
//   2. requester != Ziel-Gerät (fremdes Konto exportieren)  → 403 access_denied.
//   3. Signatur mit fremdem Schlüssel                       → 403 invalid_signature.
//   4. Gültige, vom Inhaber selbst signierte Anfrage        → 200, device_id passt,
//      und die zuvor registrierte eudi_identity_link-Zeile ist im Export enthalten.
//   5. 1139: Der EUDI-Anker steht NICHT im Export — weder als Wert noch
//      irgendwo sonst in der Antwort. Statt des Wertes benennt der Export die
//      Kategorie (Art. 15 DSGVO ist damit gedeckt: was, wozu, wie lange).
//
// Punkt 5 stand hier bis 1139 andersherum („der Anker MUSS drinstehen") und
// hätte den Riegel als Fehler aussehen lassen. Der Anker verbindet alle Geräte
// und alle Profile einer Person; ein Export ist eine Datei, die durch fremde
// Hände geht. Aras dazu (1142): „Das mit EUDI hat da nichts verloren."
//
// Lauf: node signaling-server/account-export-auth.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeIdentity, signEudiRegister } from './test-child-identity.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-account-export-auth-smoke.db';
const TEST_PORT = '30894';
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
// Signiert + holt den Eigen-Export. `signer`/`requesterId`/`pubkey` getrennt
// übergebbar, um Angriffe (fremder Schlüssel, fremde ID) nachzustellen.
async function exportAccount(deviceId, { signer, requesterId, pubkey, omit = false } = {}) {
  const ts = new Date().toISOString();
  const params = new URLSearchParams();
  if (!omit) {
    const sigRaw = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer.priv,
      new TextEncoder().encode(deviceId + 'account_export' + ts));
    params.set('requester_id', requesterId ?? signer.id);
    params.set('signature', Buffer.from(sigRaw).toString('base64'));
    params.set('timestamp', ts);
    params.set('pubkey', JSON.stringify(pubkey ?? signer.jwk));
  }
  const r = await fetch(`${BASE}/account/export/${encodeURIComponent(deviceId)}?${params}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const owner = await makeIdentity();
  const attacker = await makeIdentity();
  // 1139: echte Anker-Form (64 Hex, wie generateEudiHashCandidate sie liefert) —
  // sonst prüft Punkt 5 den Riegel nicht an dem Format, das im Betrieb vorkommt.
  const EUDI_HASH = 'e0d1' + '535f1139'.repeat(7) + 'abcd';

  // Vorbereitung: einen Geräte-Anker (eudi_identity_link) für den Inhaber anlegen,
  // damit der Export nachweisbar server-seitige Daten enthält.
  const reg = await post('/eudi/register', await signEudiRegister(owner, EUDI_HASH));
  if (reg.status !== 200) throw new Error('Vorbereitung /eudi/register fehlgeschlagen: ' + JSON.stringify(reg));
  console.log('  ok: Vorbereitung eudi_identity_link angelegt');

  // 1) Ohne Signatur/Timestamp → 400.
  const r1 = await exportAccount(owner.id, { omit: true });
  assertEq(r1.status, 400, '1 ohne Signatur abgelehnt');

  // 2) Fremdes Konto exportieren: Angreifer signiert für die OWNER-ID mit eigenem
  //    Schlüssel und eigener requester_id != device → 403 access_denied.
  const r2 = await exportAccount(owner.id, { signer: attacker });
  assertEq(r2.status, 403, '2 fremdes Konto Status');
  assertEq(r2.json?.error, 'access_denied', '2 fremdes Konto Fehler');

  // 3) requester == device == OWNER, aber mit fremdem Schlüssel signiert
  //    (Angreifer kennt OWNER-ID, hat aber nicht OWNERs Private-Key) → 403.
  const r3 = await exportAccount(owner.id, { signer: attacker, requesterId: owner.id, pubkey: owner.jwk });
  assertEq(r3.status, 403, '3 fremde Signatur Status');
  assertEq(r3.json?.error, 'invalid_signature', '3 fremde Signatur Fehler');

  // 4) Echte, vom Inhaber selbst signierte Anfrage → 200, vollständiger Export.
  const r4 = await exportAccount(owner.id, { signer: owner });
  assertEq(r4.status, 200, '4 gültiger Eigen-Export Status');
  assertEq(r4.json?.export?.device_id, owner.id, '4 device_id im Export');
  assertEq(Array.isArray(r4.json?.export?.eudi_identity_link), true, '4 eudi_identity_link ist Liste');
  const eudiRow = (r4.json?.export?.eudi_identity_link ?? []).find((r) => r.device_id === owner.id);
  assertEq(!!eudiRow, true, '4 registrierte Anker-Zeile enthalten');
  assertEq(eudiRow?.device_id, owner.id, '4 Geräte-ID im Anker korrekt');

  // 5) 1139: Der Anker-WERT ist nirgends in der Antwort — auch nicht in einer
  //    Ecke, an die beim Bauen niemand gedacht hat. Darum über den ganzen Text
  //    geprüft und nicht Feld für Feld.
  const rohText = JSON.stringify(r4.json);
  assertEq(rohText.includes(EUDI_HASH), false, '5 Anker-Wert nirgends im Export');
  assertEq(typeof eudiRow?.eudi_hash === 'string' && eudiRow.eudi_hash.startsWith('EUDI-Anker vorhanden'), true,
    '5 Kategorie statt Wert (Art. 15: was, wozu, wie lange)');
  assertEq(
    typeof r4.json?.export?.user_auth?.eudi_hash !== 'string'
      || r4.json.export.user_auth.eudi_hash.startsWith('EUDI-Anker vorhanden'),
    true, '5 auch user_auth trägt den Wert nicht');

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
