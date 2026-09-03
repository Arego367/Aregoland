// Wächter: Ein PLAYWRIGHT-LAUF fasst den geteilten Haupt-Port nie an.
//
// ANLASS (Fehler #108, Deckblatt 1620, 03.09.2026): Auf dem BAU-Server lag
// `/root/buehne-1292` — eine von Hand angelegte Repo-Kopie zum Nachstellen eines
// Fehlers — mit einem laufenden Dev-Server auf 5173. Das Deploy-Gate lief in
// /root/Aregoland, nahm diesen Server per `reuseExistingServer` und maß damit
// fremden Code. tests/assert-own-dev-server.ts brach richtig ab; das Ergebnis war
// trotzdem: Gate rot, Deploy für ALLE gestoppt, ein Commit blieb liegen — und an
// der App war nichts. Den Preis für einen Ordner neben der Arbeit zahlten alle.
//
// WARUM DAS KEIN EINZELFALL WAR: Ein Checkout gilt genau dann als
// Haupt-Checkout, wenn er KEIN verknüpfter Worktree ist — eine Feststellung
// durch Ausschluss. Jede Hand-Kopie erfüllt sie ebenfalls und beansprucht damit
// denselben Port 5173. Von innen ist eine Kopie vom Original nicht zu
// unterscheiden (bei beiden ist `.git` ein Verzeichnis, ohne `.git` erst recht).
// Es gibt also keine Prüfung, die das reparieren könnte — nur die Entscheidung,
// den geteilten Port für einen Testlauf gar nicht erst zu benutzen (S12).
//
// WAS HIER FESTGENAGELT WIRD — als BEZIEHUNG zwischen den Vergaben, nicht als
// Zahl und nicht an Namen:
//   * Zwei verschiedene Checkouts bekommen nie denselben Playwright-Port.
//     Genau das war der Schaden; eine feste 5173 kommt in keiner Prüfung vor.
//   * Der Playwright-Port ist nie der Port, den eine Hand-Kopie beansprucht.
//   * Im verknüpften Worktree bleiben beide Vergaben gleich — dort ist ein schon
//     laufender Dev-Server der EIGENE, ihn weiterzubenutzen ist richtig.
//   * Die Verdrahtung hält: das Kind bekommt genau den Port gesagt, gegen den
//     der Lauf misst. Ohne das wartete Playwright auf eine Adresse, an der nie
//     jemand aufmacht.
//
// Geprüft wird das VERHALTEN gegen echte Ordner (ein `.git`-Verzeichnis für die
// Kopie, eine `.git`-DATEI für den Worktree), nicht der Quelltext. Ein Umbenennen
// von Konstanten oder Funktionen kann diesen Wächter darum nicht falsch rot
// machen — er kennt keine Namen aus dem Inneren und keine festen Nummern.
//
// Läuft als:  npx tsx tests/dev-server-port.smoke.mjs

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { devServerPort, testDevServerPort } from '../dev-server.ts';

const REPO = path.resolve(import.meta.dirname, '..');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`  ok: ${msg}`);
  else { failed++; console.error(`  FEHLT: ${msg}`); }
}

const buehne = mkdtempSync(path.join(tmpdir(), 'dev-server-port-'));

/** Ein Checkout, der KEIN verknüpfter Worktree ist: `.git` ist ein Verzeichnis. */
function kopie(name) {
  const root = path.join(buehne, name);
  mkdirSync(path.join(root, '.git'), { recursive: true });
  return root;
}
/** Ein verknüpfter Worktree: `.git` ist eine DATEI mit Verweis aufs Haupt-Repo. */
function worktree(name) {
  const root = path.join(buehne, name);
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, '.git'), 'gitdir: /irgendwo/.git/worktrees/' + name);
  return root;
}

