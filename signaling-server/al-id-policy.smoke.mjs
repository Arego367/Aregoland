// Korrektheits-Regression Aufgabe 1001a — Die zwei AL-ID-Sperrlisten und die
// vereinheitlichte Form, gegen die sie prüfen.
//
// Worum es geht: Eine AL-ID darf kein Schimpfwort sein (Liste 1, nie vergeben)
// und keiner unserer eigenen Namen (Liste 2, nur von uns vergebbar). Beide Listen
// wären wertlos, wenn Zeichen für Zeichen verglichen würde — `Areg0` rutschte an
// `AREGO` vorbei und `Fuck` an `FUCK`. Verglichen wird darum gegen die
// VEREINHEITLICHTE Form: alles groß, `O` wie `0`, `I` und `L` wie `1` (genau die
// Lese-Regel von Crockford-Base32, aus dem der Zähler die AL-IDs baut).
//
// Dieselbe Form entscheidet auch, ob eine AL-ID noch FREI ist: `AL-LOL` und
// `AL-101` sind dieselbe ID, nur eine kann existieren. Diese Frage läuft in SQL
// (isAlIdTaken), die Sperr-Prüfung in JS — laufen die beiden Faltungen
// auseinander, wird eine AL-ID zweimal vergeben. Deshalb prüft dieser Test beide
// gegeneinander.
//
// Geprüft:
//   1. Vereinheitlichte Form: Groß/klein, O↔0, I/L↔1; AL-LOL == AL-101.
//   2. JS-Faltung (canonAlId) == SQL-Faltung (alIdCanonSql), Zeichen für Zeichen —
//      und der Ausdrucks-Index greift wirklich (sonst voller Tabellen-Scan).
//   3. Liste 1 (verboten) trifft, auch in verdrehter Schreibweise.
//   4. Liste 2 (reserviert) trifft, auch in verdrehter Schreibweise.
//   5. Einträge sind MUSTER, keine exakten Wörter (XAREGO, AREGOO, MEINAREGO).
//   6. Harmlose IDs bleiben frei — auch solche, die einem Muster nur ähneln
//      (FLICK ist nicht FICK, PLISSEE ist nicht PISS).
//   7. Das Präfix zählt nicht mit; Häuser (AL-H-…) prüfen genauso.
//   8. Jeder Listen-Eintrag ist mindestens 4 Zeichen lang und besteht nur aus
//      Zeichen, die in einer AL-ID vorkommen können.
//   9. Verboten schlägt reserviert.
//
// Lauf: node signaling-server/al-id-policy.smoke.mjs

import Database from 'better-sqlite3';
import {
  canonAlId, alIdCanonSql, alIdCore, alIdWordBlock,
  AL_ID_BLOCKED_WORDS, AL_ID_RESERVED_WORDS,
} from './al-id-policy.js';

function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}

