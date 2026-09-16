import { defineConfig } from 'vite'
import path from 'path'
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { fileURLToPath } from 'url'
import { execSync } from 'child_process'
// Die oeffentliche Seite /al-id-regeln entsteht aus der Bedienungs-Hilfe.
// Eigenes Modul, damit der Pruef-Lauf denselben Weg messen kann wie der Bau.
import * as AL_ID_REGELN from './scripts/al-id-regeln-seite.mjs'
import * as NUTZUNGSBEDINGUNGEN from './scripts/nutzungsbedingungen-seite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import type { Plugin } from 'vite'
import { devServerPort, DEV_SERVER_ROOT_PATH } from './dev-server'
import { completeLocale, type LocaleNode } from './src/i18n/locale-complete'
// Die erzeugte Sprach-Liste — eine Quelle für Bau und Prüfung (Card 0.30).
import { schreiben as schreibeLocalesManifest, SOURCE as LOCALE_SOURCE } from './scripts/gen-locales'
// Der eingebettete Bedienungs-Index — ebenfalls eine Quelle fuer Bau und Pruefung.
import { schreiben as schreibeBedienungIndex } from './scripts/gen-bedienung-index'
// Projekt-Ordner. `__dirname` gibt es nur, wenn diese Datei als CommonJS
// geladen wird — Vite tut das, ein Node-Import nicht. Der Rückfall hält die
// Konfiguration importierbar, damit eine Prüfung nachsehen kann, ob die
// Plugins wirklich haengen (tests/i18n-lazy-locales.smoke.mjs).
const projectDir = typeof __dirname !== 'undefined' ? __dirname : path.dirname(fileURLToPath(import.meta.url));

/**
 * Vite plugin: answers DEV_SERVER_ROOT_PATH with the checkout this server serves
 * ({ root }). Only in dev (`apply: 'serve'`) — the built app never sees it.
 *
 * Wofür: Auf dem Aregoland-Server laufen mehrere Checkouts nebeneinander
 * (geteilter Haupt-Checkout + ein Git-Worktree je Aufgabe). Ein Testlauf muss
 * feststellen können, ob der Dev-Server unter seiner baseURL wirklich SEINEN
 * Code ausliefert — sonst misst er stumm fremden. Gemeldet wird `config.root`,
 * weil genau der bestimmt, wogegen die Specs ihre `import('/src/…')` auflösen.
 * Von außen ist das nicht zuverlässig feststellbar: eine unbekannte Adresse
 * beantwortet Vite per SPA-Fallback mit index.html und HTTP 200, ein Raten am
 * Status wäre also wertlos. Siehe tests/assert-own-dev-server.ts.
 */
function devServerRootPlugin(): Plugin {
  return {
    name: 'aregoland-dev-server-root',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(DEV_SERVER_ROOT_PATH, (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ root: server.config.root }));
      });
    },
  };
}

/**
 * Vite plugin: schreibt `src/app/data/bedienung-index.generated.ts` aus
 * `public/bedienung/*.md`. Je Kapitel: Dateiname, H1-Titel und der GANZE Text —
 * der wird mitgebündelt, damit die Suche in der Bedienungs-Hilfe ohne Nachladen
 * auskommt (~14 kleine Dateien).
 *
 * Die Rechnung steht in `scripts/gen-bedienung-index.ts`, nicht hier — derselbe
 * Grund wie bei `gen-locales` eine Ebene tiefer: sie wird von mehreren Seiten
 * gebraucht (Bau, Prüfung, Nachbesserung nach einem Rebase), und zwei Fassungen
 * derselben Rechnung laufen auseinander.
 */
function bedienungIndexPlugin(): Plugin {
  const bedienungDir = path.resolve(projectDir, 'public/bedienung');
  const generateIndex = () => { schreibeBedienungIndex(projectDir); };

  return {
    name: 'vite-plugin-bedienung-index',
    buildStart() {
      generateIndex();
    },
    configureServer(server) {
      server.watcher.add(path.join(bedienungDir, '**/*.md'));
      const onChange = (filePath: string) => {
        if (filePath.startsWith(bedienungDir) && filePath.endsWith('.md')) generateIndex();
      };
      server.watcher.on('change', onChange);
      server.watcher.on('add', onChange);
      server.watcher.on('unlink', onChange);
    },
  };
}

/**
 * Vite plugin: die Sprachdateien fürs Nachladen vorbereiten (Card 0.30).
 *
 * Zwei Dinge, die zusammengehören, weil beide dieselbe Quelle lesen:
 *
 * 1. `buildStart` schreibt `src/i18n/locales.generated.ts` — je gefundener
 *    Sprachdatei ein dynamischer Import (daraus macht Rollup ein eigenes Stück)
 *    plus die ECHTE Größe des Downloads. Der Ordner wird ausgelesen: eine neue
 *    Sprache läuft mit, ohne dass jemand Ladecode anfasst (Übersetzungs-Welle
 *    840 und dieser Ladeweg fassen sich nie an derselben Datei an).
 *
 * 2. `transform` füllt in jede Sprachdatei ein, was ihr gegenüber der deutschen
 *    Quelle fehlt (locale-complete.ts). Nötig, weil es keine Rückfall-Sprache
 *    im Speicher mehr gibt; die Dateien auf der Platte bleiben unberührt.
 *
 * HMR-Grenze (nur Entwicklung): Wird `de.json` geändert, ziehen die gefüllten
 * Stellen der ANDEREN Sprachen erst nach einem Neustart des Dev-Servers nach.
 * Die eigene Datei einer Sprache aktualisiert sich normal.
 */
function i18nLocalesPlugin(): Plugin {
  const localesDir = path.resolve(projectDir, 'src/i18n/locales');

  // Die Rechnung steht in scripts/gen-locales.ts, nicht hier. Grund: sie wird
  // von zwei Seiten gebraucht — vom Bau (hier) und von jeder Prüfung, die
  // wissen will, ob die eingecheckte Liste noch zu den Sprachdateien passt.
  // Zwei Fassungen derselben Rechnung laufen auseinander, und dann gilt keine.
  // Die Reparatur einer veralteten Liste ist damit `npx tsx scripts/gen-locales.ts`
  // (eine Sekunde) statt eines vollen `vite build` (eine Minute, und sie kann
  // an jeder unbeteiligten Stelle scheitern).
  const generateManifest = () => { schreibeLocalesManifest(projectDir); };

  const readLocale = (code: string): LocaleNode =>
    JSON.parse(readFileSync(path.join(localesDir, `${code}.json`), 'utf-8')) as LocaleNode;

  return {
    name: 'vite-plugin-i18n-locales',
    enforce: 'pre',
    buildStart() {
      generateManifest();
    },
    transform(source, id) {
      const match = /\/src\/i18n\/locales\/([a-z-]+)\.json(\?.*)?$/.exec(id);
      if (!match || match[1] === LOCALE_SOURCE) return null;
      const { merged } = completeLocale(readLocale(LOCALE_SOURCE), JSON.parse(source) as LocaleNode);
      return { code: JSON.stringify(merged), map: null };
    },
    configureServer(server) {
      server.watcher.add(path.join(localesDir, '*.json'));
      const onChange = (filePath: string) => {
        if (filePath.startsWith(localesDir) && filePath.endsWith('.json')) generateManifest();
      };
      server.watcher.on('add', onChange);
      server.watcher.on('change', onChange);
      server.watcher.on('unlink', onChange);
    },
  };
}

const gitHash = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf-8' }).trim();
  } catch {
    return 'unknown';
  }
})();

// 1261b: voller Commit-Hash als Vergleichsgrundlage gegen /version (buildCommit).
// __GIT_HASH__ (7 Zeichen) bleibt für den Über-Screen — der Versions-Sync
// braucht aber die volle Form, weil der Signaling-/version-Endpoint sie liefert.
const gitHashFull = (() => {
  try {
    return execSync('git rev-parse HEAD', { encoding: 'utf-8' }).trim();
  } catch {
    return 'unknown';
  }
})();

