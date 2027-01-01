import { defineConfig, transformWithEsbuild } from 'vite'
import path from 'path'
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'fs'
import { fileURLToPath } from 'url'
import { execSync } from 'child_process'
import { createRequire } from 'module'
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
import { forBundle, NAMES_FILLED, schreiben as schreibeLocalesManifest, SOURCE as LOCALE_SOURCE, withFilledFromSource } from './scripts/gen-locales'
// Der eingebettete Bedienungs-Index — ebenfalls eine Quelle fuer Bau und Pruefung.
import { schreiben as schreibeBedienungIndex } from './scripts/gen-bedienung-index'
// The third-party list for the „Lizenzen" page (3640f).
import { LICENCES_FILE, buildLicenceList, packageOf, serviceWorkerRoots, stylesheetRoots } from './scripts/licences'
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
 * `public/bedienung/*.md` — je Kapitel Dateiname und H1-Titel — und je Kapitel
 * ein eigenes Modul mit dem Text, das erst nach der Stufen-Prüfung nachgeladen
 * wird (2941ab: ein Kapitel über der Stufe kommt gar nicht aufs Gerät).
 *
 * Aus demselben Grund fliegt `bedienung/` nach dem Bau wieder aus dem
 * Ausgabe-Ordner, in den Vite `public/` kopiert: als offen abrufbare `.md` wäre
 * jedes Kapitel an der Stufe vorbei zu haben, und die App liest sie dort nie.
 * Die Kapitel bleiben in `public/bedienung` liegen — dort spiegelt sie
 * `sync-bedienung.mjs` hin, und dort committet AL sie.
 *
 * Die Rechnung steht in `scripts/gen-bedienung-index.ts`, nicht hier: auch
 * `pnpm generate` ruft sie (vor Lint und Typprüfung, die den Index importiert
 * sehen). Die Datei ist nicht eingecheckt (2458) — sie entsteht hier.
 */
