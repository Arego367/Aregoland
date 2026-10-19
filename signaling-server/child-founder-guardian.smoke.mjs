// Sicherheits-Regression Aufgabe 1586t — wer länger Verwalter ist, räumt den,
// der später kam; nie umgekehrt (Aras 1586s: „den fest machen, den das Kind
// erstellt hat. Er kann nur dann entfernt werden, wenn er selber zustimmt").
//
// Der Fund (1586n): Zwischen zwei BESTÄTIGTEN Eltern entschied allein der
// Bestätigt-Riegel, und der ging in beide Richtungen — wer zuerst tippt, gewinnt.
//
// Geprüft:
//   1. Zwei Bestätigte: der Zweite räumt den Gründer → 403 target_linked_earlier,
//      beide Richtungen gefahren; der Gründer räumt den Zweiten → 200.
//   2. `co_guardians_senior` nennt dem Zweiten den Gründer, dem Gründer niemanden.
//   3. Der Schutz wandert nicht mit dem Platz: Gründer löst sich selbst, der
//      Zweite rückt nach — er ist geschützt vor dem, der NACH ihm kommt, weil er
//      länger da ist, und nur davor.
//   4. Wer sich löst und neu verknüpft, steht hinten — Neu-Verknüpfen macht
//      keinen Gründer.
//   5. Beide Riegel nebeneinander (unbestätigter Gründer, bestätigter Zweiter):
//      niemand räumt den anderen, beide lösen sich selbst (**R12**).
//   6. Das Kind ab 12 entfernt jeden, auch den Gründer (**R12**).
//   7. Der Riss von 1586 bleibt zu: Fremder mit dem Kind-Handy →
//      existing_guardian_consent_required.
//
// Lauf: node signaling-server/child-founder-guardian.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeChildIdentity, makeIdentity, online, whoamiOwnerRequest,
  signChildLink, signChildUnlink, signRemoveCoGuardian, signRemoveGuardian,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-founder-guardian-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const gruender = await makeIdentity();    // bestätigt, hat das Kind-Konto angelegt
const zweiter = await makeIdentity();     // bestätigt, kam später dazu
const dritter = await makeIdentity();     // bestätigt, kommt nach dem Nachrücken
const unbestaetigt = await makeIdentity(); // unbestätigter Gründer (beide Riegel)
const fremder = await makeIdentity();     // hat nur das Kind-Handy in der Hand
const kind = await makeChildIdentity();
const kindN = await makeChildIdentity();  // Nachrücken
const kindW = await makeChildIdentity();  // Wiederkehr nach Selbst-Lösen
const kindU = await makeChildIdentity();  // unbestätigter Gründer
const kind12 = await makeChildIdentity(); // ab 12 entscheidet es selbst

const childOutput = [];
let child = null;
let childExit = null;
child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: String(TEST_PORT), NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({
      [gruender.id]: 18, [zweiter.id]: 18, [dritter.id]: 18, [kind12.id]: 12,
    }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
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
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`FAIL ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(actual)}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function whoami(identity) {
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}`, await whoamiOwnerRequest(identity));
  return { status: r.status, json: await r.json().catch(() => null) };
}
/** Die `co_guardians`-Liste, die `guardian` für `childId` sieht — als Text, damit
 *  `assertEq` sie vergleichen kann. `null` = das Kind steht gar nicht in seiner Liste. */
