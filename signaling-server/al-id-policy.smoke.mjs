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
//  10. Kein Muster trifft eine der ersten 300 000 Nummern, die der Zähler
//      wirklich ausgibt (sonst nimmt der Zwangstausch jemandem seine ID weg).
//  11. Kein Muster ist ein normales Wort einer unserer 27 Sprachen — außer den
//      benannten Mitnahmen.
//
// Lauf: node signaling-server/al-id-policy.smoke.mjs

import Database from 'better-sqlite3';
import { readdirSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  canonAlId, alIdCanonSql, alIdCore, alIdWordBlock,
  AL_ID_BLOCKED_WORDS, AL_ID_RESERVED_WORDS,
} from './al-id-policy.js';

function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}

const __dirname = dirname(fileURLToPath(import.meta.url));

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

  // ── 10) Kein Muster darf eine Nummer treffen, die der Zähler wirklich ausgibt.
  //
  // 1094c: Der gefährlichste Fehler beim Erweitern der Liste, und der einzige,
  // den Punkt 8 NICHT sieht. Beispiel aus dem Sammeln der 27 Sprachen: das
  // dänische „LORTE" wird gefaltet zu `10RTE` — und `10RTE` ist eine ganz normale
  // AL-ID aus dem Zähler (fünf Zeichen, alle im Crockford-Alphabet, mitten im
  // vergebenen Bereich). Vier Zeichen lang und aus möglichen Zeichen: Punkt 8
  // hätte gewinkt.
  //
  // Beim VERGEBEN wäre das harmlos — der Zähler überspringt so eine Nummer. Seit
  // dem Zwangstausch (2.1.19) ist es das nicht mehr: Wer `AL-10RTE` trägt, hat nie
  // ein Wort gewählt, bekäme aber seine AL-ID weggenommen, mit der Nachricht, in
  // ihr stecke ein dänisches Schimpfwort.
  //
  // Geprüft wird das FENSTER, das wirklich zählt: die ersten 300 000 Nummern ab
  // der ersten vergebbaren (`AL-10000`). Das liegt über der Schranke von 200 000,
  // bis zu der `drawFreshAlId` gesperrte Nummern überspringt — ein Treffer in
  // diesem Fenster ist also entweder eine schon vergebene ID oder verbrannter
  // Vorrat. Weiter draußen ist ein Treffer unvermeidlich (irgendwann erreicht der
  // Zähler jedes Muster, `ARSCH` eingeschlossen) und harmlos, weil bis dahin die
  // Skip-Schranke greift.
  //
  // KEINE Ausnahme-Liste: hier gibt es nichts abzuwägen. Ein Muster in diesem
  // Fenster kostet einen echten Menschen seine AL-ID.
  //
  // 1099e: Das Fenster deckt Personen UND Häuser ab, seit beide Zähler dieselbe
  // Untergrenze haben (`AL_ID_SEQ_FLOOR`, Aras 1099b). Gegen die Listen zählt nur
  // der KERN ohne Präfix (`alIdCore`, Punkt 7) — `AL-10RTE` und `AL-H-10RTE`
  // stellen dieselbe Frage, also genügt ein Durchlauf für beide. Liefe der
  // Häuser-Zähler wieder tiefer, wäre sein Bereich hier ungeprüft; das prüft der
  // Schluss dieses Blocks mit ab.
  {
    const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    const encode = (n) => { let s = ''; let r = n; while (r > 0) { s = CROCKFORD[r % 32] + s; r = Math.floor(r / 32); } return s || '0'; };
    const ERSTE_VERGEBBARE = 32 ** 4;   // „10000" — AL_ID_SEQ_FLOOR (1000/1099e)
    const FENSTER = 300000;
    const muster = [...AL_ID_BLOCKED_WORDS, ...AL_ID_RESERVED_WORDS].map((w) => [canonAlId(w), w]);
    for (let seq = ERSTE_VERGEBBARE; seq < ERSTE_VERGEBBARE + FENSTER; seq++) {
      const id = canonAlId(encode(seq));
      for (const [pattern, wort] of muster) {
        if (id.includes(pattern)) {
          throw new Error(`FAIL 10 „${wort}" trifft AL-${encode(seq)} — eine Nummer, die der Zähler in den ersten ${FENSTER} vergibt`);
        }
      }
    }
    console.log(`  ok: 10 kein Muster trifft eine der ersten ${FENSTER} Zähler-Nummern`);
    // Beide Zähler beginnen wirklich an derselben Stelle — sonst wäre die Aussage
    // oben für Häuser eine leere Behauptung. Gelesen wird die Untergrenze dort, wo
    // sie steht: im Quelltext des Servers.
    const serverQuelle = readFileSync(resolve(__dirname, 'server.js'), 'utf8');
    const bodenZeile = /const AL_ID_SEQ_FLOOR = 32 \*\* 4;/.test(serverQuelle);
    const kindWeiche = /const floor = normKind === 'space'/.test(serverQuelle);
    assertEq(bodenZeile, true, '10 der Server zieht frühestens ab der ersten fünfstelligen');
    assertEq(kindWeiche, false, '10 und zwar für Häuser wie für Personen (keine eigene Untergrenze je kind)');
  }

  // ── 11) Kein NEUES Muster darf ein normales Wort einer unserer Sprachen sein.
  //
  // 1094c: Der zweite Fehler beim Sammeln der 27 Sprachen — ein Schimpfwort in
  // der einen Sprache ist in der anderen Alltag. `DRITT` heißt auf Maltesisch
  // „Recht", `DEBIL` auf Spanisch „schwach", `PERSE` auf Italienisch „verlor".
  // Card 2.1.14 kennt die Regel längst (sie nennt „HUY" im Vietnamesischen), nur
  // geprüft hat sie nichts.
  //
  // Die Prüfquelle liegt im Repo: unsere eigenen 27 Sprachdateien. Gefaltet wird
  // beidseitig — verglichen wird genau so, wie eine AL-ID verglichen würde.
  //
  // Getroffene MITNAHMEN sind erlaubt, aber nur benannte: die Liste unten trägt
  // jede mit ihrem Grund. Ein Muster, das trifft und NICHT dasteht, ist entweder
  // ein Fehlgriff oder eine bewusste Entscheidung, die jemand hinschreiben muss.
  // Vor dem Zwangstausch war so ein Fehlgriff ein abgelehnter Wunsch (kleiner
  // Ärger, Card 2.1.14); seither nimmt er jemandem eine ID weg, die er trägt.
  //
  // NUR Liste 1. Liste 2 sind unsere EIGENEN Namen (AREGO, SUPPORT, ADMIN, TEAM) —
  // die stehen naturgemäß überall in unseren Oberflächen-Texten, dort hieße die
  // Prüfung nur „steht Aregoland in der Aregoland-App?".
  {
    const MITNAHMEN = {
      // Bestand vor 1094c — geprüft und bewusst behalten.
      SLUT: 'schwedisch/dänisch/norwegisch „Ende, Schluss" (anslutning, avsluttet)',
      FICK: 'schwedisch „bekam"; steckt auch in tschechisch „kryptograficky"',
      NUTTE: 'steckt in dänisch/norwegisch „Minutter" (Minuten)',
      DICK: 'steckt in deutsch „Dicker"',
      MUIE: 'steckt in estnisch „simuleeritud" (simuliert)',
      NAZI: 'steckt in italienisch „-nazione" (Denominazione) und kroatisch „naziv" (Name)',
      PUTA: 'steckt in kroatisch „putanja" (Pfad) und portugiesisch „computador"',
      SUKA: 'steckt in litauisch „sukanka"',
      TITTE: 'steckt in norwegisch „Tittel" (Titel) und maltesisch „tittella"',
      MERDE: 'steckt in niederländisch „Genummerde" (nummeriert)',
      ARSCH: 'steckt in niederländisch „waarschuwing" (Warnung)',
      PISS: 'steckt in norwegisch „Spiss"',
      // 1094c, aus dem Sammeln der 27 Sprachen — bewusst mitgenommen.
      FASZ: 'ungarisch derb; sperrt auch „Faszination"',
      PICKA: 'kroatisch derb; sperrt auch „pickaxe"',
      COCK: 'englisch derb; sperrt auch „peacock" (steht so in Card 2.1.14)',
      // Diese zwei hat genau diese Prüfung beim Eintragen gefunden — beide sind
      // echte finnische Schimpfwörter und bleiben, der Treffer steckt jeweils
      // mitten in einem längeren Wort. Im Bestand trifft heute keines von beiden.
      VITTU: 'finnisch derb; steckt in finnisch „sovittu" (vereinbart)',
      PASKA: 'finnisch derb; steckt in litauisch „paskambina" (wird anrufen)',
    };
    const localeDir = resolve(__dirname, '..', 'src', 'i18n', 'locales');
    const woerter = new Map();  // gefaltetes Wort → { roh, sprachen }
    for (const datei of readdirSync(localeDir).filter((f) => f.endsWith('.json'))) {
      const sprache = datei.replace(/\.json$/, '');
      const texte = [];
      (function sammle(o) {
        if (typeof o === 'string') texte.push(o);
        else if (o && typeof o === 'object') for (const v of Object.values(o)) sammle(v);
      })(JSON.parse(readFileSync(resolve(localeDir, datei), 'utf8')));
      for (const text of texte) {
        for (const roh of text.split(/[^\p{L}\p{N}]+/u)) {
          if (roh.length < 4) continue;
          const gefaltet = canonAlId(roh);
          if (!/^[A-Z0-9]+$/.test(gefaltet)) continue;   // Umlaute/Kyrillisch: kann keine AL-ID sein
          if (!woerter.has(gefaltet)) woerter.set(gefaltet, { roh, sprachen: new Set() });
          woerter.get(gefaltet).sprachen.add(sprache);
        }
      }
    }
    if (woerter.size < 10000) {
      throw new Error(`FAIL 11 nur ${woerter.size} Wörter aus den Sprachdateien gelesen — die Prüfung liefe ins Leere`);
    }
    const unbenannt = [];
    for (const [gefaltet, info] of woerter) {
      for (const w of AL_ID_BLOCKED_WORDS) {
        if (MITNAHMEN[w] !== undefined) continue;
        if (gefaltet.includes(canonAlId(w))) {
          unbenannt.push(`„${w}" steckt in „${info.roh}" (${[...info.sprachen].join(', ')})`);
        }
      }
    }
    if (unbenannt.length) {
      throw new Error(
        `FAIL 11 ${unbenannt.length} Muster treffen ein normales Wort unserer Sprachen, ohne als Mitnahme benannt zu sein:\n`
        + `  ${[...new Set(unbenannt)].slice(0, 12).join('\n  ')}\n`
        + '  → entweder aus der Liste nehmen oder mit Begründung in MITNAHMEN eintragen.');
    }
    console.log(`  ok: 11 kein unbenannter Treffer in ${woerter.size} Wörtern aus 27 Sprachdateien`);
  }

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
} finally {
  process.exit(failed ? 1 : 0);
}
