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
//   5. Ein BREITES Muster (`*…*`) trifft als Teilstück (XAREGO, AREGOO,
//      MEINAREGO) — ein exaktes nur sich selbst.
//   6. Harmlose IDs bleiben frei — auch solche, die einem Muster nur ähneln
//      (FLICK ist nicht FICK, PLISSEE ist nicht PISS).
//   7. Das Präfix zählt nicht mit; Häuser (AL-H-…) prüfen genauso.
//   8. Jeder Listen-Eintrag besteht nur aus möglichen Zeichen und hat, wenn er
//      einen Platzhalter trägt, mindestens 4 FESTE Zeichen.
//   9. Verboten schlägt reserviert.
//  10. Kein TAUSCHENDES Muster trifft eine der ersten 300 000 Nummern, die der
//      Zähler wirklich ausgibt (sonst nimmt der Zwangstausch jemandem seine ID
//      weg). 10b: der Vorrat darf dem Zähler dabei nicht zu viel wegnehmen.
//  11. Kein Muster ist ein normales Wort einer unserer 27 Sprachen — außer den
//      benannten Mitnahmen.
//  12. Die Muster-Schreibweise selbst (1100e): `*`, `?`, exakt — und was sie
//      ablehnt.
//  13. Die zwei Geländer dahinter (1100e), geprüft an einer Modul-Kopie mit
//      eingesetztem Eintrag: ein kurzes exaktes Wort trifft im Slug nur ein
//      ganzes Segment, und dasselbe Wort in zwei Breiten wird abgewiesen.
//  14. Die Angabe „tauscht Bestand?" (1100f): Liste 1 tauscht immer und lehnt
//      die Angabe ab, Liste 2 hat die Wahl, und die Begründung ist Pflicht —
//      aber nur bei einem Eintrag, der wirklich tauscht.
//  15. Der Vorrat hat bei der Haus-Adresse einen eigenen, engsten Topf (1100l):
//      gesperrt ist nur der Slug, der genau dieses eine Wort ist.
//  16. Die Notfall-Namen greifen in ALLEN 27 UI-Sprachen (1100g) — je eine
//      Probe, als Teilstück, und für keine davon hilft ein Freibrief.
//  17. Der VORRAT (1100h/1100i, `al-id-reserved-vorrat.js`): jedes Wort exakt,
//      5–32 Zeichen, ohne `swaps` und ohne Begründung.
//  18. Der Bindestrich IM Kern (1342dx): nur beim Gutschein, nie als `AL-H-…`,
//      nie am Rand oder doppelt — und BEIDE Listen greifen über die Naht hinweg,
//      sonst wäre ein Bindestrich der Weg an ihnen vorbei.
//  19. Die europäischen Zeichen (1342em): gefaltet auf den Grundbuchstaben und
//      dabei NIE länger geworden; JEDES der 152 Zeichen faltet in SQL wie in JS;
//      nur beim Gutschein, nie Kyrillisch/Griechisch, nie ein getarntes `H-`;
//      und beide Listen greifen über das Zeichen hinweg — sowohl gefaltet
//      (`AL-AREGØ`) als auch ausgeschrieben (`AL-SCHEIß`, `AL-KÖLN`).
//  20. Der OFFENE Gutschein (1342es): Präfix und Länge als Muster, und die
//      beiden Sperrlisten gelten dabei UNGEBROCHEN — hier wählt zum ersten Mal
//      ein Fremder. Dass der Vorrat trotzdem erreichbar bleibt, fällt aus der
//      Breite der Muster und nicht aus einem Sonderfall.
//
// Lauf: node signaling-server/al-id-policy.smoke.mjs
//
// WO ER LÄUFT: im Deploy-Gate. Phase 1b sammelt `signaling-server/*.smoke.mjs`
// per GLOB ein; die Abschnitte 18 und 19 brauchen darum keinen eigenen
// Gate-Eintrag.
// GEMESSEN (1342dx): heiler Stand 12 von 12 grün, kein Flackern. Den Rückfall
// selbst nagelt der End-zu-Ende-Weg in `al-id-voucher.smoke.mjs` (2b) fest —
// hier steht die Form- und Listen-Frage ohne Server, also billig und genau.
// GEMESSEN (1342em), je 12 Läufe gegen den kaputten und den heilen Stand:
//   * Zeichen im Gutschein wieder verboten          → 12 von 12 rot (19).
//   * `alIdCanonSql` ohne die Zeichen               → 12 von 12 rot (2).
//   * Faltung nach statt vor `toUpperCase` (ß→SS)   → 12 von 12 rot (19).
//   * `H-`-Wache auf der geschriebenen Form         → 12 von 12 rot (19).
//   * Ausgeschriebene Form weggelassen              → 12 von 12 rot (19).
//   * Heiler Stand                                  → 12 von 12 grün, kein
//     Flackern.
// Der dritte davon (`ß`→`SS`) fällt NUR hier auf — der Gutschein-Smoke bleibt
// dabei grün (0 von 8 rot), weil er keine Länge misst.
// GEMESSEN (1342es), je 12 Läufe gegen den kaputten und den heilen Stand:
//   * Die Kern-Länge nicht mehr geprüft            → 12 von 12 rot (20).
//   * Liste 2 beim offenen Gutschein übersprungen  → 12 von 12 rot (20).
//   * R3 erst NACH dem Freibrief gefragt           → 12 von 12 rot (20).
//   * Heiler Stand                                 → 12 von 12 grün, kein
//     Flackern.
// Der dritte ist der wichtigste und fällt NUR hier auf: mit einem Freibrief in
// der Hand wäre `AL-ST26-NOTRUF` durchgegangen, und ein Freibrief ist eine
// Zeile in der Datenbank. Der Gutschein-Smoke bleibt dabei grün (0 von 6 rot),
// weil er keinen Freibrief hat. Umgekehrt fangen zwei Rückfälle NUR dort:
// die Wahl unsigniert (0 von 12 hier) und ein Versprechen, das nicht mehr
// zählt (0 von 12 hier) — beides steckt im Server, nicht in der Form.

