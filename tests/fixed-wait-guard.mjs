#!/usr/bin/env node
/**
 * Vorab-Wache: keine feste Wartezeit als letzte Schranke vor dem Setzen von
 * Konto-Daten.
 *
 * WARUM ES DIESE WACHE GIBT
 *
 * Der App-Start legt die Identität still an und schreibt direkt danach
 * `initFsk()` — FSK-Stufe 0, unbestätigt. Ein Test, der seine eigene Stufe
 * setzt, muss warten, bis dieser Vorgang durch ist. Wartet er stattdessen eine
 * feste Frist ab, ist das eine Wette darauf, dass die Maschine gerade schnell
 * genug war: Läuft `initFsk()` erst danach, überschreibt es die gesetzte Stufe
 * wieder. Das Konto ist dann unbestätigt, der Erst-Start-Bildschirm bleibt oben
 * und fängt jeden weiteren Klick ab — der Test fällt im Sammellauf um und ist
 * allein grün.
 *
 * Genau so ist `diary-narrow.spec.ts` aufgefallen (1056m) und genau so hingen
 * acht Haus-Specs an derselben Uhr (1069). Gegenprobe zur Wache, gleicher Lauf,
 * gleiche Seite: mit fester Wartezeit stand nach dem Neuladen
 * `{"level":0,"verified":false}` in der Ablage, mit `waitForOwnAccount`
 * `{"level":18,"verified":true}`. Die verbotene Bauform fiel dabei auch OHNE
 * künstliche Last um — 800 ms reichten schlicht nie.
 *
 * Das Haus hat dazu eine Haltung (`0 App Module.md`, zu `stableBoundingBox`):
 * „Eine feste Wartezeit ist keine Lösung, sondern derselbe Fehler mit größerer
 * Zahl."
 *
 * DIE REGEL
 *
 * Zwischen dem Laden der Seite (`page.goto` / `page.reload`) und dem Setzen von
 * Konto-Daten muss die LETZTE Schranke ein ablesbarer Zustand sein
 * (`waitForFunction`, `waitForSelector`, ein auto-wartendes `expect`), keine
 * `page.waitForTimeout(...)`.
 *
 * Nicht verboten ist die feste Wartezeit als solche: Nur die Stelle direkt vor
 * einem Konto-Schreibvorgang zählt. Eine Wartezeit irgendwo sonst im Test
 * rührt die Wache nicht an — sonst wären 100 gewachsene Fundstellen auf einen
 * Schlag rot, ohne dass eine davon dieses Problem hätte.
 *
 * BENANNTE AUSNAHME
 *
 * Es gibt einen Fall, in dem eine feste Wartezeit wirklich richtig ist: wenn
 * bewiesen werden soll, dass etwas NICHT passiert. Auf einen Zustand, der nie
 * eintritt, kann man nicht warten. Dafür gibt es den Marker — direkt über die
 * Zeile, mit Grund:
 *
 *     // feste-wartezeit-ok: belegt, dass der Abgleich NICHT von selbst anspringt
 *     await page.waitForTimeout(1000);
 *
 * Ohne Grund hinter dem Doppelpunkt zählt der Marker nicht. Eine stille Lücke
 * soll es nicht geben — wer die Ausnahme braucht, schreibt hin, wofür.
 *
 * DIE AUSNAHME HAT EINE BEDINGUNG, UND DIE WACHE VERLANGT SIE (1639).
 *
 * Ein Ausbleiben ist nur gegen einen HERGESTELLTEN Zustand etwas wert. „X steht
 * nicht da" an einer Seite, die noch gar nichts zeigt, ist trivial wahr — und
 * die Schadensrichtung ist die stille: zu früh gemessen heißt BESTANDEN, und
 * einen bestandenen Lauf sehen `retries` und `--last-failed` nie wieder an.
 * Gemessen in 1562at an `cert-hint-locked.spec.ts` (erste Fassung: je
 * `page.reload()` + 2000 ms + Ablesen), mit einem Riegel, der ganz ausgebaut
 * war und darum rot werden MUSSTE: 16 von 30 Läufen grün, bei jedem Fehlgriff
 * war die Seite leer. Mit einem Anker je Halt: 18 von 18 rot. Eine korrekte
 * Vorbedingung weiter oben half dabei nicht — jeder Halt lud neu.
 *
 * Darum: eine Zeile mit `feste-wartezeit-ok:` braucht ZWISCHEN dem letzten
 * `page.goto`/`page.reload` (bzw. dem Anfang ihres Abschnitts — Funktion oder
 * `test(`) und der Wartezeit einen Zustands-Anker. Fehlt er, ist die Wache rot.
 * Als Anker zählt, was den INHALT der Seite abliest: `waitForSelector`,
 * `waitForFunction`, `expect.poll`, die auto-wartenden `toBe…`/`toHave…` —
 * oder ein Helfer, der selbst so wartet und nicht selbst lädt
 * (`waitForApp`). NICHT als Anker zählen `waitForLoadState` und `waitForURL`:
 * die sagen, dass geladen ist, nicht dass etwas dasteht — genau die leere Seite
 * aus 1562at hatte ihren Ladezustand längst erreicht.
 *
 * Grenze, benannt: Die Wache sieht die Reihenfolge im Text, nicht was die Seite
 * zwischen Anker und Wartezeit tut. Ein Klick, der neu navigiert, fällt durch.
 * Und der Anker belegt, dass die Seite STEHT — dass er den Zustand trifft,
 * gegen den das Ausbleiben gemessen wird, bleibt Sorgfalt des Autors. Am
 * besten stellt er den abgelesenen Wert selbst positiv fest, bevor er belegt,
 * dass er sich nicht bewegt (`expect.poll(() => …).toBe(12)`).
 *
 * Nachgemessen beim Bauen (23.09.2026, gegen b16e2c32): die vier bestehenden
 * Marker in `fsk-login-adoption.spec.ts` -> grün (jede hat `waitForApp` davor).
 * Mutanten je einzeln, danach zurückgedreht und per `diff` geprüft:
 * `waitForApp` vor dem Marker gestrichen -> rot; `waitForApp` samt
 * `expect.poll` gestrichen -> rot; durch `waitForLoadState` ersetzt -> rot;
 * durch `waitForURL` ersetzt -> rot; Anker VOR statt nach dem `page.goto` ->
 * rot; Marker in einem `test(` ohne jedes Laden -> rot. Grün, das grün bleiben
 * MUSS: nur `expect.poll` gestrichen, `waitForApp` bleibt -> grün.
 *
 * WIE WEIT DIE WACHE REICHT
 *
 * Sie liest Text, sie führt nichts aus. Erkannt wird der Schreibvorgang am
 * ausgeschriebenen Schlüssel, an einer Konstante darauf, und an den Helfern in
 * `KNOWN_ACCOUNT_WRITERS`. Wer den Schlüssel über die Grenze von
 * `page.evaluate` hineinreicht und drinnen umbenennt
 * (`page.evaluate((k) => localStorage.setItem(k, …), FSK_KEY)`), fällt durch —
 * dafür bräuchte es eine Datenfluss-Analyse. Deshalb schreibt
 * `tests/seed-account.ts` seine Schlüssel aus, und deshalb steht der geteilte
 * Helfer zusätzlich namentlich in der Liste: Der Weg, auf dem ein Rückfall
 * realistisch hereinkommt, ist abgedeckt, nicht jeder denkbare.
 *
 * NAMEN GELTEN NICHT BAUMWEIT, SONDERN JE SPEC (1674).
 *
 * Bis dahin lag EIN Namenstopf über dem ganzen Ordner: hiess irgendwo eine
 * Funktion `mount` und schrieb Konto-Daten, galt `mount(` in JEDER Spec als
 * Konto-Schreibvorgang. Die Annahme dahinter stand ausgeschrieben da — „ein
 * Helfer wie `setFskVerified` heisst im ganzen Ordner nur an einer Stelle so".
 * Für `setFskVerified` stimmt sie; für `mount` und `seed` nicht: die sind die
 * gewöhnlichsten Helfer-Namen im Ordner überhaupt.
 *
 * Aufgefallen ist es als Deploy-Stopper. `group-ownership-notice.mount.ts` kam
 * mit einem `mount` dazu, das die Identität schreibt — ab da meldete die Wache
 * sieben Fundstellen in `group-timetable-ui.spec.ts`, einer Datei, die ihr
 * eigenes, völlig anderes `mount` mitbringt (es lädt selbst, ist also gar kein
 * Schreibvorgang). Phase 0 rot, Deploy für ALLE gestoppt — an einem Test, an
 * dem nichts kaputt war. Bis der Grund gefunden war, lagen 15 Commits fest.
 *
 * Dahinter steckt eine Kategorien-Verwechslung: Von den 20 so gefundenen
 * „Schreibern" waren 16 gar keine Playwright-Helfer, sondern IN-DER-SEITE
 * laufende `*.mount.ts`-Module, die eine Spec über eine URL lädt
 * (`await import('/tests/x.mount.ts')`). Deren Funktionsnamen haben mit den
 * Namen auf der Playwright-Seite nichts zu tun — und es sind die
 * gewöhnlichsten überhaupt: `mount` einmal, `seed` in vier Dateien.
 *
 * Jetzt gilt für jede Spec nur, was sie WIRKLICH ERREICHT:
 *   1. was sie selbst definiert — und das verdeckt jeden gleichen Namen von
 *      auswärts, genau wie in JavaScript auch;
 *   2. was in Dateien steht, auf die sie zeigt: statischer Import (`from
 *      './seed-account'`) oder geladene Modul-URL (`'/tests/x.mount.ts'`);
 *   3. `KNOWN_ACCOUNT_WRITERS` — der benannte Riegel, unbedingt.
 * Alles andere im Ordner geht sie nichts an.
 *
 * DER PREIS, benannt statt verschwiegen: Wer einen Konto-Helfer über einen Weg
 * hereinholt, den diese zwei Formen nicht abbilden (Barrel-Datei, `require`,
 * zusammengesetzter Modulpfad), fällt jetzt durch statt aufzufallen — die Wache
 * wird dort falsch GRÜN, nicht falsch rot. Im Bestand kommt nichts auf einem
 * dritten Weg herein — gemessen über alle 158 Specs: 71 laden ihre
 * `*.mount.ts` über die Modul-URL, 2 über den statischen Import
 * (`chat-theme-roles`, `group-chat-persist`), und die geteilten
 * Playwright-Helfer (`seed-account.ts`, `ui-standard-audit.base.ts`) ebenfalls
 * über den statischen Import. Kommt eine dritte Form dazu, gehört sie hier
 * hinein.
 *
 * Nachgemessen (06.09.2026, gegen 18ceb7c8):
 *   heiler Baum  -> 0 Fundstellen (vorher 7 falsche in group-timetable-ui)
 *   Stand vor 1069 (6721510a^) -> unverändert genau 8 Specs / 14 Fundstellen
 *   Mutanten je einzeln, danach zurückgedreht: direkter Rückfall rot;
 *   Rückfall über `setFskVerified` rot; Schlüssel hinter einer Konstante rot;
 *   Freigabe-Marker OHNE Grund rot; echter Konto-Schreiber in einer per URL
 *   geladenen `*.mount.ts` rot (der Weg, den die Verengung tragen muss).
 *   Grün-Mutant, der grün bleiben MUSS: das spec-eigene `mount` durchgängig
 *   umbenannt -> grün (die Wache hängt an der Erreichbarkeit, nicht am Namen).
 *
 * Geprüft beim Bauen (jeder Fall einzeln, danach zurückgedreht):
 * rot bei direktem Rückfall, bei Rückfall über `setFskVerified`, bei über eine
 * Konstante verstecktem Schlüssel und bei Freigabe-Marker OHNE Grund;
 * grün bei der neuen Bauform, bei einer festen Wartezeit fernab von
 * Konto-Daten, bei einem Helfer, der selbst lädt und selbst wartet
 * (`openDiary`/`setupApp`), und bei der Ausnahme MIT Grund. Gegen den Stand vor
 * 1069 meldet sie genau die acht Specs mit ihren 14 Fundstellen, sonst nichts.
 */

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Am eigenen Ort ausrichten, nicht am Arbeitsverzeichnis des Aufrufers: Das
// Gate ruft aus der Wurzel, von Hand ruft man gern aus `tests/`.
const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));

