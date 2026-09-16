// Sicherheits-Regression Aufgabe 593a — Geräte-Vertrauensmodell.
//
// Ein neu hinzugefügtes (nicht primäres) Gerät startet EUDI-unbestätigt
// (eudi_verified=0). Kritische Server-Endpunkte MÜSSEN den Bestätigungs-Status
// des aufrufenden Geräts prüfen und unbestätigte Geräte abweisen — sonst umgeht
// ein kompromittiertes Gerät die UI-Sperre. Bestätigt wird per
// /identity/confirm-device (Testphase: eigenen EUDI-Hash einkoppeln + Signatur).
//
// Aufbau: Gründer A registriert den EUDI-Hash (primär → bestätigt). Gerät B wird
// verknüpft (sekundär → unbestätigt).
// Geprüft:
//   1. B (unbestätigt) → /identity/unlink auf A korrekt signiert → 403 device_not_verified.
//   2. B (unbestätigt) → /account/delete korrekt signiert → 403 device_not_verified.
//   3. B (unbestätigt) → /identity/separate create korrekt signiert → 403 device_not_verified.
//   4. /identity/separate OHNE Signatur → 401 auth_required (2.7-Befund 585af-2).
//   5. /identity/confirm-device mit falschem Hash → 403 caller_not_linked_under_eudi.
//   6. B bestätigt sich (richtiger Hash + Signatur) → 200, eudi_verified=true.
//   7. B (jetzt bestätigt) → /identity/separate create → 200.
//   8. A (Gründer, bestätigt) → /identity/unlink auf B → 200.
//   9. (717 Welle C) Ein Speicher-Gerät (Nest, role:'storage') kann sich NICHT
//      als Person bestätigen → 403 storage_cannot_confirm — ein kompromittiertes
//      Nest dürfte sich sonst selbst freischalten und Personen-Geräte aussperren.
//  10. (1951a) Das Zweitgerät eines Kind-Kontos unter FSK 12 mit Verwalter kann
//      sich NICHT selbst bestätigen → 403 child_device_needs_guardian — sein
//      Anker ist ein selbst gewürfelter Mock, kein Nachweis.
//  11. Gegenprobe: ein Konto unter 12 OHNE Verwalter bestätigt sich wie bisher → 200.
//  12. Gegenprobe: dasselbe Kind-Muster ab FSK 12 (mit Verwalter) → 200.
//
// Lauf: node signaling-server/device-trust-gate.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeIdentity, online, signEudiRegister, signIdentityLink, signIdentityList,
  signIdentityUnlink, signIdentitySeparate, signDeviceConfirm, signAccountDelete,
  signChildLink,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('device-trust-gate-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1057c: „Abgespaltenes Profil anlegen" liegt bei FSK 18 (B spaltet in Schritt 7 ab) — die ID muss
// VOR dem Start in der Hand-Freischalt-Liste stehen, die der Server einliest.
const B = await makeIdentity();
// 1951a: das Kind-Zweitgerät der Gegenprobe 12 steht auf FSK 12 (beim WS-Login gesetzt).
const M2 = await makeIdentity();
// 1951b: Der Verwalter muss BESTÄTIGT sein (FSK 18), sonst gibt es niemanden, der
// für das Kind entscheidet, und es bestätigt sich selbst wie jedes Konto (P17).
const G = await makeIdentity();

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [B.id]: 18, [M2.id]: 12, [G.id]: 18 }),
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
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const HASH = 'eudi-hash-593a-trust-gate';
  const WRONG_HASH = 'eudi-hash-593a-wrong';

  // Gründer A → primär → eudi_verified=1.
  const A = await makeIdentity();
  assertEq((await post('/eudi/register', await signEudiRegister(A, HASH))).status, 200, 'setup: A registriert');
  // Damit A unter dem Hash als verknüpftes (primäres) Gerät steht: A verknüpft sich.
  assertEq((await post('/identity/link', await signIdentityLink(A, HASH, { device_name: 'Gerät A' }))).status, 200, 'setup: A verknüpft (primär)');

  // Gerät B → sekundär → eudi_verified=0 (unbestätigt).
  assertEq((await post('/identity/link', await signIdentityLink(B, HASH, { device_name: 'Gerät B' }))).status, 200, 'setup: B verknüpft (sekundär)');

  // /account/delete verlangt den LIVE im WS bewiesenen Schlüssel (verifyEcdsaSignature,
  // kein supplied-key-Pfad) — wie in Produktion (App hält den WS offen). A + B online.
  const wsA = await online(TEST_PORT, A);
  const wsB = await online(TEST_PORT, B);

  // Server-Wahrheit: A bestätigt, B unbestätigt.
  // 1171: /identity/list gibt seine Liste nur an einen ausgewiesenen Aufrufer.
  const list0 = await post('/identity/list', await signIdentityList(A, HASH));
  const verifiedMap = Object.fromEntries((list0.json?.linked_identities || []).map(d => [d.device_id, d.eudi_verified]));
  assertEq(verifiedMap[A.id], true, 'setup: A eudi_verified=true');
  assertEq(verifiedMap[B.id], false, 'setup: B eudi_verified=false');

  console.log('--- 1) unbestätigtes B kann andere Geräte NICHT entfernen ---');
  const r1 = await post('/identity/unlink', await signIdentityUnlink(B, HASH, A.id));
  assertEq(r1.status, 403, '1 unlink durch B Status');
  assertEq(r1.json?.error, 'device_not_verified', '1 unlink durch B Fehler');

  console.log('--- 2) unbestätigtes B kann das Konto NICHT löschen ---');
  const r2 = await post('/account/delete', await signAccountDelete(B));
  assertEq(r2.status, 403, '2 delete durch B Status');
  assertEq(r2.json?.error, 'device_not_verified', '2 delete durch B Fehler');

  console.log('--- 3) unbestätigtes B kann KEIN Profil abspalten ---');
  const newProfile = await makeIdentity();
  const r3 = await post('/identity/separate', await signIdentitySeparate(B, HASH, 'create', newProfile.id, { device_name: 'Splitter' }));
  assertEq(r3.status, 403, '3 separate durch B Status');
  assertEq(r3.json?.error, 'device_not_verified', '3 separate durch B Fehler');

  console.log('--- 4) separate OHNE Signatur abgewiesen (2.7-Befund) ---');
  const r4 = await post('/identity/separate', { eudi_hash: HASH, device_id: A.id, action: 'create', new_device_id: newProfile.id });
  assertEq(r4.status, 401, '4 separate ohne Signatur Status');
  assertEq(r4.json?.error, 'auth_required', '4 separate ohne Signatur Fehler');

  console.log('--- 5) confirm mit falschem Hash abgewiesen ---');
  const r5 = await post('/identity/confirm-device', await signDeviceConfirm(B, WRONG_HASH));
  assertEq(r5.status, 403, '5 confirm falscher Hash Status');
  assertEq(r5.json?.error, 'caller_not_linked_under_eudi', '5 confirm falscher Hash Fehler');

  console.log('--- 6) B bestätigt sich per EUDI ---');
  const r6 = await post('/identity/confirm-device', await signDeviceConfirm(B, HASH));
  assertEq(r6.status, 200, '6 confirm Status');
  assertEq(r6.json?.eudi_verified, true, '6 confirm eudi_verified');
  const list1 = await post('/identity/list', await signIdentityList(A, HASH));
  const vm1 = Object.fromEntries((list1.json?.linked_identities || []).map(d => [d.device_id, d.eudi_verified]));
  assertEq(vm1[B.id], true, '6 B jetzt eudi_verified=true');

  console.log('--- 7) bestätigtes B darf jetzt abspalten ---');
  const r7 = await post('/identity/separate', await signIdentitySeparate(B, HASH, 'create', newProfile.id, { device_name: 'Splitter' }));
  assertEq(r7.status, 200, '7 separate durch bestätigtes B Status');
  assertEq(r7.json?.ok, true, '7 separate ok');

  console.log('--- 8) bestätigtes A darf B entfernen ---');
  const r8 = await post('/identity/unlink', await signIdentityUnlink(A, HASH, B.id));
  assertEq(r8.status, 200, '8 unlink durch A Status');
  const idsAfter = (r8.json?.linked_identities || []).map(d => d.device_id);
  assertEq(idsAfter.includes(B.id), false, '8 B entfernt');

  console.log('--- 9) Speicher-Gerät (Nest) kann sich nicht als Person bestätigen ---');
  const NEST = await makeIdentity();
  const r9a = await post('/identity/link', await signIdentityLink(NEST, HASH, { role: 'storage', device_name: 'Nest' }));
  assertEq(r9a.status, 200, '9 Nest verknüpft (Status)');
  const r9b = await post('/identity/confirm-device', await signDeviceConfirm(NEST, HASH));
  assertEq(r9b.status, 403, '9 Nest-confirm abgewiesen (Status)');
  assertEq(r9b.json?.error, 'storage_cannot_confirm', '9 Fehlercode storage_cannot_confirm');
  const list9 = await post('/identity/list', await signIdentityList(A, HASH));
  const vm9 = Object.fromEntries((list9.json?.linked_identities || []).map(d => [d.device_id, d.eudi_verified]));
  assertEq(vm9[NEST.id], false, '9 Nest bleibt eudi_verified=false');

  // Ein Kind-Konto mit zwei Geräten: das Kind setzt seinen Anker
  // (Gründungsgerät), das Zweitgerät dockt darunter an, DANACH verknüpft der
  // Verwalter G das Kind. So steht ein gekoppeltes, nie freigegebenes Zweitgerät
  // da — seit 1951b der Bestand von vor der Regel; ein neues wartet schon beim
  // Koppeln auf G (child-device-hold.smoke.mjs).
  const wsG = await online(TEST_PORT, G);
  async function childAccount(first, second, hash, { guardian }) {
    assertEq((await post('/eudi/register', await signEudiRegister(first, hash))).status, 200, `setup ${hash}: Anker registriert`);
    assertEq((await post('/identity/link', await signIdentityLink(first, hash, { device_name: 'Erstgerät' }))).status, 200, `setup ${hash}: Erstgerät verknüpft`);
    assertEq((await post('/identity/link', await signIdentityLink(second, hash, { device_name: 'Zweitgerät' }))).status, 200, `setup ${hash}: Zweitgerät verknüpft`);
    if (guardian) {
      assertEq((await post('/child-link', await signChildLink(first, G))).status, 200, `setup ${hash}: Verwalter verknüpft`);
    }
  }
  async function verifiedOf(signer, hash, id) {
    const l = await post('/identity/list', await signIdentityList(signer, hash));
    return Object.fromEntries((l.json?.linked_identities || []).map(d => [d.device_id, d.eudi_verified]))[id];
  }

  console.log('--- 10) Kind-Zweitgerät unter 12 mit Verwalter bestätigt sich nicht selbst ---');
  const K = await makeIdentity();
  const K2 = await makeIdentity();
  const HK = 'eudi-hash-1951a-kind';
  await childAccount(K, K2, HK, { guardian: true });
  const r10 = await post('/identity/confirm-device', await signDeviceConfirm(K2, HK));
  assertEq(r10.status, 403, '10 Kind-confirm abgewiesen (Status)');
  assertEq(r10.json?.error, 'child_device_needs_guardian', '10 Fehlercode child_device_needs_guardian');
  assertEq(await verifiedOf(K, HK, K2.id), false, '10 Kind-Zweitgerät bleibt eudi_verified=false');

  console.log('--- 11) Gegenprobe: unter 12 ohne Verwalter unverändert ---');
  const L = await makeIdentity();
  const L2 = await makeIdentity();
  const HL = 'eudi-hash-1951a-ohne-verwalter';
  await childAccount(L, L2, HL, { guardian: false });
  const r11 = await post('/identity/confirm-device', await signDeviceConfirm(L2, HL));
  assertEq(r11.status, 200, '11 confirm ohne Verwalter (Status)');
  assertEq(await verifiedOf(L, HL, L2.id), true, '11 Zweitgerät eudi_verified=true');

  console.log('--- 12) Gegenprobe: Kind mit Verwalter ab FSK 12 unverändert ---');
  const M = await makeIdentity();
  const HM = 'eudi-hash-1951a-zwoelf';
  await childAccount(M, M2, HM, { guardian: true });
  const wsM2 = await online(TEST_PORT, M2, { fsk: 12 });
  const r12 = await post('/identity/confirm-device', await signDeviceConfirm(M2, HM));
  assertEq(r12.status, 200, '12 confirm ab FSK 12 (Status)');
  assertEq(await verifiedOf(M, HM, M2.id), true, '12 Zweitgerät eudi_verified=true');

  try { wsA.close(); wsB.close(); wsG.close(); wsM2.close(); } catch { /* egal */ }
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