// Bau-Datum = Zeitstempel des COMMITS, nicht die Systemuhr (Deckblatt 985,
// reproduzierbarer Bau).
//
// Solange hier `new Date()` stand, war jedes Bündel garantiert ein anderes:
// dieselbe Quelle zweimal gebaut ergab zwei verschiedene JavaScript-Dateien,
// und weil die Android-Hülle das Web-Bündel einbettet (Weg A), auch zwei
// verschiedene APKs. Damit ließ sich nie nachweisen, dass die App auf dem Gerät
// zu diesem offenen Quellcode gehört — genau der Beweis, um den es geht.
//
// Quelle jetzt, in dieser Reihenfolge:
//   1. SOURCE_DATE_EPOCH — der Standard aus dem Umfeld reproduzierbarer Bauten
//      (Sekunden seit 1970). desktop/android-release.sh setzt ihn aus dem
//      Commit; wer nachbaut, kann ihn ebenso setzen.
//   2. der Commit-Zeitstempel aus Git.
//   3. erst ohne beides (entpacktes Archiv ohne .git, Dev-Server) die Systemuhr
//      — dort gibt es nichts zu reproduzieren.
//
// Der Wert bleibt im Über-Bildschirm und in der Diagnose sichtbar; er sagt
// jetzt „Stand des Codes" statt „wann kompiliert".
const buildEpochMs = (() => {
  const fromEnv = (process.env.SOURCE_DATE_EPOCH ?? '').trim();
  if (/^\d+$/.test(fromEnv)) return Number(fromEnv) * 1000;
  try {
    const commitEpoch = execSync('git log -1 --format=%ct', { encoding: 'utf-8' }).trim();
    if (/^\d+$/.test(commitEpoch)) return Number(commitEpoch) * 1000;
  } catch {
    // kein Git-Checkout — Fallback unten
  }
  return Date.now();
})();

// Feste Zeitzone, festes Format: der Text darf nur vom Zeitstempel oben
// abhängen, nicht von der Zeitzone oder Spracheinstellung des Bau-Rechners.
const buildDate = new Date(buildEpochMs).toLocaleString('de-DE', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Berlin',
});

type ModuleInfoLike = { importedIds?: readonly string[] } | null;
type GetModuleInfo = (id: string) => ModuleInfoLike;

/**
 * Die Dateien, die die Nachlade-Aufrufe tragen. Sie bleiben im Start-Stück und
 * dürfen NICHT in den Unterbau wandern: wer ein `import()` enthält, trägt den
 * Dateinamen des Ziels in sich — und ändert damit seinen Fingerabdruck, sobald
 * sich irgendein nachladbares Stück ändert. Läge der Unterbau in derselben
 * Datei, wäre die Trennung wirkungslos.
 */
const BOOT_MODULES = /[\\/]src[\\/](main-app|main)\.tsx$|[\\/]src[\\/]app[\\/](App\.tsx|screen-chunks\.ts)$/;

/**
 * Wurzel der Start-Kette. NICHT `main.tsx`: das ist zwar der Einstiegspunkt,
 * lädt den App-Code aber per `await import("./main-app")` — statisch erreichbar
 * ist von dort also fast nichts. Der echte Start-Rumpf hängt an `main-app.tsx`,
 * und der wird bei jedem Start geladen.
 */
const APP_ROOT = path.resolve(projectDir, 'src/main-app.tsx');

let eagerSet: Set<string> | null = null;

/** Alles, was von `root` aus über eine reine Kette STATISCHER Importe hängt. */
function collectStatic(root: string, getModuleInfo: GetModuleInfo): Set<string> {
  const found = new Set<string>();
  const stack = [root];
  while (stack.length) {
    const id = stack.pop()!;
    if (found.has(id)) continue;
    found.add(id);
    // `importedIds` sind ausschliesslich die statischen Importe — dynamische
    // stehen in `dynamicallyImportedIds` und bleiben hier bewusst aussen vor.
    for (const next of getModuleInfo(id)?.importedIds ?? []) stack.push(next);
  }
  return found;
}

/**
 * Entscheidet, ob ein Modul in das Stück „unterbau" gehört.
 *
 * Hinein kommt nur, was beim Start OHNEHIN geladen wird. Genau diese Module
 * lägen sonst im Start-Stück — und dort sind sie schlecht aufgehoben: das
 * Start-Stück ändert seinen Fingerabdruck bei jeder Bildschirm-Änderung, ein
 * Gerät müsste den ganzen Unterbau also nach jeder Änderung neu holen, obwohl
 * er gleich geblieben ist. Getrennt bleibt er beim Update einfach liegen.
 *
 * Ein nur-nachgeladenes Modul bleibt bewusst draußen: zöge man es mit herein,
 * würde es beim Start mitgeladen und der Erst-Start würde größer statt kleiner.
 * Darum die Bedingung „hängt schon an der Start-Kette", nicht etwa „liegt in
 * lib/". Es gibt keine gepflegte Liste — die Kette wird bei jedem Bau neu
 * ausgerechnet, genau wie beim Sprach-Nachladen (Card 0.30).
 */
function unterbauChunk(id: string, getModuleInfo: GetModuleInfo): string | undefined {
  if (!eagerSet) {
    const app = collectStatic(APP_ROOT, getModuleInfo);
    if (app.size < 2) {
      // Sonst fiele der Umbau still auf „macht nichts" zurück und niemand
      // merkte es — der Erst-Start wäre wieder ein Brocken.
      throw new Error(
        `[unterbau] Start-Kette nicht gefunden: ${APP_ROOT} liefert ${app.size} Module. ` +
        `Wurde die Datei verschoben? Ohne sie ist die Aufteilung wirkungslos.`,
      );
    }
    eagerSet = app;
  }
  if (BOOT_MODULES.test(id) || !eagerSet.has(id)) return undefined;
  return 'unterbau';
}

/**
 * Obergrenze für alles, was VOR dem ersten Bildschirm über die Leitung muss:
 * das Start-Stück, der Unterbau, die geteilten Bibliotheken und das CSS. Die
 * Sprache zählt nicht mit — sie hängt an Card 0.30 und wird einzeln geholt.
 *
 * Gemessen mit Deckblatt 1059: 1,84 MiB. Die Grenze liegt knapp darüber, und
 * das ist Absicht. Ohne sie wächst die Vorab-Ladung unbemerkt zurück: Ein
 * einziger statischer Import eines Bildschirms in App.tsx holt das Stück wieder
 * ins Start-Bündel, die App läuft weiter, und niemand sieht es — genau so war
 * der Zustand vor 1059 (4,13 MB in einem Brocken).
 *
 * Wer sie hochsetzt, sollte vorher wissen, WAS gewachsen ist. Meist ist die
 * richtige Antwort nicht die höhere Grenze, sondern ein `lazy()` mehr.
 *
 * Hier war es einmal nicht so, und darum steht die Zahl jetzt höher. Gemessen
 * an zwei Bauten desselben Baums: `193b683a` — der letzte Stand, der wirklich
 * ausgeliefert wurde — 2.189.659 Byte; `e7bff689`, dreizehn Commits später,
 * 2.202.794 Byte und damit 784 Byte über der alten Grenze von 2,1 MiB. Der
 * Zuwachs von 13.137 Byte liegt fast vollständig im `unterbau` (2.026.651 →
 * 2.039.788). `main-app` ist dabei sogar geschrumpft (52.817 → 52.787),
 * `screen-chunks` blieb bei rund 2 KiB: kein Bildschirm ist zurückgerutscht,
 * es ist rund 1 KiB je Commit aus der gewöhnlichen Arbeit, verteilt über
 * alles, was von `main-app` aus statisch erreichbar ist. Dagegen hilft kein
 * `lazy()` an einer Stelle — die Grenze war schlicht erreicht.
 *
 * 2,25 MiB lassen 156.502 Byte Luft. Der Wächter greift damit unverändert für
 * das, wogegen er steht: ein Bildschirm oder eine Bibliothek, die wieder
 * statisch am Start hängt, wiegt ein Vielfaches davon. Was die höhere Zahl
 * NICHT löst: die Start-Last ist seit 1059 von 1,84 auf 2,10 MiB gewachsen. Ob
 * dafür etwas aus dem `unterbau` heraus soll, ist eine Produkt-Frage (P10) und
 * liegt bei Aras.
 */