/** Konto-Anker: Die beiden Schlüssel, die der App-Start selbst schreibt. */
const ACCOUNT_WRITE = /localStorage\.setItem\(\s*['"](?:aregoland_fsk|aregoland_identity)['"]/;
/**
 * Helfer, die Konto-Daten setzen, aber nicht am ausgeschriebenen Schlüssel zu
 * erkennen sind. Ohne diese Liste hätte die Wache ein Loch genau dort, wo ein
 * Rückfall am ehesten hereinkäme: Wer den Schlüssel als Wert durchreicht
 * (`localStorage.setItem(key, …)`), verschwindet aus dem Muster oben — beim
 * Bau dieser Wache ist das prompt passiert. `seed-account.ts` schreibt die
 * Schlüssel deshalb aus; die Liste hier ist der zweite Riegel für den Fall,
 * dass jemand das wieder umbaut.
 */
const KNOWN_ACCOUNT_WRITERS = ['setFskVerified'];
const PAGE_LOAD = /page\.(?:goto|reload)\s*\(/;
const FIXED_WAIT = /page\.waitForTimeout\s*\(/;
/**
 * Ablesbare Zustände. `waitForLoadState` steht bewusst mit drin: Es ist eine
 * schwache, aber echte Schranke — und es ersetzt nie die Wartezeit direkt vor
 * dem Schreiben, weil danach in aller Regel noch ein `waitForFunction` folgt.
 */
const STATE_WAIT = new RegExp([
  'waitForFunction\\s*\\(', 'waitForSelector\\s*\\(', 'waitForURL\\s*\\(', 'waitForLoadState\\s*\\(',
  'expect\\s*\\.\\s*poll\\s*\\(',
  'toBeVisible\\s*\\(', 'toBeHidden\\s*\\(', 'toHaveCount\\s*\\(', 'toHaveText\\s*\\(',
  'toHaveAttribute\\s*\\(', 'toBeChecked\\s*\\(', 'toHaveValue\\s*\\(',
].join('|'));
/**
 * Anker für die Ausnahme: ein Zustand, der den INHALT der Seite abliest.
 * `waitForLoadState` und `waitForURL` fehlen hier absichtlich — eine geladene
 * Seite kann noch leer sein, und gegen eine leere Seite ist jedes Ausbleiben
 * wahr (1639).
 */
const CONTENT_ANCHOR = new RegExp(STATE_WAIT.source
  .split('|')
  .filter((p) => !/^waitFor(?:LoadState|URL)\b/.test(p))
  .join('|'));
/** Beginn eines Playwright-Testrumpfs — dort steht die Seite neu. */
const TEST_START = /^\s*test(?:\.(?:only|skip|fixme|fail|beforeEach|afterEach))?\s*\(/;
/** Freigabe-Marker für die benannte Ausnahme — Grund ist Pflicht. */
const ALLOW_MARKER = /\/\/\s*feste-wartezeit-ok\s*:\s*\S/;

const isNoise = (line) => {
  const t = line.trim();
  return !t || t.startsWith('//') || t.startsWith('*') || t.startsWith('/*');
};

/** Grobe Zerlegung in Funktionsrümpfe über die Klammer-Tiefe. */
function functionBodies(lines) {
  const out = [];
  let cur = null;
  let depth = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_]+)/);
    if (!cur && m) { cur = { name: m[1], from: i }; depth = 0; }
    if (!cur) continue;
    depth += (lines[i].match(/\{/g) || []).length - (lines[i].match(/\}/g) || []).length;
    if (depth <= 0 && i > cur.from) { cur.to = i; out.push(cur); cur = null; }
  }
  return out;
}

/**
 * Konto-Schreibvorgang in EINER Datei: der ausgeschriebene Schlüssel — oder
 * eine Konstante, die auf ihn zeigt (`const FSK_KEY = 'aregoland_fsk'` →
 * `localStorage.setItem(FSK_KEY, …)`).
 */
function accountWriteFor(source) {
  const viaConst = [...source.matchAll(
    /const\s+([A-Za-z0-9_]+)\s*=\s*['"](?:aregoland_fsk|aregoland_identity)['"]/g,
  )].map((m) => m[1]);
  return viaConst.length
    ? new RegExp(`${ACCOUNT_WRITE.source}|localStorage\\.setItem\\(\\s*(?:${viaConst.join('|')})\\b`)
    : ACCOUNT_WRITE;
}

function definitionsIn(file) {
  const source = readFileSync(file, 'utf8');
  const lines = source.split('\n');
  const accountWrite = accountWriteFor(source);
  // `defined` traegt JEDEN hier definierten Namen — auch die uebersprungenen
  // Selbstlader. Nur so kann eine eigene Definition eine gleichnamige von
  // auswaerts verdecken: `group-timetable-ui.spec.ts` bringt ein eigenes
  // `mount` mit, das selbst laedt, und genau deshalb darf das fremde `mount`
  // dort nicht gelten.
  const defined = new Set();
  const writers = new Set();
  const staters = new Set();
  const anchors = new Set();
  for (const fn of functionBodies(lines)) {
    defined.add(fn.name);
    const body = lines.slice(fn.from, fn.to + 1).join('\n');
    // Wer selbst lädt, richtet seine Schranken selbst ein — so ein Helfer ist
    // kein „Schreibvorgang, dem eine Wartezeit vorausgeht", sondern ein
    // eigener Abschnitt (z.B. `openDiary`, `setupApp`).
    if (PAGE_LOAD.test(body)) continue;
    if (accountWrite.test(body)) writers.add(fn.name);
    else if (STATE_WAIT.test(body)) staters.add(fn.name);
    if (!accountWrite.test(body) && CONTENT_ANCHOR.test(body)) anchors.add(fn.name);
  }
  return { defined, writers, staters, anchors };
}

/** Statischer Import auf eine Nachbardatei: `from './seed-account'`. */
const REF_IMPORT = /from\s*['"]\.\/([A-Za-z0-9_.-]+)['"]/g;
/** Modul-URL, wie eine Spec ihre `*.mount.ts` in der SEITE laedt. */
const REF_URL = /['"]\/tests\/([A-Za-z0-9_.-]+\.ts)['"]/g;

/**
 * Die Nachbardateien, die eine Spec wirklich erreicht. Beides sind Textformen,
 * kein Modul-Aufloeser: was hier nicht steht, gilt fuer diese Spec nicht.
 */
function referencedFiles(source, known) {
  const out = new Set();
  for (const m of source.matchAll(REF_IMPORT)) {
    const name = m[1].endsWith('.ts') ? m[1] : `${m[1]}.ts`;
    if (known.has(name)) out.add(name);
  }
  for (const m of source.matchAll(REF_URL)) {
    if (known.has(m[1])) out.add(m[1]);
  }
  return out;
}

const files = readdirSync(TESTS_DIR)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))
  .sort()
  .map((f) => path.join(TESTS_DIR, f));

const defs = new Map(files.map((f) => [path.basename(f), definitionsIn(f)]));
const known = new Set(defs.keys());
const asCall = (names) => (names.size ? new RegExp(`\\b(?:${[...names].join('|')})\\s*\\(`) : null);

const findings = [];
/** Marker ohne Zustands-Anker seit dem letzten Laden (1639). */
const unanchored = [];

for (const file of files.filter((f) => f.endsWith('.spec.ts'))) {
  const rel = path.relative(path.join(TESTS_DIR, '..'), file);
  const source = readFileSync(file, 'utf8');
  const lines = source.split('\n');
  const accountWrite = accountWriteFor(source);

  // Namenstopf NUR fuer diese Spec: der benannte Riegel, dann was sie an
  // Nachbardateien erreicht, zuletzt ihre eigenen Definitionen — und ein
  // eigener Name verdeckt jeden gleichen von auswaerts.
  const own = defs.get(path.basename(file));
  const writers = new Set(KNOWN_ACCOUNT_WRITERS);
  const staters = new Set();
  const anchors = new Set();
  for (const ref of referencedFiles(source, known)) {
    const d = defs.get(ref);
    for (const n of d.writers) if (!own.defined.has(n)) writers.add(n);
    for (const n of d.staters) if (!own.defined.has(n)) staters.add(n);
    for (const n of d.anchors) if (!own.defined.has(n)) anchors.add(n);
  }
  for (const n of own.writers) writers.add(n);
  for (const n of own.staters) staters.add(n);
  for (const n of own.anchors) anchors.add(n);
  const writerCall = asCall(writers);
  const staterCall = asCall(staters);
  const anchorCall = asCall(anchors);

  let sinceLoad = false;      // Steht seit dem letzten Laden der Seite etwas an?
  let pendingFixed = 0;       // Zeile der letzten festen Wartezeit (1-basiert), 0 = keine
  let anchored = false;       // Seit dem letzten Laden / Abschnittsanfang den Seiteninhalt abgelesen?

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isNoise(line)) continue;

    // Ein neuer Funktionsrumpf beginnt einen neuen Abschnitt.
    if (/^\s*(?:export\s+)?(?:async\s+)?function\s/.test(line)) { sinceLoad = false; pendingFixed = 0; anchored = false; }
    if (TEST_START.test(line)) anchored = false;

    if (PAGE_LOAD.test(line)) { sinceLoad = true; pendingFixed = 0; anchored = false; }

    const isWrite = accountWrite.test(line)
      || (writerCall && writerCall.test(line) && !/^\s*(?:export\s+)?(?:async\s+)?function\s/.test(line));
    if (isWrite && sinceLoad && pendingFixed) {
      findings.push({ rel, waitLine: pendingFixed, writeLine: i + 1, code: line.trim().slice(0, 72) });
      pendingFixed = 0;       // pro Schreibstelle nur einmal melden
    }

    // Zustands-Schranken räumen die feste Wartezeit ab; ein Helfer, der selbst
    // auf einen Zustand wartet, zählt genauso (`waitForOwnAccount`).
    if (STATE_WAIT.test(line) || (staterCall && staterCall.test(line))) pendingFixed = 0;
    if (writerCall && writerCall.test(line)) pendingFixed = 0;  // setFskVerified liest selbst nach

    // Der Anker zählt erst NACH dem Laden auf derselben Zeile: `page.goto`
    // räumt oben ab, ein Ablesen danach setzt hier.
    if (CONTENT_ANCHOR.test(line) || (anchorCall && anchorCall.test(line))) anchored = true;

    if (FIXED_WAIT.test(line)) {
      const marked = ALLOW_MARKER.test(line) || (i > 0 && ALLOW_MARKER.test(lines[i - 1]));
      pendingFixed = marked ? 0 : i + 1;
      if (marked && !anchored) unanchored.push({ rel, waitLine: i + 1 });
    }
  }
}

