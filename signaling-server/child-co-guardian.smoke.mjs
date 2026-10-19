// Sicherheits-Regression Aufgabe 1586 (zweite Hälfte) — ein Verwalter SIEHT, wer
// sonst noch auf dem Konto seines Kindes sitzt, und kann diesen Platz räumen.
//
// Der Riss (gemessen in 1586c gegen `origin/main`): `GET /whoami` nannte in
// `linked_children` nur Kennung, Stufe und Schalter — keinen Mit-Verwalter; der
// einzige Weg zu ihm war die heruntergeladene Datei aus „Datenexport".
// `/child-unlink` ist platz-genau auf einen SELBST: der echte Elternteil
// entfernte damit sich, der Fremde rückte auf Platz 1 nach und das Kind blieb
// allein bei ihm zurück. Unter Altersfreigabe 12 gab es überhaupt keinen Weg.
//
// Geprüft:
//   1. `linked_children[].co_guardians` nennt den ANDEREN — und nie mich selbst.
//   2. **Die Asymmetrie**: der unbestätigte Zweite kann den bestätigten Ersten
//      NICHT hinauswerfen → 403 guardian_not_confirmed. Ein symmetrischer Weg
//      wäre eine Verschlimmbesserung.
//   3. Wer gar kein Verwalter ist          → 403 not_guardian.
//   4. Unterschrift auf den ANDEREN Platz ummünzen → 403 (das Ziel steckt im
//      signierten String).
//   5. Ziel ist gar kein Verwalter          → 404 target_not_guardian.
//   6. Sich selbst räumen                   → 400 target_is_self (dafür gibt es
//      `/child-unlink`, und der bleibt ungeriegelt, **R12**).
//   7. Der bestätigte Erste räumt den unbestätigten Zweiten → 200, Platz frei.
//   8. Replay: der alte Antrag des Geräumten bringt ihn NICHT zurück.
//   9. **R12 bleibt offen**: sich selbst lösen geht weiter, auch unbestätigt und
//      ohne neuen Riegel davor.
//  10. Ab Altersfreigabe 12 entscheidet das Kind: der Verwalter prallt mit
//      `child_self_verified` ab, das Kind selbst räumt den Platz (200).
//
// ── Wie verlässlich das ist: gemessen, nicht geschätzt ────────────────────────
//
// Gegen den heilen Baum: 3 von 3 Läufen grün (nicht falsch rot).
// Gegen 11 Mutanten in `server.js`, je 1 Lauf, mit dem Halt, an dem sie sterben:
//   Bestätigt-Riegel weg (die Asymmetrie fällt)            → rot an 2a
//   „bin ich Verwalter?" weg                               → rot an 3b
//   Ziel nicht mitunterschrieben (Server + Helfer)         → rot an 4a
//   „ist das Ziel Verwalter?" weg                          → rot an 5a
//   Selbst-Räumen erlaubt                                  → rot an 6a
//   Räumen schreibt den Platz nicht frei                   → rot an 7b
//   Replay-Riegel (`markChildLinkRequestsSpent`) weg       → rot an 8a
//   Bestätigt-Riegel VOR den Ausweg `/child-unlink` gesetzt (**R12**) → rot an 9b
//   Bestätigt-Riegel VOR den Kind-Ausweg
//     `/child-settings/remove-guardian` gesetzt (**R12**)  → rot an 10e
//   12er-Riegel weg                                        → rot an 10c
//   eigene Geräte nicht aus `co_guardians` herausgerechnet → rot an 1a
//   Verb `child_remove_co_guardian` in Server UND Helfer umbenannt → GRÜN, wie
//     beabsichtigt (siehe `child-link-consent.smoke.mjs`).
//
// Nicht eigens belegt: 1b/1c, 5b, 6c, 7c–7e, 8b/8c, 9a/9c, 10a/10b/10d/10f —
// Begleit-Behauptungen ihrer Fälle.
//
// Gemessen gegen a65cda44 (06.09.2026), lokal Node v22.22.1 und auf dem
// Bau-Server (wo das Gate läuft) v22.23.2, dort 3 von 3 grün. Nach der
// Zusammenführung auf 8882f69c erneut gefahren: alle Fälle grün, und der
// Bestätigt-Riegel-Mutant noch einmal gesetzt — rot an 2a, derselbe Halt.
//
// Lauf: node signaling-server/child-co-guardian.smoke.mjs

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
const TEST_DB = smokeDbPath('child-co-guardian-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const elternteil = await makeIdentity();   // bestätigt (FSK 18)
const fremder = await makeIdentity();      // sitzt unbestätigt auf Platz 2
const dritter = await makeIdentity();      // gar kein Verwalter
const zweiter = await makeIdentity();      // bestätigter Zweiter beim 12er-Kind
const kind = await makeChildIdentity();
const kindB = await makeChildIdentity();   // für den R12-Ausweg
const kind12 = await makeChildIdentity();  // ab 12 entscheidet es selbst

const childOutput = [];
let child = null;
let childExit = null;
child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: String(TEST_PORT), NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({
      [elternteil.id]: 18, [zweiter.id]: 18, [kind12.id]: 12,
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
async function coGuardians(guardian, childId) {
  const list = (await whoami(guardian)).json?.linked_children ?? [];
  const row = list.find((c) => c.child_id === childId);
  return row ? JSON.stringify(row.co_guardians ?? null) : null;
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');
  for (const i of [elternteil, fremder, dritter, zweiter, kind, kindB, kind12]) {
    sockets.push(await online(TEST_PORT, i));
  }

  // ── Ausgangslage: Elternteil auf Platz 1, Fremder (unbestätigt) auf Platz 2 ─
  assertEq((await post('/child-link', await signChildLink(kind, elternteil))).status, 200,
    '0a Elternteil auf Platz 1');
  // Der Fremde kommt nur MIT Zustimmung hinein (1586, erste Hälfte). Genau die
  // Lage, die diese zweite Hälfte auflösen muss: er sitzt, und jetzt soll er weg.
  assertEq((await post('/child-link', await signChildLink(kind, fremder, { consentFrom: elternteil }))).status, 200,
    '0b Fremder auf Platz 2');

  // ── 1) Sehen ──────────────────────────────────────────────────────────────
  assertEq(await coGuardians(elternteil, kind.id), JSON.stringify([fremder.id]),
    '1a der Elternteil sieht den anderen Platz');
  assertEq(await coGuardians(fremder, kind.id), JSON.stringify([elternteil.id]),
    '1b und umgekehrt');
  // Sich selbst sieht niemand als Fremden neben sich — sonst räumte er womöglich
  // seinen eigenen Platz.
  assertEq(JSON.parse(await coGuardians(elternteil, kind.id)).includes(elternteil.id), false,
    '1c niemand steht in seiner eigenen Liste');

  // ── 2) Die Asymmetrie ─────────────────────────────────────────────────────
  const r2 = await post('/child-remove-co-guardian', await signRemoveCoGuardian(fremder, kind.id, elternteil.id));
  assertEq(r2.status, 403, '2a unbestätigter Zweiter räumt den Ersten Status');
  assertEq(r2.json?.error, 'guardian_not_confirmed', '2b unbestätigter Zweiter räumt den Ersten Fehler');
  assertEq((await whoami(kind)).json?.guardian_1, elternteil.id, '2c der Erste sitzt DANACH immer noch');

  // ── 3) Wer gar kein Verwalter ist ─────────────────────────────────────────
  const r3 = await post('/child-remove-co-guardian', await signRemoveCoGuardian(dritter, kind.id, elternteil.id));
  assertEq(r3.status, 403, '3a Nicht-Verwalter Status');
  assertEq(r3.json?.error, 'not_guardian', '3b Nicht-Verwalter Fehler');

  // ── 4) Unterschrift auf den anderen Platz ummünzen ────────────────────────
  const r4 = await post('/child-remove-co-guardian',
    await signRemoveCoGuardian(elternteil, kind.id, fremder.id, { signedTarget: dritter.id }));
  assertEq(r4.status, 403, '4a ummünzen Status');
  assertEq(r4.json?.error, 'invalid_signature', '4b ummünzen Fehler');

  // ── 5) Ziel ist gar kein Verwalter ────────────────────────────────────────
  const r5 = await post('/child-remove-co-guardian', await signRemoveCoGuardian(elternteil, kind.id, dritter.id));
  assertEq(r5.status, 404, '5a Ziel kein Verwalter Status');
  assertEq(r5.json?.error, 'target_not_guardian', '5b Ziel kein Verwalter Fehler');

  // ── 6) Sich selbst räumen ─────────────────────────────────────────────────
  const r6 = await post('/child-remove-co-guardian', await signRemoveCoGuardian(elternteil, kind.id, elternteil.id));
  assertEq(r6.status, 400, '6a sich selbst Status');
  assertEq(r6.json?.error, 'target_is_self', '6b sich selbst Fehler');
  assertEq((await whoami(kind)).json?.guardian_1, elternteil.id, '6c und er sitzt weiter');

  // ── 8-Vorbereitung: ein Antrag des Fremden, gestellt VOR dem Räumen ────────
  const alterAntrag = await signChildLink(kind, fremder, { consentFrom: elternteil });

  // ── 7) Der bestätigte Erste räumt den unbestätigten Zweiten ───────────────
  assertEq((await post('/child-remove-co-guardian', await signRemoveCoGuardian(elternteil, kind.id, fremder.id))).status, 200,
    '7a Platz geräumt');
  assertEq((await whoami(kind)).json?.guardian_2, null, '7b Platz 2 ist frei');
  assertEq((await whoami(kind)).json?.guardian_1, elternteil.id, '7c der Räumende sitzt weiter');
  assertEq(await coGuardians(elternteil, kind.id), JSON.stringify([]), '7d und sieht niemanden mehr neben sich');
  assertEq(await coGuardians(fremder, kind.id), null, '7e der Geräumte hat das Kind nicht mehr in seiner Liste');

  // ── 8) Replay: der alte Antrag bringt ihn nicht zurück ────────────────────
  const r8 = await post('/child-link', alterAntrag);
  assertEq(r8.status, 403, '8a alter Antrag nach dem Räumen Status');
  assertEq(r8.json?.error, 'link_request_spent', '8b alter Antrag nach dem Räumen Fehler');
  assertEq((await whoami(kind)).json?.guardian_2, null, '8c Platz 2 bleibt frei');

  // ── 9) R12: der Ausweg bleibt ungeriegelt ─────────────────────────────────
  //
  // Der Fremde ist unbestätigt. Einen FREMDEN Platz räumt er nicht (Fall 2) —
  // seinen EIGENEN löst er jederzeit. Der Bestätigt-Riegel gehört an die neue
  // Handlung, nicht an den vorhandenen Ausgang.
  assertEq((await post('/child-link', await signChildLink(kindB, fremder))).status, 200,
    '9a Fremder ist einziger Verwalter von kindB');
  assertEq((await post('/child-unlink', await signChildUnlink(fremder, kindB.id))).status, 200,
    '9b unbestätigt lösen geht weiter');
  assertEq((await whoami(kindB)).json?.guardian_1, null, '9c kindB ist frei');

  // ── 10) Ab 12 entscheidet das Kind ────────────────────────────────────────
  assertEq((await post('/child-link', await signChildLink(kind12, elternteil))).status, 200,
    '10a Elternteil auf Platz 1');
  assertEq((await post('/child-link', await signChildLink(kind12, zweiter, { consentFrom: elternteil }))).status, 200,
    '10b Zweiter auf Platz 2');
  const r10 = await post('/child-remove-co-guardian', await signRemoveCoGuardian(elternteil, kind12.id, zweiter.id));
  assertEq(r10.status, 403, '10c Verwalter räumt bei einem 12er-Kind Status');
  assertEq(r10.json?.error, 'child_self_verified', '10d Verwalter räumt bei einem 12er-Kind Fehler');
  // Und der Weg, der stattdessen offen steht — das Kind selbst (**R12**).
  assertEq((await post('/child-settings/remove-guardian', await signRemoveGuardian(kind12, zweiter.id))).status, 200,
    '10e das Kind räumt den Platz selbst');
  assertEq((await whoami(kind12)).json?.guardian_2, null, '10f Platz 2 frei');

  console.log('\nOK — Mit-Verwalter sind sichtbar und räumbar, asymmetrisch (1586).');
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