const START_BUDGET_BYTES = 2.25 * 1024 * 1024;

/**
 * Vite plugin: wacht über die Vorab-Ladung (Deckblatt 1059).
 *
 * Läuft im fertigen Bündel und rechnet zusammen, was der Browser holen muss,
 * bevor er etwas zeigen kann: das Einstiegs-Stück und alles, was daran über
 * STATISCHE Importe hängt. Dynamisch nachgeladene Stücke bleiben draußen —
 * genau die sind ja der Gewinn.
 *
 * Bewusst hier statt als Prüflauf: Das Deploy-Gate prüft VOR dem Bauen, ein
 * Test käme also gar nicht an das fertige Bündel heran. So greift die Schranke
 * bei jedem Bau — Deploy, Desktop und Android gleichermaßen.
 */
/**
 * Die Dateien, die vor dem ersten Bildschirm geladen werden — gefüllt vom
 * Wächter beim Bauen, gelesen von der Vorrats-Ausnahme des Service Workers.
 * Ein Bau, zwei Verbraucher: so kann der Vorrat nicht von der echten Start-Last
 * abdriften, und es gibt keine Liste, die jemand pflegen müsste.
 */
let startChunkFiles: Set<string> | null = null;
/**
 * Alle vom Bau erzeugten JS-Stücke. Nötig, damit die Vorrats-Ausnahme nur über
 * BAU-Stücke urteilt: Dateien aus `public/` (etwa `boot-theme.js`, das das
 * Farbschema vor dem ersten Malen setzt) sind kein Stück und dürfen nie durchs
 * Raster fallen — ohne sie blitzt beim Start das falsche Schema auf.
 */
let allChunkFiles: Set<string> | null = null;
/**
 * Der Fehler, an dem der Wächter abgebrochen ist — falls er abgebrochen ist.
 *
 * Nötig, weil sein Abbruch NICHT der Fehler ist, den der Bau am Ende meldet.
 * Wirft der Wächter in `generateBundle`, läuft das PWA-Plugin trotzdem noch
 * seinen `injectManifest`-Schritt; dort fehlt die nie gefüllte Start-Liste, und
 * DIESE zweite Ausnahme ist die, die in der Ausgabe steht. Die erste kommt
 * nirgends vor — auch nicht weiter oben im Log.
 *
 * Gemessen am 15.09.2026 (Lauf 5217, Fehler #132): gemeldet wurde „Die
 * Start-Liste fehlt — Läuft der Wächter noch vor dem PWA-Plugin…", wirklich
 * passiert war, dass die Start-Last 784 Byte über der Grenze lag. Die Meldung
 * nannte eine Ursache, die es nicht gab, und schickte jeden, der sie las, in
 * die falsche Richtung; der Deploy stand solange.
 *
 * Darum merkt sich der Wächter seinen Abbruch, und die Vorrats-Ausnahme reicht
 * genau ihn weiter statt ihrer eigenen Vermutung. Wer hier etwas ergänzt, lässt
 * das `throw` im Wächter stehen — der Merker ERSETZT den Abbruch nicht, er
 * bewahrt ihn nur für den Fall auf, dass niemand ihn zu sehen bekommt.
 */
let startChunkError: Error | null = null;

/**
 * Obergrenze für die HÜLLE im Vorrat des Service Workers — alles, was ein frisch
 * installiertes Gerät im Hintergrund einlagert und NICHT zur Start-Last gehört:
 * die Seiten, Schriften, Symbole und die Skripte aus `public/`.
 *
 * Vorher waren das 5,57 MiB: der Vorrat nahm jedes Bildschirm-Stück mit, auch
 * die vierzehn, die ein Nutzer nie öffnet. Aras' Entscheidung ist
 * Datensparsamkeit vor Bequemlichkeit — vorab kommt nur, was der Start braucht;
 * ein Bildschirm wird beim Öffnen geholt. Ohne diese Schranke rutschte der alte
 * Zustand unbemerkt zurück, sobald jemand die Ausnahme unten verstellt.
 *
 * Der Vorrat besteht aus genau zwei Teilen, und jeder hat EINE Grenze. Die
 * Start-Stücke bewacht START_BUDGET_BYTES; hier steht nur der Rest. Bis Fehler
 * #135 gab es stattdessen eine Zahl für den ganzen Vorrat (2,6 MiB) — und damit
 * stiess die gewöhnliche Arbeit am `unterbau` an drei Wände nacheinander: am
 * 15.09.2026 an START_BUDGET_BYTES, am 16.09. an der Schranke pro Datei, und
 * dieselbe Messung zeigte die dritte 2.024 Byte vor dem Reissen (Start-Stücke
 * 2.271.060 + Hülle 453.213 gegen 2.726.297). Wächst der Code, meldet sich jetzt
 * nur noch die Start-Last — das ist die Zahl, über die entschieden wird (P10).
 *
 * Gemessen bei der Umstellung (`74ebc221`): Hülle 453.213 Byte in 18 Dateien,
 * die grössten die zwei OpenDyslexic-Schriften (120.356 + 115.280). 0,5 MiB
 * lassen 71.075 Byte Luft — eine weitere Schrift dieser Grösse reisst sie. Wer
 * sie heben will, prüft zuerst, WAS in der Hülle gewachsen ist; die Meldung
 * nennt die Dateien.
 */
const HUELLE_BUDGET_BYTES = 0.5 * 1024 * 1024;

/** Der ganze Vorrat: Start-Last plus Hülle — keine eigene Zahl. */
const PRECACHE_BUDGET_BYTES = START_BUDGET_BYTES + HUELLE_BUDGET_BYTES;

/**
 * Vorrats-Ausnahme: nur die Start-Stücke werden vorab eingelagert.
 *
 * Workbox hat zu diesem Zeitpunkt alles eingesammelt, was in `dist/` liegt.
 * Hier fliegt jede JS-Datei wieder raus, die NICHT zur Start-Last gehört — also
 * jedes Bildschirm-Stück und die zwei nachgelagerten Bibliotheken (Anruf,
 * Emoji-Wähler). Sie werden beim Öffnen geholt; der Server liefert sie mit
 * `immutable` und einem Jahr Haltbarkeit, ein zweites Öffnen kostet also nichts.
 *
 * Es gibt keine Liste: was drin bleibt, sagt der Wächter, der dieselbe Kette
 * ohnehin schon für die Start-Last läuft. Was nachgeladen wird, ist damit
 * automatisch nicht vorab geladen — dieselbe Regel wie bei den Sprachen.
 *
 * Alles, was kein JavaScript ist (die Seite selbst, Stile, Symbole, Schriften),
 * bleibt unangetastet: das ist die Hülle, ohne die gar nichts erscheint.
 */
type VorratsEintrag = { url: string; revision: string | null; size: number };