async function senior(guardian, childId) {
  const list = (await whoami(guardian)).json?.linked_children ?? [];
  const row = list.find((c) => c.child_id === childId);
  return row ? JSON.stringify(row.co_guardians_senior ?? null) : null;
}
async function remove(by, childId, target) {
  return post('/child-remove-co-guardian', await signRemoveCoGuardian(by, childId, target.id));
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');
  for (const i of [gruender, zweiter, dritter, unbestaetigt, fremder, kind, kindN, kindW, kindU, kind12]) {
    sockets.push(await online(TEST_PORT, i));
  }

  // ── 1) Zwei Bestätigte ────────────────────────────────────────────────────
  assertEq((await post('/child-link', await signChildLink(kind, gruender))).status, 200, '1a Gründer');
  assertEq((await post('/child-link', await signChildLink(kind, zweiter, { consentFrom: gruender }))).status, 200,
    '1b Zweiter mit Zustimmung');
  for (const round of ['erster', 'zweiter']) {
    const r = await remove(zweiter, kind.id, gruender);
    assertEq(r.status, 403, `1c Zweiter räumt Gründer (${round} Versuch) Status`);
    assertEq(r.json?.error, 'target_linked_earlier', `1d Zweiter räumt Gründer (${round} Versuch) Fehler`);
    assertEq((await whoami(kind)).json?.guardian_1, gruender.id, `1e Gründer sitzt weiter (${round} Versuch)`);
  }

  // ── 2) Was die App zu sehen bekommt ───────────────────────────────────────
  assertEq(await senior(zweiter, kind.id), JSON.stringify([gruender.id]), '2a Zweiter sieht den Gründer als länger da');
  assertEq(await senior(gruender, kind.id), JSON.stringify([]), '2b Gründer sieht niemanden über sich');

  assertEq((await remove(gruender, kind.id, zweiter)).status, 200, '1f Gründer räumt den Zweiten');
  assertEq((await whoami(kind)).json?.guardian_2, null, '1g Platz 2 frei');

  // ── 3) Nachrücken ─────────────────────────────────────────────────────────
  assertEq((await post('/child-link', await signChildLink(kindN, gruender))).status, 200, '3a Gründer');
  assertEq((await post('/child-link', await signChildLink(kindN, zweiter, { consentFrom: gruender }))).status, 200, '3b Zweiter');
  assertEq((await post('/child-unlink', await signChildUnlink(gruender, kindN.id))).status, 200, '3c Gründer löst sich selbst');
  assertEq((await whoami(kindN)).json?.guardian_1, zweiter.id, '3d Zweiter rückt nach');
  assertEq((await post('/child-link', await signChildLink(kindN, dritter, { consentFrom: zweiter }))).status, 200, '3e Dritter kommt dazu');
  const r3 = await remove(dritter, kindN.id, zweiter);
  assertEq(r3.json?.error, 'target_linked_earlier', '3f Dritter räumt den länger Sitzenden nicht');
  assertEq((await remove(zweiter, kindN.id, dritter)).status, 200, '3g der länger Sitzende räumt den Dritten');

  // ── 4) Neu verknüpfen macht keinen Gründer ────────────────────────────────
  assertEq((await post('/child-link', await signChildLink(kindW, gruender))).status, 200, '4a Gründer');
  assertEq((await post('/child-link', await signChildLink(kindW, zweiter, { consentFrom: gruender }))).status, 200, '4b Zweiter');
  assertEq((await post('/child-unlink', await signChildUnlink(gruender, kindW.id))).status, 200, '4c Gründer löst sich');
  assertEq((await post('/child-link', await signChildLink(kindW, gruender, { consentFrom: zweiter }))).status, 200,
    '4d Gründer kommt mit Zustimmung wieder');
  assertEq((await remove(gruender, kindW.id, zweiter)).json?.error, 'target_linked_earlier',
    '4e der Wiedergekommene räumt den länger Sitzenden nicht');
  assertEq((await remove(zweiter, kindW.id, gruender)).status, 200, '4f der länger Sitzende räumt ihn');

  // ── 5) Beide Riegel nebeneinander ─────────────────────────────────────────
  assertEq((await post('/child-link', await signChildLink(kindU, unbestaetigt))).status, 200, '5a unbestätigter Gründer');
  assertEq((await post('/child-link', await signChildLink(kindU, zweiter, { consentFrom: unbestaetigt }))).status, 200,
    '5b bestätigter Zweiter');
  assertEq((await remove(zweiter, kindU.id, unbestaetigt)).json?.error, 'target_linked_earlier', '5c Zweiter räumt nicht');
  assertEq((await remove(unbestaetigt, kindU.id, zweiter)).json?.error, 'guardian_not_confirmed', '5d Gründer räumt nicht');
  assertEq((await post('/child-unlink', await signChildUnlink(zweiter, kindU.id))).status, 200, '5e Zweiter löst sich selbst');
  assertEq((await post('/child-unlink', await signChildUnlink(unbestaetigt, kindU.id))).status, 200, '5f Gründer löst sich selbst');
  assertEq((await whoami(kindU)).json?.guardian_1, null, '5g kindU ist frei');

  // ── 6) Ab 12 entfernt das Kind jeden, auch den Gründer ────────────────────
  assertEq((await post('/child-link', await signChildLink(kind12, gruender))).status, 200, '6a Gründer');
  assertEq((await post('/child-link', await signChildLink(kind12, zweiter, { consentFrom: gruender }))).status, 200, '6b Zweiter');
  assertEq((await post('/child-settings/remove-guardian', await signRemoveGuardian(kind12, gruender.id))).status, 200,
    '6c das Kind entfernt den Gründer');
  assertEq((await whoami(kind12)).json?.guardian_1, zweiter.id, '6d übrig ist der Zweite');

  // ── 7) Der Riss von 1586 bleibt zu ────────────────────────────────────────
  const r7 = await post('/child-link', await signChildLink(kind, fremder));
  assertEq(r7.status, 403, '7a Fremder mit dem Kind-Handy Status');
  assertEq(r7.json?.error, 'existing_guardian_consent_required', '7b Fremder mit dem Kind-Handy Fehler');

  console.log('\nOK — wer länger Verwalter ist, geht nur selbst (1586t).');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message ?? e));
  if (childOutput.length) console.error('--- Server-Ausgabe ---\n' + childOutput.map(([k, v]) => `[${k}] ${v}`).join(''));
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  try { child.kill(); } catch {}
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
