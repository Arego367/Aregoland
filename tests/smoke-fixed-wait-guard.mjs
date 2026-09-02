#!/usr/bin/env node
/**
 * Vorab-Wache: keine feste Wartezeit als letzte Schranke vor einer Pruefung in
 * den Node-Smokes (`tests/*.mjs`).
 *
 * WARUM ES DIESE WACHE GIBT
 *
 * Eine Zeile der Bauform
 *
 *     await new Promise((r) => setTimeout(r, 30));
 *     expect('…', gesendet.length, 1);
 *
 * misst nicht die Zusicherung, sondern die Geschwindigkeit der Maschine. Kommt
 * das Ergebnis spaeter, liest die Pruefung `undefined` oder eine zu kleine Zahl
 * — nicht „falsch", sondern „noch nicht da". Sie faellt also genau dann um,
 * wenn viel los ist, und ist allein gruen. Ein solcher Eintrag in Phase 1
 * bricht die Phase ab: der Rest des Gates laeuft gar nicht mehr, und der Deploy
 * steht fuer ALLE.
 *
 * Es ist keine Einzelfall-Beobachtung, sondern eine Klasse — vier Fundstellen
 * in vier Wochen, jede einzeln als Deploy-Stopper aufgefallen, bevor jemand
 * den gemeinsamen Nenner sah (1502, 1539, 1539d, 1558). Gemessen bei der
 * Reparatur, dieselbe Last, 16 Kerne, 8 Laeufe parallel:
 *
 *     tests/desktop-cloud-relay.smoke.mjs      alt 8 von 8 rot   neu 0 von 16 rot
 *     tests/space-cloud-cross-owner.smoke.mjs  alt 2 von 8 rot   neu 0 von 16 rot
 *
 * DIE REGEL
 *
 * Zwischen einer festen Wartezeit und der naechsten `expect(...)`-Zeile muss
 * eine ablesbare Schranke stehen — ein Warten auf den ZUSTAND (`while (… < n)`
 * ueber dem beobachteten Wert), nicht auf die Uhr.
 *
 * Nicht verboten ist die feste Wartezeit als solche: Nur die Stelle direkt vor
 * einer Pruefung zaehlt. Eine Wartezeit als Poll-Intervall INNERHALB einer
 * Warte-Schleife ist genau die richtige Bauform und wird nicht angefasst.
 *
 * BENANNTE AUSNAHME
 *
 * Es gibt einen Fall, in dem eine feste Wartezeit wirklich richtig ist: wenn
 * bewiesen werden soll, dass etwas NICHT passiert. Auf einen Zustand, der nie
 * eintritt, kann man nicht warten. Dafuer gibt es denselben Marker wie bei der
 * Playwright-Wache — direkt ueber der Zeile, mit Grund:
 *
 *     // feste-wartezeit-ok: belegt, dass der Abgleich NICHT von selbst anspringt
 *     await new Promise((r) => setTimeout(r, 1000));
 *
 * Ohne Grund hinter dem Doppelpunkt zaehlt der Marker nicht.
 *
 * Der Marker ist aber die ZWEITE Wahl. Ein Ausbleiben laesst sich meistens auch
 * ohne Uhr belegen — durch einen ZAUN: eine spaetere, positive Beobachtung, auf
 * die sich warten laesst, und danach die Feststellung, dass nichts
 * dazwischengekommen ist („genau ein Eintrag"). So sind die vier Fundstellen
 * oben geloest worden, ohne eine einzige Ausnahme zu brauchen.
 *
 * WIE WEIT DIE WACHE REICHT
 *
 * Sie liest Text, sie fuehrt nichts aus, und sie kennt genau eine Schreibweise
 * der festen Wartezeit — `await new Promise(… => setTimeout(…))`. Wer sie in
 * einen Helfer verpackt (`await schlaf(30)`), faellt durch; dafuer braeuchte es
 * eine Datenfluss-Analyse. Abgedeckt ist der Weg, auf dem sie realistisch
 * hereinkommt: hingeschrieben, an Ort und Stelle. Genau so standen alle vier
 * Fundstellen da.
 *
 * Die Playwright-Seite deckt sie NICHT ab — dafuer gibt es
 * `tests/fixed-wait-guard.mjs`. Das ist eine andere Regel (Konto-Daten nach dem
 * Seitenaufbau), ein anderer Dateikreis (`*.spec.ts`) und eine andere
 * Schreibweise (`page.waitForTimeout`). Beide Wachen laufen in Phase 0
 * nebeneinander; keine ersetzt die andere.
 *
 * GEPRUEFT BEIM BAUEN (jeder Fall einzeln, danach zurueckgedreht):
 * Gegen die Staende VOR der Reparatur meldet sie 11 der 12 Fundstellen in den
 * drei Dateien, darunter beide, die im Gate wirklich umgefallen sind
 * (`space-cloud-cross-owner` 238→239, `desktop-cloud-relay` 188→191). Die
 * zwoelfte (`space-cloud-relay` 139) liegt hinter dem Ende ihres Helfers und
 * bleibt bewusst aussen vor — die Pruefung dahinter gehoert zu einem anderen
 * Abschnitt, sie zu melden waere ein Treffer aus Zeilen-Naehe statt aus
 * Zusammenhang. Gegen den heutigen Baum meldet sie nichts (255 Dateien).
 * Rot bei einem zurueckgebauten Rueckfall und bei einem Marker OHNE Grund;
 * gruen beim Marker MIT Grund, beim Poll-Intervall in einer Warte-Schleife
 * (mehrzeilig wie einzeilig), bei einer festen Wartezeit fernab jeder Pruefung
 * und bei einer Pruefung hinter dem Blockende.
 */

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Am eigenen Ort ausrichten, nicht am Arbeitsverzeichnis des Aufrufers: Das
// Gate ruft aus der Wurzel, von Hand ruft man gern aus `tests/`.
const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));