function nurStartStueckeVorabladen(entries: VorratsEintrag[]) {
  if (!startChunkFiles) {
    // Ist der Wächter abgebrochen, ist SEIN Abbruch der Fehler dieses Baus —
    // nicht die leere Liste, die davon übrig blieb (siehe startChunkError).
    if (startChunkError) throw startChunkError;
    // Ohne die Start-Liste wäre jede Wahl falsch: alles behalten hiesse den
    // alten Zustand zurück, alles wegwerfen eine App, die nicht mehr startet.
    throw new Error(
      '[Vorrat] Die Start-Liste fehlt — startPayloadGuardPlugin hat sie nicht gefüllt. ' +
      'Läuft der Wächter noch vor dem PWA-Plugin, und trägt der Bau den Einstieg „main"? ' +
      '(Deckblatt 1059)',
    );
  }
  const start = startChunkFiles;
  const stuecke = allChunkFiles ?? new Set<string>();
  const behalten = entries.filter((e) => {
    const pfad = e.url.replace(/^\/+/, '').split('?')[0];
    // Nur über BAU-Stuecke wird geurteilt. Alles andere — die Seite selbst,
    // Stile, Symbole, Schriften und die Skripte aus `public/` — bleibt drin.
    return !stuecke.has(pfad) || start.has(pfad);
  });

  const mib = (n: number) => `${(n / 1024 / 1024).toFixed(2)} MiB`;
  const huelle = behalten.filter((e) => !start.has(e.url.replace(/^\/+/, '').split('?')[0]));
  const huelleBytes = huelle.reduce((s, e) => s + e.size, 0);
  if (huelleBytes > HUELLE_BUDGET_BYTES) {
    const gross = [...huelle].sort((a, b) => b.size - a.size).slice(0, 8);
    throw new Error(
      `[Vorrat] ${mib(huelleBytes)} Hülle würden vorab eingelagert — erlaubt sind ${mib(HUELLE_BUDGET_BYTES)}.\n` +
      gross.map((e) => `    ${mib(e.size).padStart(9)}  ${e.url}`).join('\n') +
      `\n\n  Zur Hülle zählt alles im Vorrat ausser den Start-Stücken: Seiten, Schriften, ` +
      `Symbole, Skripte aus public/. Die Grenze steht in vite.config.ts (HUELLE_BUDGET_BYTES).`,
    );
  }
  // Rückversicherung: die Start-Stücke hier sind dieselben, die der Wächter
  // gegen START_BUDGET_BYTES gezählt hat. Reisst die Summe trotzdem, zählen
  // die beiden nicht mehr dasselbe — und das soll auffallen, nicht durchgehen.
  const bytes = behalten.reduce((s, e) => s + e.size, 0);
  if (bytes > PRECACHE_BUDGET_BYTES) {
    const gross = [...behalten].sort((a, b) => b.size - a.size).slice(0, 8);
    throw new Error(
      `[Vorrat] ${mib(bytes)} würden vorab eingelagert — erlaubt sind ${mib(PRECACHE_BUDGET_BYTES)} ` +
      `(Start-Last + Hülle), die Hülle allein liegt aber darunter.\n` +
      gross.map((e) => `    ${mib(e.size).padStart(9)}  ${e.url}`).join('\n') +
      `\n\n  Dann zählt der Vorrat andere Start-Stücke als startPayloadGuardPlugin — ` +
      `die Rechnung beider gehört nebeneinandergelegt, nicht eine Grenze gehoben.`,
    );
  }
  return { manifest: behalten };
}

function startPayloadGuardPlugin(): Plugin {
  return {
    name: 'aregoland-start-payload-guard',
    apply: 'build',
    generateBundle(_options, bundle) {
      try {
        const chunks = Object.values(bundle).filter(
          (o): o is Extract<typeof o, { type: 'chunk' }> => o.type === 'chunk',
        );
        const entry = chunks.find((c) => c.isEntry && c.name === 'main');
        if (!entry) return; // Bau ohne unseren Einstieg (z.B. Service Worker)

        // Der App-Rumpf hängt an einem DYNAMISCHEN Import (main.tsx holt main-app
        // erst nach der Speicher-Rückholung). Vom Einstieg aus ist er also nicht
        // statisch erreichbar — gezählt werden muss er trotzdem, denn ohne ihn
        // gibt es keinen Bildschirm. Darum ist er zweite Wurzel.
        const appRoot = chunks.find((c) => c.name === 'main-app');
        if (!appRoot) {
          throw new Error(
            '[Vorab-Ladung] Das Stück „main-app" ist im Bündel nicht auffindbar. ' +
            'Ohne es zählt der Wächter am App-Rumpf vorbei und würde stumm alles durchwinken ' +
            '(Deckblatt 1059). Wurde src/main-app.tsx umbenannt oder anders eingehängt?',
          );
        }

        const eager = new Set<string>();
        const walk = (fileName: string) => {
          if (eager.has(fileName)) return;
          eager.add(fileName);
          const part = bundle[fileName];
          if (part?.type !== 'chunk') return;
          for (const next of part.imports) walk(next);
          for (const css of part.viteMetadata?.importedCss ?? []) eager.add(css);
        };
        walk(entry.fileName);
        walk(appRoot.fileName);

        let bytes = 0;
        const parts: Array<[string, number]> = [];
        for (const fileName of eager) {
          const part = bundle[fileName];
          const size = part?.type === 'chunk'
            ? Buffer.byteLength(part.code)
            : Buffer.byteLength(part?.source ?? '');
          bytes += size;
          parts.push([fileName, size]);
        }

        const mib = (n: number) => `${(n / 1024 / 1024).toFixed(2)} MiB`;
        if (bytes > START_BUDGET_BYTES) {
          parts.sort((a, b) => b[1] - a[1]);
          throw new Error(
            `[Vorab-Ladung] ${mib(bytes)} müssen vor dem ersten Bildschirm geladen werden — ` +
            `erlaubt sind ${mib(START_BUDGET_BYTES)}.\n` +
            parts.slice(0, 8).map(([f, s]) => `    ${mib(s).padStart(9)}  ${f}`).join('\n') +
            `\n\n  Meist steckt dahinter ein Bildschirm oder eine Bibliothek, die wieder ` +
            `STATISCH importiert wird statt per lazy()/import() (Deckblatt 1059).\n` +
            `  Nachsehen: welches Stück oben ungewöhnlich gross ist. Die Grenze steht in ` +
            `vite.config.ts (START_BUDGET_BYTES).`,
          );
        }
        this.warn(`[Vorab-Ladung] ${mib(bytes)} von ${mib(START_BUDGET_BYTES)} (${eager.size} Dateien).`);
        // Für den Vorrat des Service Workers weiterreichen: er soll genau das
        // einlagern, was hier steht — und sonst kein Bildschirm-Stück.
        startChunkFiles = eager;
        allChunkFiles = new Set(chunks.map((c) => c.fileName));
      } catch (e) {
        // Weiterwerfen — der Bau MUSS hier abbrechen. Gemerkt wird nur,
        // damit die Meldung am Ende diesen Fehler nennt und nicht die
        // leere Start-Liste, die er hinterlässt (siehe startChunkError).
        startChunkError = e instanceof Error ? e : new Error(String(e));
        throw e;
      }
    },
  };
}

/**
 * Vite plugin: baut die öffentliche Haus-Seite gleich hinterher (Deckblatt 1163).
 *
 * `public.html` war früher ein zweiter Einstieg DIESES Baus. Damit lag sie in
 * demselben Modul-Graph wie die App — und alles Geteilte (React, die Symbole,
 * `MediaOverlay`) landete im Stück `unterbau`. Die kleine öffentliche Seite zog
 * damit den kompletten Start-Rumpf der App über die Leitung, 1,74 MB für ein
 * Impressum (P10). Seit 1163 hat sie einen eigenen Bau mit eigenem Graph:
 * vite.public.config.ts.
 *
 * Warum hier angehängt und nicht als zweiter Befehl in den Skripten: die App
 * wird an fünf Stellen gebaut (`pnpm build`, restart-frontend.sh, desktop- und
 * android-release.sh, das Gate) — und alle rufen `vite build` direkt auf. Ein
 * zweiter Befehl wäre an jeder einzelnen nachzutragen und beim nächsten
 * Bau-Weg wieder zu vergessen; die Seite fehlte dann still im Bündel. So kann
 * das nicht passieren: wer die App baut, baut die öffentliche Seite mit, auch
 * mit `--outDir`.
 *
 * `enforce: 'post'` ist keine Kosmetik: der Service Worker sammelt seinen
 * Vorrat in `closeBundle` ein (VitePWA). Liefe dieser Bau vorher, lägen seine
 * Dateien schon im Ordner und die App würde die öffentliche Seite mit
 * einlagern — Ballast auf jedem Gerät, für eine Seite, die die App nie öffnet.
 */
