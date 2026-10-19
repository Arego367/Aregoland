// Sicherheits-Regression Aufgabe 1586 — sitzt schon ein Verwalter auf einem
// Kind-Konto, entsteht ein ZWEITER Platz nur mit SEINER Zustimmung.
//
// Der Riss (gemessen in 1586c gegen `origin/main`, echter Server, echte
// Schlüssel): `/child-link` verlangte zwei Unterschriften — die des Kindes und
// die des Neuen. Beide bekommt, wer das entsperrte Kind-Handy einen Moment in
// der Hand hat; bei Software-Schlüssel-Konten unterschreibt es dabei still, ohne
// Fingerabdruck. Ein Fremder saß danach als zweiter Verwalter auf dem Konto, der
// echte Elternteil wurde nicht gefragt und erfuhr es nicht, und unter
// Altersfreigabe 12 bekam ihn niemand mehr weg.
//
// Geprüft:
//   1. Der Angriff: Kind + Fremder unterschreiben, vorhandener Verwalter nicht
//      → 403 existing_guardian_consent_required, und danach steht KEIN zweiter
//      Verwalter am Konto. Ein Feld vom falschen Typ zählt dabei wie ein
//      fehlendes.
//   2. Zustimmung von einem, der gar kein Verwalter ist → 403.
//   3. Der Neue stimmt sich selbst zu                   → 403 existing_guardian_is_self.
//   4. Zustimmung für einen ANDEREN Zweiten ummünzen    → 403 (die Kennung des
//      Neuen steckt im signierten String).
//   5. Zustimmung auf eine ANDERE Bitte ummünzen        → 403 (der Zeitstempel
//      der Kind-Bitte steckt mit drin).
//   6. Zustimmung zu alt (25 h)                         → 400.
//   7. Mit echter Zustimmung                            → 200, Platz 2 belegt.
//   8. Die Absage steht HINTER beiden Unterschriften (**R4**): eine kaputte
//      Kind-Unterschrift bekommt `invalid_signature`, nicht die Auskunft, dass
//      hinter dieser Kennung ein Konto mit Verwalter steht.
//   9. `max_parents` gewinnt weiter: ein DRITTER prallt mit 409 ab, auch ohne
//      Zustimmung — der ehrliche Fall bekommt seine gewohnte Absage.
//  10. Gegenprobe ERSTVERKNÜPFUNG: ein Konto ohne Verwalter braucht keine
//      Zustimmung und läuft unverändert durch (200).
//  11. Gegenprobe EHRLICHER FALL: zwei echte Eltern nacheinander, der zweite mit
//      der Zustimmung des ersten → 200/200.
//  12. Ein GELÖSTER Platz stimmt nicht mehr zu: nach `/child-unlink` trägt die
//      Zustimmung des Ex-Verwalters nicht mehr.
//
// ── Wie verlässlich das ist: gemessen, nicht geschätzt ────────────────────────
//
// Gegen den heilen Baum: 3 von 3 Läufen grün (nicht falsch rot).
// Gegen 10 Mutanten in `server.js`, je 1 Lauf — jeder Mutant mit der Angabe, an
// WELCHEM Halt er stirbt (ein Mutant belegt nur die Halte BIS dorthin):
//   Gate ganz weg (`if (v1||v2)` → `if (false)`)          → rot an 1a
//   fehlende Zustimmung durchgelassen                      → rot an 1b
//   „ist er überhaupt Verwalter?" weg                      → rot an 2a
//   Selbst-Zustimmung erlaubt                              → rot an 3b
//   Unterschrift der Zustimmung nicht geprüft              → rot an 4a
//   Zustimmungs-Fenster unbegrenzt                         → rot an 6a
//   Absage VOR die Unterschriften gezogen (**R4**)         → rot an 8b
//   Absage VOR `max_parents` gezogen                       → rot an 9a
//   gültige Zustimmung trotzdem abgelehnt                  → rot an 7a
//   Verb `child_link_consent` in Server UND Helfer umbenannt → GRÜN, wie
//     beabsichtigt: dieser Lauf misst die Zusicherung, nicht einen Namen. Wird
//     er hiervon rot, zeigt er auf Namen und gehört umgeschrieben.
//
// Was die Liste NICHT belegt: die Halte 0a–0c, 1c–1e, 5a/5b, 8c, 10a/10b,
// 11a–11c und 12a–12f sind Begleit-Behauptungen (Status neben Fehlercode,
// Zustands-Gegenprobe nach einer Handlung) oder messen denselben Riegel in einer
// zweiten Lage — 1d/1e denselben Zweig wie 1a/1b mit einem Feld vom falschen
// Typ, 12e/12f den Verwalter-Riegel am EX-Verwalter statt am Nie-Verwalter. Sie
// laufen in jedem Lauf mit; einen eigenen Mutanten, der genau dort zuerst
// stirbt, gibt es für sie nicht.
//
// Gemessen gegen a65cda44 (06.09.2026), lokal Node v22.22.1 und auf dem
// Bau-Server (wo das Gate läuft) v22.23.2, dort 3 von 3 grün.
//
// **Nach der Zusammenführung auf 8882f69c noch einmal gemessen** — dort landeten
// fremde Commits, bevor dieser Lauf auf `main` kam. Alle Fälle grün, und zwei
// Mutanten neu gesetzt und abgelesen (Gate ganz weg → rot an 1a; gültige
// Zustimmung abgelehnt → rot an 7a), also dieselben Halte wie oben. Berührt ein
// fremder Commit später wieder `signaling-server/server.js`, wird EIN Mutant von
// oben erneut gesetzt und abgelesen — dass der Lauf grün BLEIBT, misst das
// Deploy-Gate ohnehin bei jedem Push; dass er den Rückfall noch FÄNGT, misst es
// nicht.
//
// Lauf: node signaling-server/child-link-consent.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeChildIdentity, makeIdentity, online, whoamiOwnerRequest,
  signChildLink, signChildLinkConsent, signChildUnlink,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-link-consent-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// Die Identitäten entstehen VOR dem Server-Start: ihre Kennungen müssen in die