let failed = false;
try {
  // ── 1) Die vereinheitlichte Form. ─────────────────────────────────────────
  assertEq(canonAlId('AL-Areg0'), 'A1-AREG0', '1 klein wird groß');
  assertEq(canonAlId('AL-AREGO'), canonAlId('AL-AREG0'), '1 O zählt wie 0');
  assertEq(canonAlId('AL-LOL'), canonAlId('AL-101'), '1 AL-LOL und AL-101 sind dieselbe AL-ID');
  assertEq(canonAlId('AL-IL'), 'A1-11', '1 I und L zählen wie 1');
  // U bleibt U: Crockford lässt es im Alphabet weg, kennt aber keine Lese-Regel
  // dafür — und in einem Wunsch ist U ein ganz normaler Buchstabe.
  assertEq(canonAlId('AL-UV'), 'A1-UV', '1 U wird nicht gefaltet');
  assertEq(canonAlId(null), '', '1 nichts bleibt nichts');
  assertEq(alIdCore('AL-10000'), '10000', '1 Kern ohne Personen-Präfix');
  assertEq(alIdCore('AL-H-42'), '42', '1 Kern ohne Haus-Präfix');

  // ── 2) JS-Faltung == SQL-Faltung. Der gefährlichste Punkt: die Sperre prüft in
  //      JS, „ist belegt?" prüft in SQL. Weichen sie ab, kann sich jemand die
  //      Schreibweise einer schon vergebenen Nummer geben. ──────────────────
  const db = new Database(':memory:');
  db.exec('CREATE TABLE al_id_registry (device_id TEXT PRIMARY KEY, al_id TEXT NOT NULL)');
  db.exec(`CREATE INDEX idx_canon ON al_id_registry(${alIdCanonSql('al_id')})`);
  const proben = ['AL-10000', 'AL-LOL', 'AL-Areg0', 'AL-abc0I', 'AL-H-99', 'AL-ZZZZZ', 'AL-oOiIlL'];
  proben.forEach((v, i) => db.prepare('INSERT INTO al_id_registry VALUES (?,?)').run('d' + i, v));
  for (const v of proben) {
    const inSql = db.prepare(`SELECT ${alIdCanonSql('al_id')} AS c FROM al_id_registry WHERE al_id = ?`).get(v)?.c;
    assertEq(inSql, canonAlId(v), `2 SQL faltet ${v} wie JS`);
  }
  // Die Belegt-Frage muss quer über die Schreibweise treffen.
  const treffer = db.prepare(`SELECT device_id FROM al_id_registry WHERE ${alIdCanonSql('al_id')} = ? LIMIT 1`)
    .get(canonAlId('AL-101'));
  assertEq(treffer?.device_id, 'd1', '2 AL-101 findet die Zeile von AL-LOL (belegt)');
  // Ohne greifenden Index wäre das ein voller Tabellen-Scan bei jeder Vergabe —
  // und die Vergabe fragt in einer Schleife.
  const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT 1 FROM al_id_registry WHERE ${alIdCanonSql('al_id')} = ? LIMIT 1`)
    .all(['X']).map((r) => r.detail).join(' | ');
  assertEq(/USING (COVERING )?INDEX idx_canon/.test(plan), true, `2 Ausdrucks-Index greift (${plan})`);
  db.close();

  // ── 3) Liste 1 — verboten. ────────────────────────────────────────────────
  for (const v of ['AL-FUCK', 'AL-Fuck', 'AL-fuck', 'AL-ARSCH', 'AL-FOTZE', 'AL-F0TZE',
    'AL-SCHEISSE', 'AL-SCHE1SSE', 'AL-KURWA', 'AL-SKURWYSYN', 'AL-PUTA']) {
    assertEq(alIdWordBlock(v), 'blocked', `3 ${v} ist verboten`);
  }

  // ── 4) Liste 2 — reserviert. ──────────────────────────────────────────────
  for (const v of ['AL-AREGO', 'AL-AREG0', 'AL-Areg0', 'AL-AREGOLAND', 'AL-SUPPORT',
    'AL-TEAM', 'AL-HILFE', 'AL-H1LFE', 'AL-NOTRUF', 'AL-POLIZEI', 'AL-P0L1ZE1']) {
    assertEq(alIdWordBlock(v), 'reserved', `4 ${v} ist reserviert`);
  }

  // ── 5) Einträge sind Muster, keine exakten Wörter. ────────────────────────
  for (const v of ['AL-AREGOO', 'AL-XAREGO', 'AL-MEINAREGO', 'AL-XXAREG0XX']) {
    assertEq(alIdWordBlock(v), 'reserved', `5 ${v} enthält das Muster`);
  }
  assertEq(alIdWordBlock('AL-ARSCHLOCH'), 'blocked', '5 ARSCH sperrt auch ARSCHLOCH');

  // ── 6) Harmloses bleibt frei — besonders das, was einem Muster nur ähnelt. ─
  for (const v of ['AL-10000', 'AL-BANANE', 'AL-ARAS', 'AL-ZZZZZ', 'AL-101',
    'AL-FLICK',   // F-L-I-C-K wird zu F11CK, enthält kein F1CK (FICK)
    'AL-PLISSEE', // P-L-I-S-S wird zu P11SS, enthält kein P1SS (PISS)
  ]) {
    assertEq(alIdWordBlock(v), null, `6 ${v} ist frei`);
  }

  // ── 7) Präfix zählt nicht mit; Häuser prüfen genauso. ─────────────────────
  // Das Präfix "AL-" wird gefaltet zu "A1-" — geprüft wird nur der Kern, sonst
  // träfe ein Muster quer über die Präfix-Grenze.
  assertEq(alIdWordBlock('AL-A1SPQ'), null, '7 Kern wird geprüft, nicht das Präfix');
  assertEq(alIdWordBlock('AL-H-ARSCH'), 'blocked', '7 auch ein Haus kann kein Schimpfwort heißen');
  assertEq(alIdWordBlock('AL-H-SUPPORT'), 'reserved', '7 auch ein Haus kann sich nicht als wir ausgeben');

  // ── 8) Die Listen selbst: nichts zu Kurzes, nichts Unmögliches. ──────────
  // Muster wirken als Teilstück; alles unter vier Zeichen träfe zu viel
  // Harmloses. Und ein Muster mit Zeichen, die in keiner AL-ID vorkommen können,
  // wäre tot — es würde nie treffen und niemandem auffallen.
  for (const [liste, name] of [[AL_ID_BLOCKED_WORDS, 'verboten'], [AL_ID_RESERVED_WORDS, 'reserviert']]) {
    for (const w of liste) {
      const p = canonAlId(w);
      if (p.length < 4) throw new Error(`FAIL 8 „${w}" (${name}) ist kürzer als 4 Zeichen`);
      if (!/^[A-Z0-9]+$/.test(p)) throw new Error(`FAIL 8 „${w}" (${name}) kann in keiner AL-ID vorkommen`);
    }
    console.log(`  ok: 8 Liste „${name}" (${liste.length} Einträge) ist sauber`);
  }

  // ── 9) Verboten schlägt reserviert. ──────────────────────────────────────
  // Ein Wort, das in beiden Listen läge, ist verboten und nicht bloß reserviert —
  // es soll auch von Hand nicht vergeben werden.
  assertEq(alIdWordBlock('AL-AREGOFUCK'), 'blocked', '9 verboten geht vor reserviert');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
} finally {
  process.exit(failed ? 1 : 0);
}