function oeffentlicheSeiteBauenPlugin(): Plugin {
  let outDir = '';
  let root = '';
  return {
    name: 'aregoland-public-page-build',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      root = config.root;
      outDir = path.resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      // Rückversicherung gegen einen Bau, der sich selbst startet. Heute kann
      // das nicht passieren — `vite.public.config.ts` steht für sich und hat
      // dieses Plugin nicht. Baut es jemand später auf dieser Datei auf (etwa
      // per mergeConfig), liefe der Bau ohne die Sperre endlos.
      if (process.env.AREGOLAND_PUBLIC_BUILD === '1') return;
      const { build } = await import('vite');
      process.env.AREGOLAND_PUBLIC_BUILD = '1';
      try {
        await build({
          root,
          configFile: path.resolve(projectDir, 'vite.public.config.ts'),
          build: { outDir },
        });
      } finally {
        delete process.env.AREGOLAND_PUBLIC_BUILD;
      }
    },
  };
}

/**
 * Vite plugin: die öffentliche Seite `/al-id-regeln` (Deckblatt 1342fb).
 *
 * Sie trägt den Abschnitt „Deine AL-ID aussuchen" aus der Bedienungs-Hilfe und
 * ist der Link, der bei Startnext unter jedem Dankeschön steht. Der Käufer dort
 * hat noch kein Konto — die Hilfe IN der App erreicht ihn nicht.
 *
 * ERZEUGT, NICHT ABGELEGT: Der Rumpf entsteht aus
 * `public/bedienung/2 Mein Konto Bedienung.md`. Warum nicht als fertige Datei in
 * `public/` wie die drei Rechts-Seiten, steht ausführlich in
 * `scripts/al-id-regeln-seite.mjs` — kurz: AL zieht den Bedienungs-Spiegel
 * automatisch nach und committet dabei AUSDRÜCKLICH nur `public/bedienung`. Eine
 * erzeugte Datei daneben würde geschrieben und nie committet.
 *
 * Im Dev-Server beantwortet dasselbe Plugin den Pfad — sonst stünde beim
 * Entwickeln etwas anderes da als live, und geprüft würde der Unterschied.
 * Darum hängt es im Plugin-Array VOR `oeffentlicheSeiteDevPlugin`: wer zuerst
 * dransteht, gewinnt.
 */
function alIdRegelnSeitePlugin(): Plugin {
  const quelle = path.resolve(projectDir, AL_ID_REGELN.QUELL_DATEI);
  return erzeugteSeitePlugin('aregoland-al-id-regeln-seite', AL_ID_REGELN.SEITEN_PFAD, () =>
    AL_ID_REGELN.seiteAusDatei(quelle),
  );
}

/**
 * Vite plugin: die öffentliche Seite `/nutzungsbedingungen` (Deckblatt 1718).
 *
 * Gleiche Bauart wie `/al-id-regeln`: erzeugt, nicht abgelegt. Der Wortlaut
 * kommt aus `de.json` (`spaces.officialTerms*`), der Aufbau aus
 * `src/app/lib/terms-of-service.ts` — dieselben Quellen, die die Hilfe der App
 * liest. Eine zweite, getippte Fassung wie bei der Datenschutzerklärung gibt es
 * darum nicht. Steht aus demselben Grund VOR `oeffentlicheSeiteDevPlugin`.
 */
function nutzungsbedingungenSeitePlugin(): Plugin {
  const quelle = path.resolve(projectDir, NUTZUNGSBEDINGUNGEN.QUELL_DATEI);
  return erzeugteSeitePlugin('aregoland-nutzungsbedingungen-seite', NUTZUNGSBEDINGUNGEN.SEITEN_PFAD, () =>
    NUTZUNGSBEDINGUNGEN.seiteAusDatei(quelle),
  );
}

/**
 * Eine erzeugte Seite: beim Bauen als `<pfad>.html` in den Ausgabe-Ordner, im
 * Dev-Server unter `/<pfad>` beantwortet. nginx liefert sie live über eine
 * eigene `location =` aus (deploy/nginx/aregoland.conf).
 */
function erzeugteSeitePlugin(name: string, seitenPfad: string, seite: () => string): Plugin {
  let outDir = '';

  return {
    name,
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    // `closeBundle`, nicht `buildStart`: vorher ist `public/` noch nicht in den
    // Ausgabe-Ordner kopiert, und der Kopier-Schritt würde die Seite nicht
    // überschreiben — sie läge nur zufällig richtig.
    closeBundle() {
      if (!outDir) return;
      mkdirSync(outDir, { recursive: true });
      writeFileSync(path.join(outDir, `${seitenPfad}.html`), seite());
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pfad = (req.url ?? '').split('?')[0].replace(/\/$/, '');
        if (pfad !== `/${seitenPfad}` && pfad !== `/${seitenPfad}.html`) {
          return next();
        }
        let html: string;
        try {
          html = seite();
        } catch (e) {
          // Beim Entwickeln laut sein: fehlt die Quelle, ist die Seite leer,
          // und das fällt sonst erst dem Besucher auf.
          res.statusCode = 500;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end(`${seitenPfad}: ${(e as Error).message}`);
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(req.method === 'HEAD' ? '' : html);
      });
    },
  };
}

/**
 * Saubere URLs, die auf `aregoland.eu` eine STATISCHE Datei liefern statt der
 * öffentlichen Seite. Muss zu den `location = /…`-Blöcken in
 * deploy/nginx/aregoland.conf passen — kommt dort eine Rechts-Seite dazu,
 * gehört sie auch hierher. Ohne die Liste zeigte der Dev-Server für
 * `/datenschutz` die „Diese Seite existiert nicht"-Ansicht der öffentlichen
 * Seite: das Kürzel-Format trifft auf diese Pfade nämlich zu.
 */
// Die statischen Rechts-Seiten, die live an `public.html` vorbeilaufen (je eine
// eigene `location =` in deploy/nginx/aregoland.conf). Wer hier eine vergisst,
// merkt es nur beim Entwickeln: der Pfad fällt dann in den Kuerzel-Rueckfall
// und die Seite meldet „Diese Seite existiert nicht" — live steht sie da.
// `al-id-regeln` steht hier BEWUSST nicht mit drin, obwohl es eine eigene
// `location =` hat: die Seite ist nicht abgelegt, sondern erzeugt, und
// `alIdRegelnSeitePlugin` beantwortet den Pfad im Dev-Server schon vorher (ebenso
// `nutzungsbedingungen` über `nutzungsbedingungenSeitePlugin`). Der
// Zweck dieser Liste — im Dev nicht in den Kuerzel-Rueckfall zu fallen — ist
// damit erfuellt; ein Eintrag hier wuerde die Adresse auf eine `public/`-Datei
// umschreiben, die es nicht gibt, und 404 liefern.
const NGINX_STATISCHE_SEITEN = ['datenschutz', 'konto-loeschen', 'impressum'];

/** Einmal gewarnt reicht — sonst pro Seitenaufruf eine Zeile im Terminal. */
let pwaRestGemeldet = false;