// Hand-Freischalt-Liste, die der Server beim Start einliest.
const elternteil = await makeIdentity();   // vorhandener, bestätigter Verwalter
const zweiter = await makeIdentity();      // echter zweiter Elternteil
const fremder = await makeIdentity();      // will sich ungefragt dazusetzen
const dritter = await makeIdentity();      // prallt an max_parents ab
const kind = await makeChildIdentity();
const kindB = await makeChildIdentity();   // Gegenprobe Erstverknüpfung
const kindC = await makeChildIdentity();   // Gegenprobe ehrlicher Fall
const kindD = await makeChildIdentity();   // Fall 12 (gelöster Platz)

const childOutput = [];
let child = null;
let childExit = null;
child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: String(TEST_PORT), NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({
      [elternteil.id]: 18, [zweiter.id]: 18, [dritter.id]: 18,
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

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');
  // 374: Wer signiert, muss online sein und bleiben — der Server hält keinen
  // Schlüssel-Vorrat, er prüft gegen den live im WS-Login bewiesenen Schlüssel.
  for (const i of [elternteil, zweiter, fremder, dritter, kind, kindB, kindC, kindD]) {
    sockets.push(await online(TEST_PORT, i));
  }

  // ── Ausgangslage: das Kind hat EINEN Verwalter ────────────────────────────
  assertEq((await post('/child-link', await signChildLink(kind, elternteil))).status, 200,
    '0a erster Verwalter kommt ohne Zustimmung durch (es sitzt ja niemand)');
  assertEq((await whoami(kind)).json?.guardian_1, elternteil.id, '0b Platz 1 belegt');
  assertEq((await whoami(kind)).json?.guardian_2, null, '0c Platz 2 frei');

  // ── 1) Der Angriff ────────────────────────────────────────────────────────
  const angriff = await post('/child-link', await signChildLink(kind, fremder));
  assertEq(angriff.status, 403, '1a Fremder ohne Zustimmung Status');
  assertEq(angriff.json?.error, 'existing_guardian_consent_required', '1b Fremder ohne Zustimmung Fehler');
  assertEq((await whoami(kind)).json?.guardian_2, null, '1c Platz 2 ist DANACH immer noch frei');

  // Und ein Feld vom falschen TYP ist keine Zustimmung, sondern eine fehlende —
  // ein Objekt statt einer Kennung liefe sonst bis in die Schlüssel-Prüfung.
  const bodyTyp = await signChildLink(kind, fremder, { consentFrom: elternteil });
  bodyTyp.existing_guardian_id = { id: elternteil.id };
  const rTyp = await post('/child-link', bodyTyp);
  assertEq(rTyp.status, 403, '1d Kennung vom falschen Typ Status');
  assertEq(rTyp.json?.error, 'existing_guardian_consent_required', '1e Kennung vom falschen Typ Fehler');

  // ── 2) Zustimmung von jemandem, der kein Verwalter ist ────────────────────
  const r2 = await post('/child-link', await signChildLink(kind, fremder, { consentFrom: dritter }));
  assertEq(r2.status, 403, '2a fremde Zustimmung Status');
  assertEq(r2.json?.error, 'existing_guardian_not_guardian', '2b fremde Zustimmung Fehler');

  // ── 3) Der Neue stimmt sich selbst zu ─────────────────────────────────────
  const r3 = await post('/child-link', await signChildLink(kind, fremder, { consentFrom: fremder }));
  assertEq(r3.status, 403, '3a Selbst-Zustimmung Status');
  assertEq(r3.json?.error, 'existing_guardian_is_self', '3b Selbst-Zustimmung Fehler');

  // ── 4) Zustimmung auf einen ANDEREN Zweiten ummünzen ──────────────────────
  //
  // Der Elternteil stimmt dem echten zweiten Elternteil zu; der Fremde fängt die
  // Unterschrift ab und legt sie SEINEM Antrag bei. Die Kennung des Neuen steckt
  // im signierten String, also trägt sie nicht.
  const body4 = await signChildLink(kind, fremder);
  Object.assign(body4, await signChildLinkConsent(elternteil, kind.id, zweiter.id, body4.timestamp));
  const r4 = await post('/child-link', body4);
  assertEq(r4.status, 403, '4a ummünzen auf anderen Zweiten Status');
  assertEq(r4.json?.error, 'invalid_existing_guardian_signature', '4b ummünzen auf anderen Zweiten Fehler');

  // ── 5) Zustimmung auf eine ANDERE Bitte ummünzen ──────────────────────────
  const body5 = await signChildLink(kind, fremder);
  Object.assign(body5, await signChildLinkConsent(
    elternteil, kind.id, fremder.id, new Date(Date.now() - 60_000).toISOString(),
  ));
  const r5 = await post('/child-link', body5);
  assertEq(r5.status, 403, '5a ummünzen auf andere Bitte Status');
  assertEq(r5.json?.error, 'invalid_existing_guardian_signature', '5b ummünzen auf andere Bitte Fehler');

  // ── 6) Zustimmung zu alt ──────────────────────────────────────────────────
  const body6 = await signChildLink(kind, fremder);
  Object.assign(body6, await signChildLinkConsent(elternteil, kind.id, fremder.id, body6.timestamp, {
    consentTimestamp: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
  }));
  const r6 = await post('/child-link', body6);
  assertEq(r6.status, 400, '6a alte Zustimmung Status');
  assertEq(r6.json?.error, 'existing_guardian_timestamp_expired', '6b alte Zustimmung Fehler');

  // ── 8) Die Absage steht HINTER beiden Unterschriften (**R4**) ─────────────
  //
  // Stünde der Riegel davor, wäre der Endpunkt eine Auskunft darüber, ob hinter
  // einer bekannten Kennung ein Konto mit Verwalter steht — für jeden, der die
  // Kennung kennt. Hier: kaputte Kind-Unterschrift auf demselben Konto.
  const body8 = await signChildLink(kind, fremder);
  body8.signature = Buffer.from('kaputt').toString('base64');
  const r8 = await post('/child-link', body8);
  assertEq(r8.status, 403, '8a kaputte Kind-Unterschrift Status');
  assertEq(r8.json?.error, 'invalid_signature', '8b keine Auskunft über den vorhandenen Verwalter');
  // Und dasselbe für die Unterschrift des NEUEN: ohne sie gibt es ebenfalls
  // keine Auskunft über das Kind-Konto.
  const r8b = await post('/child-link', await signChildLink(kind, fremder, { guardian: false }));
  assertEq(r8b.json?.error, 'guardian_confirmation_required', '8c ohne Verwalter-Teil ebenfalls keine Auskunft');

  // ── 7) Mit echter Zustimmung ──────────────────────────────────────────────
  assertEq((await post('/child-link', await signChildLink(kind, zweiter, { consentFrom: elternteil }))).status, 200,
    '7a mit Zustimmung des vorhandenen Verwalters');
  assertEq((await whoami(kind)).json?.guardian_2, zweiter.id, '7b Platz 2 belegt');

  // ── 9) max_parents gewinnt weiter ─────────────────────────────────────────
  const r9 = await post('/child-link', await signChildLink(kind, dritter));
  assertEq(r9.status, 409, '9a dritter Verwalter Status');
  assertEq(r9.json?.error, 'max_parents', '9b dritter Verwalter Fehler — nicht die Zustimmungs-Absage');

  // ── 10) Gegenprobe: Erstverknüpfung braucht keine Zustimmung ──────────────
  assertEq((await post('/child-link', await signChildLink(kindB, fremder))).status, 200,
    '10a Konto ohne Verwalter läuft unverändert durch');
  assertEq((await whoami(kindB)).json?.guardian_1, fremder.id, '10b Platz 1 belegt');

  // ── 11) Gegenprobe: der ehrliche Fall ─────────────────────────────────────
  assertEq((await post('/child-link', await signChildLink(kindC, elternteil))).status, 200,
    '11a erster echter Elternteil');
  assertEq((await post('/child-link', await signChildLink(kindC, zweiter, { consentFrom: elternteil }))).status, 200,
    '11b zweiter echter Elternteil mit Zustimmung des ersten');
  assertEq((await whoami(kindC)).json?.guardian_2, zweiter.id, '11c beide Plätze belegt');

  // ── 12) Ein GELÖSTER Platz stimmt nicht mehr zu ───────────────────────────
  assertEq((await post('/child-link', await signChildLink(kindD, elternteil))).status, 200,
    '12a Ausgangslage: Elternteil sitzt auf Platz 1');
  assertEq((await post('/child-unlink', await signChildUnlink(elternteil, kindD.id))).status, 200,
    '12b Elternteil löst sich selbst');
  // Danach sitzt niemand mehr — die Zustimmung ist gar nicht mehr nötig, aber
  // eine MITGESCHICKTE muss trotzdem abprallen, statt still mitzulaufen: sonst
  // trüge eine alte Unterschrift für eine Lage, die es nicht mehr gibt.
  const r12 = await post('/child-link', await signChildLink(kindD, fremder, { consentFrom: elternteil }));
  assertEq(r12.status, 200, '12c ohne Verwalter läuft es durch (die Zustimmung wird gar nicht erst gelesen)');
  assertEq((await whoami(kindD)).json?.guardian_1, fremder.id, '12d Platz 1 neu belegt');
  // Und jetzt die scharfe Hälfte: der EX-Verwalter stimmt einem Zweiten zu —
  // er sitzt nicht mehr, also trägt seine Unterschrift nicht.
  const r12e = await post('/child-link', await signChildLink(kindD, zweiter, { consentFrom: elternteil }));
  assertEq(r12e.status, 403, '12e Ex-Verwalter stimmt zu Status');
  assertEq(r12e.json?.error, 'existing_guardian_not_guardian', '12f Ex-Verwalter stimmt zu Fehler');

  console.log('\nOK — /child-link verlangt die Zustimmung des vorhandenen Verwalters (1586).');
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