function bedienungIndexPlugin(): Plugin {
  const bedienungDir = path.resolve(projectDir, 'public/bedienung');
  const generateIndex = () => { schreibeBedienungIndex(projectDir); };
  let outDir = '';

  return {
    name: 'vite-plugin-bedienung-index',
    configResolved(config) {
      if (config.command === 'build') outDir = path.resolve(config.root, config.build.outDir);
    },
    buildStart() {
      generateIndex();
    },
    closeBundle() {
      if (outDir) rmSync(path.join(outDir, 'bedienung'), { recursive: true, force: true });
    },
    configureServer(server) {
      // Wie im Bau: die Kapitel-Dateien sind keine Adresse.
      server.middlewares.use('/bedienung/', (_req, res) => {
        res.statusCode = 404;
        res.end();
      });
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
 * 3642bl (card 0.130): the test mode's rules run in the core's test module
 * (`aregoland_testmode`), loaded by `src/app/lib/testmode/testmode-core.ts`.
 * A store bundle's graph still holds the test mode's files (the dead dynamic
 * imports behind `TEST_APP` are resolved before tree-shaking drops them), and
 * a `new URL(…wasm, import.meta.url)` emits its asset at transform time,
 * whether the code that names it survives or not — the .wasm would ship. So in
 * a store build the loader is a stand-in without the glue and without the
 * .wasm; nothing calls it there (the test mode never starts).
 * `scripts/check-store-bundle.mjs` counts the module's name as a test chunk.
 */
function testModuleStoreStubPlugin(testApp: boolean): Plugin {
  const stub = [
    "const none = () => { throw new Error('this bundle carries no test module'); };",
    'export class TestCoreNotReady extends Error {}',
    "export const loadTestCore = () => Promise.reject(new Error('this bundle carries no test module'));",
    // 4442: the start's retrying load and the host's question.
    'export const loadTestCoreRetrying = () => Promise.resolve(false);',
    'export const testCoreLoaded = () => false;',
    'export const num = none;',
    'export const askTestCore = none;',
    'export const testCoreTable = none;',
  ].join('\n');
  return {
    name: 'aregoland-testmode-core-store-stub',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      if (testApp || !/\/src\/app\/lib\/testmode\/testmode-core\.ts$/.test(id)) return null;
      return { code: stub, map: null };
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
function i18nLocalesPlugin(testApp: boolean): Plugin {
  const localesDir = path.resolve(projectDir, 'src/i18n/locales');

  // Die Rechnung steht in scripts/gen-locales.ts, nicht hier: auch
  // `pnpm generate` ruft sie. Die Datei ist nicht eingecheckt (2458).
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
      if (!match) return null;
      // 3653c: the test texts only in the test app's bundle (gen-locales.ts forBundle).
      if (match[1] === LOCALE_SOURCE) return testApp ? null : { code: JSON.stringify(forBundle(JSON.parse(source) as LocaleNode, false)), map: null };
      const { merged, filledKeys } = completeLocale(readLocale(LOCALE_SOURCE), JSON.parse(source) as LocaleNode);
      // 6503: the test app's bundle names what the language had to take from German,
      // for connection.english-source and the scenarios that read in Greek (5530lb).
      if (testApp && NAMES_FILLED.has(match[1])) withFilledFromSource(merged, filledKeys);
      return { code: JSON.stringify(forBundle(merged, testApp)), map: null };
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

// 3435b: the stamp of a folder that travels without its .git. The Apple and
// device jobs get the repo as an archive without .git (CC `bin/kz-device`), so
// `git rev-parse` failed there and every iPhone and Mac build reported
// „Stand der App: unknown" — no report could be tied to a build. The sender
// writes `.build-commit` into the archive: the commit the folder stands on, its
// time, and whether the folder carries changes beyond it (`wip`).
type BuildStamp = { commit: string; epoch: number | null; wip: boolean };
const buildStamp = ((): BuildStamp | null => {
  try {
    const raw = JSON.parse(readFileSync(path.join(projectDir, '.build-commit'), 'utf-8')) as Record<string, unknown>;
    const commit = typeof raw.commit === 'string' && /^[0-9a-f]{40}$/.test(raw.commit) ? raw.commit : '';
    if (!commit) return null;
    const epoch = typeof raw.epoch === 'number' && Number.isFinite(raw.epoch) ? raw.epoch : null;
    return { commit, epoch, wip: raw.wip === true };
  } catch {
    return null;
  }
})();

const gitHash = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf-8' }).trim();
  } catch {
    // A folder with changes beyond its commit says so — it is not that commit.
    return buildStamp ? `${buildStamp.commit.slice(0, 8)}${buildStamp.wip ? '-wip' : ''}` : 'unknown';
  }
})();

// 1261b: voller Commit-Hash als Vergleichsgrundlage gegen /version (buildCommit).
// __GIT_HASH__ (7 Zeichen) bleibt für den Über-Screen — der Versions-Sync
// braucht aber die volle Form, weil der Signaling-/version-Endpoint sie liefert.
// 3435b: from the stamp only when the folder IS that commit — a folder with
// changes stays 'unknown' here, so the version sync does not compare it.
const gitHashFull = (() => {
  try {
    return execSync('git rev-parse HEAD', { encoding: 'utf-8' }).trim();
  } catch {
    return buildStamp && !buildStamp.wip ? buildStamp.commit : 'unknown';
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
// 5317: the commit's time alone (null when only the system clock is left) —
// the version sync compares it with live's to tell „behind" from „ahead".
const buildCommitMs = ((): number | null => {
  const fromEnv = (process.env.SOURCE_DATE_EPOCH ?? '').trim();
  if (/^\d+$/.test(fromEnv)) return Number(fromEnv) * 1000;
  try {
    const commitEpoch = execSync('git log -1 --format=%ct', { encoding: 'utf-8' }).trim();
    if (/^\d+$/.test(commitEpoch)) return Number(commitEpoch) * 1000;
  } catch {
    // kein Git-Checkout — Fallback unten
  }
  if (buildStamp?.epoch) return buildStamp.epoch * 1000;
  return null;
})();
const buildEpochMs = buildCommitMs ?? Date.now();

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
  // 3426al: what `main.tsx` itself imports statically goes into a small chunk of
  // its own. Rollup runs EVERY module of a chunk when the chunk is loaded — so
  // while `main` imported a piece of the foundation, the whole foundation ran
  // before `openDeviceVault()`, and each module that reads the store at load
  // time read the sealed raw store and found nothing (the call diagnostics
  // started empty on every load and overwrote the stored log with it).
  if (!preVaultSet) preVaultSet = collectStatic(MAIN_ROOT, getModuleInfo);
  if (preVaultSet.has(id)) return 'vorstart';
  return 'unterbau';
}

let preVaultSet: Set<string> | null = null;

/**
 * Das Hintergrund-Stück (1966): Empfang, Verbindungen, Geräte-Abgleich. Wird
 * mit dem Start geholt, liegt im Vorrat wie die Start-Stücke und läuft direkt
 * nach dem ersten Bildschirm (`src/app/components/BackgroundPiece.tsx`).
 */
const BACKGROUND_ROOT = path.resolve(projectDir, 'src/app/components/BackgroundPiece.tsx');

let backgroundSet: Set<string> | null = null;

/**
 * Entscheidet, ob ein Modul in das Stück „hintergrund" gehört: alles, was vom
 * Hintergrund-Stück aus statisch hängt und nicht schon am Start. Dieselbe
 * Bauform wie `unterbauChunk` — keine Liste, die Kette wird je Bau gerechnet.
 *
 * WARUM EIN manualChunk UND NICHT ROLLUPS EIGENE AUFTEILUNG: Rollup legt Code,
 * den das Stück mit einem nachgeladenen Bildschirm teilt, in ein eigenes
 * gemeinsames Stück. Dann hinge der Hintergrund an mehreren Dateien — genau das,
 * was 1966 ausschliesst: EIN Stück neben dem Start, nicht viele (Deckblatt,
 * Punkt 3). Ein Bildschirm, der denselben Code braucht, holt ihn aus diesem
 * Stück; das liegt ohnehin schon im Vorrat und läuft seit dem Start.
 */
function hintergrundChunk(id: string, getModuleInfo: GetModuleInfo): string | undefined {
  if (!backgroundSet) {
    const bg = collectStatic(BACKGROUND_ROOT, getModuleInfo);
    if (bg.size < 2) {
      throw new Error(
        `[hintergrund] Hintergrund-Stück nicht gefunden: ${BACKGROUND_ROOT} liefert ${bg.size} Module. ` +
        `Wurde die Datei verschoben? Ohne sie läge der Empfang wieder am Start.`,
      );
    }
    for (const mainDep of collectStatic(MAIN_ROOT, getModuleInfo)) bg.delete(mainDep);
    backgroundSet = bg;
  }
  return backgroundSet.has(id) ? 'hintergrund' : undefined;
}

/**
 * Die Start-Last hat ZWEI Wächter, und jeder steht gegen etwas anderes.
 *
 * 1. DIE TÜREN (`startTuerenPruefen`, Bau-Fehler, keine Zahl). Ein Bildschirm,
 *    eine Sprache oder eine Bibliothek, die wieder statisch am Start hängt, ist
 *    ein Fehler im Code: die App läuft weiter, und niemand sieht es — genau so
 *    war der Zustand vor 1059 (4,13 MB in einem Brocken). Das hält den Bau an
 *    und nennt, WAS hereingerutscht ist und über welche Import-Kette.
 *
 * 2. DIE SUMME (diese Zahl, KEIN Bau-Fehler). Wie viel vor dem ersten
 *    Bildschirm geladen wird, ist eine Produkt-Frage (P10). Liegt die Last
 *    darüber, geht der Bau trotzdem durch; `start-last.json` im Bündel trägt die
 *    Rechnung, und AL meldet sie nach der Auslieferung zur Einordnung (Card
 *    0.35). Die Zahl ist eine MELDE-SCHWELLE: sie steigt nicht — sie sinkt, wenn
 *    die Last sinkt.
 *
 * WARUM ZWEI UND NICHT EINE. Bis 1966 stand beides an dieser einen Zahl, und
 * gerissen hat sie nur die gewöhnliche Arbeit: am 15.09.2026 784 Byte über der
 * alten Grenze von 2,1 MiB, dreizehn Commits Wachstum im `unterbau` — und jede
 * Meldung wurde mit einer höheren Zahl beantwortet. Eine Größen-Schwelle kann
 * die zwei Fälle auch gar nicht trennen. Gemessen an `5c5b465d` gegen
 * `193b683a` (86 Commits): 16 eigene Module kamen als gewöhnliche Arbeit neu an
 * die Start-Kette, das größte 9.297 Byte — und die drei kleinsten Bildschirme
 * wiegen 3.840, 4.020 und 7.727. Eine Schwelle, die einen zurückgerutschten
 * Bildschirm fängt, hält also jede Woche den Bau an; eine, die das nicht tut,
 * fängt ihn nicht. Darum ist Wächter 1 eine Frage an den Modul-Graph.
 *
 * Gezählt wird das Start-Stück, der Unterbau, die geteilten Bibliotheken und
 * das CSS. Die Sprache zählt nicht mit — sie hängt an Card 0.30 und wird
 * einzeln geholt. Das Hintergrund-Stück (1966) zählt ebenfalls nicht mit: es
 * läuft NACH dem ersten Bildschirm und steht als `nachPaint` in der Rechnung.
 *
 * DIE ZAHL (1966g): gemessene Last plus Luft für gewöhnliches Wachstum.
 *   - Gemessen am fertigen Bündel von `b7b08a3b`, nach den zwei Schnitten aus
 *     1966 (Empfang und Ereignis-Flächen ins Hintergrund-Stück): 1.696.859 Byte
 *     in 5 Dateien. Vorher, an `4b8e86bf`: 2.345.382 Byte in 5 Dateien.
 *   - Luft: 256 KiB. Gewöhnliche Arbeit legt je Commit rund 0,9 bis 1,1 KiB auf
 *     die Start-Kette — gemessen 892 Byte je Commit über 86 Commits
 *     (`193b683a` → `5c5b465d`) und 1.055 Byte je Commit über 73 Commits
 *     (`5c5b465d` → `4b8e86bf`). 256 KiB decken also rund 250 Commits bei der
 *     höheren Rate. Bei dem Tempo vom September 2026 (73 Commits an einem
 *     Vormittag) sind das wenige Tage — gewollt: die Meldung soll kommen, wenn
 *     die Last merklich zurückwächst, nicht erst, wenn der Schnitt verbraucht
 *     ist.
 *   - Sie steigt nicht wieder (1966, Punkt 4). Meldet sie sich, wird eingeordnet,
 *     nicht angehoben; sinkt die Last durch einen weiteren Schnitt, sinkt sie mit.
 */
const START_BUDGET_BYTES = 1_696_859 + 256 * 1024;

type ModulGraph = (id: string) => {
  importedIds: readonly string[];
  dynamicallyImportedIds: readonly string[];
  dynamicImporters: readonly string[];
} | null;

/** Einstieg des Baus: holt `main-app` erst nach der Speicher-Rückholung nach. */
const MAIN_ROOT = path.resolve(projectDir, 'src/main.tsx');

/** Die eine Liste der nachladbaren Bildschirme (Deckblatt 1059). */
const SCREEN_CHUNKS_MODULE = path.resolve(projectDir, 'src/app/screen-chunks.ts');

/** Eine Sprach-Datei (Card 0.30) — für den Stück-Namen und für Wächter 1. */
const LOCALE_MODULE = /[\\/]src[\\/]i18n[\\/]locales[\\/][a-z-]+\.json$/;

function paketVon(id: string): string | null {
  const m = /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?((?:@[^\\/]+[\\/])?[^\\/?]+)/.exec(id);
  return m ? m[1].replace(/\\/g, '/') : null;
}

/** Ein Modul, lesbar: Projekt-Pfad oder `paket:pfad`, ohne Rollups `\0`. */
function modulName(id: string): string {
  const roh = id.replace(/\0/g, '').split('?')[0];
  const paket = paketVon(roh);
  if (paket) {
    const rest = roh.slice(roh.lastIndexOf(`node_modules/${paket}`) + `node_modules/${paket}`.length + 1);
    return rest ? `${paket}:${rest}` : paket;
  }
  return path.relative(projectDir, roh).replace(/\\/g, '/');
}

/**
 * Alles, was von den zwei Wurzeln aus über STATISCHE Importe hängt, samt dem
 * kürzesten Weg dorthin (Breitensuche — die Kette in der Meldung ist die kürzeste,
 * nicht irgendeine). Wurzeln sind `main.tsx` UND `main-app.tsx`: der App-Rumpf
 * hängt an einem dynamischen Import des Einstiegs und wird trotzdem bei jedem
 * Start geladen.
 */
function startKette(graph: ModulGraph): Map<string, string | null> {
  const vorher = new Map<string, string | null>();
  const warteschlange: string[] = [];
  for (const wurzel of [MAIN_ROOT, APP_ROOT]) {
    if (!graph(wurzel)) {
      throw new Error(`[Start-Türen] Wurzel ${modulName(wurzel)} fehlt im Modul-Graph — verschoben oder umbenannt? Ohne sie prüft Wächter 1 nichts.`);
    }
    vorher.set(wurzel, null);
    warteschlange.push(wurzel);
  }
  for (let i = 0; i < warteschlange.length; i++) {
    const id = warteschlange[i];
    for (const next of graph(id)?.importedIds ?? []) {
      if (vorher.has(next)) continue;
      vorher.set(next, id);
      warteschlange.push(next);
    }
  }
  return vorher;
}

function kettenText(id: string, vorher: Map<string, string | null>): string {
  const glieder: string[] = [];
  for (let n: string | null | undefined = id; n; n = vorher.get(n)) glieder.push(modulName(n));
  return glieder.reverse().join(' → ');
}

/** Die Bibliotheken der Start-Kette, je mit der kürzesten Kette dorthin — aus dem Graph, nicht aus einer Liste. */
function startBibliotheken(vorher: Map<string, string | null>): Record<string, string> {
  const aus: Record<string, string> = {};
  for (const id of vorher.keys()) {
    const paket = paketVon(id);
    if (paket && !(paket in aus)) aus[paket] = kettenText(id, vorher);
  }
  return Object.fromEntries(Object.entries(aus).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/**
 * Wächter 1: die Türen der Start-Kette. Jede Verletzung ist ein Bau-Fehler.
 *
 *   a) ein Bildschirm aus `SCREEN_CHUNKS` hängt statisch am Start;
 *   b) eine Sprach-Datei hängt statisch am Start;
 *   c) ein Modul, das von AUSSERHALB der Start-Kette (und außerhalb des
 *      Hintergrund-Stücks, das immer mitläuft) per `import()` geholt wird,
 *      hängt selbst am Start — das Nachladen dort ist dann wirkungslos. So fällt
 *      jede nachgeladene Tür auf, die keine eigene Liste hat: ein Tab in den
 *      Einstellungen, der Emoji-Wähler, der Code des Demo-Modus;
 *   d) das Hintergrund-Stück (`BACKGROUND_ROOT`) hängt statisch am Start.
 *
 * WELCHE BIBLIOTHEKEN am Start hängen, ist keine Tür, sondern steht aus dem
 * Graph gelesen in `start-last.json` (`bibliotheken`, je mit der kürzesten
 * Kette): bis 2458 hielt eine Hand-Liste (`START_PAKETE`) den Bau an, sobald
 * eine dazukam oder wegfiel. Eine nachgeladene Bibliothek, die statisch an den
 * Start rutscht, fängt c); was eine neue wiegt, meldet die Summe.
 *
 * WAS ER NICHT FÄNGT, und das ist bekannt: ein eigenes nachgeladenes Stück,
 * dessen EINZIGER Aufrufer schon am Start hängt (`key-manager`, 4,8 KB;
 * `session-manager`, 2,4 KB; `peer-bundle-store`, 1,2 KB — gemessen an
 * `5c5b465d`). Fällt so eines zurück, sieht der Graph nur einen Import mehr
 * innerhalb der Start-Kette. Hingenommen, weil jedes davon unter dem Wachstum
 * einer gewöhnlichen Woche liegt; festgehalten in Card 0.35.
 */
function startTuerenPruefen(graph: ModulGraph): Map<string, string | null> {
  const vorher = startKette(graph);
  const start = new Set(vorher.keys());
  const funde: string[] = [];

  const bildschirme = graph(SCREEN_CHUNKS_MODULE)?.dynamicallyImportedIds ?? [];
  if (bildschirme.length === 0) {
    // Sonst prüfte a) still nichts mehr.
    throw new Error(`[Start-Türen] ${modulName(SCREEN_CHUNKS_MODULE)} lädt keinen Bildschirm nach — verschoben? Ohne die Liste prüft Wächter 1 keinen Bildschirm.`);
  }
  for (const id of bildschirme) {
    if (start.has(id)) funde.push(`Bildschirm ${modulName(id)} hängt statisch am Start:\n      ${kettenText(id, vorher)}`);
  }

  // Das Hintergrund-Stück läuft bei JEDEM Start gleich nach dem ersten Bildschirm
  // (1966). Ein `import()` aus ihm auf ein Start-Modul ist darum so wirkungslos
  // und so harmlos wie eines aus App.tsx — es ist keine Tür, die zufallen könnte.
  const hintergrund = collectStatic(BACKGROUND_ROOT, graph);
  for (const id of start) {
    if (LOCALE_MODULE.test(id)) funde.push(`Sprache ${modulName(id)} hängt statisch am Start:\n      ${kettenText(id, vorher)}`);
    const von = (graph(id)?.dynamicImporters ?? []).filter((x) => !start.has(x) && !hintergrund.has(x));
    if (von.length > 0 && !LOCALE_MODULE.test(id) && !bildschirme.includes(id)) {
      funde.push(
        `${modulName(id)} wird von ${von.map(modulName).join(', ')} nachgeladen, hängt aber statisch am Start:\n` +
        `      ${kettenText(id, vorher)}`,
      );
    }
  }

  // d) Das Hintergrund-Stück (1966) hängt nie statisch am Start — sonst läge der
  //    Empfang wieder vor dem ersten Bildschirm, und niemand sähe es.
  if (!graph(BACKGROUND_ROOT)) {
    throw new Error(`[Start-Türen] ${modulName(BACKGROUND_ROOT)} fehlt im Modul-Graph — verschoben? Ohne das Stück prüft Tür d nichts.`);
  }
  if (start.has(BACKGROUND_ROOT)) {
    funde.push(`Das Hintergrund-Stück hängt statisch am Start:\n      ${kettenText(BACKGROUND_ROOT, vorher)}`);
  }

  if (funde.length > 0) {
    bauWarnung(
      `[Start-Türen] ${funde.length} Tür(en) der Start-Kette stehen offen:\n` +
      funde.map((f) => `  • ${f}`).join('\n') +
      `\n\n  Meist ist es ein statischer Import, wo ein lazy()/import() stand (Deckblatt 1059): ` +
      `die Kette nennt, wo er sitzt. Steht ein import() auf ein Modul, das ohnehin am Start ` +
      `hängt, ist das Nachladen wirkungslos — dann statisch importieren. Nichts davon hebt ` +
      `eine Zahl (vite.config.ts, START_BUDGET_BYTES).`,
    );
  }
  return vorher;
}

/**
 * Die Dateien, die vorab eingelagert werden: was vor dem ersten Bildschirm
 * geladen wird, plus das Hintergrund-Stück, das direkt danach läuft (1966) —
 * gefüllt vom Wächter beim Bauen, gelesen von der Vorrats-Ausnahme des Service
 * Workers. Beide Teile gehören offline aufs Gerät, genau wie vorher, als der
 * Empfang noch im Start-Stück lag: der Download bleibt derselbe.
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
 * Der Vorrat besteht aus genau zwei Teilen. Die Start-Stücke haben hier KEINE
 * Grenze: sie sind, was der Start braucht, und ihre Summe ist eine Melde-Schwelle
 * (START_BUDGET_BYTES), keine Wand. Bis Fehler #135 gab es eine Zahl für den
 * ganzen Vorrat (2,6 MiB), danach bis 1966 die Summe aus Start-Schwelle und
 * dieser Grenze — beide Male stiess die gewöhnliche Arbeit am `unterbau` an eine
 * Wand, die gar nicht für sie gedacht war: am 15.09.2026 an START_BUDGET_BYTES,
 * am 16.09. an der Schranke pro Datei, und dieselbe Messung zeigte die dritte
 * 2.024 Byte vor dem Reissen (Start-Stücke 2.271.060 + Hülle 453.213 gegen
 * 2.726.297). Wächst der Code, bleibt der Bau jetzt grün; hier steht nur der Rest.
 *
 * Gemessen bei der Umstellung (`74ebc221`): Hülle 453.213 Byte in 18 Dateien,
 * die grössten die zwei OpenDyslexic-Schriften (120.356 + 115.280). 0,5 MiB
 * lassen 71.075 Byte Luft — eine weitere Schrift dieser Grösse geht darüber.
 *
 * SEIT 2457g EINE MELDE-SCHWELLE, KEINE WAND (A23), wie START_BUDGET_BYTES seit
 * `c03d8823`. Bis dahin warf der Bau hier — und hielt damit den Deploy für alle
 * an, obwohl eine Schrift mehr eine Produkt-Frage ist (P10), kein Code-Fehler.
 * Jetzt geht der Bau weiter: die Rechnung (Summe, Schwelle, die Dateien) steht
 * unter `huelle` in `start-last.json`, und AL meldet sie nach der Auslieferung
 * zur Einordnung, zusammen mit der Start-Last. Die Zahl steigt nicht; wer sie
 * heben will, prüft zuerst, WAS in der Hülle gewachsen ist — die Meldung nennt
 * die Dateien.
 */
const HUELLE_BUDGET_BYTES = 0.5 * 1024 * 1024;

/** Wohin der Bau schreibt — gefüllt vom Wächter, gelesen von der Vorrats-Ausnahme (Hüllen-Rechnung). */
let bauAusgabeOrdner: string | null = null;

/**
 * Legt die Hüllen-Rechnung zu der Start-Last in `start-last.json` (2457g).
 *
 * Die Vorrats-Ausnahme läuft erst, wenn das Bündel schon geschrieben ist (der
 * `injectManifest`-Schritt liest `dist/`) — die Datei liegt also da und wird
 * hier ergänzt. `start-last.json` steht nicht im Vorrat (globPatterns kennt kein
 * `.json`), die nachträgliche Ergänzung verstellt also keine Revision. Fehlt die
 * Datei (ein Bau ohne unseren Einstieg), gibt es nichts zu ergänzen.
 */
/** A finding that comes after start-last.json was written: into the file, and into the log (2467bo). */
function warnungNachtragen(text: string) {
  bauWarnung(text);
  if (!bauAusgabeOrdner) return;
  const datei = path.join(bauAusgabeOrdner, START_LAST_DATEI);
  if (!existsSync(datei)) return;
  const rechnung = JSON.parse(readFileSync(datei, 'utf-8'));
  writeFileSync(datei, JSON.stringify({ ...rechnung, warnungen: [...bauWarnungen] }));
}

function huellenRechnungAblegen(huelle: { schwelle: number; bytes: number; dateien: Array<{ datei: string; bytes: number }> }) {
  if (!bauAusgabeOrdner) return;
  const datei = path.join(bauAusgabeOrdner, START_LAST_DATEI);
  if (!existsSync(datei)) return;
  const rechnung = JSON.parse(readFileSync(datei, 'utf-8'));
  writeFileSync(datei, JSON.stringify({ ...rechnung, huelle }));
}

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
  const huelleDateien = huelle
    .map((e) => ({ datei: e.url.replace(/^\/+/, '').split('?')[0], bytes: e.size }))
    .sort((a, b) => b.bytes - a.bytes || (a.datei < b.datei ? -1 : 1));
  huellenRechnungAblegen({ schwelle: HUELLE_BUDGET_BYTES, bytes: huelleBytes, dateien: huelleDateien });
  // Eine Meldung, keine Wand (2457g): der Bau geht weiter, AL meldet es nach der Auslieferung.
  console.warn(
    huelleBytes > HUELLE_BUDGET_BYTES
      ? `[Vorrat] ${mib(huelleBytes)} Hülle von ${mib(HUELLE_BUDGET_BYTES)} (${huelle.length} Dateien) — ÜBER der ` +
        `Melde-Schwelle. Der Bau geht weiter; die Rechnung steht unter \`huelle\` in ${START_LAST_DATEI}.\n` +
        huelleDateien.slice(0, 8).map((d) => `    ${mib(d.bytes).padStart(9)}  ${d.datei}`).join('\n')
      : `[Vorrat] ${mib(huelleBytes)} Hülle von ${mib(HUELLE_BUDGET_BYTES)} (${huelle.length} Dateien).`,
  );
  // Rückversicherung, als MENGE und nicht als Summe: jedes Start-Stück, das der
  // Wächter gezählt hat, muss im Vorrat stehen. Fehlt eines, startet die App
  // offline nicht — egal, ob Workbox es wegen seiner Größe still fallen liess
  // (so der Default von 2 MiB, Fehler #135) oder ob beide Rechnungen nicht mehr
  // dieselben Dateien meinen. Eine Summen-Grenze stand hier bis 1966 und war die
  // nächste Wand gegen gewöhnliches Wachstum.
  const imVorrat = new Set(behalten.map((e) => e.url.replace(/^\/+/, '').split('?')[0]));
  const fehlen = [...start].filter((f) => !imVorrat.has(f));
  // 2467bo — reported, not thrown: the build is usable online, only the offline
  // start misses a piece — our mistake to see and repair, nothing is lost. It
  // runs after start-last.json was written, so it adds itself to the file.
  if (fehlen.length > 0) {
    warnungNachtragen(
      `[Vorrat] ${fehlen.length} Start-Stück(e) fehlen im Vorrat — die App startete damit offline nicht:\n` +
      fehlen.map((f) => `    ${f}`).join('\n') +
      `\n\n  Entweder hat Workbox sie wegen ihrer Größe verworfen (maximumFileSizeToCacheInBytes, ` +
      `groessteDateiImBau), oder globPatterns trifft sie nicht, oder der Vorrat zählt andere ` +
      `Dateien als startPayloadGuardPlugin. Keine Grenze heben — die zwei Listen nebeneinanderlegen.`,
    );
  }
  return { manifest: behalten };
}

/** Wo der Bau die Rechnung der Start-Last ablegt — AL liest sie nach der Auslieferung. */
const START_LAST_DATEI = 'start-last.json';

/**
 * 2467k — WHAT WAS A THROW AND NOW ONLY REPORTS. The start doors and the one
 * background piece guard our own start load, not a person: a red there is our
 * mistake to see and repair (red line L1), not a reason to hold a delivery.
 * The finding goes into `start-last.json` under `warnungen`, and CC's start-load
 * watcher files it at the cover sheet that delivered the build
 * (server/startLoadWatcher.ts). What stays a throw is the build's own shape
 * (a root or piece that is missing): without it nothing after can be measured.
 */
const bauWarnungen: string[] = [];
function bauWarnung(text: string): void {
  console.warn(text);
  bauWarnungen.push(text);
}

/**
 * Welches Deckblatt den gebauten Stand zuletzt geliefert hat — die erste
 * `task <Nr>…:`-Zeile im Verlauf. AL hängt die Meldung dort an, denn dort ist
 * die Last über die Schwelle gegangen. Ohne Git oder ohne Treffer `null`; dann
 * legt AL eine eigene Meldung an (Card 0.35).
 */
const bauDeckblatt = (() => {
  try {
    const zeilen = execSync('git log -n 300 --format=%s', { encoding: 'utf-8' }).split('\n');
    for (const z of zeilen) {
      const m = /^task (\d+)[a-z]*:/.exec(z);
      if (m) return m[1];
    }
  } catch {
    // kein Git-Checkout
  }
  return null;
})();

/**
 * Die Rechnung hinter der Start-Last: Bytes je Modul und je Gruppe.
 *
 * JE MODUL wird einzeln verkleinert, und diese Zahl steht so in der Rechnung.
 * Die unverkleinerte Länge taugt dafür nicht: das Verhältnis schwankt je Modul
 * zwischen 0,18 und 1,32 (gemessen an `5c5b465d`, 339 Module über 2 KB) — die
 * Kommentare in diesem Projekt wiegen zu verschieden.
 *
 * NICHT auf die Stück-Größe hochgerechnet — das stand hier bis 1966t, und es
 * verschmierte das Wachstum: EIN Faktor je Stück (Stück ÷ Summe) ändert sich,
 * sobald ein Modul wächst, und zieht jedes andere mit. Gemessen mit 300.000
 * Zeichen in `DashboardScreen.tsx`: „647 gewachsen", `react-dom` +2.456,
 * `lucide-react` +2.202, und vom echten Zuwachs fehlten dem Dashboard rund
 * 31 KB. Die Meldung soll ohne Nachmessen entscheidbar sein (1966d) — eine
 * Tabelle, die eine unveränderte Bibliothek wachsen lässt, schickt an die
 * falsche Stelle. Darum die eigene Zahl je Modul; die Summe der Gruppen liegt
 * damit etwas über den Datei-Bytes (einzeln verkleinert fehlt das gemeinsame
 * Umbenennen, gemessen Faktor 0,87), und die Datei-Bytes stehen daneben.
 *
 * DIE GRUPPE ist, wer ein Modul EXKLUSIV an den Start holt: sein Vorfahr im
 * Dominator-Baum der Start-Kette direkt unter dem Start-Rumpf (`main.tsx`,
 * `main-app.tsx`, `App.tsx`, `screen-chunks.ts`). Wer `use-inbox-listener.ts`
 * heißt und 286 KB wiegt, sagt damit, welcher Import in welcher Datei die Bytes
 * trägt — die Antwort auf „was müsste später geladen werden, damit das geht".
 * Ein Modul, das auf mehreren Wegen hängt, ist seine eigene Gruppe. Es gibt
 * keine Liste von Gruppen, die jemand pflegen müsste.
 */
async function startLastRechnung(
  bundle: Record<string, { type: string; code?: string; source?: string | Uint8Array; modules?: Record<string, { code: string | null }> }>,
  eager: Set<string>,
  graph: ModulGraph,
  vorher: Map<string, string | null>,
): Promise<{ module: Record<string, number>; gruppen: Array<{ name: string; bytes: number; module: number }> }> {
  const modulBytes = new Map<string, number>();
  const gruppeBytes = new Map<string, { bytes: number; module: number }>();
  const addGruppe = (name: string, bytes: number) => {
    const g = gruppeBytes.get(name) ?? { bytes: 0, module: 0 };
    g.bytes += bytes;
    g.module += 1;
    gruppeBytes.set(name, g);
  };

  for (const datei of [...eager].sort()) {
    const teil = bundle[datei];
    if (teil?.type !== 'chunk') {
      addGruppe('Stile (CSS)', Buffer.byteLength(teil?.source ?? ''));
      continue;
    }
    const eintraege = Object.entries(teil.modules ?? {}).filter(([, m]) => m.code);
    const klein = await Promise.all(eintraege.map(async ([, m]) => {
      try {
        return Buffer.byteLength((await transformWithEsbuild(m.code!, 'modul.js', { minify: true, loader: 'js' })).code);
      } catch {
        return Buffer.byteLength(m.code!);
      }
    }));
    eintraege.forEach(([id], i) => modulBytes.set(id, klein[i]));
  }

  // Dominatoren (Cooper/Harvey/Kennedy) über die Start-Kette, mit einer
  // gedachten Wurzel über den zwei echten.
  const WURZEL = '\0start';
  const knoten = [...vorher.keys()];
  const nach = new Map<string, string[]>([[WURZEL, [MAIN_ROOT, APP_ROOT]]]);
  const vor = new Map<string, string[]>([[MAIN_ROOT, [WURZEL]], [APP_ROOT, [WURZEL]]]);
  for (const id of knoten) {
    const ziele = (graph(id)?.importedIds ?? []).filter((x) => vorher.has(x));
    nach.set(id, ziele);
    for (const z of ziele) vor.set(z, [...(vor.get(z) ?? []), id]);
  }
  const reihe: string[] = [];
  const gesehen = new Set<string>([WURZEL]);
  const stapel: Array<[string, number]> = [[WURZEL, 0]];
  while (stapel.length) {
    const oben = stapel[stapel.length - 1];
    const kinder = nach.get(oben[0]) ?? [];
    if (oben[1] < kinder.length) {
      const k = kinder[oben[1]++];
      if (!gesehen.has(k)) { gesehen.add(k); stapel.push([k, 0]); }
    } else {
      reihe.push(oben[0]);
      stapel.pop();
    }
  }
  reihe.reverse();
  const rang = new Map(reihe.map((id, i) => [id, i]));
  const idom = new Map<string, string>([[WURZEL, WURZEL]]);
  const schnitt = (a: string, b: string) => {
    while (a !== b) {
      while (rang.get(a)! > rang.get(b)!) a = idom.get(a)!;
      while (rang.get(b)! > rang.get(a)!) b = idom.get(b)!;
    }
    return a;
  };
  for (let geaendert = true; geaendert;) {
    geaendert = false;
    for (const id of reihe) {
      if (id === WURZEL) continue;
      const bekannt = (vor.get(id) ?? []).filter((p) => idom.has(p));
      if (bekannt.length === 0) continue;
      const neu = bekannt.slice(1).reduce(schnitt, bekannt[0]);
      if (idom.get(id) !== neu) { idom.set(id, neu); geaendert = true; }
    }
  }

  const rumpf = (id: string) => id === WURZEL || BOOT_MODULES.test(id);
  const module: Record<string, number> = {};
  for (const [id, bytes] of [...modulBytes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    module[modulName(id)] = bytes;
    let kopf = id;
    if (rumpf(id) || !idom.has(id)) {
      addGruppe(rumpf(id) ? 'Start-Rumpf' : modulName(id), bytes);
      continue;
    }
    while (!rumpf(idom.get(kopf)!)) kopf = idom.get(kopf)!;
    addGruppe(paketVon(kopf) ?? modulName(kopf), bytes);
  }
  const gruppen = [...gruppeBytes]
    .map(([name, g]) => ({ name, ...g }))
    .sort((a, b) => b.bytes - a.bytes || (a.name < b.name ? -1 : 1));
  return { module, gruppen };
}

/**
 * Vite plugin: die zwei Wächter der Start-Last (Deckblatt 1059, geteilt mit 1966).
 *
 * Läuft im fertigen Bündel: das Deploy-Gate prüft VOR dem Bauen, ein Test käme
 * also gar nicht an das fertige Bündel heran. So greift er bei jedem Bau —
 * Deploy, Desktop und Android gleichermaßen.
 *
 *   1. Die Türen (`startTuerenPruefen`) — Bau-Fehler.
 *   2. Die Summe — was der Browser holen muss, bevor er etwas zeigen kann: das
 *      Einstiegs-Stück und alles, was daran über STATISCHE Importe hängt.
 *      Nachgeladene Stücke bleiben draußen — genau die sind ja der Gewinn. Die
 *      Summe hält nichts an; sie steht mit ihrer Rechnung in `start-last.json`.
 */
/**
 * 3642bf (card 0.134.3): on the DEV SERVER only, `app-core.ts` waits for the
 * core when it is imported. Specs seed a page through the app's own functions
 * right after `goto` — before the boot has started the core — and those
 * functions now run in it. The production bundle has no such wait (its target
 * has no top-level await, and it needs none): the boot starts the core before
 * the app's code, and `tests/core-boot-order.smoke.mjs` holds that nothing
 * the boot imports statically reaches the core, so the dev wait hides nothing.
 */
function coreDevWaitPlugin(): Plugin {
  return {
    name: 'aregoland-core-dev-wait',
    apply: 'serve',
    transform(code, id) {
      if (!id.split('?')[0].endsWith('/src/app/lib/core/app-core.ts')) return null;
      return { code: `${code}\nif (typeof window !== 'undefined') await startAppCore();\n`, map: null };
    },
  };
}

/**
 * 7185 (card 0.134.5): `index.html` names the files every start needs, so the
 * browser fetches them side by side at once. Without it each stage was asked
 * for only when the one before had run: `main`, then the foundation, then the
 * core's module, then the app's own chunk. Named are only files the first
 * screen waits for; what loads after it (background piece, cards) is not, it
 * would take their bandwidth.
 */
function startPreloadPlugin(): Plugin {
  return {
    name: 'aregoland-start-preload',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const parts = Object.values(ctx.bundle ?? {});
        const one = (what: string, found: string[]): string => {
          if (found.length !== 1) throw new Error(`[Start-Vorladen] Genau eine Datei „${what}" erwartet, gefunden: ${found.length}.`);
          return `/${found[0]}`;
        };
        const chunk = (name: string) => one(name, parts.filter((p) => p.type === 'chunk' && p.name === name).map((p) => p.fileName));
        const module = one('aregoland_core_bg', parts.filter((p) => /aregoland_core_bg-[^/]*\.wasm$/.test(p.fileName)).map((p) => p.fileName));
        return [
          ...['unterbau', 'aregoland-core', 'main-app'].map((name) => ({
            tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: chunk(name) }, injectTo: 'head' as const,
          })),
          { tag: 'link', attrs: { rel: 'preload', as: 'fetch', type: 'application/wasm', crossorigin: true, href: module }, injectTo: 'head' as const },
        ];
      },
    },
  };
}

function startPayloadGuardPlugin(): Plugin {
  return {
    name: 'aregoland-start-payload-guard',
    apply: 'build',
    configResolved(config) {
      bauAusgabeOrdner = path.resolve(config.root, config.build.outDir);
    },
    async generateBundle(_options, bundle) {
      try {
        const chunks = Object.values(bundle).filter(
          (o): o is Extract<typeof o, { type: 'chunk' }> => o.type === 'chunk',
        );
        const entry = chunks.find((c) => c.isEntry && c.name === 'main');
        if (!entry) return; // Bau ohne unseren Einstieg (z.B. Service Worker)

        const graph: ModulGraph = (id) => this.getModuleInfo(id);
        bauWarnungen.length = 0;
        const vorher = startTuerenPruefen(graph);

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
        // 3642n: the core (WebAssembly) starts at boot, before main-app — the
        // app model runs in it (card 0.134). Its chunk hangs on a dynamic
        // import and its module on a `new URL(…)`, so neither is reachable
        // from the entry; both are roots of the start chain, counted and
        // precached, or the app could not start offline.
        const coreRoot = chunks.find((c) => c.name === 'aregoland-core');
        if (!coreRoot) {
          throw new Error(
            '[Vorab-Ladung] Das Stück „aregoland-core" ist im Bündel nicht auffindbar. ' +
            'Der Start wartet darauf (main.tsx startCore); ohne es zählte der Wächter am Kern vorbei.',
          );
        }
        walk(coreRoot.fileName);
        const coreModules = Object.keys(bundle).filter((f) => /aregoland_core_bg-[^/]*\.wasm$/.test(f));
        if (coreModules.length !== 1) {
          throw new Error(`[Vorab-Ladung] Genau ein Kern-Modul (aregoland_core_bg-*.wasm) erwartet, gefunden: ${coreModules.length}.`);
        }
        eager.add(coreModules[0]);

        let bytes = 0;
        const dateien: Array<{ datei: string; bytes: number }> = [];
        for (const fileName of eager) {
          const part = bundle[fileName];
          const size = part?.type === 'chunk'
            ? Buffer.byteLength(part.code)
            : Buffer.byteLength(part?.source ?? '');
          bytes += size;
          dateien.push({ datei: fileName, bytes: size });
        }
        dateien.sort((a, b) => b.bytes - a.bytes || (a.datei < b.datei ? -1 : 1));

        // Das Hintergrund-Stück (1966): alles, woran es statisch hängt und was nicht
        // schon am Start liegt. Das muss GENAU EINE Datei sein — ein Stück neben
        // dem Start, nicht viele (Deckblatt 1966, Punkt 3). Zerfällt es, ist das
        // eine Frage an den CEO, keine Entscheidung im Bau.
        const hintergrund = chunks.find((c) => c.name === 'hintergrund');
        if (!hintergrund) {
          throw new Error(
            '[hintergrund] Das Stück „hintergrund" ist im Bündel nicht auffindbar. Ohne es läge der ' +
            'Empfang nirgends im Vorrat. Wurde src/app/components/BackgroundPiece.tsx umbenannt?',
          );
        }
        const nachPaint = new Set<string>();
        const walkNachPaint = (fileName: string) => {
          if (eager.has(fileName) || nachPaint.has(fileName)) return;
          nachPaint.add(fileName);
          const part = bundle[fileName];
          if (part?.type !== 'chunk') return;
          for (const next of part.imports) walkNachPaint(next);
          for (const css of part.viteMetadata?.importedCss ?? []) if (!eager.has(css)) nachPaint.add(css);
        };
        walkNachPaint(hintergrund.fileName);
        const nachPaintJs = [...nachPaint].filter((f) => f.endsWith('.js'));
        if (nachPaintJs.length !== 1) {
          bauWarnung(
            `[hintergrund] Das Hintergrund-Stück zerfällt in ${nachPaintJs.length} Dateien:\n` +
            nachPaintJs.map((f) => `    ${f}`).join('\n') +
            `\n\n  Erlaubt ist EINES neben dem Start (Deckblatt 1966, Punkt 3). Meist hängt es statisch an ` +
            `einer Bibliothek mit eigenem Stück (etwa \`aregoland-cards\`) — dann dort nachladen. Muss es wirklich ` +
            `geteilt werden, ist das eine Frage an den CEO, keine Änderung hier.`,
          );
        }
        const nachPaintDateien = [...nachPaint]
          .map((datei) => {
            const part = bundle[datei];
            return { datei, bytes: part?.type === 'chunk' ? Buffer.byteLength(part.code) : Buffer.byteLength(part?.source ?? '') };
          })
          .sort((a, b) => b.bytes - a.bytes || (a.datei < b.datei ? -1 : 1));
        const nachPaintBytes = nachPaintDateien.reduce((sum, d) => sum + d.bytes, 0);

        // 3642by (card 0.134.5, CEO 3642bz): the core's cards module — the cards
        // the first screen does not need — loads right after the first paint,
        // like the background piece but beside it: its own chunk and its own
        // .wasm, counted here on their own line and precached (an offline
        // start must find it). Not in the start load.
        const kartenStueck = chunks.find((c) => c.name === 'aregoland-cards');
        if (!kartenStueck) {
          throw new Error('[Kern-Karten] Das Stück „aregoland-cards" ist im Bündel nicht auffindbar (src/app/lib/core/cards-core.ts).');
        }
        const kartenModul = Object.keys(bundle).filter((f) => /aregoland_cards_bg-[^/]*\.wasm$/.test(f));
        if (kartenModul.length !== 1) {
          throw new Error(`[Kern-Karten] Genau ein Karten-Modul (aregoland_cards_bg-*.wasm) erwartet, gefunden: ${kartenModul.length}.`);
        }
        const karten = new Set<string>();
        const walkKarten = (fileName: string) => {
          if (eager.has(fileName) || nachPaint.has(fileName) || karten.has(fileName)) return;
          karten.add(fileName);
          const part = bundle[fileName];
          if (part?.type !== 'chunk') return;
          for (const next of part.imports) walkKarten(next);
        };
        walkKarten(kartenStueck.fileName);
        karten.add(kartenModul[0]);
        const kartenBytes = [...karten].reduce((sum, f) => {
          const part = bundle[f];
          return sum + (part?.type === 'chunk' ? Buffer.byteLength(part.code) : Buffer.byteLength(part?.source ?? ''));
        }, 0);

        const rechnung = await startLastRechnung(bundle, eager, graph, vorher);
        this.emitFile({
          type: 'asset',
          fileName: START_LAST_DATEI,
          // Nur, was aus dem Commit folgt — kein Zeitstempel der Bau-Maschine
          // (reproduzierbarer Bau, S8).
          source: JSON.stringify({
            art: 'aregoland-start-last',
            // 2 = Bytes je Modul einzeln verkleinert (1966t); 1 hatte sie auf die
            // Stück-Größe hochgerechnet. AL vergleicht Gruppen und Module nur
            // innerhalb derselben Fassung.
            fassung: 2,
            commit: gitHashFull,
            deckblatt: bauDeckblatt,
            stand: buildDate,
            schwelle: START_BUDGET_BYTES,
            bytes,
            dateien,
            gruppen: rechnung.gruppen,
            module: rechnung.module,
            bibliotheken: startBibliotheken(vorher),
            // Nicht Teil der Summe vor dem ersten Bildschirm, aber Teil des
            // Downloads: das Hintergrund-Stück (1966).
            nachPaint: { bytes: nachPaintBytes, dateien: nachPaintDateien },
            // 2467k — the guards that report instead of throwing.
            warnungen: [...bauWarnungen],
          }),
        });

        const mib = (n: number) => `${(n / 1024 / 1024).toFixed(2)} MiB`;
        this.warn(
          bytes > START_BUDGET_BYTES
            ? `[Vorab-Ladung] ${mib(bytes)} von ${mib(START_BUDGET_BYTES)} (${eager.size} Dateien) — ÜBER der ` +
              `Melde-Schwelle. Der Bau geht weiter; die Rechnung steht in ${START_LAST_DATEI}, AL meldet sie ` +
              `nach der Auslieferung zur Einordnung.`
            : `[Vorab-Ladung] ${mib(bytes)} von ${mib(START_BUDGET_BYTES)} (${eager.size} Dateien).`,
        );
        this.warn(`[Hintergrund] ${mib(nachPaintBytes)} nach dem ersten Bildschirm (${nachPaint.size} Dateien, im Vorrat).`);
        this.warn(`[Kern-Karten] ${mib(kartenBytes)} nach dem ersten Bildschirm (${karten.size} Dateien, im Vorrat; card 0.134.5).`);
        // Für den Vorrat des Service Workers weiterreichen: er soll genau das
        // einlagern, was hier steht — und sonst kein Bildschirm-Stück.
        startChunkFiles = new Set([...eager, ...nachPaint, ...karten]);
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
 * Die größte Datei, die der Bau geschrieben hat — die Schranke pro Datei für
 * den Vorrat.
 *
 * Aus dem Bau abgeleitet, nie gewählt: ihr einziger Zweck ist, dass Workbox
 * keine Datei still verwirft (Default 2 MiB — daran riss Fehler #135 den
 * `unterbau`). Wie viel vorab kommt, entscheidet sie nicht; das tun die
 * Vorrats-Ausnahme und die Hüllen-Grenze. Wer hier eine Zahl einsetzt, baut
 * die Wand zurück, die 1960 und 1966 abgerissen haben.
 */
function groessteDateiImBau(ordner: string): number {
  let groesste = 0;
  for (const eintrag of readdirSync(ordner, { withFileTypes: true })) {
    const pfad = path.join(ordner, eintrag.name);
    groesste = Math.max(groesste, eintrag.isDirectory() ? groessteDateiImBau(pfad) : statSync(pfad).size);
  }
  return groesste;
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
/**
 * „Text aus einem Foto lesen" (0 App Module.md 0.1.108, `src/app/lib/photo-text.ts`):
 * the three files Tesseract.js needs come from OUR origin under `/ocr/`, never
 * from its default CDN — no request about a person's photo leaves for anyone.
 * Copied out of `node_modules` (no binary in git), served the same way by the
 * dev server. Only the SIMD + LSTM core (every WebView the app supports has
 * SIMD) and the compact German data (`4.0.0_best_int`). They are loaded only
 * when someone reads a photo and are kept out of the precache (`globIgnores`).
 */
const FOTO_TEXT_DATEIEN: Record<string, string> = (() => {
  const req = createRequire(import.meta.url)
  const tess = path.dirname(req.resolve('tesseract.js/package.json'))
  const core = path.dirname(createRequire(path.join(tess, 'package.json')).resolve('tesseract.js-core/package.json'))
  const deu = path.dirname(req.resolve('@tesseract.js-data/deu/package.json'))
  return {
    'worker.min.js': path.join(tess, 'dist', 'worker.min.js'),
    'tesseract-core-simd-lstm.wasm.js': path.join(core, 'tesseract-core-simd-lstm.wasm.js'),
    'deu.traineddata.gz': path.join(deu, '4.0.0_best_int', 'deu.traineddata.gz'),
  }
})()

function fotoTextDateienPlugin(): Plugin {
  return {
    name: 'aregoland-foto-text-dateien',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /^\/ocr\/([^/?#]+)/.exec(req.url ?? '')
        const datei = m ? FOTO_TEXT_DATEIEN[m[1]] : undefined
        if (!datei) return next()
        res.setHeader('Content-Type', m![1].endsWith('.js') ? 'text/javascript' : 'application/octet-stream')
        res.end(readFileSync(datei))
      })
    },
    generateBundle() {
      for (const [name, datei] of Object.entries(FOTO_TEXT_DATEIEN)) {
        this.emitFile({ type: 'asset', fileName: `ocr/${name}`, source: readFileSync(datei) })
      }
    },
  }
}

/**
 * „Text aus einem PDF lesen" (0 App Module.md 0.1.122, `src/app/lib/pdf-text.ts`,
 * 5186): pdf.js' worker and data files come from OUR origin under `/pdf/`,
 * never from a CDN — no request about a person's PDF leaves for anyone.
 * Copied out of `node_modules` (no binary in git), served the same way by the
 * dev server: the legacy worker, the Adobe CMaps and standard fonts (text of
 * PDFs whose fonts are not embedded), the image decoders' wasm with their
 * fallbacks and the ICC profile (drawing a scanned page). Not the scripting
 * engine (`quickjs-*`): the app never runs a PDF's scripts. Loaded only when a
 * PDF is read, kept out of the precache (`globIgnores`).
 */
const PDF_TEXT_DATEIEN: Record<string, string> = (() => {
  const req = createRequire(import.meta.url)
  const pdf = path.dirname(req.resolve('pdfjs-dist/package.json'))
  const out: Record<string, string> = {
    // Served as `.js`, not `.mjs` (5500): a module worker runs only when its
    // file comes as JavaScript, and nginx and the native apps' file servers
    // know no `.mjs` — they answered application/octet-stream, the worker
    // never started and every PDF read as `pdf_unreadable`.
    'pdf.worker.min.js': path.join(pdf, 'legacy', 'build', 'pdf.worker.min.mjs'),
  }
  for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    for (const name of readdirSync(path.join(pdf, dir))) {
      if (name.startsWith('quickjs') || name.startsWith('LICENSE')) continue
      out[`${dir}/${name}`] = path.join(pdf, dir, name)
    }
  }
  return out
})()

function pdfTextDateienPlugin(): Plugin {
  return {
    name: 'aregoland-pdf-text-dateien',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /^\/pdf\/([^?#]+)/.exec(req.url ?? '')
        const datei = m ? PDF_TEXT_DATEIEN[m[1]] : undefined
        if (!datei) return next()
        res.setHeader('Content-Type', /\.m?js$/.test(m![1]) ? 'text/javascript' : m![1].endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream')
        res.end(readFileSync(datei))
      })
    },
    generateBundle() {
      for (const [name, datei] of Object.entries(PDF_TEXT_DATEIEN)) {
        // No `.mjs` leaves the build: the servers answer it as octet-stream (5500).
        if (name.endsWith('.mjs')) this.error(`pdf/${name}: serve it as .js — servers know no .mjs`)
        this.emitFile({ type: 'asset', fileName: `pdf/${name}`, source: readFileSync(datei) })
      }
    },
  }
}

/**
 * The third-party list for the „Lizenzen" page (3640f, Vision 1B.2A.3L §1.5):
 * `dist/licences.json`, made from the modules Rollup really put into the app's
 * chunks plus the service worker's (`scripts/licences.ts`). A package without
 * a licence or a licence text fails the build. Only the app's own build (the
 * one with the `main` entry) writes it. The dev server has no bundle to read:
 * it answers with the service worker's packages and the direct dependencies.
 */
function licencesPlugin(): Plugin {
  return {
    name: 'aregoland-licences',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if ((req.url ?? '').split('?')[0] !== `/${LICENCES_FILE}`) return next()
        try {
          const pkg = JSON.parse(readFileSync(path.join(projectDir, 'package.json'), 'utf-8')) as { dependencies?: Record<string, string> }
          const roots = new Set(await serviceWorkerRoots(projectDir))
          for (const name of Object.keys(pkg.dependencies ?? {})) {
            const root = path.join(projectDir, 'node_modules', name)
            if (existsSync(path.join(root, 'package.json'))) roots.add(root)
          }
          const list = buildLicenceList({ projectDir, commit: gitHashFull, webRoots: roots })
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(list))
        } catch (e) {
          next(e)
        }
      })
    },
    async generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter(
        (o): o is Extract<typeof o, { type: 'chunk' }> => o.type === 'chunk',
      )
      if (!chunks.some((c) => c.isEntry && c.name === 'main')) return
      const roots = new Set<string>()
      for (const chunk of chunks) {
        for (const id of chunk.moduleIds) {
          const p = packageOf(id)
          if (p) roots.add(p.root)
        }
      }
      for (const root of await serviceWorkerRoots(projectDir)) roots.add(root)
      for (const root of stylesheetRoots(projectDir)) roots.add(root)
      // Copied out of node_modules as assets, not as modules (OCR files).
      for (const file of Object.values(FOTO_TEXT_DATEIEN)) {
        const p = packageOf(file)
        if (p) roots.add(p.root)
      }
      const list = buildLicenceList({ projectDir, commit: gitHashFull, webRoots: roots })
      this.emitFile({ type: 'asset', fileName: LICENCES_FILE, source: JSON.stringify(list) })
    },
  }
}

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

/**
 * 3653c (Aras 3653a): the test app's bundle — dev's — carries the test mode;
 * live's, the one every store shell embeds, does not (lib/test-app.ts,
 * scripts/check-store-bundle.mjs). `restart-frontend.sh` sets the flag for the
 * target `dev` only. The dev server has it unless told `AREGOLAND_TEST_APP=0`.
 */
const testAppFor = (command: string): boolean =>
  process.env.AREGOLAND_TEST_APP === '1' || (command === 'serve' && process.env.AREGOLAND_TEST_APP !== '0');

export default defineConfig(({ command }) => ({
  define: {
    __TEST_APP__: JSON.stringify(testAppFor(command)),
    // __APP_VERSION__ ist mit Deckblatt 1003 entfallen: die Zahl kam aus
    // package.json und wurde von jedem Android-Release mitgehoben — genau die
    // Kopplung, die mit der getrennten Zählung je Fassung aufgelöst wurde.
    // Danach hätte sie nie wieder gestanden. Der Stand der App ist der Commit
    // plus das Bau-Datum (src/app/lib/app-state.ts), die Zahl der Hülle steht
    // in versions.json.
    __GIT_HASH__: JSON.stringify(gitHash),
    __BUILD_COMMIT__: JSON.stringify(gitHashFull),
    __BUILD_DATE__: JSON.stringify(buildDate),
    __BUILD_COMMIT_MS__: JSON.stringify(buildCommitMs),
    // 6578: scripts/seat-build.sh sets it; the same switch as the shell's CHECK_BUILD (ota_assets.rs).
    __CHECK_BUILD__: JSON.stringify(Boolean(process.env.AREGOLAND_CHECK_BUILD)),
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
          // 3534c: the core's glue and its .wasm load on first use; since the
          // N2 frame (3642j) one chunk for the core's
          // loader and every part that runs on it.
          // 3642by: the cards module's loader and glue are their own chunk,
          // loaded after the first paint (card 0.134.5).
          if (id.includes('/src/app/lib/core/cards-core') || id.includes('/src/app/lib/core/wasm/aregoland_cards')) return 'aregoland-cards';
          // 3901s: the MLS module's loader and glue (CEO 3901n, card 0.134.5) — their
          // own chunk, fetched only on a device that holds a house on MLS.
          if (id.includes('/src/app/lib/core/mls-core') || id.includes('/src/app/lib/core/wasm/aregoland_mls')) return 'aregoland-mls';
          // 4457ab: the page module's loader and glue (ceo 4457j, card 0.134.5) — their
          // own chunk, fetched only when „Melden" opens.
          if (id.includes('/src/app/lib/core/page-core') || id.includes('/src/app/lib/core/wasm/aregoland_page')) return 'aregoland-page';
          // 3642bl: the test module's loader and glue (card 0.130) — their own
          // chunk in the test app's bundle, never the start chunk. A store
          // bundle has neither (testModuleStoreStubPlugin), and no such chunk.
          if (testAppFor(command) && (id.includes('/src/app/lib/testmode/testmode-core') || id.includes('/src/app/lib/core/wasm/aregoland_testmode'))) return 'testmode-core';
          // 7185: the first script fetches the start module (core/start-module.ts) —
          // in the small chunk `main` stands on, or the foundation would run before the vault.
          if (/\/src\/app\/lib\/core\/(start-module|wasm-fetch)\.ts$/.test(id)) return 'vorstart';
          if (id.includes('/src/app/lib/olm/') || id.includes('/src/app/lib/core/')) return 'aregoland-core';
          return unterbauChunk(id, getModuleInfo) ?? hintergrundChunk(id, getModuleInfo);
        },
        // Sprach-Stücke tragen ein eigenes Namensmuster, damit der Service
        // Worker sie vom Vorrat ausnehmen kann (`globIgnores` unten). Ohne den
        // Namen müsste die Ausnahme raten, und alle 27 Sprachen lägen wieder
        // vorab im Vorrat — genau das, was Card 0.30 abschafft.
        chunkFileNames: (chunk) =>
          LOCALE_MODULE.test(chunk.facadeModuleId ?? '')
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
    coreDevWaitPlugin(),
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
    startPreloadPlugin(),
    licencesPlugin(),
    bedienungIndexPlugin(),
    i18nLocalesPlugin(testAppFor(command)),
    testModuleStoreStubPlugin(testAppFor(command)),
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
        // KEINE Schranke pro Datei an dieser Stelle — sie wird unten in
        // `integration.beforeBuildServiceWorker` aus dem fertigen Bau abgeleitet
        // (`groessteDateiImBau`). Bis Fehler #135 stand hier 2 MiB, danach bis
        // 1966 die Summe aus Start-Schwelle und Huellen-Grenze: beide Male eine
        // Wand gegen gewoehnliches Wachstum, obwohl ihr einziger Zweck ist, dass
        // Workbox nichts still verwirft. Der `unterbau` wuchs vom 15. zum
        // 16.09.2026 ueber 29 Auslieferungen von 1.994,24 auf 2.102,14 kB und
        // riss die 2 MiB, waehrend die Start-Last noch Luft hatte.
        //
        // Ohne den Hook laege die Workbox-Vorgabe (2 MiB) wieder an — dann faellt
        // der `unterbau` still aus dem Vorrat, und `nurStartStueckeVorabladen`
        // haelt den Bau an. Wer hier eine Zahl einsetzt, baut die Wand zurueck.
        // 3642n: `wasm` for the core's module, a start piece since the app model
        // runs in it (start guard above); no other .wasm is in the bundle.
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,wasm}'],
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
          // 3192h: nginx liefert die 404-Seite (2961h) mit Status 404 aus —
          // auch auf direkte Anfrage. Im Vorrat liess sie jede Installation des
          // Service Workers scheitern (`bad-precaching-response`), und ohne ihn
          // kam keine Erinnerung bei geschlossener App.
          '404.html',
          '**/locale-*.js',
          // 0.1.108: the photo-text engine (~5 MB) loads only when a photo is read.
          'ocr/**',
          // 0.1.122 (5186): the PDF engine's worker and data (~5 MB) load only when a PDF is read.
          'pdf/**',
          // 3901s (CEO 3901n): the MLS module (~1.4 MB) is fetched only on a
          // device that holds a house on MLS. The precache filter above judges
          // only JS chunks — a .wasm is no chunk and would stay in, for every
          // device; so it is named here.
          '**/aregoland_mls_bg-*.wasm',
          // 4457ab: the page module, fetched only when „Melden" opens.
          '**/aregoland_page_bg-*.wasm',
          'pwa-512x512.png', 'maskable-512x512.png',
          'og-image.jpg', 'twitter-card.jpg',
        ],
        manifestTransforms: [nurStartStueckeVorabladen],
      },
      devOptions: {
        enabled: true,
      },
      integration: {
        // Laeuft nach dem Schreiben des Baus, direkt vor Workbox — der Ordner
        // ist also fertig, und die Zahl stimmt fuer genau diesen Bau.
        beforeBuildServiceWorker(optionen) {
          optionen.injectManifest.maximumFileSizeToCacheInBytes =
            groessteDateiImBau(optionen.injectManifest.globDirectory ?? path.resolve(projectDir, 'dist'));
        },
      },
    }),
    oeffentlicheSeiteBauenPlugin(),
    fotoTextDateienPlugin(),
    pdfTextDateienPlugin(),
  ],
  resolve: {
    alias: {
      // Alias @ to the src directory
      '@': path.resolve(projectDir, './src'),
    },
  },
}))