try {
  // Zwei Kopien, wie sie auf dem Bau-Server nebeneinander lagen: der
  // Haupt-Checkout und ein Bühnen-Ordner. Von innen ununterscheidbar.
  const A = kopie('aregoland');
  const B = kopie('buehne-1292');
  const W = worktree('work-1620');

  console.log('--- Gegenprobe: die Bühne unterscheidet die Fälle überhaupt ---');
  // Ohne diese Zeile wäre nicht zu erkennen, ob die `.git`-DATEI wirklich als
  // Worktree durchgeht — ginge sie es nicht, wären alle drei Ordner Kopien und
  // die Worktree-Prüfung unten bliebe trivial grün, ohne je etwas zu messen.
  ok(devServerPort(W) !== devServerPort(A),
     'die .git-DATEI gilt als Worktree, das .git-VERZEICHNIS nicht');

  console.log('--- Die Lage, gegen die der Test-Port gebaut ist ---');
  ok(devServerPort(A) === devServerPort(B),
     'zwei Hand-Kopien beanspruchen DENSELBEN Menschen-Port (unvermeidbar)');

  console.log('--- Die Zusicherung ---');
  ok(testDevServerPort(A) !== testDevServerPort(B),
     'zwei Checkouts bekommen NIE denselben Playwright-Port');
  ok(testDevServerPort(A) !== devServerPort(A),
     'der Playwright-Port ist nicht der Port, den jede Kopie beansprucht');
  ok(testDevServerPort(B) !== devServerPort(B),
     'das gilt auch für die zweite Kopie (nicht nur für eine Seite)');

  console.log('--- Der Worktree behält seine berechtigte Wiederverwendung ---');
  ok(testDevServerPort(W) === devServerPort(W),
     'im Worktree sind Menschen- und Playwright-Port dieselbe Nummer');

  console.log('--- Verdrahtung, gemessen an einer gestellten HAUPT-Checkout-Bühne ---');
  // WARUM NICHT EINFACH DIE ECHTE KONFIGURATION IMPORTIEREN: Sie rechnet mit dem
  // Ordner, in dem sie liegt. Liegt sie in einem verknüpften Worktree, sind
  // Menschen- und Test-Port DIESELBE Zahl — ein Versatz zwischen „wogegen wird
  // gemessen" und „was soll das Kind binden" wäre dort unsichtbar, und die
  // Prüfung bliebe grün, ohne etwas zu messen. Nachgemessen: genau so ging der
  // Mutant „sag dem Kind den Menschen-Port" in einem Worktree durch.
  //
  // Das Gate läuft im HAUPT-Checkout, wo die beiden Zahlen auseinanderliegen.
  // Damit dieser Wächter überall dasselbe misst und nicht nur dort, wo er
  // zufällig steht, bekommt er die Lage gestellt: eine Kopie der echten Dateien
  // in einem Ordner mit `.git`-VERZEICHNIS. Die Bühne liegt unter test-results/
  // (in .gitignore), damit nie etwas davon in einen Commit gerät.
  const stage = path.join(REPO, 'test-results', 'dev-server-port-buehne', 'haupt');
  rmSync(path.dirname(stage), { recursive: true, force: true });
  mkdirSync(path.join(stage, '.git'), { recursive: true });
  for (const datei of ['playwright.config.ts', 'dev-server.ts']) {
    copyFileSync(path.join(REPO, datei), path.join(stage, datei));
  }
  // Gegenprobe 1: gemessen wird wirklich der ECHTE Inhalt, keine Attrappe.
  ok(['playwright.config.ts', 'dev-server.ts'].every(
       (d) => readFileSync(path.join(REPO, d), 'utf-8') === readFileSync(path.join(stage, d), 'utf-8')),
     'die Bühne trägt die echten Dateien Byte für Byte');
  // Gegenprobe 2: kann die Bühne einen Versatz überhaupt zeigen? Nur wenn die
  // beiden Vergaben hier auseinanderliegen. Ohne diese Zeile wäre ein grünes
  // Ergebnis nicht von „nichts gemessen" zu unterscheiden.
  ok(devServerPort(stage) !== testDevServerPort(stage),
     'auf der Bühne liegen Menschen- und Playwright-Port auseinander');

  const cfg = (await import(pathToFileURL(path.join(stage, 'playwright.config.ts')).href)).default;
  const gemessen = new URL(cfg.use?.baseURL ?? 'http://127.0.0.1/').port;
  const gesagt = cfg.webServer?.env?.VITE_PORT;
  ok(gemessen !== '' && gesagt !== undefined,
     'baseURL trägt einen Port und dem Kind wird einer gesagt');
  ok(gemessen === gesagt,
     'gemessen wird gegen genau den Port, den das Kind binden soll');
  ok(new URL(cfg.webServer?.url ?? 'http://127.0.0.1/').port === gemessen,
     'auf denselben Port wartet Playwright auch beim Hochfahren');
  ok(gemessen !== String(devServerPort(stage)),
     'gemessen wird NICHT gegen den Port, den jede Hand-Kopie beansprucht');
  // Die Umgebung des Kindes wird ERGÄNZT, nicht ersetzt: ohne PATH fände es
  // `pnpm` nicht und der Dev-Server käme nie hoch.
  ok(typeof cfg.webServer?.env?.PATH === 'string' && cfg.webServer.env.PATH !== '',
     'die Umgebung des Kindes bleibt vollständig (PATH steht noch drin)');
  rmSync(path.dirname(stage), { recursive: true, force: true });

  console.log('--- VITE_PORT sticht beide Vergaben ---');
  // KEINE ausgedachte Port-Zahl hier, und kein `smokePort()`. Beides waere
  // falsch: In diesem Wächter horcht nichts — der Wert wird nur gesetzt und
  // wieder abgelesen, gebunden wird er nie. Eine hingeschriebene Zahl faellt
  // dafuer der Port-Wache (tests/port-waechter.sh) zur Last, und die laeuft in
  // Phase 1b VOR dem ersten Test: ihr Rot haelt jeden Deploy auf, ohne dass
  // etwas kaputt ist. Beim Bauen dieses Waechters ist genau das passiert — eine
  // hingeschriebene Zahl hinter VITE_PORT machte die Port-Wache rot, und ein
  // zweites Mal, weil sie noch als BEISPIEL in diesem Kommentar stand: die Wache
  // liest Text, nicht Absicht. Ein vergebener Horch-Port waere
  // die andere Halbwahrheit: er verspraeche einen Server, den es nicht gibt.
  // Also ein abgeleiteter Wert — irgendeine Zahl, die nachweislich nicht die
  // ist, die ohne Übersteuerung herauskaeme.
  const uebersteuert = testDevServerPort(A) + 1;
  const vorher = process.env.VITE_PORT;
  process.env.VITE_PORT = String(uebersteuert);
  try {
    ok(devServerPort(A) === uebersteuert && testDevServerPort(A) === uebersteuert,
       'ein gesetztes VITE_PORT gilt für Mensch und Lauf gleichermaßen');
  } finally {
    if (vorher === undefined) delete process.env.VITE_PORT;
    else process.env.VITE_PORT = vorher;
  }
} finally {
  rmSync(buehne, { recursive: true, force: true });
}

console.log();
if (failed > 0) {
  console.error(`dev-server-port: ${failed} Prüfung(en) gefallen.`);
  process.exit(1);
}
console.log('ALL PASS');