if (findings.length) {
  console.error('Phase 0 ROT — feste Wartezeit als letzte Schranke vor dem Setzen von Konto-Daten:');
  for (const f of findings) {
    console.error(`   ${f.rel}:${f.waitLine} feste Wartezeit → Zeile ${f.writeLine}: ${f.code}`);
  }
  console.error('');
  console.error('   Der App-Start schreibt nach der Identität noch `initFsk()` (Stufe 0).');
  console.error('   Laeuft das erst NACH dem Setzen, ist die Stufe wieder weg — der Test');
  console.error('   faellt im Sammellauf um und ist allein gruen.');
  console.error('   Statt der Uhr auf den echten Zustand warten:');
  console.error('     import { waitForOwnAccount, setFskVerified } from \'./seed-account\';');
  console.error('     const ownerId = await waitForOwnAccount(page);');
  console.error('   Feste Wartezeit wirklich richtig (Beweis, dass etwas NICHT passiert)?');
  console.error('   Dann mit Grund freigeben:  // feste-wartezeit-ok: <warum>');
}

if (unanchored.length) {
  if (findings.length) console.error('');
  console.error('Phase 0 ROT — Abwesenheits-Beleg ohne Anker (feste-wartezeit-ok ohne abgelesenen Zustand davor):');
  for (const f of unanchored) console.error(`   ${f.rel}:${f.waitLine}`);
  console.error('');
  console.error('   „X passiert nicht" an einer Seite, die noch nichts zeigt, ist trivial wahr —');
  console.error('   und zu früh gemessen heißt BESTANDEN, nicht rot. Zwischen dem letzten');
  console.error('   page.goto/page.reload und der Wartezeit muss der Seiteninhalt abgelesen');
  console.error('   werden (waitForSelector, expect.poll, toBeVisible, … oder ein Helfer wie');
  console.error('   waitForApp). waitForLoadState/waitForURL reichen nicht: geladen ist nicht da.');
  console.error('   Am besten den Wert selbst positiv feststellen, bevor belegt wird, dass er bleibt.');
}

if (findings.length || unanchored.length) process.exit(1);

console.log(`Wache „feste Wartezeit vor Konto-Daten": sauber (${files.filter((f) => f.endsWith('.spec.ts')).length} Specs geprueft).`);
