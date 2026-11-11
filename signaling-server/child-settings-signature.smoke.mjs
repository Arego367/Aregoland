// Smoke-Test Aufgabe 986 — POST /child-settings verlangt die Verwalter-Unterschrift.
//
// Der Befund: `POST /child-settings` (die Kind-Schalter — damals Anrufen an/aus,
// Obergrenze Anruf-Teilnehmer, „Spitzname selbst ändern"; Anrufen ist seit 4703f weg) war der EINZIGE
// Verwalter-Endpunkt am Kind-Konto ohne Unterschrift. Er prüfte nur, ob die im
// Body BEHAUPTETE `parent_id` in einem der beiden Verwalter-Plätze des Kindes
// steht — ein reiner ID-Vergleich. Geräte-IDs sind keine Geheimnisse (sie reisen
// bei jeder Kontakt-Anfrage mit), also konnte jeder, der eine Kind-ID und die ID
// eines ihrer Verwalter kannte, dem Kind ohne jeden Nachweis die Schalter umlegen.
//
// Dieser Test klagt ein, dass das Loch zu ist — und zwar so, dass er wieder rot
// wird, wenn jemand die Prüfung herausnimmt oder aufweicht:
//   1. Der Angriff von damals (kennt beide IDs, signiert nichts)  → 400, Schalter unverändert.
//   2. Fremde Unterschrift unter echten IDs                       → 403 invalid_signature.
//   3. Signiert „an", gesendet „aus" (Werte-Tausch)               → 403 invalid_signature.
//   4. Alte Unterschrift (Zeitstempel > 5 min)                    → 400 timestamp_expired.
//   5. Echter Verwalter, korrekt signiert                         → 200, Schalter gesetzt.
//   6. Wiedereinspielen genau dieses Aufrufs (Replay)             → wirkt nicht als Umschalter.
//   7. Fremder mit gültiger EIGENER Unterschrift                  → 403 not_guardian.
//
// Gegenprobe (dass der Test nicht bloß mitläuft): die Signaturprüfung in
// server.js auskommentieren → 1, 2, 3 und 7 werden rot.
//
// Lauf: node signaling-server/child-settings-signature.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeChildIdentity, makeIdentity, signChildLink, signChildSettings, whoamiOwnerRequest, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-settings-signature-smoke.db');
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
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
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
// Server-Wahrheit lesen (`user_auth.nickname_self_edit`; 4703f: der frühere
// Anruf-Schalter ist weg, geprüft wird am Spitznamen-Schalter). Seit 1276 gibt
// /whoami das Feld nur mit Eigentümer-Nachweis heraus — das Kind fragt nach sich selbst.
async function nicknameFree(child) {
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(child.id)}`, await whoamiOwnerRequest(child));
  const j = await r.json().catch(() => null);
  return j?.nickname_self_edit;
}

let failed = false;
let sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  const guardian = await makeIdentity();   // echter Verwalter des Kindes
  const attacker = await makeIdentity();   // kennt beide IDs, ist aber niemand
  const childIdent = await makeChildIdentity();
  const childId = childIdent.id;

  // Signaturen werden gegen den live im WS-Login bewiesenen Schlüssel geprüft
  // (374) — jeder, dessen Unterschrift zählen soll, muss online sein.
  sockets = [
    await online(TEST_PORT, guardian, { fsk: 18 }),
    await online(TEST_PORT, attacker, { fsk: 18 }),
    await online(TEST_PORT, childIdent, { fsk: 6 }),
  ];
  assertEq((await post('/child-link', await signChildLink(childIdent, guardian))).status, 200, 'child-link');
  assertEq(await nicknameFree(childIdent), false, 'Ausgangslage: Spitzname gesperrt');

  // 1) Der Angriff von damals: Angreifer kennt Kind-ID + Verwalter-ID und
  //    schaltet dem Kind das Anrufen ab — ohne jeden Nachweis.
  const naked = await post('/child-settings', { child_id: childId, parent_id: guardian.id, nickname_self_edit: true });
  assertEq(naked.status, 400, '1 unsigniert → 400');
  assertEq(await nicknameFree(childIdent), false, '1 Schalter unverändert (nichts gesetzt)');

  // 2) Fremde Unterschrift unter den echten IDs: der Angreifer signiert mit
  //    SEINEM Schlüssel, behauptet aber die Verwalter-ID.
  const foreignSig = await signChildSettings(attacker, childId, { nickname_self_edit: true });
  foreignSig.parent_id = guardian.id;
  const forged = await post('/child-settings', foreignSig);
  assertEq(forged.status, 403, '2 fremde Unterschrift → 403');
  assertEq(forged.json?.error, 'invalid_signature', '2 fremde Unterschrift → invalid_signature');
  assertEq(await nicknameFree(childIdent), false, '2 Schalter unverändert');

  // 3) Werte-Tausch: gültige Verwalter-Unterschrift, aber über ANDERE Werte als
  //    die gesendeten. Ohne mitsignierte Werte ließe sich ein abgefangener
  //    Aufruf im 5-Minuten-Fenster umdrehen.
  const swapped = await signChildSettings(
    guardian, childId, { nickname_self_edit: true }, { signedValues: { nickname_self_edit: false } },
  );
  const swappedResp = await post('/child-settings', swapped);
  assertEq(swappedResp.status, 403, '3 Werte-Tausch → 403');
  assertEq(swappedResp.json?.error, 'invalid_signature', '3 Werte-Tausch → invalid_signature');
  assertEq(await nicknameFree(childIdent), false, '3 Schalter unverändert');

  // 4) Alte Unterschrift: echt, aber außerhalb des Replay-Fensters.
  const stale = await signChildSettings(guardian, childId, { nickname_self_edit: true });
  stale.timestamp = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const staleResp = await post('/child-settings', stale);
  assertEq(staleResp.status, 400, '4 alter Zeitstempel → 400');
  assertEq(staleResp.json?.error, 'timestamp_expired', '4 alter Zeitstempel → timestamp_expired');

  // 5) Der echte Verwalter, korrekt signiert — der Schalter geht.
  const good = await signChildSettings(guardian, childId, { nickname_self_edit: true });
  assertEq((await post('/child-settings', good)).status, 200, '5 echter Verwalter → 200');
  assertEq(await nicknameFree(childIdent), true, '5 Spitzname jetzt frei');

  // 6) Replay desselben Aufrufs: er setzt denselben Wert noch einmal, kippt den
  //    Schalter also nicht um (die Werte hängen in der Unterschrift — ein Replay
  //    kann nur wiederholen, was ohnehin schon gilt).
  assertEq((await post('/child-settings', good)).status, 200, '6 Replay → 200 (setzt denselben Wert)');
  assertEq(await nicknameFree(childIdent), true, '6 Schalter bleibt (kein Umschalter)');

  // Aufräumen für 7: wieder sperren.
  assertEq((await post('/child-settings', await signChildSettings(guardian, childId, { nickname_self_edit: false }))).status,
    200, '6b wieder zu → 200');
  assertEq(await nicknameFree(childIdent), false, '6b Schalter wieder zu');

  // 7) Fremder mit gültiger EIGENER Unterschrift: die Signatur trägt, aber er ist
  //    kein Verwalter dieses Kindes.
  const stranger = await post('/child-settings', await signChildSettings(attacker, childId, { nickname_self_edit: true }));
  assertEq(stranger.status, 403, '7 Fremder (gültig signiert) → 403');
  assertEq(stranger.json?.error, 'not_guardian', '7 Fremder → not_guardian');
  assertEq(await nicknameFree(childIdent), false, '7 Schalter unverändert');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
