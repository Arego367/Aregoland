#!/usr/bin/env node
/**
 * Liegt jedes Modul, das der Signaling-Container beim Start braucht, auch IM
 * Image? (Deckblatt 1796)
 *
 * ANLASS, gemessen. `signaling-server/Dockerfile` zaehlt die Laufzeit-Module
 * EINZELN in einer COPY-Zeile auf, statt `COPY . .` zu machen — das ist gewollt
 * (schlankes Image, nichts Ungeprueftes drin). Der Preis: wer ein Modul anlegt,
 * es aus server.js importiert und beides sauber committet, hat trotzdem ein
 * Image, in dem die Datei fehlt. Node merkt das erst beim Start, im Deploy, auf
 * dem Server — nicht beim Bauen und nicht beim Testen.
 *
 * Am 09.09.2026 ist genau das passiert: `transfer-approval.js` fehlte in der
 * COPY-Zeile. Der PROD-Container lief von 06:03:30 bis 13:35:19 UTC in einer
 * Absturzschleife — 7 h 32 min, 14193 ERR_MODULE_NOT_FOUND-Zeilen im Journal,
 * Neustart-Zaehler zuletzt 4726, Port 3001 nahm nichts mehr an. Das Gate war die ganze Zeit gruen
 * ODER aus anderen Gruenden rot; ueber DIESEN Fehler hat es nie etwas gesagt.
 *
 * Im Dockerfile stand seit jeher ein Kommentar, der genau davor warnt. Er hat es
 * nicht verhindert — ein Verbot ist kein Schutz (S12). Darum diese Wache.
 *
 * WAS GEPRUEFT WIRD — das Ergebnis, nicht ein Anzeichen: die transitive Huelle
 * der LOKALEN Importe ab dem Einstiegspunkt des Containers muss vollstaendig in
 * der COPY-Zeile stehen. Beide Seiten werden abgeleitet, keine ist getippt:
 *   * der Einstiegspunkt aus der CMD-Zeile des Dockerfiles,
 *   * die Huelle aus den import/require-Zeilen der Quelldateien,
 *   * die Liste aus der COPY-Zeile.
 * Dadurch haelt die Wache jede Umbenennung aus und faellt trotzdem, sobald ein
 * gebrauchtes Modul fehlt.
 *
 * WARUM NICHT UEBER DEN DOKUMENT-TEXT GESUCHT WIRD: der Kommentar ueber der
 * COPY-Zeile NENNT inzwischen den Dateinamen, an dem das hier aufgefallen ist.
 * Ein `grep` ueber das Dockerfile faende ihn dort und waere gruen, waehrend die
 * Datei aus der COPY-Zeile fehlt — die eigene Begruendung erfuellt sonst die
 * Zusicherung. Gelesen werden darum ausschliesslich Zeilen, die wirklich COPY
 * sind; Kommentarzeilen fliegen vorher raus.
 *
 * KEIN STILLES GRUEN. Faellt die Ableitung selbst aus — Dockerfile weg, keine
 * CMD-Zeile, keine COPY-Zeile, Einstiegspunkt nicht lesbar, oder die Huelle
 * bleibt verdaechtig klein — wird der Lauf ROT mit genau dieser Ansage, statt
 * mit einer leeren Menge zu bestehen. Eine Abwesenheits-Pruefung ohne Anker ist
 * an einem leeren Baum trivial wahr.
 *
 * GEMESSEN (09.09.2026, je 5 Laeufe, gegen den reparierten Stand). Die Wache hat
 * SECHS Halte; zu jedem gehoert ein eigener Mutant, der genau DORT stirbt —
 * sonst belegen zwei Mutanten denselben Halt und der Rest bleibt ungemessen:
 *   M0  unveraendert                        → 0/5 rot
 *   M1  transfer-approval.js aus COPY raus  → 5/5 rot, Halt F (Liste unvollstaendig)
 *   M2  db.js aus COPY raus                 → 5/5 rot, Halt F
 *   M3  websocket-server.js aus COPY raus   → 5/5 rot, Halt F
 *   M4  CMD-Zeile entfernt                  → 5/5 rot, Halt B (kein Einstieg)
 *   M5  CMD ohne Startdatei                 → 5/5 rot, Halt C (CMD unlesbar)
 *   M6  alle COPY-Zeilen entfernt           → 5/5 rot, Halt A (keine Liste)
 *   M7  Einstieg auf ein kleines Modul      → 5/5 rot, Halt D (Anker)
 *   M8  Import zeigt ins Leere, steht aber
 *       in der COPY-Zeile                   → 5/5 rot, Halt E
 *   M9  ALLE Module durchgehend umbenannt
 *       (Datei + Importe + COPY-Zeile)      → 0/5 rot  ← GRUEN-MUTANT
 *
 * M9 ist der wichtigste: er macht den Umbau, bei dem NICHTS kaputt ist. Wird die
 * Wache davon rot, zeigt sie auf Namen statt auf die Zusicherung und gehoert
 * umgeschrieben, bevor sie ins Gate darf.
 *
 * M8 HAT EINEN ECHTEN BEFUND GELIEFERT und steht deshalb hier: er war zuerst
 * 0 von 5 rot. Grund war die Wache, nicht der Mutant — die Muster-Liste kannte
 * `from './x'`, `import('./x')` und `require('./x')`, aber nicht den blanken
 * Seiteneffekt-Import `import './x.js';`. Den loest Node beim Start genauso auf.
 * Ohne M8 waere die Luecke unentdeckt ins Gate gegangen. Heute gibt es im Ordner
 * keinen einzigen blanken Import (gemessen: 0) — die Luecke war also nicht
 * sichtbar, sondern nur da.
 *
 * NICHT GEMESSEN und ehrlich dazu: die Wache liest den Quelltext, sie fuehrt ihn
 * nicht aus. Ein Modulname, der zur Laufzeit zusammengesetzt wird
 * (`import('./' + name + '.js')`), steht in keinem Muster und faellt durch. Das
 * ist der bekannte Rest; er waechst nicht von selbst, weil so ein Aufruf im
 * Ordner heute nicht vorkommt.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ORDNER = 'signaling-server';
const DOCKERFILE = join(ORDNER, 'Dockerfile');

const fehler = [];
const rot = (satz) => { fehler.push(satz); };

if (!existsSync(DOCKERFILE)) {
  console.error(`✗ ${DOCKERFILE} gibt es nicht — die Wache kann nichts messen.`);
  process.exit(1);
}

// Nur echte Anweisungszeilen. Kommentarzeilen fliegen raus, sonst erfuellt die
// Begruendung ueber der COPY-Zeile die Zusicherung, die sie begruendet.
const anweisungen = readFileSync(DOCKERFILE, 'utf8')
  .split('\n')
  .map((z) => z.trim())
  .filter((z) => z.length > 0 && !z.startsWith('#'));

// ── Einstiegspunkt aus CMD ──────────────────────────────────────────────────
const cmdZeile = anweisungen.find((z) => z.startsWith('CMD'));
if (!cmdZeile) rot('Das Dockerfile hat keine CMD-Zeile — der Einstiegspunkt ist nicht ableitbar.');
const einstieg = cmdZeile
  ? (cmdZeile.match(/["']([^"']+\.(?:js|mjs|cjs))["']/) || [])[1]
  : undefined;
if (cmdZeile && !einstieg) rot(`Aus der CMD-Zeile laesst sich keine Startdatei lesen: ${cmdZeile}`);

// ── Kopier-Liste aus den COPY-Zeilen ────────────────────────────────────────
// Nur Zeilen, die aus dem Baukontext kopieren (`--from=` holt aus einer anderen
// Stufe, das sind die node_modules und nicht unsere Module).
const kopiert = new Set();
let copyZeilen = 0;
for (const z of anweisungen) {
  if (!z.startsWith('COPY') || z.includes('--from=')) continue;
  copyZeilen += 1;
  for (const stueck of z.split(/\s+/).slice(1)) {
    if (/\.(js|mjs|cjs)$/.test(stueck)) kopiert.add(stueck);
  }
}
// Fehlt sie ganz, ist die Liste nicht ableitbar. Dann wird NUR das gemeldet und
// nicht zusaetzlich die komplette Huelle als "fehlend" ausgeschuettet — sonst
// stuenden zwei Befunde nebeneinander, von denen einer nur Rauschen ist.
const listeFehlt = copyZeilen === 0;
if (listeFehlt) rot('Keine einzige COPY-Zeile aus dem Baukontext gefunden — die Liste ist nicht ableitbar.');

// ── Transitive Huelle der lokalen Importe ───────────────────────────────────
// Vier Formen, und die vierte ist die, die beim Bauen dieser Wache gefehlt hat:
// ein blanker Seiteneffekt-Import (`import './x.js';`) hat kein `from` und keine
// Klammer. Node loest ihn beim Start genauso auf wie jeden anderen — die Wache
// haette ihn uebersehen und das fehlende Modul durchgewinkt. Gefunden hat es der
// Mutant M8 (Import zeigt ins Leere), der ohne diese Zeile 0 von 5 rot war.
const MUSTER = [
  /\bfrom\s+['"]\.\/([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]\.\/([^'"]+)['"]/g,
  /\brequire\s*\(\s*['"]\.\/([^'"]+)['"]/g,
  /(?:^|[;\n])\s*import\s+['"]\.\/([^'"]+)['"]/g,
];
const gebraucht = new Set();
const nichtLesbar = [];
if (einstieg) {
  const offen = [einstieg];
  while (offen.length > 0) {
    const datei = offen.pop();
    if (gebraucht.has(datei)) continue;
    gebraucht.add(datei);
    const pfad = join(ORDNER, datei);
    if (!existsSync(pfad)) { nichtLesbar.push(datei); continue; }
    const quelle = readFileSync(pfad, 'utf8');
    for (const muster of MUSTER) {
      muster.lastIndex = 0;
      let treffer;
      while ((treffer = muster.exec(quelle)) !== null) {
        const ziel = treffer[1];
        if (/\.(js|mjs|cjs)$/.test(ziel) && !gebraucht.has(ziel)) offen.push(ziel);
      }
    }
  }
}

// ── Anker: hat die Ableitung ueberhaupt etwas gesehen? ──────────────────────
// Ohne diesen Halt waere die Pruefung an einem kaputten Baum trivial bestanden:
// eine leere Huelle enthaelt nichts, was fehlen koennte.
const MINDESTENS = 5;
const huelleZuKlein = Boolean(einstieg) && gebraucht.size < MINDESTENS;
if (huelleZuKlein) {
  rot(`Die Import-Huelle ab ${einstieg} umfasst nur ${gebraucht.size} Datei(en) — das ist zu wenig, um `
    + 'glaubhaft zu sein. Eher ist die Ableitung kaputt als der Server so klein. Darum rot statt gruen.');
}
if (nichtLesbar.length > 0) {
  rot(`Diese importierten Dateien gibt es im Baum gar nicht: ${nichtLesbar.join(', ')} — `
    + 'der Container koennte damit ohnehin nicht starten.');
}

// ── Das eigentliche Urteil ──────────────────────────────────────────────────
// Nur wenn die Liste ueberhaupt ableitbar war; sonst waere jedes Modul "fehlend"
// und der echte Befund ginge in der Aufzaehlung unter.
const fehlend = listeFehlt ? [] : [...gebraucht].filter((f) => !kopiert.has(f)).sort();
if (fehlend.length > 0) {
  rot(`Diese Module braucht der Container beim Start, aber die COPY-Zeile im Dockerfile fuehrt sie NICHT:\n`
    + fehlend.map((f) => `      ${f}`).join('\n')
    + `\n\n   Ohne sie startet der Container gar nicht (ERR_MODULE_NOT_FOUND) — und zwar\n`
    + `   erst im Deploy auf dem Server, nicht hier. Trag sie in die COPY-Zeile in\n`
    + `   ${DOCKERFILE} ein, dann ist der Lauf gruen.`);
}

if (fehler.length > 0) {
  console.error('');
  console.error('✗ SIGNALING-IMAGE UNVOLLSTAENDIG');
  for (const f of fehler) console.error(`   ${f}`);
  console.error('');
  process.exit(1);
}

console.log(`✓ Signaling-Image vollstaendig: alle ${gebraucht.size} lokalen Module ab ${einstieg} stehen in der COPY-Zeile `
  + `(${kopiert.size} Eintraege).`);