import Database from 'better-sqlite3';
import { readdirSync, readFileSync, writeFileSync, unlinkSync } from 'fs';
import { tmpdir } from 'os';
import { fileURLToPath, pathToFileURL } from 'url';
import { dirname, resolve } from 'path';
import {
  canonAlId, alIdCanonSql, alIdCore, alIdWordBlock, compileAlIdPattern, alIdEmergencyReserved, slugWordBlock,
  AL_ID_BLOCKED_PATTERNS, AL_ID_RESERVED_PATTERNS, alIdSwappingPatterns,
  normalizeVoucherAlId, normalizeWishAlId, alIdSwapHit, AL_ID_WISH_MAX_LEN,
  AL_ID_LATIN_ZEICHEN,
  normalizeVoucherPraefix, normalizeOpenVoucherWish, AL_ID_OPEN_STUFEN,
  AL_ID_MAX_LEN, openVoucherLeadSql,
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
  const proben = ['AL-10000', 'AL-LOL', 'AL-Areg0', 'AL-abc0I', 'AL-H-99', 'AL-ZZZZZ', 'AL-oOiIlL',
    // 1342em: Die gefährliche Sorte. SQLites `upper()` kennt nur A–Z — `upper('ü')`
    // bleibt `ü`. Eine Faltung, die sich wie in JS aufs Großschreiben verlässt,
    // sähe hier etwas anderes als JS, und genau daraus wird eine zweimal
    // vergebene AL-ID.
    'AL-München', 'AL-STRAßE', 'AL-Kärnten', 'AL-Škoda', 'AL-Århus', 'AL-Ñuño', 'AL-ıİ', 'AL-Œuvre'];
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

  // 1342em: dieselbe Frage für JEDES Zeichen, das ein Gutschein annimmt — nicht
  // für eine abgetippte Auswahl. Der Satz wächst (heute 152 Zeichen), und ein
  // morgen dazugekommenes, das in JS gefaltet wird und in SQL nicht, wäre genau
  // der Fall, für den in `al-id-policy.js` „doppelt vergebene AL-ID" steht.
  // Eine Zeile Ausgabe je Zeichen wäre Lärm; gezählt wird stattdessen.
  let zeichenAbweichungen = 0;
  const stmtCanon = db.prepare(`SELECT ${alIdCanonSql('al_id')} AS c FROM al_id_registry WHERE al_id = ?`);
  const stmtEin = db.prepare('INSERT INTO al_id_registry VALUES (?,?)');
  [...AL_ID_LATIN_ZEICHEN].forEach((ch, i) => {
    const v = `AL-X${ch}X`;
    stmtEin.run('z' + i, v);
    if (stmtCanon.get(v)?.c !== canonAlId(v)) zeichenAbweichungen += 1;
  });
  assertEq(AL_ID_LATIN_ZEICHEN.length > 100, true, `2 (Testdaten: ${AL_ID_LATIN_ZEICHEN.length} Zeichen im Satz)`);
  assertEq(zeichenAbweichungen, 0, '2 SQL faltet JEDES europäische Zeichen wie JS');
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

  // ── 5) Ein BREITES Muster trifft als Teilstück. ───────────────────────────
  // Alle heutigen Einträge sind breit (`*…*`) und müssen sich genau so
  // verhalten wie vor 1100e — das ist der Sinn der Umstellung: die Breite steht
  // jetzt dran, statt für alle zu gelten.
  for (const v of ['AL-AREGOO', 'AL-XAREGO', 'AL-MEINAREGO', 'AL-XXAREG0XX']) {
    assertEq(alIdWordBlock(v), 'reserved', `5 ${v} enthält das Muster`);
  }
  assertEq(alIdWordBlock('AL-ARSCHLOCH'), 'blocked', '5 ARSCH sperrt auch ARSCHLOCH');
  assertEq(alIdWordBlock('AL-KINDERPOLIZEI'), 'reserved', '5 POLIZEI sperrt auch KINDERPOLIZEI (R3)');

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
  // Ein Muster MIT Platzhalter trifft mehr als sich selbst; unter vier FESTEN
  // Zeichen träfe es zu viel Harmloses. Ein exaktes darf kürzer sein, es trifft
  // ja nur sich selbst. Und ein Muster mit Zeichen, die in keiner AL-ID
  // vorkommen können, wäre tot — es würde nie treffen und niemandem auffallen.
  //
  // Geprüft wird über dieselbe Stelle, die beim Serverstart wirft
  // (`compileAlIdPattern`) — nicht mit einer zweiten, nachgebauten Regel. Sonst
  // liefen Prüfung und Wirklichkeit auseinander, und der Smoke wäre grün, wo der
  // Server nicht startet.
  const listen = [[AL_ID_BLOCKED_PATTERNS, 'verboten'], [AL_ID_RESERVED_PATTERNS, 'reserviert']];
  const kompiliert = new Map();
  for (const [liste, name] of listen) {
    const fertig = [];
    for (const w of liste) {
      let c;
      try { c = compileAlIdPattern(w, name); }
      catch (e) { throw new Error(`FAIL 8 ${e.message}`); }
      if (!c.exact && c.wordCanon.length < 4) {
        throw new Error(`FAIL 8 „${w}" (${name}) hat weniger als 4 feste Zeichen`);
      }
      if (!/^[A-Z0-9]+$/.test(c.wordCanon)) {
        throw new Error(`FAIL 8 „${w}" (${name}) kann in keiner AL-ID vorkommen`);
      }
      fertig.push(c);
    }
    kompiliert.set(name, fertig);
    const breit = fertig.filter((c) => !c.exact).length;
    console.log(`  ok: 8 Liste „${name}" (${liste.length} Einträge, davon ${breit} breit) ist sauber`);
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
  // 1100e/1100h: Die Prüfung hängt am BESTANDS-TAUSCH, nicht an der Breite —
  // sie schützt den Menschen, dem sonst eine ID weggenommen würde. Für ein
  // Vorrat-Muster gibt es diesen Menschen nicht (es tauscht nichts), und ein
  // Treffer ist dort sogar gewollt: der Zähler geht um die Nummer herum und hält
  // sie damit frei. Genau das war der Fall bei `LIBRI` — gefaltet `11BR1`, eine
  // ganz normale Zähler-Nummer, und als freigehaltenes Wort völlig in Ordnung.
  //
  // Was für den Vorrat stattdessen zählt, steht in Punkt 10b: er darf dem Zähler
  // nicht zu viel wegnehmen.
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
    // Nur die Muster, die den Bestand tauschen (Begründung oben). Exakte
    // nachschlagen statt durchlaufen (sonst wäre die Schleife mit der wachsenden
    // Liste 300 000 × ein paar tausend Vergleiche); die breiten sind wenige und
    // laufen durch.
    const tauschende = new Set(alIdSwappingPatterns());
    const alle = [...kompiliert.get('verboten'), ...kompiliert.get('reserviert')]
      .filter((c) => tauschende.has(c.pattern));
    const exakt = new Map(alle.filter((c) => c.exact).map((c) => [c.pattern, c]));
    const breit = alle.filter((c) => !c.exact);
    // 10b: Der Vorrat darf dem Zähler nicht zu viel wegnehmen. Jede seiner
    // Nummern im Fenster überspringt `drawFreshAlId` (das ist der Zweck), aber
    // die Schranke dort liegt bei 200 000 Sprüngen AM STÜCK — und wer eine Liste
    // erweitert, soll sehen, wie nah er ihr kommt.
    const vorrat = new Set([...kompiliert.get('reserviert')]
      .filter((c) => c.exact && !tauschende.has(c.pattern)).map((c) => c.pattern));
    let vorratTreffer = 0;
    for (let seq = ERSTE_VERGEBBARE; seq < ERSTE_VERGEBBARE + FENSTER; seq++) {
      const id = canonAlId(encode(seq));
      const treffer = exakt.get(id) || breit.find((c) => c.test(id));
      if (treffer) {
        throw new Error(`FAIL 10 „${treffer.word}" trifft AL-${encode(seq)} — eine Nummer, die der Zähler in den ersten ${FENSTER} vergibt, und der Eintrag TAUSCHT den Bestand`);
      }
      if (vorrat.has(id)) vorratTreffer++;
    }
    console.log(`  ok: 10 kein tauschendes Muster trifft eine der ersten ${FENSTER} Zähler-Nummern`);
    assertEq(vorratTreffer < 1000, true,
      `10b der Vorrat nimmt dem Zähler nur ${vorratTreffer} der ersten ${FENSTER} Nummern weg`);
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
      // 1342em: Diese zwei kommen erst durch die Faltung der europäischen
      // Zeichen dazu — vorher fielen die Wörter unten aus der Prüfung, weil ein
      // `Ł` oder `Ä` keine AL-ID sein konnte. Beide bleiben, und zwar nicht aus
      // Bequemlichkeit: würde `Ł` nicht wie `L` gefaltet, könnte sich jemand
      // `AL-PUŁA` geben und wäre von der Stadt nicht zu unterscheiden. Genau
      // dagegen ist die Faltung da; der Preis ist ein Wort, das mitgeht.
      PULA: 'kroatische Stadt; steckt gefaltet in polnisch „pułapek" (Fallen)',
      KANKER: 'niederländisch derb; steckt gefaltet in schwedisch „skänker" (schenkt)',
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
          // Was nach der Faltung noch etwas anderes als A–Z0–9 ist, kann keine
          // AL-ID sein: Kyrillisch, Griechisch, Arabisch. Die europäischen
          // Zeichen fallen seit 1342em NICHT mehr hier heraus — sie falten auf
          // ihren Grundbuchstaben, also prüft dieser Abschnitt seither auch
          // polnische, schwedische und tschechische Wörter mit. Genau so soll
          // es sein: seit 1342em kann eine AL-ID sie tragen.
          if (!/^[A-Z0-9]+$/.test(gefaltet)) continue;
          if (!woerter.has(gefaltet)) woerter.set(gefaltet, { roh, sprachen: new Set() });
          woerter.get(gefaltet).sprachen.add(sprache);
        }
      }
    }
    if (woerter.size < 10000) {
      throw new Error(`FAIL 11 nur ${woerter.size} Wörter aus den Sprachdateien gelesen — die Prüfung liefe ins Leere`);
    }
    // 1100e: Gefragt wird das Muster selbst („würde eine AL-ID, die genau dieses
    // Wort IST, gesperrt?"), nicht mehr blind auf Teilstück. Für die heutigen
    // breiten Einträge ist das dieselbe Frage; ein exaktes Muster trifft ein
    // Sprachwort nur, wenn es ihm ganz gleicht. Die MITNAHMEN sind nach dem WORT
    // benannt (FICK), nicht nach dem Muster (*FICK*) — sonst müsste jede
    // Änderung an der Breite auch die Begründungs-Liste umschreiben.
    const unbenannt = [];
    for (const [gefaltet, info] of woerter) {
      for (const c of kompiliert.get('verboten')) {
        if (MITNAHMEN[c.word] !== undefined) continue;
        if (c.test(gefaltet)) {
          unbenannt.push(`„${c.word}" steckt in „${info.roh}" (${[...info.sprachen].join(', ')})`);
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

  // ── 12) Die Muster-Schreibweise selbst (1100e). ──────────────────────────
  //
  // Sie ist der Grund, aus dem die Liste überhaupt auf tausende Einträge wachsen
  // darf: solange jedes Wort automatisch überall trifft, nähme `MUSIK` jedem
  // `MUSIKER` die AL-ID. Was ein Muster trifft, muss darum nagelfest sein — und
  // vor allem, was es NICHT trifft.
  {
    const faelle = [
      // [Muster, AL-ID-Kern, trifft?]
      ['HILFE',    'HILFE',        true],   // exakt: sich selbst
      ['HILFE',    'KINDERHILFE',  false],  // exakt: NICHT als Teilstück
      ['HILFE',    'HILFEN',       false],
      ['*AREGO*',  'MEINAREGO',    true],   // überall
      ['*AREGO*',  'AREGOLAND',    true],
      ['*AREGO*',  'AREGO',        true],   // `*` heißt auch „keine Zeichen"
      ['*HILFE',   'KINDERHILFE',  true],   // Ende
      ['*HILFE',   'HILFEN',       false],
      ['NOTRUF*',  'NOTRUF112',    true],   // Anfang
      ['NOTRUF*',  'DERNOTRUF',    false],
      ['NOT*RUF',  'NOTFALLRUF',   true],   // mittendrin
      ['NOT*RUF',  'NOTRUF',       true],
      ['NOT*RUF',  'NOTRUFXY',     false],  // hinten hängt nichts frei
      ['??HILFE',  'XYHILFE',      true],   // genau zwei davor
      ['??HILFE',  'XHILFE',       false],  // `?` ist GENAU eins, nicht „bis zu"
      ['??HILFE',  'XYZHILFE',     false],
      ['BERLIN',   'BERLIN',       true],
      ['BERLIN',   'BERLINER',     false],  // der Fall, um den es Aras ging
      ['BERLIN',   'OSTBERLIN',    false],
    ];
    for (const [muster, kern, soll] of faelle) {
      const c = compileAlIdPattern(muster);
      assertEq(c.test(canonAlId(kern)), soll, `12 „${muster}" ~ ${kern}`);
    }
    // Die Faltung gilt auch für Muster: `*HILFE*` ist gefaltet `*H11FE*` und muss
    // eine verdreht geschriebene AL-ID genauso treffen.
    assertEq(compileAlIdPattern('*HILFE*').test(canonAlId('MEINH1LFE')), true,
      '12 ein Muster wird gefaltet wie eine AL-ID');
    // Und das Wort zum Anzeigen trägt keine Platzhalter — es steht so in der
    // Nachricht an den Menschen und so in der Datenbank (`forced_word`).
    assertEq(compileAlIdPattern('*FOTZE*').word, 'FOTZE', '12 das Wort ohne Platzhalter');
    assertEq(compileAlIdPattern('NOT*RUF').word, 'NOTRUF', '12 auch bei einem Platzhalter mittendrin');

    // Abgelehnt wird beim LADEN, nicht beim Vergleichen — ein fehlerhafter
    // Eintrag lässt den Server gar nicht erst starten.
    for (const [schrott, warum] of [
      ['*ABC*',   'zu wenig feste Zeichen'],
      ['???',     'nur Platzhalter'],
      ['*',       'nur Platzhalter'],
      ['AB-CD',   'unmögliches Zeichen'],
      ['MÜNCHEN', 'Umlaut'],
      ['',        'leer'],
    ]) {
      let geworfen = false;
      try { compileAlIdPattern(schrott); } catch { geworfen = true; }
      assertEq(geworfen, true, `12 „${schrott}" abgelehnt (${warum})`);
    }
    // Ein EXAKTES Muster darf dagegen kurz sein: es trifft nur sich selbst, und
    // eine AL-ID unter fünf Zeichen vergibt der Zähler ohnehin nie.
    assertEq(compileAlIdPattern('ABC').exact, true, '12 exakt darf kürzer als vier Zeichen sein');
  }

  // ── 13) Die zwei Geländer für EINTRÄGE, die es heute noch nicht gibt. ────
  //
  // Beide bewachen Fallen, die Punkt 12 überhaupt erst aufmacht — und beide
  // lassen sich mit den heutigen Listen nicht auslösen (dort steht kein Eintrag
  // ohne Platzhalter). Ein Test, der nur die heutigen Listen befragt, wäre also
  // grün, ohne irgendetwas zu prüfen. Darum lädt dieser Punkt eine KOPIE des
  // Moduls mit je einem eingesetzten Eintrag — dieselbe Machart wie Punkt 10 und
  // 11, die auch aus dem Quelltext lesen statt aus der laufenden Liste.
  //
  //   (a) Ein kurzes EXAKTES Wort trifft im Slug nur ein ganzes Segment.
  //       `slugWordBlock` arbeitet nicht mit dem Muster, sondern mit dem WORT,
  //       und zwar als Teilstück an der Wort-Grenze. Ein exaktes Muster darf
  //       seit 1100e kürzer als vier Zeichen sein („trifft nur sich selbst") —
  //       für eine AL-ID stimmt das, für eine Haus-Adresse nicht: `ASS` hätte
  //       `assmann-nord` gesperrt, genau der Schaden, gegen den
  //       AL_ID_PATTERN_MIN_LEN existiert (HUY in HUYEN).
  //   (b) Zwei Einträge mit demselben Wort werden abgewiesen. Sonst hinge es an
  //       der Reihenfolge, welche Begründung ein zwangsgetauschter Mensch zu
  //       lesen bekommt — getauscht aus dem einen Grund, erklärt aus dem
  //       anderen.
  // Eine Kopie des Moduls mit einem eingesetzten Eintrag laden. Von Punkt 13 und
  // 14 benutzt: beide prüfen Regeln, die mit den heutigen Listen gar nicht
  // auslösbar sind, und ein Test, der nur die heutigen Listen befragt, wäre grün,
  // ohne etwas zu prüfen.
  const quelle = readFileSync(resolve(__dirname, 'al-id-policy.js'), 'utf8');
  const ANKER_VERBOTEN = "  { w: '*ARSCH*',";
  const ANKER_RESERVIERT = "  { w: '*AREGO*',";
  for (const a of [ANKER_VERBOTEN, ANKER_RESERVIERT]) {
    if (!quelle.includes(a)) throw new Error(`FAIL Anker für die Modul-Kopie nicht gefunden: ${a.trim()}`);
  }
  let kopieNr = 0;
  const ladeMitEintrag = async (zeile, name, anker = ANKER_VERBOTEN) => {
    const pfad = resolve(tmpdir(), `al-id-policy-kopie-${++kopieNr}-${name}.mjs`);
    // Die Kopie liegt woanders — ihre relativen Nachbarn muss sie darum absolut
    // finden. Sonst stirbt sie am Vorrat-Modul statt am geprüften Eintrag, und
    // der Test meldete einen Fehler, den es nicht gibt.
    const kopie = quelle
      .replace("'./al-id-reserved-vorrat.js'", `'${pathToFileURL(resolve(__dirname, 'al-id-reserved-vorrat.js')).href}'`)
      .replace(anker, `  ${zeile}\n${anker}`);
    writeFileSync(pfad, kopie);
    try { return { modul: await import(pathToFileURL(pfad).href) }; }
    catch (e) { return { fehler: e?.message || String(e) }; }
    finally { try { unlinkSync(pfad); } catch {} }
  };

  {
    // (a) — ein drei Zeichen langes EXAKTES Wort.
    const kurz = await ladeMitEintrag(`{ w: 'ASS', lang: 'en', mean: 'Prüf-Eintrag aus Punkt 13' },`, 'kurz');
    if (kurz.fehler) throw new Error(`FAIL 13a ein kurzes exaktes Muster wird nicht angenommen: ${kurz.fehler}`);
    assertEq(kurz.modul.alIdWordBlock('AL-ASS'), 'blocked', '13a als AL-ID trifft es sich selbst');
    assertEq(kurz.modul.alIdWordBlock('AL-ASSMANN'), null, '13a und nur sich selbst');
    assertEq(kurz.modul.slugWordBlock('ass'), 'blocked', '13a als Slug trifft es ein ganzes Segment');
    assertEq(kurz.modul.slugWordBlock('ass-haus'), 'blocked', '13a auch als eines von mehreren');
    assertEq(kurz.modul.slugWordBlock('assmann'), null, '13a aber NICHT als Wortanfang');
    assertEq(kurz.modul.slugWordBlock('assmann-nord'), null, '13a und nicht in einem längeren Namen');
    assertEq(kurz.modul.slugWordBlock('nachbarschaft-elass'), null, '13a und nicht als Wortende');
    // Gegenprobe: ein LANGES Wort trifft weiter an der Wort-Grenze, die
    // Verengung hat also nicht zu viel verengt.
    assertEq(kurz.modul.slugWordBlock('heinzarsch'), 'blocked', '13a ein langes Wort trifft weiter am Segment-Ende');

    // (a2) — dieselbe Verengung im zweiten Topf. Der trifft sonst ÜBERALL im
    // Segment, ist also der schärfere der beiden — ohne die Verengung nähme ein
    // dreibuchstabiger Ausweis-Name jeden Slug mit, der ihn irgendwo trägt.
    const kurzAusweis = await ladeMitEintrag(
      `{ w: 'POL', swaps: true, impersonates: true, note: 'Prüf-Eintrag aus Punkt 13' },`, 'ausweis', ANKER_RESERVIERT);
    if (kurzAusweis.fehler) throw new Error(`FAIL 13a2 Eintrag wird nicht angenommen: ${kurzAusweis.fehler}`);
    assertEq(kurzAusweis.modul.slugWordBlock('pol'), 'reserved', '13a2 als ganzes Segment gesperrt');
    assertEq(kurzAusweis.modul.slugWordBlock('pol-nord'), 'reserved', '13a2 auch als eines von mehreren');
    assertEq(kurzAusweis.modul.slugWordBlock('polterabend'), null, '13a2 aber NICHT mitten in einem Wort');
    assertEq(kurzAusweis.modul.slugWordBlock('interpol-verein'), null, '13a2 und nicht als Wortende');
    // Gegenprobe: der lange Ausweis-Name trifft weiter überall.
    assertEq(kurzAusweis.modul.slugWordBlock('landespolizeidirektion'), 'reserved',
      '13a2 ein langer Ausweis-Name trifft weiter mitten im Wort');

    // (b) — dasselbe Wort ein zweites Mal, in anderer Breite.
    const doppelt = await ladeMitEintrag(`{ w: 'ARSCH', lang: 'de', mean: 'Prüf-Eintrag aus Punkt 13' },`, 'doppelt');
    assertEq(typeof doppelt.fehler, 'string', '13b zwei Breiten desselben Wortes werden beim Laden abgewiesen');
    assertEq(/dasselbe Wort in zwei Breiten/.test(doppelt.fehler || ''), true,
      `13b und zwar mit dem Grund (${(doppelt.fehler || '').slice(0, 60)}…)`);
  }

  // ── 14) Tauscht der Eintrag den BESTAND? (1100f) ─────────────────────────
  //
  // Die zweite Frage neben der Breite. „Was trifft dieser Eintrag?" ist nicht
  // dasselbe wie „nimmt er es jemandem weg, der es schon hat?" — und daran
  // hängen zwei Dinge: der Nachlauf (2.1.19) läuft nur über tauschende Muster,
  // und die Begründungs-Pflicht gilt nur für sie.
  {
    // (a) Liste 1 tauscht IMMER — dort gibt es nichts zu wählen. Wer `swaps`
    //     daranschreibt, meint etwas, das es nicht gibt; das soll er merken.
    const swapsAnVerboten = await ladeMitEintrag(
      `{ w: '*TESTWORT*', swaps: false, lang: 'de', mean: 'Prüf-Eintrag aus Punkt 14' },`, 'swaps-verboten');
    assertEq(typeof swapsAnVerboten.fehler, 'string', '14a „swaps" an einem verbotenen Eintrag wird abgewiesen');
    assertEq(/die Liste tauscht immer/.test(swapsAnVerboten.fehler || ''), true, '14a mit dem Grund');

    // (b) Liste 2, tauschend, OHNE Begründung → der Server startet nicht. Das
    //     ist der Fall, in dem ein Mensch mit „deine AL-ID ist weg, frag nicht
    //     warum" zurückbliebe.
    const ohneGrund = await ladeMitEintrag(
      `{ w: '*TESTWORT*', swaps: true },`, 'ohne-grund', ANKER_RESERVIERT);
    assertEq(typeof ohneGrund.fehler, 'string', '14b ein tauschender Eintrag ohne Begründung wird abgewiesen');
    assertEq(/tauscht den Bestand, sagt aber nicht warum/.test(ohneGrund.fehler || ''), true, '14b mit dem Grund');

    // (c) Liste 2, VORRAT (ohne `swaps`), ohne Begründung → geht durch. Genau
    //     das war Aras' Vorgabe („gar keine begründung … Gar keine."): ein
    //     Vorrat-Eintrag nimmt niemandem etwas weg, also gibt es auch niemanden,
    //     dem etwas zu erklären wäre.
    const vorrat = await ladeMitEintrag(`{ w: 'TESTWORT' },`, 'vorrat', ANKER_RESERVIERT);
    if (vorrat.fehler) throw new Error(`FAIL 14c ein Vorrat-Eintrag braucht keine Begründung: ${vorrat.fehler}`);
    assertEq(vorrat.modul.alIdWordBlock('AL-TESTWORT'), 'reserved', '14c er sperrt trotzdem beim Vergeben');
    assertEq(vorrat.modul.alIdWordBlock('AL-TESTWORTX'), null, '14c und zwar exakt');
    // …aber er taucht im Nachlauf nirgends auf.
    assertEq(vorrat.modul.alIdSwappingPatterns().includes('TESTW0RT'), false,
      '14c ein Vorrat-Muster steht nicht bei den tauschenden');
    assertEq(vorrat.modul.alIdSwapHit('AL-TESTWORT'), null,
      '14c und der Nachlauf sieht ihn nicht — niemand verliert seine AL-ID');
    // Gegenprobe: derselbe Eintrag MIT `swaps` (und Begründung) taucht sehr wohl auf.
    const schutz = await ladeMitEintrag(
      `{ w: 'TESTWORT', swaps: true, note: 'Prüf-Eintrag aus Punkt 14' },`, 'schutz', ANKER_RESERVIERT);
    if (schutz.fehler) throw new Error(`FAIL 14c Gegenprobe lädt nicht: ${schutz.fehler}`);
    assertEq(schutz.modul.alIdSwappingPatterns().includes('TESTW0RT'), true,
      '14c mit „swaps" steht dasselbe Muster bei den tauschenden');
    assertEq(schutz.modul.alIdSwapHit('AL-TESTWORT')?.kind, 'reserved',
      '14c und der Nachlauf greift');

    // (c2) Eine Schutz-Marke ohne `swaps` ist ein Widerspruch und wird
    //      abgewiesen (1100l): sie täte still nichts, denn ein Eintrag ohne
    //      `swaps` fällt bei der Haus-Adresse in den Vorrat-Topf und kommt an
    //      Topf 1 gar nicht vorbei — ein Schutz, der niemanden schützt.
    for (const [marke, zeile] of [
      ['impersonates', `{ w: 'TESTWORT', impersonates: true },`],
      ['r3', `{ w: 'TESTWORT', r3: true },`],
    ]) {
      const r = await ladeMitEintrag(zeile, `marke-${marke}`, ANKER_RESERVIERT);
      assertEq(typeof r.fehler, 'string', `14c2 „${marke}" ohne „swaps" wird abgewiesen`);
      assertEq(/ein Schutz, der niemanden schützt/.test(r.fehler || ''), true, `14c2 „${marke}" mit dem Grund`);
    }

    // (d) Die 111 Schimpfwörter tauschen unverändert alle — hier ändert sich
    //     nichts (Aras 1100d wollte die Erleichterung nur für den Vorrat).
    const { AL_ID_BLOCKED_PATTERNS: verboten } = await import('./al-id-policy.js');
    const { alIdSwappingPatterns } = await import('./al-id-policy.js');
    const tauschen = alIdSwappingPatterns();
    assertEq(verboten.every((w) => tauschen.includes(canonAlId(w))), true,
      '14d jedes verbotene Muster tauscht den Bestand');
  }

  // ── 15) Der Vorrat hat bei der Haus-Adresse einen EIGENEN Topf (1100l). ───
  //
  // Er ist der engste von allen: gesperrt ist nur der Slug, der GENAU DIESES
  // EINE WORT ist. Fiele der Vorrat stattdessen in Topf 2 („der Slug besteht aus
  // nichts anderem"), kippte die Regel mit der Listengröße: `sport-verein-
  // muenchen`, `musik-schule-berlin` und `kunst-kultur-wien` bestünden aus
  // lauter Einträgen und wären gesperrt — und gesperrt heißt hier nicht einmal
  // beantragbar. Das sind genau die Häuser, für die es Aregoland gibt.
  //
  // Geprüft an der ECHTEN Liste — seit 1100h/1100i stehen dort ein paar tausend
  // Vorrat-Wörter, und genau die sind der Anlass.
  {
    // Gesperrt: der Slug IST das Wort.
    for (const s of ['berlin', 'hamburg', 'dresden', 'europa', 'musik', 'sport', 'schule']) {
      assertEq(slugWordBlock(s), 'reserved', `15 „${s}" ist genau das freigehaltene Wort`);
    }
    // Frei: alles, was noch etwas anderes trägt — der eigentliche Zweck. Ohne
    // den dritten Topf wären das alles Slugs „aus lauter Einträgen".
    for (const s of ['musik-schule-berlin', 'sport-verein-muenchen', 'kunst-kultur-wien',
      'familie-garten', 'musikschule', 'musik-nord', 'mein-musik', 'berliner-sportverein',
      'berlin-nord', 'nachbarn-hamburg']) {
      assertEq(slugWordBlock(s), null, `15 „${s}" bleibt frei`);
    }
    // Und die drei bisherigen Töpfe sind unangetastet — hier kam eine vierte
    // Regel dazu, es wurde keine ersetzt.
    assertEq(slugWordBlock('team'), 'reserved', '15 Topf 2 unverändert: der Slug besteht aus nichts anderem');
    assertEq(slugWordBlock('support-team'), 'reserved', '15 auch zusammengesetzt aus unseren Namen');
    assertEq(slugWordBlock('sv-musterstadt-team'), null, '15 ein fremder Name bleibt frei');
    assertEq(slugWordBlock('aregoland-nord'), 'reserved', '15 Topf 1 unverändert: überall im Slug');
    assertEq(slugWordBlock('arsch-haus'), 'blocked', '15 Liste 1 unverändert: an der Wort-Grenze');
    assertEq(slugWordBlock('nachbarschaft-nord'), null, '15 und nicht mittendrin');
    // Als AL-ID gilt für dasselbe Wort der EXAKTE Treffer — der ganze Grund,
    // warum die Liste so groß werden darf.
    assertEq(alIdWordBlock('AL-MUSIK'), 'reserved', '15 als AL-ID ist das Wort freigehalten');
    assertEq(alIdWordBlock('AL-MUSIKER'), null, '15 und AL-MUSIKER bleibt frei');
    assertEq(alIdWordBlock('AL-BERLIN'), 'reserved', '15 AL-BERLIN ist freigehalten');
    assertEq(alIdWordBlock('AL-BERLINER'), null, '15 und AL-BERLINER bleibt frei');
  }

  // ── 16) Die Notfall-Namen greifen in allen 27 UI-Sprachen (1100g). ───────
  //
  // R3 („Die Notfall-Hilfe ist unantastbar") schützte bis 1100g nur
  // Deutschsprachige: auf der Liste standen `HILFE`, `HELP`, `NOTRUF`,
  // `NOTFALL`, `POLIZEI`. Ein niederländisches Kind vertraut `AL-POLITIE`
  // genauso. Diese Prüfung hält fest, dass jede der 27 Sprachen wirklich
  // vertreten ist — eine Liste, aus der beim nächsten Anfassen eine Sprache
  // herausfällt, soll rot werden und nicht still weiterlaufen.
  //
  // Je Sprache ein Wort, das es dort wirklich gibt; geprüft wird als AL-ID,
  // also genau so, wie ein Kind sie läse.
  {
    const proben = {
      ar: 'AL-SHURTA', bg: 'AL-POLITSIYA', cs: 'AL-POLICIE', da: 'AL-POLITI',
      de: 'AL-POLIZEI', el: 'AL-ASTYNOMIA', en: 'AL-POLICE', es: 'AL-POLICIA',
      et: 'AL-POLITSEI', fi: 'AL-POLIISI', fr: 'AL-GENDARMERIE', hr: 'AL-POLICIJA',
      hu: 'AL-RENDORSEG', it: 'AL-CARABINIERI', lt: 'AL-UGNIAGESIAI', lv: 'AL-UGUNSDZESEJI',
      mt: 'AL-PULIZIJA', nl: 'AL-POLITIE', no: 'AL-BRANNVESEN', pl: 'AL-POLICJA',
      pt: 'AL-BOMBEIROS', ro: 'AL-AMBULANTA', ru: 'AL-SKORAYA', sk: 'AL-ZACHRANKA',
      sl: 'AL-GASILCI', sv: 'AL-POLISEN', uk: 'AL-SHVYDKA',
    };
    const sprachen = readdirSync(resolve(__dirname, '..', 'src', 'i18n', 'locales'))
      .filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
    assertEq(sprachen.length, 27, '16 es sind 27 UI-Sprachen');
    const fehlen = sprachen.filter((s) => !proben[s]);
    assertEq(fehlen.length, 0, `16 für jede eine Probe (fehlen: ${fehlen.join(', ') || '—'})`);
    for (const [sprache, id] of Object.entries(proben)) {
      assertEq(alIdWordBlock(id), 'reserved', `16 ${sprache}: ${id}`);
    }
    // Und sie greifen als TEILSTÜCK — genau darum stehen sie breit da: ein Kind
    // liest `AL-KINDERPOLITIE` als Polizei, nicht als Fantasienamen.
    for (const id of ['AL-KINDERPOLITIE', 'AL-MEINPOLICJA', 'AL-AMBULANZWAGEN', 'AL-H-NOTRUFZENTRALE']) {
      assertEq(alIdWordBlock(id), 'reserved', `16 als Teilstück: ${id}`);
    }
    // Ein Freibrief hebt sie NICHT auf (R3/G1) — dieselbe Antwort in jeder
    // Sprache, nicht nur bei den fünf deutschen von früher.
    for (const id of ['AL-POLITIE', 'AL-BOMBEIROS', 'AL-SKORAYA', 'AL-VOITHEIA']) {
      assertEq(!!alIdEmergencyReserved(id), true, `16 unantastbar für einen Freibrief: ${id}`);
    }
  }

  // ── 17) Der Vorrat selbst (1100h/1100i). ─────────────────────────────────
  //
  // Für die Vorrat-Wörter gibt es keinen Lader-Riegel wie bei den Mustern: ein
  // zu kurzes Wort ist dort nur NUTZLOS (der Zähler vergibt unter fünf Zeichen
  // ohnehin nie), nicht gefährlich, und dafür soll der Server nicht ausbleiben.
  // Bemerkt werden soll es trotzdem — sonst wächst über Jahre eine Liste, von
  // der ein Teil nie etwas tut. Also steht die Prüfung hier.
  {
    const { AL_ID_VORRAT_WORDS } = await import('./al-id-reserved-vorrat.js');
    assertEq(AL_ID_VORRAT_WORDS.length > 500, true,
      `17 der Vorrat trägt ${AL_ID_VORRAT_WORDS.length} Wörter`);
    const zuKurz = AL_ID_VORRAT_WORDS.filter((w) => w.length < 5);
    const zuLang = AL_ID_VORRAT_WORDS.filter((w) => w.length > 32);
    const unmoeglich = AL_ID_VORRAT_WORDS.filter((w) => !/^[A-Z0-9]+$/.test(w));
    assertEq(zuKurz.length, 0, `17 keins unter 5 Zeichen (${zuKurz.slice(0, 5).join(', ') || '—'})`);
    assertEq(zuLang.length, 0, `17 keins über 32 Zeichen (${zuLang.slice(0, 3).join(', ') || '—'})`);
    assertEq(unmoeglich.length, 0, `17 keins mit unmöglichen Zeichen (${unmoeglich.slice(0, 5).join(', ') || '—'})`);
    // Kein Platzhalter: der Vorrat trifft immer nur sich selbst — das ist der
    // ganze Grund, warum die Liste so groß werden darf.
    const mitPlatzhalter = AL_ID_VORRAT_WORDS.filter((w) => /[*?]/.test(w));
    assertEq(mitPlatzhalter.length, 0, `17 keins mit Platzhalter (${mitPlatzhalter.slice(0, 5).join(', ') || '—'})`);
    // Und keins tauscht Bestand — sonst nähme die große Liste Menschen ihre IDs.
    const tauschende = new Set(alIdSwappingPatterns());
    const tauschendeVorrat = AL_ID_VORRAT_WORDS.filter((w) => tauschende.has(canonAlId(w)));
    assertEq(tauschendeVorrat.length, 0,
      `17 keins tauscht Bestand (${tauschendeVorrat.slice(0, 5).join(', ') || '—'})`);
  }

  // ── 18) Der Bindestrich IM Kern (1342dx). ────────────────────────────────
  //
  // Bis hierher konnte eine AL-ID nur aus Buchstaben und Ziffern bestehen. Ein
  // GUTSCHEIN darf seither Bindestriche mitbringen (`AL-ST26-7`) — der Wunsch
  // nicht, denn eine Nummer mit Bindestrich soll von uns kommen.
  //
  // Der Abschnitt oben (1) ist die Gegenprobe dazu: gefaltet wird weiterhin
  // nicht über den Bindestrich, `AL-ST26-7` und `AL-ST267` bleiben also zwei
  // verschiedene Nummern. Genau deshalb muss die Sperr-Frage die Naht selbst
  // mitdenken, und das ist der wichtigere Teil hier.
  {
    const alId = (r) => r.alId ?? null;
    const err = (r) => r.error ?? null;

    // Form: was geht.
    assertEq(alId(normalizeVoucherAlId('AL-ST26-7')), 'AL-ST26-7', '18 Bindestrich im Kern geht');
    // 1431g: Was hineingeschrieben wird, IST die Kennung — nichts wird davor
    // gesetzt, nichts abgeschnitten (Aras 1431k).
    assertEq(alId(normalizeVoucherAlId('ST26-7')), 'ST26-7', '18 ohne AL- davor bleibt es ohne');
    assertEq(alId(normalizeVoucherAlId('Arego')), 'Arego', '18 ganz ohne Vorsilbe geht');
    assertEq(alId(normalizeVoucherAlId('A')), 'A', '18 ein einzelnes Zeichen geht');
    assertEq(alId(normalizeVoucherAlId('AL-2027-ID')), 'AL-2027-ID', '18 AL- mit Jahr geht');
    assertEq(normalizeVoucherAlId('ST-FUCK').error, 'blocked', '18 die Schimpfwort-Liste greift hinter jeder Vorsilbe');
    assertEq(normalizeVoucherAlId('FICK').error, 'blocked', '18 und ohne Vorsilbe');
    assertEq(alId(normalizeVoucherAlId('AL-st26-K')), 'AL-st26-K', '18 die Schreibweise bleibt stehen');
    assertEq(alId(normalizeVoucherAlId('AL-A-B-C-D')), 'AL-A-B-C-D', '18 mehrere Bindestriche gehen');

    // Form: was nicht geht.
    assertEq(err(normalizeVoucherAlId('AL--7')), 'invalid', '18 zwei hintereinander → ab');
    assertEq(err(normalizeVoucherAlId('AL-7-')), 'invalid', '18 am Ende → ab');
    assertEq(err(normalizeVoucherAlId('AL-ST26--7')), 'invalid', '18 zwei mittendrin → ab');
    assertEq(err(normalizeVoucherAlId('AL-ST 26')), 'invalid', '18 Leerzeichen bleibt unmöglich');

    // 1431g: Personen und Häuser gleich — jede Sorte kann jede Form bekommen;
    // welche Art dahintersteht, sagt `kind` in der Vergabe, nicht der Name.
    // Bis 1431g fiel `AL-H-…` hier als „house" durch.
    assertEq(alId(normalizeVoucherAlId('AL-H-ST26')), 'AL-H-ST26', '18 AL-H-… geht von Hand');
    assertEq(alId(normalizeVoucherAlId('H-ST26')), 'H-ST26', '18 H-… auch');
    assertEq(alId(normalizeVoucherAlId('AL-H')), 'AL-H', '18 ein blankes H bleibt möglich');
    assertEq(alId(normalizeVoucherAlId('AL-HH-X')), 'AL-HH-X', '18 HH- ist kein H-');
    assertEq(alId(normalizeVoucherAlId('AL-X-H-Y')), 'AL-X-H-Y', '18 H- mittendrin ist harmlos');

    // Die Länge zählt die GANZE Kennung MIT Bindestrichen (1431g) — angezeigt
    // wird jedes Zeichen.
    const langGenau = 'A' + '-A'.repeat((AL_ID_MAX_LEN - 1) / 2);
    assertEq(langGenau.length, AL_ID_MAX_LEN, '18 (Testdaten: genau am Deckel)');
    assertEq(alId(normalizeVoucherAlId(langGenau)), langGenau, '18 genau am Deckel geht');
    assertEq(err(normalizeVoucherAlId(langGenau + 'A')), 'too_long', '18 darüber → too_long');
    assertEq(alId(normalizeVoucherAlId('AL-H-' + 'A'.repeat(32))).length, 37, '18 die längste Form von vor 1431g passt');

    // Der Wunsch bleibt außen vor.
    assertEq(normalizeWishAlId('AL-MEIN-ID').error, 'invalid', '18 als Wunsch geht der Bindestrich nicht');
    assertEq(normalizeWishAlId('AL-MEINID').core, 'MEINID', '18 ohne ihn schon');

    // ── Die Naht: beide Listen greifen über den Bindestrich hinweg. ────────
    //
    // Ohne das wäre `AL-FU-CK` der Weg an Liste 1 vorbei — an der einen Liste,
    // die nie umgangen werden darf, und zwar an BEIDEN Toren (Anlegen und
    // Einlösen fragen dieselbe Funktion). Gefragt wird darum gegen die
    // geschriebene Form UND gegen dieselbe ohne Bindestriche (`alIdCoreForms`).
    assertEq(alIdWordBlock('AL-FU-CK'), 'blocked', '18 Naht: AL-FU-CK ist gesperrt');
    assertEq(alIdWordBlock('AL-F-U-C-K'), 'blocked', '18 Naht: auch Zeichen für Zeichen zerlegt');
    assertEq(alIdWordBlock('AL-ST26-FUCK'), 'blocked', '18 Naht: auch hinter einem harmlosen Stück');
    assertEq(alIdWordBlock('AL-AREG-O'), 'reserved', '18 Naht: Liste 2 genauso');
    assertEq(alIdEmergencyReserved('AL-NOT-RUF')?.word, 'NOTRUF', '18 Naht: und die Notfall-Namen (R3)');
    assertEq(alIdSwapHit('AL-FU-CK')?.word, 'FUCK', '18 Naht: der Zwangstausch sieht sie auch');
    // Der Gutschein lehnt sie damit ab, ohne dass dort etwas Eigenes stünde.
    assertEq(normalizeVoucherAlId('AL-FU-CK').error, 'blocked', '18 Naht: der Gutschein weist sie ab');
    // Gegenprobe: die Naht sperrt nicht einfach alles.
    assertEq(alIdWordBlock('AL-ST26-7'), null, '18 eine harmlose Kampagnen-Nummer bleibt frei');
    assertEq(alIdWordBlock('AL-ST26-K'), null, '18 und eine zweite auch');
    // Und die geschriebene Form zählt weiter für sich: ein Muster, das nur die
    // Naht trifft, darf die ungeteilte Nummer nicht plötzlich freigeben.
    assertEq(alIdWordBlock('AL-FUCK'), 'blocked', '18 die ungeteilte Form bleibt gesperrt');
  }

  // ── 19) Die europäischen Zeichen (1342em). ────────────────────────────────
  //
  // `AL-ST26-München` soll gehen — nur beim Gutschein, wie der Bindestrich, und
  // aus demselben Grund. Drei Dinge müssen dabei stimmen, und jedes einzelne
  // wäre für sich ein Loch:
  //
  //   * Gefaltet wird auf den Grundbuchstaben. Ohne das wäre jedes Zeichen der
  //     Weg an beiden Listen vorbei, und `AL-München` und `AL-MUNCHEN` wären
  //     zwei Nummern, die jeder Mensch gleich vorliest.
  //   * Die Faltung wird nicht LÄNGER. `ß`→`SS` wäre naheliegend und falsch:
  //     die Länge des Kerns entscheidet, in welchen Vorrat eine AL-ID fällt.
  //   * Was die Faltung dabei zusammenzieht, holt die AUSGESCHRIEBENE Form
  //     zurück — sonst risse genau die kurze Faltung ein Loch in Liste 1.
  {
    const alId = (r) => r.alId ?? null;
    const err = (r) => r.error ?? null;

    // ── Die Faltung: Zeichen zählt wie Grundbuchstabe. ────────────────────
    assertEq(canonAlId('AL-München'), canonAlId('AL-MUNCHEN'), '19 Ü zählt wie U');
    assertEq(canonAlId('AL-Café'), canonAlId('AL-CAFE'), '19 É zählt wie E');
    assertEq(canonAlId('AL-Şule'), canonAlId('AL-SULE'), '19 Ş zählt wie S');
    // Und danach greift die Crockford-Regel weiter — das ist der Teil, der
    // wirklich schützt: `Ø` wird `O` und damit `0`. Ohne diese Kette stünde
    // `AL-AREGØ` neben `AL-AREG0` und sähe beim Vorlesen genauso aus.
    assertEq(canonAlId('AL-AREGØ'), canonAlId('AL-AREG0'), '19 Ø wird O und damit 0');
    assertEq(canonAlId('AL-Ų'), canonAlId('AL-U'), '19 Ų wird U (und bleibt U)');
    assertEq(canonAlId('AL-Į'), canonAlId('AL-1'), '19 Į wird I und damit 1');
    assertEq(canonAlId('AL-Ł'), canonAlId('AL-1'), '19 Ł wird L und damit 1');

    // ── EIN Zeichen bleibt EIN Zeichen. ───────────────────────────────────
    //
    // Der Rückfall, der sich am ehesten einschleicht: `foldAlIdLatin` erst NACH
    // dem Großschreiben laufen lassen. Dann macht JS aus `ß` ein `SS`, der Kern
    // ist ein Zeichen länger als die AL-ID, die ihn trägt — und eine Nummer
    // rutscht zwischen den Vorräten hin und her.
    assertEq(alIdCore('AL-STRAßE'), 'STRASE', '19 ß faltet auf EIN S');
    assertEq(alIdCore('AL-STRASSE'), 'STRASSE', '19 (Gegenprobe: zwei S bleiben zwei)');
    assertEq(alIdCore('AL-Æ'), 'A', '19 Æ faltet auf EIN A');
    assertEq(alIdCore('AL-Œ'), 'O', '19 Œ faltet auf EIN O');
    assertEq(canonAlId('AL-Œ'), 'A1-0', '19 (und die Crockford-Regel macht daraus 0)');
    for (const ch of AL_ID_LATIN_ZEICHEN) {
      if (alIdCore(`AL-${ch}`).length !== 1) {
        throw new Error(`FAIL 19 Faltung verlängert bei „${ch}": ${alIdCore(`AL-${ch}`)}`);
      }
    }
    console.log(`  ok: 19 kein Zeichen des Satzes verlängert (${AL_ID_LATIN_ZEICHEN.length} geprüft)`);

    // ── Form: was der Gutschein annimmt. ──────────────────────────────────
    assertEq(alId(normalizeVoucherAlId('AL-ST26-München')), 'AL-ST26-München', '19 Zeichen im Kern gehen');
    assertEq(alId(normalizeVoucherAlId('AL-Grüße')), 'AL-Grüße', '19 die Schreibweise bleibt stehen');
    assertEq(alId(normalizeVoucherAlId('AL-Škoda')), 'AL-Škoda', '19 auch tschechische Zeichen');
    assertEq(alId(normalizeVoucherAlId('AL-Sønder')), 'AL-Sønder', '19 auch nordische');
    // Jedes Zeichen des Satzes muss durchkommen — sonst stünde in der Tabelle
    // eines, für das es eine Faltung, aber keinen Weg herein gibt.
    let abgelehnt = [...AL_ID_LATIN_ZEICHEN].filter((ch) => normalizeVoucherAlId(`AL-ST26-${ch}`).error);
    assertEq(abgelehnt.join(''), '', '19 jedes Zeichen des Satzes kommt durch');

    // ── Nicht-lateinische Schriften bleiben draußen. ──────────────────────
    //
    // Die harte Grenze neben `AL-H-`. Das kyrillische `А` ist vom lateinischen
    // nicht zu unterscheiden; wer damit `AL-АREGO` anlegen könnte, sähe aus wie
    // wir, und niemand sähe es am Bildschirm.
    assertEq(err(normalizeVoucherAlId('AL-\u0410REGO')), 'invalid', '19 kyrillisches А → ab');
    assertEq(err(normalizeVoucherAlId('AL-\u0391REGO')), 'invalid', '19 griechisches Α → ab');
    assertEq(err(normalizeVoucherAlId('AL-\u041C\u0418\u0420')), 'invalid', '19 ganz kyrillisch → ab');
    assertEq(err(normalizeVoucherAlId('AL-Þor')), 'invalid', '19 Þ steht nicht im Satz → ab');
    assertEq(err(normalizeVoucherAlId('AL-\u4E2D')), 'invalid', '19 chinesisch → ab');
    // Gegenprobe, damit die Grenze nicht einfach alles ablehnt.
    assertEq(alId(normalizeVoucherAlId('AL-AREGO2')), 'AL-AREGO2', '19 (Gegenprobe: lateinisch geht)');

    // ── Zusammengesetzt geschrieben. ──────────────────────────────────────
    //
    // `Ü` kann als EIN Zeichen kommen oder als `U` mit angehängten zwei Punkten.
    // Beides muss durchgehen, gespeichert werden darf nur das eine Zeichen: die
    // SQL-Faltung ersetzt genau dieses. Läge die zerlegte Form in der Datenbank,
    // sähe SQL etwas anderes als JS.
    const zerlegt = 'AL-M' + 'U\u0308' + 'NCHEN';
    assertEq(zerlegt.length, 11, '19 (Testdaten: zerlegt ist ein Zeichen länger)');
    assertEq(alId(normalizeVoucherAlId(zerlegt)), 'AL-MÜNCHEN', '19 zerlegtes Ü wird zusammengesetzt');
    assertEq(alId(normalizeVoucherAlId(zerlegt)).length, 10, '19 und ist danach ein Zeichen kürzer');

    // ── Das getarnte Haus ist seit 1431g kein Fall mehr. ───────────────────
    //
    // Bis dahin fiel `AL-Ħ-PULA` durch, weil es gefaltet `AL-H-PULA` ist. Seit
    // jede Form jeder Sorte gehen darf, gibt es keinen Haus-Raum mehr, in den
    // man sich tarnen könnte; ob zwei Kennungen gefaltet gleich aussehen, zeigt
    // das Werkzeug dem, der vergibt (`al-id-hand.mjs`).
    assertEq(alId(normalizeVoucherAlId('AL-Ħ-BERG')), 'AL-Ħ-BERG', '19 Ħ- am Anfang geht');
    assertEq(canonAlId('AL-Ħ-PULA'), canonAlId('AL-H-PULA'), '19 (gefaltet dieselbe — das zeigt das Werkzeug)');
    assertEq(alId(normalizeVoucherAlId('AL-ĦX')), 'AL-ĦX', '19 Ħ ohne Bindestrich bleibt möglich');
    assertEq(alId(normalizeVoucherAlId('AL-X-Ħ-Y')), 'AL-X-Ħ-Y', '19 Ħ- mittendrin ist harmlos');

    // ── Der Wunsch bleibt außen vor. ──────────────────────────────────────
    assertEq(normalizeWishAlId('AL-MÜNCHEN').error, 'invalid', '19 als Wunsch geht das Zeichen nicht');
    assertEq(normalizeWishAlId('AL-MUNCHEN').core, 'MUNCHEN', '19 ohne Zeichen schon');

    // ── Liste 1 über das Zeichen hinweg: die GEFALTETE Form. ──────────────
    assertEq(alIdWordBlock('AL-AREGÓ'), 'reserved', '19 gefaltet: AL-AREGÓ ist AL-AREGO');
    assertEq(alIdWordBlock('AL-AREGØ'), 'reserved', '19 gefaltet: und AL-AREGØ auch');
    assertEq(alIdWordBlock('AL-FÚCK'), 'blocked', '19 gefaltet: Liste 1 genauso');

    // ── Liste 1 über das Zeichen hinweg: die AUSGESCHRIEBENE Form. ────────
    //
    // Hier hängt es an der kurzen Faltung: `AL-SCHEIß` heißt gefaltet `SCHE1S`
    // und liefe an `*SCHEISS*` vorbei — die Liste schreibt zwei S. Ohne die
    // zweite Form wäre das ein Loch in ausgerechnet der Liste, die nie umgangen
    // werden darf, und zwar an beiden Toren.
    assertEq(alIdWordBlock('AL-SCHEIß'), 'blocked', '19 ausgeschrieben: AL-SCHEIß ist SCHEISS');
    assertEq(alIdWordBlock('AL-scheiß'), 'blocked', '19 ausgeschrieben: auch klein geschrieben');
    assertEq(alIdWordBlock('AL-PIß'), 'blocked', '19 ausgeschrieben: AL-PIß ist PISS');
    assertEq(alIdWordBlock('AL-FÆN'), 'blocked', '19 ausgeschrieben: Æ wird AE (norwegisch)');
    assertEq(alIdWordBlock('AL-JÆVLA'), 'blocked', '19 ausgeschrieben: und noch eins');
    assertEq(normalizeVoucherAlId('AL-SCHEIß').error, 'blocked', '19 der Gutschein weist sie ab');
    // Und die Notfall-Namen (R3) hängen an derselben Form — dänisch und
    // norwegisch schreiben sie mit `Æ`.
    assertEq(alIdEmergencyReserved('AL-HJÆLP')?.word, 'HJAELP', '19 ausgeschrieben: R3 dänisch');
    assertEq(alIdEmergencyReserved('AL-BRANDVÆSEN')?.word, 'BRANDVAESEN', '19 ausgeschrieben: R3 Feuerwehr');
    assertEq(alIdSwapHit('AL-SCHEIß')?.word, 'SCHEISS', '19 der Zwangstausch sieht sie auch');

    // ── Und der Vorrat, der Deutsches umschreibt. ─────────────────────────
    //
    // Die Wortliste schreibt `MUENCHEN`, `KOELN`, `ZUERICH` — gefaltet heißt
    // `MÜNCHEN` aber `MUNCHEN` und stünde nirgends. Beide Formen zusammen
    // decken beide Schreibweisen ab.
    assertEq(alIdWordBlock('AL-MÜNCHEN'), 'reserved', '19 Vorrat: MÜNCHEN trifft MUENCHEN');
    assertEq(alIdWordBlock('AL-KÖLN'), 'reserved', '19 Vorrat: KÖLN trifft KOELN');
    assertEq(alIdWordBlock('AL-ZÜRICH'), 'reserved', '19 Vorrat: ZÜRICH trifft ZUERICH');
    assertEq(alIdWordBlock('AL-KØBENHAVN'), 'reserved', '19 Vorrat: Ø wird OE (dänisch)');
    assertEq(alIdWordBlock('AL-Kärnten'), 'reserved', '19 Vorrat: Ä wird AE');
    // Und die zeichenlose Schreibweise der Liste trifft die gefaltete Form.
    assertEq(alIdWordBlock('AL-ERDVĖS'), 'reserved', '19 Vorrat: ERDVĖS trifft ERDVES (litauisch)');
    assertEq(alIdWordBlock('AL-DZIEŃ'), 'reserved', '19 Vorrat: DZIEŃ trifft DZIEN (polnisch)');

    // ── Gegenproben: die zwei Formen sperren nicht einfach alles. ─────────
    for (const v of ['AL-ST26-München', 'AL-ST26-Grüße', 'AL-ST26-Škoda', 'AL-ST26-Kärnten',
      'AL-Größe', 'AL-Ñuño', 'AL-Sønder']) {
      assertEq(alIdWordBlock(v), null, `19 ${v} bleibt frei`);
    }
  }

  // ── 20) Der offene Gutschein (1342es). ────────────────────────────────────
  //
  // Ein Zettel ohne Nummer, dafür mit einem Muster. Der Unterschied zum festen
  // ist nicht die Technik, sondern WER wählt: bis hierher haben wir die Nummer
  // ausgesucht, ab jetzt der Käufer. Alles, was ein Gutschein sonst sticht, muss
  // deshalb wieder stehen.
  {
    // 1431g: Das Präfix steht GANZ in der Zeile, samt Bindestrich.
    const st = (k) => ({ praefix: 'AL-ST26-', kernMin: AL_ID_OPEN_STUFEN[k].min, kernMax: AL_ID_OPEN_STUFEN[k].max });
    const alId = (r) => r.alId ?? null;
    const err = (r) => r.error ?? null;

    // ── Das Präfix ────────────────────────────────────────────────────────
    // 1431g: Das Präfix ist alles vor der Wahl, jede Vorsilbe oder keine
    // davor — gespeichert samt Bindestrich am Ende.
    assertEq(normalizeVoucherPraefix('ST').praefix, 'ST-', '20 ST ergibt ST-');
    assertEq(normalizeVoucherPraefix('ST-').praefix, 'ST-', '20 ST- auch (ein gespeichertes läuft unverändert durch)');
    assertEq(normalizeVoucherPraefix('AL-ST26').praefix, 'AL-ST26-', '20 AL-ST26 ergibt AL-ST26-');
    assertEq(normalizeVoucherPraefix('AL-2027').praefix, 'AL-2027-', '20 Bindestrich im Präfix geht');
    assertEq(normalizeVoucherPraefix('H').praefix, 'H-', '20 H ist ein Präfix wie jedes andere');
    // Das blanke Präfix des Zählers nicht — das wäre der Vorrat (AL-1 …).
    assertEq(normalizeVoucherPraefix('AL').error, 'counter', '20 AL allein → ab');
    assertEq(normalizeVoucherPraefix('al-').error, 'counter', '20 auch klein und mit Strich');
    assertEq(normalizeVoucherPraefix('AL-H').error, 'counter', '20 AL-H allein → ab');
    assertEq(normalizeVoucherPraefix('ST 26').error, 'invalid', '20 Leerzeichen → ab');
    assertEq(normalizeVoucherPraefix('\u0410REGO').error, 'invalid', '20 kyrillisch → ab');
    assertEq(normalizeVoucherPraefix('').error, 'invalid', '20 leer → ab');
    assertEq(normalizeVoucherPraefix('-').error, 'invalid', '20 nur ein Strich → ab');
    assertEq(normalizeVoucherPraefix('ST-FUCK').error, 'blocked', '20 Schimpfwort im Präfix → ab');
    // Europäische Zeichen gehen auch im Präfix (1342em gilt hier genauso).
    assertEq(normalizeVoucherPraefix('Grün').praefix, 'Grün-', '20 Zeichen gehen auch im Präfix');
    // Ein fremdes Präfix trägt die Wahl ohne AL- davor.
    assertEq(normalizeOpenVoucherWish('Lisa', { praefix: 'ST-', kernMin: 4, kernMax: 4 }).alId, 'ST-Lisa', '20 ST- und Lisa ergibt ST-Lisa');

    // ── Die Länge IST die verkaufte Stufe ─────────────────────────────────
    assertEq(alId(normalizeOpenVoucherWish('7', st('1'))), 'AL-ST26-7', '20 ein Zeichen bei Stufe 1');
    assertEq(err(normalizeOpenVoucherWish('77', st('1'))), 'wrong_length', '20 zwei bei Stufe 1 → ab');
    assertEq(alId(normalizeOpenVoucherWish('Lisa', st('4'))), 'AL-ST26-Lisa', '20 vier bei Stufe 4');
    assertEq(err(normalizeOpenVoucherWish('Lis', st('4'))), 'wrong_length', '20 drei bei Stufe 4 → ab');
    assertEq(err(normalizeOpenVoucherWish('Lisas', st('4'))), 'wrong_length', '20 fünf bei Stufe 4 → ab');
    // „Ab fünf" hat keine eigene Obergrenze — nach oben deckelt die Länge einer
    // ganzen AL-ID. Eine zweite Grenze hier wäre eine, die man vergisst.
    assertEq(alId(normalizeOpenVoucherWish('Nordwind', st('5+'))), 'AL-ST26-Nordwind', '20 acht Zeichen bei „ab fünf"');
    assertEq(err(normalizeOpenVoucherWish('Nord', st('5+'))), 'wrong_length', '20 vier bei „ab fünf" → ab');
    assertEq(err(normalizeOpenVoucherWish('A'.repeat(40), st('5+'))), 'too_long', '20 vierzig → too_long');
    // Das Nachziehen alter Zeilen (vor 1431g: nur das Stück hinter `AL-`) —
    // gegen eine echte Tabelle, zweimal hintereinander.
    {
      const mdb = new Database(':memory:');
      mdb.exec(`CREATE TABLE al_id_vouchers (code TEXT PRIMARY KEY, al_id TEXT, created_at TEXT, redeemed_at TEXT, praefix TEXT, kern_min INTEGER, kern_max INTEGER)`);
      const ins = mdb.prepare(`INSERT INTO al_id_vouchers (code, al_id, created_at, praefix) VALUES (?, ?, 'x', ?)`);
      ins.run('A', null, 'ST26'); ins.run('B', null, 'ST-'); ins.run('C', 'AL-X', null);
      mdb.exec(openVoucherLeadSql); mdb.exec(openVoucherLeadSql);
      const lese = (c) => mdb.prepare(`SELECT praefix FROM al_id_vouchers WHERE code = ?`).get(c).praefix;
      assertEq(lese('A'), 'AL-ST26-', '20 alte Zeile: ST26 wird AL-ST26-, auch nach dem zweiten Lauf');
      assertEq(lese('B'), 'ST-', '20 neue Zeile bleibt unberührt');
      assertEq(lese('C'), null, '20 fester Gutschein bleibt ohne Präfix');
      mdb.close();
    }
    assertEq(err(normalizeOpenVoucherWish('', st('4'))), 'wrong_length', '20 gar nichts → ab');
    // Gezählt wird die WAHL, nicht der ganze Kern — das Präfix gehört uns.
    assertEq(alId(normalizeOpenVoucherWish('7', st('1'))).length, 'AL-ST26-7'.length, '20 (das Präfix zählt nicht mit)');

    // ── Beide Listen gelten, und zwar ungebrochen ─────────────────────────
    for (const [wahl, was] of [['FUCK', 'Liste 1'], ['TEAM', 'wir selbst'], ['HELP', 'Hilfe-Wort']]) {
      assertEq(err(normalizeOpenVoucherWish(wahl, st('4'))), 'blocked', `20 ${wahl} abgelehnt (${was})`);
    }
    assertEq(err(normalizeOpenVoucherWish('NOTRUF', st('5+'))), 'blocked', '20 NOTRUF abgelehnt (R3)');
    assertEq(err(normalizeOpenVoucherWish('AREGOLAND', st('5+'))), 'blocked', '20 und wir selbst auch');

    // ── Der Vorrat bleibt erreichbar — aus der BREITE, nicht aus einer Ausnahme
    //
    // Ein Vorrat-Wort steht exakt da und trifft nur eine AL-ID, die genau dieses
    // Wort IST; mit Präfix davor ist sie das nicht mehr. Ein Schutz-Muster steht
    // breit und trifft überall. Im Code steht dafür KEINE einzige Zeile — es
    // fällt aus 1100e. Genau deshalb steht es hier: sonst hielte es jemand für
    // Zufall und baute beim nächsten Mal eine Ausnahme.
    assertEq(alId(normalizeOpenVoucherWish('MUENCHEN', st('5+'))), 'AL-ST26-MUENCHEN', '20 Vorrat mit Präfix geht');
    assertEq(alIdWordBlock('AL-MUENCHEN'), 'reserved', '20 (blank ist dieselbe Stadt reserviert)');
    assertEq(alIdWordBlock('AL-ST26-NOTRUF'), 'reserved', '20 (ein breites Muster trifft auch hinter dem Präfix)');

    // ── R3 steht über einem Freibrief ─────────────────────────────────────
    //
    // Der Freibrief ist die Ausnahme „diese Nummer darf trotz Muster vergeben
    // werden" — bei den Notfall-Namen darf es sie nicht geben (R3 ist von außen
    // bindend, G1). Gefragt wird deshalb VOR ihm; andersherum hinge ein
    // Notfall-Name an einem Datenbank-Eintrag.
    const allesFrei = { exempt: () => true };
    assertEq(err(normalizeOpenVoucherWish('NOTRUF', { ...st('5+'), ...allesFrei })), 'blocked',
      '20 NOTRUF bleibt gesperrt, auch mit Freibrief');
    assertEq(err(normalizeOpenVoucherWish('POLIZEI', { ...st('5+'), ...allesFrei })), 'blocked',
      '20 POLIZEI genauso');
    // 2912ab: and on the open path no Freibrief counts at all — the buyer types
    // the number, and a registered name must not go to whoever types it first.
    // (It reaches its holder by a FIXED voucher.)
    assertEq(err(normalizeOpenVoucherWish('TEAMS', { ...st('5+'), ...allesFrei })), 'blocked',
      '20 ein reservierter Name bleibt auf dem offenen Weg gesperrt, auch mit Freibrief');

    // ── Form ──────────────────────────────────────────────────────────────
    assertEq(err(normalizeOpenVoucherWish('-abcd', st('5+'))), 'invalid', '20 Bindestrich am Anfang → ab');
    assertEq(err(normalizeOpenVoucherWish('abcd-', st('5+'))), 'invalid', '20 am Ende → ab');
    assertEq(err(normalizeOpenVoucherWish('ab--cd', st('5+'))), 'invalid', '20 zwei hintereinander → ab');
    assertEq(err(normalizeOpenVoucherWish('\u0410BCDE', st('5+'))), 'invalid', '20 kyrillisch → ab');
    assertEq(alId(normalizeOpenVoucherWish('München', st('5+'))), 'AL-ST26-München', '20 Zeichen gehen (1342em)');
    // Ein Bindestrich MITTENDRIN ist erlaubt — auch in der Wahl.
    assertEq(alId(normalizeOpenVoucherWish('A-B-C', st('5+'))), 'AL-ST26-A-B-C', '20 Bindestrich mittendrin geht');
    // Ohne Präfix gibt es keinen offenen Gutschein: er wäre ein Weg in den
    // blanken Vorrat, und die 33 einstelligen Nummern sollen dort bleiben.
    assertEq(err(normalizeOpenVoucherWish('ABCDE', { kernMin: 5, kernMax: null })), 'invalid', '20 ohne Präfix → ab');
  }

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
} finally {
  process.exit(failed ? 1 : 0);
}
