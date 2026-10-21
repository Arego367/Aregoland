// Korrektheits-Regression Aufgabe 1099f — Die Wunsch-Adresse eines Hauses läuft
// durch dieselben zwei Sperrlisten wie eine AL-ID (Card 2.1.14 / 6 Haus).
//
// Worum es geht: `aregoland.eu/<slug>` ist die SICHTBARSTE Haus-Adresse
// überhaupt, sichtbarer als die AL-H-ID. Geprüft wurden dort bis 1099f nur das
// Format und eine kleine Liste eigener Routing-Namen (`app`, `support`, …) — von
// den beiden AL-ID-Sperrlisten war keine Rede. Damit wäre schief, was 1094b/1099d
// gerade gerade gerückt haben: einer Zähler-Nummer ein Schimpfwort auszutreiben,
// während `aregoland.eu/<schimpfwort>` durchgeht.
//
// Geprüft (an `GET /space-url-slug-available`, dem Weg, den die App beim Tippen
// geht):
//   1. Eine harmlose Adresse ist frei.
//   2. Liste 1 (Schimpfwort) greift — auch als Teil eines längeren Slugs und
//      über Trennzeichen hinweg, wenn das Wort selbst zusammensteht.
//   3. Liste 2, Topf 1 (1099h): Wörter, durch die sich die Adresse als WIR oder
//      als NOTFALL-STELLE liest (`arego`, `notruf`, `notfall`, `polizei`),
//      sperren überall im Slug — auch mitten im Wort.
//   4. Liste 2, Topf 2: alle übrigen (`team`, `support`, `admin`, `system`,
//      `offiziell`, `hilfe`, `help`) sperren NUR, wenn der Slug aus nichts
//      anderem besteht. `sv-musterstadt-team` und `nachbarschaftshilfe` sind
//      genau die Häuser, für die es Aregoland gibt.
//      Welche der beiden Listen griff, verrät die Antwort nicht — ein Grund
//      (`blocked`), wie beim Wunsch einer AL-ID (2.1.15).
//   5. KEINE Fehltreffer mitten im Wort: `nachbarschaft-nord` bleibt frei,
//      obwohl darin `ARSCH` steht — ein Muster greift nur an einer Wort-Grenze.
//      Ebenso `nord-ickenhausen` (ohne den Bindestrich stünde dort `D1CK`).
//      Das ist der Punkt, an dem dieser Test hängt: die Muster sind für kurze
//      Maschinen-Nummern gemacht, ein Slug ist geschriebene Sprache.
//   6. Die alten Gründe stehen weiter (`invalid_format`, `reserved`).
//   0. 2961e: Die Auskunft gibt es nur noch für ein angemeldetes Gerät
//      (`x-session-token` aus dem signierten WS-Login). Ohne Token → 401
//      session_required; alle anderen Punkte fragen mit Token.
//
// Lauf: node signaling-server/space-url-slug-policy.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { makeIdentity, online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-url-slug-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', () => {});
child.stderr.on('data', () => {});

