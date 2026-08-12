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
//   3. Liste 2 (reserviert) greift — auch bei Namen, die die alte
//      `RESERVED_URL_SLUGS`-Liste NICHT kennt (`notruf`, `hilfe`, `polizei`).
//   4. Welche der beiden Listen griff, verrät die Antwort nicht — ein Grund
//      (`blocked`), wie beim Wunsch einer AL-ID (2.1.15).
//   5. KEINE Fehltreffer mitten im Wort: `nachbarschaft-nord` bleibt frei,
//      obwohl darin `ARSCH` steht — ein Muster greift nur an einer Wort-Grenze.
//      Ebenso `nord-ickenhausen` (ohne den Bindestrich stünde dort `D1CK`).
//      Das ist der Punkt, an dem dieser Test hängt: die Muster sind für kurze
//      Maschinen-Nummern gemacht, ein Slug ist geschriebene Sprache.
//   6. Die alten Gründe stehen weiter (`invalid_format`, `reserved`).
//
// Lauf: node signaling-server/space-url-slug-policy.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-space-url-slug-smoke.db';
const TEST_PORT = '30763';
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

/** Fragt die Vorab-Auskunft — genau der Aufruf, den die App beim Tippen macht. */
async function frage(slug) {
  const res = await fetch(`${BASE}/space-url-slug-available?slug=${encodeURIComponent(slug)}`);
  return res.json();
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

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

  // ── 3) Liste 2 greift — auch, wo die alte Slug-Liste nichts kennt. ───────
  // `notruf`, `hilfe` und `polizei` stehen NICHT in RESERVED_URL_SLUGS; sie
  // kommen allein aus der AL-ID-Liste 2. Ein Kind muss sich darauf verlassen
  // können, dass hinter diesen Namen keine beliebige Person steckt (R3).
  for (const slug of ['notruf', 'hilfe-sofort', 'polizei-nord', 'mein-arego']) {
    assertEq((await frage(slug)).reason, 'blocked', `3 „${slug}" ist gesperrt`);
  }

  // ── 5) Keine Fehltreffer mitten im Wort. ──────────────────────────────────
  // In „nachbarschaft" steht `ARSCH`, in `nord-ickenhausen` ohne den Bindestrich
  // `D1CK`. Eine Nachbarschaft ist genau das, wofür diese App gebaut ist — ihr
  // die Adresse zu nehmen wäre kein „kleiner Ärger", sondern ein Fehler. Deshalb
  // greift ein Muster nur, wenn ein Segment mit ihm anfängt oder aufhört.
  for (const slug of ['nachbarschaft-nord', 'nord-ickenhausen', 'gemeinschaft', 'barschaft-und-co']) {
    assertEq((await frage(slug)).available, true, `5 „${slug}" bleibt frei`);
  }
  // Gegenprobe, damit die Lockerung nicht zu weit geht: an der Wort-Grenze greift
  // die Liste sehr wohl — vorn wie hinten.
  assertEq((await frage('arschloch-nord')).reason, 'blocked', '5 am Wort-Anfang greift sie');
  assertEq((await frage('heinz-arsch')).reason, 'blocked', '5 am Wort-Ende auch');

  // ── 6) Die alten Gründe stehen weiter. ────────────────────────────────────
  assertEq((await frage('a')).reason, 'invalid_format', '6 zu kurz');
  assertEq((await frage('Mein Raum')).reason, 'invalid_format', '6 unmögliche Zeichen');
  assertEq((await frage('support')).reason, 'reserved', '6 unser eigener Routing-Name');

  console.log('\nALL PASS');
} catch (err) {
  failed = true;
  console.error('\n' + (err?.stack || err?.message || err));
} finally {
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}
process.exit(failed ? 1 : 0);