/**
 * Nimmt der öffentlichen Seite wieder ab, was VitePWA ihr im Dev-Server anhängt:
 * den `<link rel="manifest">` und die Registrierung des Entwicklungs-Service-
 * Workers.
 *
 * Warum: Die Seite läuft hier durch die Umwandlungs-Kette der APP, weil es im
 * Dev-Server nur einen Server und eine Konfiguration gibt. Ihr eigener Bau
 * (vite.public.config.ts) kennt VitePWA gar nicht — live hat sie also weder das
 * eine noch das andere. Beides stehen zu lassen wäre kein Schönheitsfehler: der
 * Manifest-Link böte auf der öffentlichen Seite die App zur Installation an, und
 * der Service Worker beantwortet Navigationen mit gecachter `index.html`, sobald
 * das Netz einmal nicht antwortet — dann stünde beim Nachladen die App da, wo
 * die öffentliche Seite geprüft werden sollte. Genau solche Unterschiede
 * zwischen Entwicklung und Live soll dieser Weg abbauen, nicht neu schaffen.
 */
function ohnePwaZutaten(html: string, logger: { warn(msg: string): void }): string {
  const sauber = html
    .replace(/\s*<link\s+rel="manifest"[^>]*>/gi, '')
    .replace(/\s*<script\s+id="vite-plugin-pwa:[^"]*"[\s\S]*?<\/script>/gi, '');
  // Ändert VitePWA sein Markup, greift das Muster nicht mehr — dann soll das
  // laut auffallen und nicht still wieder in der Seite landen.
  if (!pwaRestGemeldet && /vite-plugin-pwa|rel="manifest"/i.test(sauber)) {
    pwaRestGemeldet = true;
    logger.warn(
      '\n  [Öffentliche Seite] VitePWA hängt der Seite etwas an, das `ohnePwaZutaten`\n' +
      '  (vite.config.ts) nicht mehr trifft. Live hat die Seite das nicht — Muster nachziehen.\n',
    );
  }
  return sauber;
}

/**
 * Vite plugin: `/<kürzel>` zeigt auch im Dev-Server die öffentliche Haus-Seite
 * (Deckblatt 1225).
 *
 * Live macht das nginx: auf `aregoland.eu` fängt `try_files $uri $uri/
 * /public.html` jeden Pfad ab, der keine Datei ist, und `public-main.tsx`
 * entscheidet dann selbst, ob es ein gültiges Kürzel ist (sonst weiter in die
 * App). Der Dev-Server kannte diesen Rückfall nicht — er beantwortete jeden
 * unbekannten Pfad mit `index.html`, also mit der App. Die öffentliche Seite
 * war damit nur über einen Umweg zu sehen (Navigation von Hand umbiegen), und
 * ein Umweg kann einen echten Unterschied zwischen Entwicklung und Live
 * verdecken — gerade seit die Seite ihren eigenen Bau und ihren eigenen
 * Stil-Suchbereich hat (vite.public.config.ts).
 *
 * DIE REGEL IST ABSICHTLICH WEITER ALS DAS KÜRZEL-FORMAT und kennt es gar
 * nicht: alles, was ein einzelner Pfad-Abschnitt ohne Punkt ist, bekommt
 * `public.html`. Damit bleibt die Entscheidung, was ein Kürzel ist, an genau
 * einer Stelle — `extractSlug` in src/public-main.tsx, wie live. Eine zweite
 * Kopie des Formats hier könnte strenger werden als die echte und ein gültiges
 * Kürzel still in die App schicken; so kann das nicht passieren. Was kein
 * Kürzel ist, landet auf demselben Weg wie live in der App: die Seite leitet
 * selbst auf `/index.html` weiter.
 *
 * Was NICHT hierher kommt (jeweils wie live):
 *   * `/` und `/index.html` → die App. Live leitet nginx beides auf
 *     app.aregoland.eu; hier ist die App schon da, das Ziel ist dasselbe.
 *   * Pfade mit Punkt oder mit einem zweiten Abschnitt → Dateien, Vite-Interna
 *     (`/@vite/…`, `/src/…`) und die Bau-Stücke.
 *   * Anfragen ohne `Accept: text/html` → keine Navigation, sondern ein
 *     `fetch` der App (`/version`, `/turn-credentials`, …). Die gingen sonst
 *     mit einer HTML-Seite als Antwort nach Hause.
 *   * ein Pfad, unter dem wirklich eine Datei liegt → nginx' `try_files $uri`.
 */