async function waitForReady() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return;
    } catch { /* noch nicht oben */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

// 2961e: Sitzung des fragenden Geräts (wird nach dem Start geholt).
let sessionToken = null;
let socket = null;

/** Fragt die Vorab-Auskunft — genau der Aufruf, den die App beim Tippen macht. */
async function frage(slug) {
  const res = await fetch(`${BASE}/space-url-slug-available?slug=${encodeURIComponent(slug)}`,
    { headers: { 'x-session-token': sessionToken } });
  return res.json();
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // ── 0) 2961e: ohne Sitzung keine Auskunft. ────────────────────────────────
  const anon = await fetch(`${BASE}/space-url-slug-available?slug=sv-musterstadt`);
  assertEq(anon.status, 401, '0 ohne Token Status');
  assertEq((await anon.json()).error, 'session_required', '0 ohne Token Fehler');
  socket = await online(TEST_PORT, await makeIdentity(), { onAuthOk: (m) => { sessionToken = m.session_token; } });
  assertEq(typeof sessionToken === 'string' && sessionToken.length > 0, true, '0 session_token aus auth_ok');

  // ── 1) Harmloses bleibt frei. ─────────────────────────────────────────────
  assertEq((await frage('sv-musterstadt')).available, true, '1 harmlose Adresse ist frei');
  assertEq((await frage('nachbarschaft-nord')).available, true, '1 noch eine');

  // ── 2) Liste 1 greift. ────────────────────────────────────────────────────
  for (const slug of ['fuck', 'arsch', 'unser-arsch-haus', 'hurenhaus']) {
    assertEq((await frage(slug)).available, false, `2 „${slug}" ist gesperrt`);
    assertEq((await frage(slug)).reason, 'blocked', `2 „${slug}" mit dem einen Grund`);
  }
  // Auch in verdrehter Schreibweise — verglichen wird in der vereinheitlichten
  // Form (O wie 0, I/L wie 1), sonst rutschte jede Zahlen-Schreibweise durch.
  assertEq((await frage('sche1ss-verein')).reason, 'blocked', '2 auch mit Ziffer statt Buchstabe');

  // ── 3) Liste 2, Topf 1: „sieht aus wie wir oder wie eine Behörde". ───────
  // Sperrt ÜBERALL im Slug (1099h). `notruf`, `notfall` und `polizei` stehen
  // NICHT in RESERVED_URL_SLUGS; sie kommen allein aus der AL-ID-Liste 2.
  for (const slug of ['notruf', 'notfall-nord', 'polizei-musterstadt', 'polizeisportverein',
    'landespolizeidirektion', 'aregoland-nord', 'meinaregoland', 'mein-arego']) {
    assertEq((await frage(slug)).reason, 'blocked', `3 „${slug}" ist gesperrt`);
  }

  // ── 4) Liste 2, Topf 2: nur, wenn der Slug aus nichts anderem besteht. ───
  // Der Grund (1099h): Jede Adresse wird ohnehin von Hand freigegeben, mit dem
  // Impressum vor Augen. Die Liste hält an der Selbstbedienung nur das
  // Offensichtliche aus der Warteschlange — und darf darum lieber einen zu wenig
  // fangen als einen ehrlichen Namen abweisen, denn abgewiesen heißt hier: nicht
  // einmal beantragbar.
  for (const slug of ['team', 'support-team', 'system', 'offiziell']) {
    assertEq((await frage(slug)).reason, 'blocked', `4 „${slug}" steht für uns → gesperrt`);
  }
  // Ein paar davon fängt schon die ältere, slug-eigene `RESERVED_URL_SLUGS` ab
  // (exakter Vergleich, eigener Grund `reserved`). Die stehen hier mit, damit ein
  // Umbau an Liste 2 sie nicht versehentlich frei macht — gesperrt bleibt
  // gesperrt, nur die Begründung ist eine andere. `hilfe` kam mit der
  // Support-Seite (3480f) dazu.
  for (const slug of ['admin', 'help', 'hilfe', 'support', 'aregoland']) {
    assertEq((await frage(slug)).reason, 'reserved', `4 „${slug}" fängt weiterhin die Slug-Liste`);
  }
  // Und genau diese Häuser dürfen NICHT scheitern — der Fall, an dem die Grenze
  // hängt: ein deutscher Vereinsname trägt „hilfe" und „team" ganz gewöhnlich.
  for (const slug of ['sv-musterstadt-team', 'nachbarschaftshilfe', 'lebenshilfe-nord',
    'hilfe-sofort', 'systemhaus-nord', 'teamsport']) {
    assertEq((await frage(slug)).available, true, `4 „${slug}" gehört dem Verein → frei`);
  }

  // ── 5) Keine Fehltreffer mitten im Wort. ──────────────────────────────────
  // In „nachbarschaft" steht `ARSCH`, in `nord-ickenhausen` ohne den Bindestrich
  // `D1CK`. Eine Nachbarschaft ist genau das, wofür diese App gebaut ist — ihr
  // die Adresse zu nehmen wäre kein „kleiner Ärger", sondern ein Fehler. Deshalb
  // greift ein Muster nur, wenn ein Segment mit ihm anfängt oder aufhört.
  // `gemeinschaft` stand hier bis 1100i mit — seither ist es ein freigehaltenes
  // VORRAT-Wort und darum als ganze Adresse gesperrt (aus einem anderen Grund,
  // siehe unten). Für die Frage dieses Punktes taugt es weiter, sobald noch
  // etwas dranhängt: `ARSCH` steckt auch in `gemeinschaft-nord` mittendrin.
  for (const slug of ['nachbarschaft-nord', 'nord-ickenhausen', 'gemeinschaft-nord', 'barschaft-und-co']) {
    assertEq((await frage(slug)).available, true, `5 „${slug}" bleibt frei`);
  }
  // Gegenprobe, damit die Lockerung nicht zu weit geht: an der Wort-Grenze greift
  // die Liste sehr wohl — vorn wie hinten.
  assertEq((await frage('arschloch-nord')).reason, 'blocked', '5 am Wort-Anfang greift sie');
  assertEq((await frage('heinz-arsch')).reason, 'blocked', '5 am Wort-Ende auch');

  // ── 5b) Der VORRAT sperrt nur die Adresse, die GENAU das Wort ist (1100l). ─
  // Seit 1100h/1100i stehen ein paar tausend freigehaltene Wörter in Liste 2.
  // Sie liegen im engsten Topf: `aregoland.eu/gemeinschaft` halten wir frei,
  // alles Zusammengesetzte gehört dem Haus, das es beantragt. Ohne diesen Topf
  // wären `sport-verein-muenchen` und `musik-schule-berlin` gesperrt gewesen —
  // genau die Häuser, für die es Aregoland gibt.
  // Der Grund heißt nach außen `blocked`, nicht `reserved` — welche der beiden
  // Listen griff, sagt die Antwort bewusst nicht (dasselbe wie beim Wunsch einer
  // AL-ID). `reserved` kommt nur aus der älteren `RESERVED_URL_SLUGS`-Prüfung
  // davor, siehe Punkt 6.
  assertEq((await frage('gemeinschaft')).reason, 'blocked', '5b das freigehaltene Wort allein ist gesperrt');
  assertEq((await frage('musik')).reason, 'blocked', '5b und jedes andere auch');
  for (const slug of ['musik-schule-berlin', 'sport-verein-muenchen', 'kunst-kultur-wien',
    'familie-garten', 'musikschule', 'berliner-sportverein']) {
    assertEq((await frage(slug)).available, true, `5b „${slug}" bleibt frei`);
  }

  // ── 6) Die alten Gründe stehen weiter. ────────────────────────────────────
  assertEq((await frage('a')).reason, 'invalid_format', '6 zu kurz');
  assertEq((await frage('Mein Raum')).reason, 'invalid_format', '6 unmögliche Zeichen');
  assertEq((await frage('support')).reason, 'reserved', '6 unser eigener Routing-Name');

  console.log('\nALL PASS');
} catch (err) {
  failed = true;
  console.error('\n' + (err?.stack || err?.message || err));
} finally {
  try { socket?.close(); } catch {}
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}
process.exit(failed ? 1 : 0);
