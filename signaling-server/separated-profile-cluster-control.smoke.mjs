// Sicherheits-Regression Aufgabe 322b (Befund Audit 95, 2.7/B1) — ein
// abgespaltenes Profil (is_separated=1) darf den Geräte-Verbund NICHT mehr
// steuern. Es teilt zwar den EUDI-Hash, ist nach außen aber eine eigenständige
// Identität (Doku 2.7.3/2.7.4) und gehört nicht zur Steuer-Domain des Verbunds.
//
// Angriff (vorher live, Status 200): Das Caller-Gate `isLinkedUnderEudi` prüfte
// nur, ob eine Zeile (eudi_hash, device_id) existiert — ohne is_separated zu
// beachten. So passierte ein separierter Aufrufer das Gate und konnte Geräte
// ablösen, Primär-/Hauptgerät umstellen, den Wolke-Modus setzen und weitere
// Profile abspalten. Die Ziel-Checks lehnten separierte ZIELE bereits ab, nur die
// Caller-Seite war offen. Jetzt verlangt das Gate eine non-separated Zeile.
//
// Aufbau: Gründer A (primär) + verknüpftes Gerät B unter einem EUDI-Hash, dann
// ein abgespaltenes Profil S. Geprüft:
//   1–5. S als Aufrufer auf jedem Steuer-Endpoint → 403 caller_not_linked_under_eudi.
//   6.   Gegenprobe: nicht-separierter Aufrufer A steuert weiter → 200.
//
// Lauf: node signaling-server/separated-profile-cluster-control.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, signEudiRegister, signIdentityLink, signIdentitySeparate } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-separated-cluster-control-smoke.db';
const TEST_PORT = '33894';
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
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));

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

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const HASH = 'eudi-hash-322b-verbund';

  // Gründer A: registriert den EUDI-Hash → primäres, nicht-abgespaltenes Gerät.
  const A = await makeIdentity();
  const rReg = await post('/eudi/register', await signEudiRegister(A, HASH));
  assertEq(rReg.status, 200, 'setup: A registriert EUDI-Hash');

  // Verknüpftes Zweitgerät B (selbst signiert) — Steuer-Ziel.
  const B = await makeIdentity();
  const rLink = await post('/identity/link', await signIdentityLink(B, HASH, { device_name: 'Gerät B' }));
  assertEq(rLink.status, 200, 'setup: B verknüpft');

  // Abgespaltenes Profil S anlegen (Aufrufer A, non-separated + EUDI-bestätigt → erlaubt).
  // 593a: /identity/separate ist jetzt signatur-pflichtig (Eigentümer-Nachweis).
  const S = await makeIdentity();
  const rSep = await post('/identity/separate', await signIdentitySeparate(A, HASH, 'create', S.id, { device_name: 'Abgespalten S' }));
  assertEq(rSep.status, 200, 'setup: abgespaltenes Profil S angelegt');

  console.log('--- abgespaltenes Profil S als Aufrufer abgewiesen ---');

  // 1) Hauptgerät umstellen.
  const r1 = await post('/identity/main-device', {
    eudi_hash: HASH, device_id: S.id, target_device_id: B.id,
  });
  assertEq(r1.status, 403, '1 main-device durch S Status');
  assertEq(r1.json?.error, 'caller_not_linked_under_eudi', '1 main-device durch S Fehler');

  // 2) Primäre ID umstellen.
  const r2 = await post('/identity/set-primary', {
    eudi_hash: HASH, device_id: S.id, target_device_id: B.id,
  });
  assertEq(r2.status, 403, '2 set-primary durch S Status');
  assertEq(r2.json?.error, 'caller_not_linked_under_eudi', '2 set-primary durch S Fehler');

  // 3) Gerät ablösen.
  const r3 = await post('/identity/unlink', {
    eudi_hash: HASH, device_id: S.id, target_device_id: B.id,
  });
  assertEq(r3.status, 403, '3 unlink durch S Status');
  assertEq(r3.json?.error, 'caller_not_linked_under_eudi', '3 unlink durch S Fehler');

  // 4) Wolke-Modus eines anderen Geräts setzen.
  const r4 = await post('/identity/cloud-device-mode', {
    eudi_hash: HASH, device_id: S.id, target_device_id: B.id, mode: 'mirror',
  });
  assertEq(r4.status, 403, '4 cloud-device-mode durch S Status');
  assertEq(r4.json?.error, 'caller_not_linked_under_eudi', '4 cloud-device-mode durch S Fehler');

  // 5) Weiteres Gerät abspalten.
  const r5 = await post('/identity/separate', {
    eudi_hash: HASH, device_id: S.id, action: 'mark', target_device_id: B.id,
  });
  assertEq(r5.status, 403, '5 separate(mark) durch S Status');
  assertEq(r5.json?.error, 'caller_not_linked_under_eudi', '5 separate(mark) durch S Fehler');

  console.log('--- Gegenprobe: nicht-separierter Aufrufer A steuert weiter ---');

  // 6) A (primär, non-separated) darf das Hauptgerät weiter setzen → 200.
  const r6 = await post('/identity/main-device', {
    eudi_hash: HASH, device_id: A.id, target_device_id: B.id,
  });
  assertEq(r6.status, 200, '6 main-device durch A Status');
  assertEq(r6.json?.ok, true, '6 main-device durch A ok');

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