function oeffentlicheSeiteDevPlugin(): Plugin {
  const publicHtml = path.resolve(projectDir, 'public.html');
  const publicDir = path.resolve(projectDir, 'public');
  /** Ziel für die Haus-Daten; leer = keins gesetzt (siehe `server.proxy`). */
  const signalingZiel = process.env.VITE_SIGNALING_HTTP_URL ?? '';
  let zielHinweisGezeigt = false;

  return {
    name: 'aregoland-public-page-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();

        const roh = (req.url ?? '/').split('?')[0].split('#')[0];
        let pfad: string;
        try {
          pfad = decodeURIComponent(roh);
        } catch {
          return next(); // kaputte Prozent-Kodierung: Vite soll das beantworten
        }

        // Die Haus-Daten der öffentlichen Seite. Live proxyt nginx sie auf den
        // Signaling-Server (`location /public-space/`), hier tut das
        // `server.proxy` — aber nur, wenn ein Ziel gesetzt ist. Ohne Ziel liefe
        // die Anfrage in den SPA-Rückfall und käme als index.html mit HTTP 200
        // zurück; die Seite meldete dann „Netzfehler" und der Grund stünde
        // nirgends (P14). Darum eine klare Absage plus ein Wort im Terminal.
        if (pfad.startsWith('/public-space/')) {
          if (signalingZiel) return next(); // der Proxy übernimmt
          if (!zielHinweisGezeigt) {
            zielHinweisGezeigt = true;
            server.config.logger.warn(
              `\n  [Öffentliche Seite] Die Seite hat Haus-Daten angefragt (${pfad}), aber es ist kein\n` +
              `  Signaling-Server eingetragen. Dev-Server mit Ziel neu starten, z.B.:\n` +
              `      VITE_SIGNALING_HTTP_URL=http://127.0.0.1:3002 pnpm dev\n`,
            );
          }
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'no_signaling_target' }));
          return;
        }

        const abschnitt = pfad.replace(/^\//, '').replace(/\/$/, '');
        if (!abschnitt) return next();                 // die Wurzel = App
        if (abschnitt.includes('/')) return next();    // mehr als ein Abschnitt
        if (abschnitt.includes('.')) return next();    // Datei-Anfrage
        if (/^[_@]/.test(abschnitt)) return next();    // Vite-Interna, /__dev-server-root
        if (!(req.headers.accept ?? '').includes('text/html')) return next();

        // `try_files $uri`: liegt dort wirklich etwas, gewinnt die Datei.
        if (existsSync(path.join(publicDir, abschnitt)) || existsSync(path.join(projectDir, abschnitt))) {
          return next();
        }

        // Die Rechts-Seiten liegen live unter ihrer sauberen URL, nicht unter
        // der öffentlichen Seite. `try_files /<name>.html` — hier reicht es,
        // die Adresse umzuschreiben; den Rest macht Vites Auslieferung.
        if (NGINX_STATISCHE_SEITEN.includes(abschnitt)) {
          req.url = `/${abschnitt}.html`;
          return next();
        }

        try {
          const mitPwa = await server.transformIndexHtml(
            req.url ?? '/',
            readFileSync(publicHtml, 'utf-8'),
            req.originalUrl,
          );
          const html = ohnePwaZutaten(mitPwa, server.config.logger);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.end(req.method === 'HEAD' ? '' : html);
        } catch (e) {
          next(e);
        }
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  define: {
    // __APP_VERSION__ ist mit Deckblatt 1003 entfallen: die Zahl kam aus
    // package.json und wurde von jedem Android-Release mitgehoben — genau die
    // Kopplung, die mit der getrennten Zählung je Fassung aufgelöst wurde.
    // Danach hätte sie nie wieder gestanden. Der Stand der App ist der Commit
    // plus das Bau-Datum (src/app/lib/app-state.ts), die Zahl der Hülle steht
    // in versions.json.
    __GIT_HASH__: JSON.stringify(gitHash),
    __BUILD_COMMIT__: JSON.stringify(gitHashFull),
    __BUILD_DATE__: JSON.stringify(buildDate),
  },
  esbuild: {
    // Nur der Produktions-Build wirft console.*- und debugger-Aufrufe weg, darum
    // die Bindung an `command`. Die `esbuild`-Option gilt naemlich für JEDE
    // TS/TSX-Umwandlung — auch für die des Dev-Servers. Global gesetzt war sie
    // deshalb ein stiller Maulkorb für die Entwicklung: ein console.log kam nie
    // an, und man sucht den Fehler an der falschen Stelle.
    drop: command === 'build' ? ['console', 'debugger'] : [],
  },
  build: {
    rollupOptions: {
      // Nur die App. `public.html` hat seit 1163 einen eigenen Bau
      // (vite.public.config.ts), den `oeffentlicheSeiteBauenPlugin` anhängt.
      input: {
        main: path.resolve(projectDir, 'index.html'),
      },
      output: {
        manualChunks(id: string, { getModuleInfo }: { getModuleInfo: GetModuleInfo }) {
          if (id.includes('@privacyresearch/libsignal-protocol-typescript')) return 'signal';
          return unterbauChunk(id, getModuleInfo);
        },
        // Sprach-Stücke tragen ein eigenes Namensmuster, damit der Service
        // Worker sie vom Vorrat ausnehmen kann (`globIgnores` unten). Ohne den
        // Namen müsste die Ausnahme raten, und alle 27 Sprachen lägen wieder
        // vorab im Vorrat — genau das, was Card 0.30 abschafft.
        chunkFileNames: (chunk) =>
          /[\\/]src[\\/]i18n[\\/]locales[\\/][a-z-]+\.json$/.test(chunk.facadeModuleId ?? '')
            ? 'assets/locale-[name]-[hash].js'
            : 'assets/[name]-[hash].js',
      },
    },
  },
  server: {
    host: '0.0.0.0',
    // Haupt-Checkout: 5173 (daran hängen systemd-Dienst, start.sh, tauri dev).
    // Git-Worktree: eigener Port — sonst schnappt sich ein Testlauf aus dem
    // Worktree den Server des Haupt-Checkouts und misst fremden Code.
    //
    // Ein PLAYWRIGHT-Lauf landet hier nie auf 5173: playwright.config.ts setzt
    // dem Kind `VITE_PORT` auf den Test-Port, und der ist immer abgeleitet.
    // Siehe dev-server.ts.
    port: devServerPort(projectDir),
    // Ohne strictPort weicht Vite still auf den nächsten freien Port aus. Genau so
    // entstand ein zweiter, verwaister Dev-Server auf 5174, den niemand erwartete.
    // Lieber lauter Abbruch als ein Server auf einem Port, den keiner kennt.
    strictPort: true,
    allowedHosts: true,
    // Die Haus-Daten der öffentlichen Seite (`/public-space/<kürzel>`). Live
    // hängt der Pfad hinter nginx auf dem Signaling-Server; die Seite fragt ihn
    // darum same-origin und relativ ab. Damit sie auch hier etwas anderes zeigt
    // als ihren Fehler-Zustand, macht der Dev-Server dasselbe — sobald ein Ziel
    // eingetragen ist (`VITE_SIGNALING_HTTP_URL`, die vorhandene Dev-Adresse des
    // Backends). Ein Proxy statt einer absoluten URL im Seiten-Code, weil die
    // Anfrage dann genau die bleibt, die auch live rausgeht: same-origin,
    // relativ, ohne CORS. Ohne Ziel sagt die Middleware in
    // `oeffentlicheSeiteDevPlugin` klar ab, statt still index.html zu liefern.
    proxy: process.env.VITE_SIGNALING_HTTP_URL
      ? {
          '/public-space': {
            target: process.env.VITE_SIGNALING_HTTP_URL,
            changeOrigin: true,
          },
        }
      : undefined,
    hmr: {
      overlay: false,
    },
    watch: {
      // Die schweren Bau-Ordner NICHT ueberwachen. Sie gehoeren keinem
      // Frontend-Modul, ändern sich nur beim Bauen — und `target/` allein traegt
      // im geteilten Checkout des Bau-Servers ~27 GB in zehntausenden Dateien.
      // Ohne diese Ausnahme frisst der Watcher das inotify-Kontingent auf und der
      // Dev-Server stirbt beim Start mit `ENOSPC: System limit for number of file
      // watchers reached` — Playwright bekommt dann keinen Server auf 5173 und
      // JEDER Browser-Test fällt mit ERR_CONNECTION_REFUSED um. Auf dem
      // App-Server fiel das nie auf: dort steht das Kernel-Limit auf 524288 und
      // ein systemd-Vite lief ohnehin schon.
      ignored: [
        '**/desktop/src-tauri/target/**',
        '**/desktop/src-tauri/gen/**',
        '**/dist-dev/**',
        '**/dist-app/**',
      ],
    },
  },
  plugins: [
    // The React and Tailwind plugins are both required for Make, even if
    // Tailwind is not being actively used – do not remove them
    devServerRootPlugin(),
    // Vor oeffentlicheSeiteDevPlugin: das dort schriebe `/al-id-regeln` auf eine
    // `public/`-Datei um, die es nicht gibt (die Seite wird erzeugt).
    alIdRegelnSeitePlugin(),
    // Aus demselben Grund davor: auch `/nutzungsbedingungen` wird erzeugt.
    nutzungsbedingungenSeitePlugin(),
    // Nach devServerRootPlugin: beide hängen ihre Middleware vor Vites eigene,
    // in dieser Reihenfolge. `/__dev-server-root` bliebe zwar ohnehin
    // unangetastet (führender Unterstrich), aber wer zuerst dransteht, gewinnt.
    oeffentlicheSeiteDevPlugin(),
    startPayloadGuardPlugin(),
    bedienungIndexPlugin(),
    i18nLocalesPlugin(),
    react(),
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      // Auto-Inject deaktiviert — sonst landet `registerSW.js` auch in
      // public.html und der SW wird auf der Hauptseite registriert.
      // Registrierung erfolgt manuell, domain-aware in src/main.tsx.
      injectRegister: false,
      // DRITTER WEG IN DEN VORRAT, und er geht an `globIgnores` VORBEI: was hier
      // steht, schiebt das Plugin in dasselbe `globs`-Array wie die
      // Manifest-Icons (vite-plugin-pwa/dist/index.js Z. 97-108) und haengt es
      // als `additionalManifestEntries` an — hinter `manifestTransforms`.
      // `globIgnores` ist rein workbox-seitig und kommt in der Plugin-Datei
      // 0-mal vor; sein `glob`-Aufruf kennt keine `ignore`-Option.
      //
      // Gemessen 1787t, je ein Bau, mit `og-image.jpg` versuchsweise hier drin
      // OBWOHL es in `globIgnores` steht: 27 statt 26 Eintraege, 1x im
      // `dist/sw.js`. **Und die gemeldete Groesse ruehrt sich nicht** — der
      // Waechter zaehlt in BEIDEN Bauten byte-identisch 2.497.456 Byte in 22
      // Eintraegen, waehrend der Vorrat echt von 2.532.640 (26 Eintraege) auf
      // 2.597.854 (27) steigt. Das ist die stillste der drei Bruchstellen: der
      // Bau bleibt gruen, die Zahl bleibt GLEICH, und der Nutzer zieht die
      // 65.214 Byte des Bildes mehr.
      //
      // Der Blindfleck ist genau das Angehaengte, und die Eintrags-Zahl zeigt
      // es unabhaengig von jeder Byte-Rechnung: 26 - 22 = 4 Dateien, die der
      // Waechter nie sieht. Ihre Summe ist die Differenz 2.532.640 - 2.497.456
      // = 35.184 = favicon.ico (7.627) + apple-touch-icon.png (25.044) +
      // icon.svg (2.048) + manifest.webmanifest (465), also die drei Zeilen
      // hier plus das Manifest.
      //
      // DIE ZAHLEN SIND EXAKT UND NICHT AUS DER ANZEIGE ZURUECKGERECHNET. Das
      // Bau-Protokoll meldet gerundete KiB; `2438.92 * 1024` trifft den echten
      // Wert nur auf +-5 Byte genau, und genau daran ging diese Rechnung beim
      // ersten Mal um 4 Byte nicht auf (1787ab). Wer sie nachmisst, liest die
      // rohe Zahl aus `nurStartStueckeVorabladen`, nicht aus der Anzeige.
      //
      // Was hier steht, gehoert also mit Absicht in den Vorrat: `favicon.ico`
      // ist das Benachrichtigungs-Icon und wird offline gebraucht. Ein Bild,
      // das nur ein fremder Sammler holt, gehoert NIE hierher — festgehalten
      // in `tests/bundle-split.smoke.mjs`.
      includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'icon.svg'],
      // Die drei Manifest-Icons NICHT zusaetzlich in den Vorrat haengen. Das
      // Plugin schiebt sie sonst als `additionalManifestEntries` an die Liste —
      // und zwar NACH `manifestTransforms`, also hinter dem Ruecken der
      // Vorrats-Ausnahme unten. Zusammen mit `globIgnores` (weiter unten) fallen
      // die zwei 512er damit wirklich aus dem Vorrat; jeder der beiden Hebel
      // ALLEIN ist wirkungslos, siehe die Zahlen dort. `includeAssets` ist ein
      // getrennter Zweig und bleibt unberuehrt: `favicon.ico` (Benachrichtigungs-
      // Icon), `apple-touch-icon.png` und `icon.svg` bleiben vorab drin.
      includeManifestIcons: false,
      manifest: {
        // Die App heißt überall „Aregoland", ohne Zusatz (Aras, Deckblatt 1003).
        name: 'Aregoland',
        short_name: 'Aregoland',
        description: 'Sichere Kommunikation & Organisation',
        lang: 'de',
        theme_color: '#4f46e5',
        background_color: '#1e1b4b',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      injectManifest: {
        // Die Schranke pro DATEI ist die Schranke fuer den GANZEN Vorrat — keine
        // eigene Zahl. In den Vorrat kommt ohnehin nur die Start-Last plus Huelle
        // (`nurStartStueckeVorabladen`), und die bewachen schon zwei Grenzen:
        // START_BUDGET_BYTES (was vor dem ersten Bildschirm geladen wird) und
        // HUELLE_BUDGET_BYTES (der Rest des Vorrats). Eine Datei ueber ihrer
        // Summe liesse den Vorrat ohnehin platzen.
        //
        // Bis Fehler #135 stand hier eine eigene Zahl, 2 MiB, und sie war eine
        // dritte Wand gegen dasselbe gewoehnliche Wachstum: der `unterbau`
        // wuchs vom 15. zum 16.09.2026 ueber 29 Auslieferungen von 1.994,24 auf
        // 2.102,14 kB (Vite-Anzeige), der groesste Schritt 25,6 kB, und riss
        // sie, waehrend die Start-Last (2,16 von 2,25 MiB) noch Luft hatte.
        // Workbox wirft dann nur „won't be precached", ohne zu sagen, was
        // gewachsen ist — die eigenen Grenzen nennen es.
        //
        // Die Wirkung des Plugins muss bleiben: ohne JEDE Schranke laege die
        // Workbox-Vorgabe (2 MiB) wieder an. Wer hier eine eigene Zahl
        // einsetzt, baut die dritte Wand zurueck.
        maximumFileSizeToCacheInBytes: PRECACHE_BUDGET_BYTES,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
        // Die Sprach-Stuecke bleiben BEWUSST draussen: sonst laege wieder jede
        // der 27 Sprachen vorab auf dem Geraet. Ohne Netz verfuegbar sind sie
        // trotzdem — der Lader legt die geladene Sprache selbst ab
        // (src/i18n/locale-store.ts).
        // Die zwei 512er stehen nur im Web-App-Manifest: sie holt das
        // Betriebssystem beim Installieren selbst, die laufende App fordert sie
        // nie an (`pwa-192x192.png` bleibt drin — es ist das Badge der
        // Benachrichtigungen, 11 Stellen in `sw.ts`, alle als `badge`). Vorab lagen
        // dort 282.073 Byte, die fast jeder Erstbesucher umsonst zieht.
        //
        // ES BRAUCHT BEIDE HEBEL, und jeder allein taeuscht (gemessen 1787e):
        //   nur `includeManifestIcons: false` -> Vorrat unveraendert 2.775.739
        //     Byte, es fallen bloss die Doppelnennungen weg (31 -> 28 Eintraege).
        //   nur `globIgnores`                 -> gezaehlt 2.493.201, im
        //     `dist/sw.js` stehen beide aber weiter drin: der Waechter zaehlt
        //     282.073 Byte nicht mehr, die der Nutzer weiter zieht. Ein gruener
        //     Bau, der nichts mehr belegt.
        //   beide                             -> gezaehlt 2.493.201, echt
        //     2.493.666, beide Dateien 0x im Vorrat und weiter in `dist/`.
        // Die zwei Teil-Vorschaubilder (`og:image`/`twitter:image`, Deckblatt
        // 1787) haben im Vorrat nichts zu suchen: sie holt ein Sammler beim
        // Teilen eines Links, und der benutzt keinen Service Worker. Kein
        // Nutzer der App fordert sie je an.
        //
        // HEUTE IST DIESE ZEILE WIRKUNGSLOS, und das gehoert dazu, damit sie
        // niemand fuer den Riegel haelt: was sie draussen haelt, ist die
        // Endung — `globPatterns` oben listet `jpg` gar nicht. Wer die zwei
        // Namen hier streicht, sieht deshalb KEINE Aenderung und schliesst
        // daraus, `globIgnores` tue nichts.
        //
        // Sie steht trotzdem da, weil sie unter der absehbaren Aenderung
        // traegt — gemessen 1787p, je ein Bau:
        //   `jpg` in globPatterns, ohne diese Zeile -> 28 Eintraege,
        //     2570.14 KiB, beide Bilder 1x im `dist/sw.js`. UND DER BAU BLEIBT
        //     GRUEN: 2570 KiB liegen unter den 2662 KiB der Schranke, die
        //     Vorrats-Grenze faengt es also nicht.
        //   `jpg` in globPatterns, mit dieser Zeile  -> 26 Eintraege,
        //     2438.80 KiB, beide 0x. Derselbe Stand wie ohne `jpg`.
        // Festgehalten ist die Zusicherung in `tests/bundle-split.smoke.mjs`
        // (Paarung Teil-Bild <-> Vorrat), nicht in dieser Zeile allein.
        globIgnores: [
          '**/locale-*.js',
          'pwa-512x512.png', 'maskable-512x512.png',
          'og-image.jpg', 'twitter-card.jpg',
        ],
        manifestTransforms: [nurStartStueckeVorabladen],
      },
      devOptions: {
        enabled: true,
      },
    }),
    oeffentlicheSeiteBauenPlugin(),
  ],
  resolve: {
    alias: {
      // Alias @ to the src directory
      '@': path.resolve(projectDir, './src'),
    },
  },
}))