/** Die feste Wartezeit, wie sie in den Node-Smokes geschrieben wird. */
const FIXED_WAIT = /await\s+new\s+Promise\s*\(\s*\(?\s*\w*\s*\)?\s*=>\s*setTimeout\s*\(/;
/** Die Pruefung, vor der sie nicht die letzte Schranke sein darf. */
const CHECK = /\bexpect\s*\(/;
/** Schleifenkopf — eine Wartezeit in seinem Rumpf ist ein Poll-Intervall. */
const LOOP = /\b(while|for)\s*\(/;
/** Freigabe-Marker fuer die benannte Ausnahme — Grund ist Pflicht. */
const ALLOW_MARKER = /\/\/\s*feste-wartezeit-ok\s*:\s*\S/;

/** Wie weit nach der Wartezeit noch nach einer Pruefung gesucht wird. Mehr als
 *  ein paar Zeilen waere Raten: was dazwischen steht, ist dann die Schranke.
 *  Alle zwoelf Fundstellen der vier Faelle lagen bei 1 bis 3 Code-Zeilen. */
const REACH = 5;
/** Ende des umgebenden Blocks — dahinter gilt eine andere Schranke, die Suche
 *  hoert also auf. Ohne das haengt die Wache am Zeilen-Abstand statt am
 *  Zusammenhang und meldet eine Pruefung, die mit der Wartezeit nichts zu tun
 *  hat (beim Bauen prompt passiert). */
const BLOCK_END = /^[)}\]]/;

const isNoise = (line) => {
  const t = line.trim();
  return !t || t.startsWith('//') || t.startsWith('*') || t.startsWith('/*');
};

const files = readdirSync(TESTS_DIR)
  .filter((f) => f.endsWith('.mjs'))
  .sort()
  .map((f) => path.join(TESTS_DIR, f));

const findings = [];

for (const file of files) {
  const rel = path.relative(path.join(TESTS_DIR, '..'), file);
  const lines = readFileSync(file, 'utf8').split('\n');
  const prevCode = (i) => { for (let k = i - 1; k >= 0; k--) if (!isNoise(lines[k])) return lines[k]; return ''; };

  for (let i = 0; i < lines.length; i++) {
    if (isNoise(lines[i]) || !FIXED_WAIT.test(lines[i])) continue;
    // Poll-Intervall: die Wartezeit steht im Rumpf einer Warte-Schleife.
    if (LOOP.test(lines[i])) continue;
    const davor = prevCode(i);
    if (LOOP.test(davor) && /\)\s*\{?\s*$/.test(davor)) continue;
    // Benannte Ausnahme (auf der Zeile selbst oder direkt darueber).
    if (ALLOW_MARKER.test(lines[i]) || (i > 0 && ALLOW_MARKER.test(lines[i - 1]))) continue;

    for (let j = i + 1; j < Math.min(lines.length, i + 1 + REACH); j++) {
      if (isNoise(lines[j])) continue;
      if (CHECK.test(lines[j])) {
        findings.push({ rel, waitLine: i + 1, checkLine: j + 1, code: lines[j].trim().slice(0, 72) });
        break;
      }
      // Eine zweite feste Wartezeit beginnt einen eigenen Fall.
      if (FIXED_WAIT.test(lines[j])) break;
      // Blockende: was danach kommt, steht nicht mehr hinter dieser Wartezeit.
      if (BLOCK_END.test(lines[j].trim())) break;
    }
  }
}

if (findings.length) {
  console.error('Phase 0 ROT — feste Wartezeit als letzte Schranke vor einer Pruefung (Node-Smokes):');
  for (const f of findings) {
    console.error(`   ${f.rel}:${f.waitLine} feste Wartezeit → Zeile ${f.checkLine}: ${f.code}`);
  }
  console.error('');
  console.error('   Die Zeile misst dann die Geschwindigkeit der Maschine, nicht die');
  console.error('   Zusicherung: kommt das Ergebnis spaeter, liest sie „noch nicht da" und');
  console.error('   haelt den Deploy fuer alle auf. Eine groessere Zahl ist derselbe Fehler.');
  console.error('   Statt der Uhr auf den ZUSTAND warten:');
  console.error('     async function warteAuf(n, grenzeMs = 20000) {');
  console.error('       const bis = Date.now() + grenzeMs;');
  console.error('       while (gesendet.length < n && Date.now() < bis) await new Promise((r) => setTimeout(r, 5));');
  console.error('     }');
  console.error('   Es geht um ein AUSBLEIBEN? Dann einen Zaun setzen — auf die naechste');
  console.error('   positive Beobachtung warten und danach „genau eins" pruefen. Geht das');
  console.error('   wirklich nicht, mit Grund freigeben:  // feste-wartezeit-ok: <warum>');
  process.exit(1);
}

console.log(`Wache „feste Wartezeit vor Pruefung": sauber (${files.length} Node-Smokes geprueft).`);
