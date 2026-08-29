// Korrektheits-Regression Aufgabe 1342fb — die oeffentliche Seite `/al-id-regeln`.
//
// Worum es geht: Bei Startnext steht unter jedem der fuenf Dankeschoens ein Link
// auf „was darf ich mir als AL-ID nehmen". Wer dort klickt, hat noch kein Konto
// und keine App — die Hilfe IN der App (BedienungTab) erreicht ihn nicht, sie
// haengt an einem Konto und filtert zusaetzlich nach FSK-Stufe. Also gibt es
// diese eine Seite ohne Anmeldung.
//
// Sie ist ERZEUGT, nicht abgelegt: der Rumpf entsteht beim Bauen aus
// `public/bedienung/2 Mein Konto Bedienung.md`, Abschnitt „Deine AL-ID
// aussuchen". Damit kann sie nicht wegdriften — es gibt keinen zweiten Text,
// den jemand mitpflegen muesste.
//
// WAS HIER STILL KAPUTTGEHEN KANN, und darum steht der Lauf im Gate:
//
//   * Der Abschnitt wird in der Bedienung umbenannt → die Seite waere LEER.
//     Der Bau wirft dann zwar, aber nur, wenn ihn jemand ausloest; der Lauf
//     merkt es sofort.
//   * Der `location =`-Block in nginx faellt weg → der Pfad faellt in den
//     Kuerzel-Rueckfall, und der Kaeufer liest „Diese Seite existiert nicht" —
//     mit HTTP 200. Genau dieser Fehler lag beim Impressum jahrelang da (1420).
//   * Das Kuerzel ist nicht gesperrt → jemand beantragt ein Haus `al-id-regeln`
//     und bekommt eine Adresse, die seine Seite nie ausliefert.
//
// Lauf: node tests/al-id-regeln-seite.smoke.mjs
//
// WO ER LÄUFT: im Deploy-Gate, Phase 1 (eigener Eintrag in
// `tests/core-flows-gate.sh`). Netzlos und datenbankfrei — er liest vier Dateien
// und ruft den Erzeuger auf, darum gate-tauglich und in unter einer Sekunde
// durch.

import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  QUELL_DATEI, QUELL_ABSCHNITT, SEITEN_PFAD,
  abschnittHolen, markdownZuHtml, seiteBauen,
} from '../scripts/al-id-regeln-seite.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repo = resolve(__dirname, '..');
const lies = (p) => readFileSync(resolve(repo, p), 'utf-8');

let failed = false;
function ok(bedingung, label) {
  if (bedingung) { console.log(`  ok: ${label}`); return; }
  console.error(`  FAIL: ${label}`);
  failed = true;
}
function wirft(fn, label) {
  let geworfen = false;
  try { fn(); } catch { geworfen = true; }
  ok(geworfen, label);
}

try {
  const markdown = lies(QUELL_DATEI);
  const seite = seiteBauen(markdown);

  // ── 1) Die Quelle traegt den Abschnitt. ───────────────────────────────────
  console.log('1) Quelle');
  ok(markdown.includes(`### ${QUELL_ABSCHNITT}`),
    `1 Bedienung hat den Abschnitt „${QUELL_ABSCHNITT}"`);
  wirft(() => abschnittHolen(markdown, 'Gibt es nicht'),
    '1 ein fehlender Abschnitt wirft, statt leer zu liefern');

  // ── 2) Die Seite traegt die Aussagen, wegen derer es sie gibt. ────────────
  // Nicht „irgendein Text ist da", sondern die Regeln selbst. Faellt eine
  // heraus, kauft jemand eine Stufe unter falscher Annahme.
  console.log('2) Inhalt');
  for (const [nadel, was] of [
    ['fünf Zeichen', 'die Mindestlaenge'],
    ['Schimpfwörter', 'die Schimpfwort-Liste'],
    ['freigehaltene', 'die freigehaltenen Woerter'],
    ['Fremde Namen', 'fremde Namen'],
    ['24 Stunden', 'die Sperrfrist'],
    ['Gutschein', 'was ein Gutschein sticht'],
  ]) {
    ok(seite.includes(nadel), `2 die Seite nennt ${was}`);
  }
  ok(/<code>AL-Lisa<\/code>/.test(seite), '2 Beispiele stehen als Code, nicht als Backticks');

  // ── 3) Kein rohes Markdown durchgerutscht. ────────────────────────────────
  // Der haessliche Fall: die Umwandlung greift nicht mehr, und auf der Seite
  // eines Kaeufers steht `**Was geht**` woertlich.
  console.log('3) Umwandlung');
  const rumpf = seite.slice(seite.indexOf('<main'));
  ok(!rumpf.includes('**'), '3 kein `**` im Rumpf');
  ok(!/^\s*\* /m.test(rumpf), '3 kein `* ` am Zeilenanfang im Rumpf');
  ok(!rumpf.includes('`'), '3 kein Backtick im Rumpf');
  ok(rumpf.includes('<ul>') && rumpf.includes('<li>'), '3 Aufzaehlungen sind Listen');
  ok(rumpf.includes('<strong>'), '3 Fettes ist <strong>');

  // ── 4) Unbekannte Formen werden laut, nicht durchgereicht. ────────────────
  // Ohne das stuende eines Tages `[hier klicken](…)` woertlich auf der Seite.
  console.log('4) Unbekannte Formen');
  wirft(() => markdownZuHtml('Ein [Link](https://example.org) mittendrin.'),
    '4 ein Link wirft');
  wirft(() => markdownZuHtml('| Tabelle | zwei |'), '4 eine Tabelle wirft');
  wirft(() => markdownZuHtml('1. Nummeriert'), '4 eine nummerierte Liste wirft');
  ok(markdownZuHtml('Ganz **normaler** Text mit `Code`.').includes('<p>'),
    '4 Bekanntes geht weiterhin durch (Gegenprobe)');

  // ── 5) Fremdes Markup wird entschaerft. ───────────────────────────────────
  // Die Quelle ist unsere eigene Doku — aber sie wird von Menschen getippt, und
  // ein `<` darin darf die Seite nicht aufmachen.
  console.log('5) Escaping');
  const boese = markdownZuHtml('Ein <script>alert(1)</script> im Text.');
  ok(!boese.includes('<script>'), '5 <script> steht nicht als Markup da');
  ok(boese.includes('&lt;script&gt;'), '5 sondern escaped');

  // ── 6) nginx liefert den Pfad wirklich aus. ───────────────────────────────
  // Fehlt der Block, faellt der Pfad in den Kuerzel-Rueckfall: „Diese Seite
  // existiert nicht" mit HTTP 200 (1420).
  console.log('6) nginx');
  const conf = lies('deploy/nginx/aregoland.conf');
  ok(conf.includes(`location = /${SEITEN_PFAD} {`), '6 location = /al-id-regeln');
  ok(conf.includes(`location = /${SEITEN_PFAD}/ {`), '6 location = /al-id-regeln/ (mit Schraegstrich)');
  ok(conf.includes(`try_files /${SEITEN_PFAD}.html =404`), '6 try_files auf die erzeugte Datei');

  // ── 7) Das Kuerzel ist als Haus-Adresse gesperrt. ─────────────────────────
  // Beide Listen: die Selbstbedienung prueft RESERVED, der Weg von Hand
  // SHADOWED. Fehlt eine, bekommt jemand eine tote Adresse.
  console.log('7) Haus-Kuerzel gesperrt');
  const server = lies('signaling-server/server.js');
  const reserved = server.slice(server.indexOf('const RESERVED_URL_SLUGS'));
  ok(reserved.slice(0, reserved.indexOf(']')).includes(`'${SEITEN_PFAD}'`),
    '7 in RESERVED_URL_SLUGS');
  const shadowed = server.slice(server.indexOf('const SHADOWED_URL_SLUGS'));
  ok(shadowed.slice(0, shadowed.indexOf(']')).includes(`'${SEITEN_PFAD}'`),
    '7 in SHADOWED_URL_SLUGS');

  // ── 8) Der Bau legt die Seite wirklich ab. ────────────────────────────────
  console.log('8) Bau');
  const vite = lies('vite.config.ts');
  // NUR die Plugin-Liste ansehen, nicht die ganze Datei. Sonst trifft die Suche
  // die Funktionsdefinition („function alIdRegelnSeitePlugin(): Plugin") — die
  // steht weit oben, und der Reihenfolge-Vergleich waere IMMER wahr. Genau so
  // gemessen: der Wächter blieb gruen, obwohl das Plugin ans Ende verschoben
  // war (0 von 5 statt 5 von 5).
  const listeAb = vite.indexOf('\n  plugins: [');
  ok(listeAb !== -1, '8 die Plugin-Liste ist auffindbar');
  const liste = vite.slice(listeAb, vite.indexOf('\n  ],', listeAb));
  ok(liste.includes('alIdRegelnSeitePlugin()'), '8 das Plugin ist registriert');
  ok(liste.indexOf('alIdRegelnSeitePlugin()') < liste.indexOf('oeffentlicheSeiteDevPlugin()'),
    '8 und steht VOR oeffentlicheSeiteDevPlugin (sonst schreibt das den Pfad um)');
} catch (e) {
  console.error('FAIL (Ausnahme):', e.message);
  failed = true;
}

console.log(failed ? '\nROT' : '\nALL PASS');
process.exit(failed ? 1 : 0);
