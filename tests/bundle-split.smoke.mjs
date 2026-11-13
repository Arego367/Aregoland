// Smoke-Test: die App laedt beim Start nicht mehr alles auf einmal (Deckblatt 1059).
//
// Vor 1059 lag die ganze App in EINEM Stueck von 4,13 MB — jeder Nutzer lud beim
// ersten Start auch jeden Bildschirm, den er nie oeffnet. Jetzt haengt jeder
// Bildschirm an einem eigenen Stueck, dazu die zwei groessten Bibliotheken.
//
// Was hier festgehalten wird — und warum jedes Stueck davon still kaputtgehen
// koennte:
//
//   * Ein einziger statischer Import holt ein Stueck wieder ins Start-Buendel
//     zurueck. `import SpacesScreen from "…"` statt `lazy(SCREEN_CHUNKS.spaces)`
//     kostet sofort 450 KB — und man sieht es nicht: die App laeuft ja, sie ist
//     nur wieder schwerer. Genau so ist der alte Zustand entstanden.
//   * Dasselbe fuer die zwei grossen Bibliotheken: `livekit-client` (Anruf ueber
//     den Haus-Knoten, ~0,49 MB) und `emoji-mart` samt Emoji-Datenbank
//     (~0,51 MB). Beide werden nur an einer Stelle gebraucht.
//   * Die Lade-Liste und App.tsx muessen zusammenpassen. Wer einen Bildschirm
//     nachladbar macht, ihn aber nicht in `SCREEN_CHUNKS` eintraegt, nimmt ihm
//     das Vorabholen — der Nutzer sieht dann beim Start einen Ladezustand.
//   * Der Bau-Waechter in vite.config.ts muss stehen bleiben. Er ist die
//     eigentliche Schranke (er misst das FERTIGE Buendel, was ein Test hier
//     nicht kann — das Gate laeuft vor dem Bauen). Wer ihn entfernt, macht die
//     Aufteilung unbewacht.
//   * Die Reihenfolge, nach der der Lande-Bildschirm bestimmt wird. Stimmt sie
//     nicht mit App.tsx ueberein, holt die App das falsche Stueck vorab: einmal
//     umsonst geladen UND trotzdem ein Ladezustand.
//
// Laeuft als:  npx tsx tests/bundle-split.smoke.mjs
//
// WHAT IS DRIVEN, NOT READ (2373b). Unhooking the build guard with `// ` kept
// the old plugin regex green, and the landing order was an `indexOf` over the
// source (1352h). Now section 4 imports the real `vite.config.ts` and looks
// for the guard in its plugin array, and drives the guard's `generateBundle`
// (cut out of the file) to see that it calls `startTuerenPruefen`; the other
// config checks read the file with comments removed. Section 5 drives the real
// `landingScreen` with the app lock and the notification target under the
// test's control. Measured mutants (each red twice):
// `// startPayloadGuardPlugin(),` -> 4 (plugin array); `false ?` in front of
// `startTuerenPruefen(graph)` -> 4 (drive); the app-lock check in
// landingScreen dropped -> 5; notification and spot swapped -> 5.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { code, cut, drive, importsFor } from "./harness/source-reader.mjs";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const root = path.resolve(import.meta.dirname, "..");
const lies = (rel) => readFileSync(path.join(root, rel), "utf8");

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

/** Alle Quelldateien unter src/ (ohne die Sprachdateien). */
const quellDateien = [];
(function sammle(rel) {
  for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
    if (e.isDirectory()) { if (e.name !== "locales") sammle(path.join(rel, e.name)); }
    else if (/\.(ts|tsx)$/.test(e.name)) quellDateien.push(path.join(rel, e.name));
  }
})("src");

/** Statische Import-Zeilen einer Datei (kein `import type`, kein `import(`). */
const statischeImporte = (inhalt) =>
  [...inhalt.matchAll(/^\s*import\s+(?!type\b)[^;]*?from\s*['"]([^'"]+)['"]/gm)].map((m) => m[1]);

// ===== 1. Die Anruf-Bibliothek haengt nur noch dynamisch drin ===============
// livekit-client ist mit ~0,49 MB das groesste Fremd-Paket der App und wird nur
// gebraucht, wenn ein Gruppen-Anruf ueber die Teilnehmer-Schwelle waechst und auf
// den Haus-Knoten umschaltet. Der normale Anruf laeuft im Mesh und fasst sie nie
// an. Erlaubt ist der Import darum nur in livekit-manager.ts — und diese Datei
// selbst darf von der App nur per `await import(...)` erreicht werden.
{
  const direkt = quellDateien.filter((f) =>
    f !== path.join("src", "app", "lib", "livekit-manager.ts") &&
    statischeImporte(lies(f)).some((s) => s === "livekit-client" || s.startsWith("livekit-client/")));
  warnPoint(direkt.length === 0,
    `livekit-client wird statisch importiert (zieht ~0,49 MB ins Start-Buendel): ${direkt.join(", ")}`);

  const nutzer = quellDateien.filter((f) =>
    f !== path.join("src", "app", "lib", "livekit-manager.ts") &&
    statischeImporte(lies(f)).some((s) => s.endsWith("/livekit-manager")));
  warnPoint(nutzer.length === 0,
    `livekit-manager wird statisch importiert — das zieht livekit-client mit: ${nutzer.join(", ")}`);

  const scm = lies("src/app/lib/space-call-manager.ts");
  warnPoint(/await import\(['"][^'"]*livekit-manager['"]\)/.test(scm),
    "space-call-manager holt livekit-manager nicht mehr per `await import(...)`");
}

// ===== 2. Der Emoji-Waehler haengt nur noch dynamisch drin ==================
// `@emoji-mart/data` ist eine reine Datendatei (die komplette Emoji-Datenbank,
// gut 400 KB JSON) und wird beim Auswerten des Moduls gelesen — also beim Start,
// lange bevor jemand einen Emoji sucht. Beides gehoert darum hinter den Klick auf
// den Smiley-Knopf; gebuendelt in EmojiPicker.tsx, das per lazy() kommt.
{
  const erlaubt = path.join("src", "app", "components", "EmojiPicker.tsx");
  const direkt = quellDateien.filter((f) =>
    f !== erlaubt && statischeImporte(lies(f)).some((s) => s.startsWith("@emoji-mart/") || s === "emoji-mart"));
  warnPoint(direkt.length === 0,
    `emoji-mart wird ausserhalb von EmojiPicker.tsx statisch importiert (~0,51 MB): ${direkt.join(", ")}`);

  const nutzer = quellDateien.filter((f) =>
    f !== erlaubt && statischeImporte(lies(f)).some((s) => s.endsWith("/EmojiPicker")));
  warnPoint(nutzer.length === 0,
    `EmojiPicker wird statisch importiert — das zieht die Emoji-Datenbank mit: ${nutzer.join(", ")}`);

  warnPoint(/lazy\(\s*\(\)\s*=>\s*import\(["'][^"']*EmojiPicker["']\)\s*\)/.test(lies("src/app/components/ChatScreen.tsx")),
    "ChatScreen holt den EmojiPicker nicht mehr per lazy(() => import(...))");
}

// ===== 3. Bildschirme: Lade-Liste und App.tsx passen zusammen ===============
// Jeder Bildschirm, den App.tsx per lazy() zeigt, muss aus SCREEN_CHUNKS kommen.
// Nur so benutzen Nachladen und Vorabholen denselben Import-Ausdruck — sonst
// entstehen zwei Stuecke mit demselben Inhalt und das Vorabholen laeuft ins Leere.
{
  const app = lies("src/app/App.tsx");
  const chunks = lies("src/app/screen-chunks.ts");

  const eigenbau = [...app.matchAll(/lazy\(\s*\(\)\s*=>\s*import\(["']([^"']+)["']\)/g)].map((m) => m[1]);
  warnPoint(eigenbau.length === 0,
    `App.tsx laedt an SCREEN_CHUNKS vorbei nach (kein Vorabholen moeglich): ${eigenbau.join(", ")}`);

  // Jeder Bildschirm laeuft durch `withChunkRecovery` — sonst gibt es fuer ihn
  // keine Selbstheilung, wenn sein Stueck nach einem Update weg ist.
  const ohneHeilung = [...app.matchAll(/lazy\(SCREEN_CHUNKS\.([A-Za-z]+)\)/g)].map((m) => m[1]);
  warnPoint(ohneHeilung.length === 0,
    `Diese Bildschirme laden ohne Selbstheilung nach: ${ohneHeilung.join(", ")}`);
  const benutzt = [...app.matchAll(/lazy\(withChunkRecovery\(SCREEN_CHUNKS\.([A-Za-z]+)\)\)/g)].map((m) => m[1]);
  const bekannt = new Set([...chunks.matchAll(/^\s{2}([A-Za-z]+):\s*\(\)\s*=>\s*import\(/gm)].map((m) => m[1]));
  warnPoint(benutzt.length >= 15, `Es sind nur ${benutzt.length} Bildschirme nachladbar — waren einmal 17`);
  const unbekannt = benutzt.filter((k) => !bekannt.has(k));
  warnPoint(unbekannt.length === 0, `App.tsx nutzt SCREEN_CHUNKS-Eintraege, die es nicht gibt: ${unbekannt.join(", ")}`);

  // Die schweren Bildschirme duerfen NICHT statisch drinhaengen. Kein gepflegtes
  // Verzeichnis: geprueft wird, dass ueberhaupt keine `*Screen`-Datei statisch
  // importiert wird ausser den wenigen, die beim Start sofort dastehen muessen
  // (Sperre, Anruf, Update-Zwang) — die stehen unten und sind bewusst kurz.
  const bootKritisch = new Set([
    "DashboardScreen",        // Startseite — der Normalfall des ersten Bildschirms
    "LockScreen",             // App-Sperre, synchron beim ersten Frame
    "SecurityGateScreen",     // Sicherheits-Gate, direkt nach dem ersten Frame
    "OnboardingScreen",       // Erst-Einrichtung
    "UpdateRequiredScreen",   // Update-Zwang, immer gemountet
    "NativeUpdateRequiredScreen",
    "AccountEndedScreen",     // Konto beendet (2099d): ersetzt beim Start die App und traegt
                              // die Notfallhilfe (R3) samt Rettung (S15) — beides muss ohne
                              // Netz stehen, ein fehlendes Stueck darf es nicht verschlucken
  ]);
  const statischeScreens = statischeImporte(app)
    .map((s) => s.split("/").pop())
    .filter((n) => /Screen$/.test(n ?? "") && !bootKritisch.has(n));
  warnPoint(statischeScreens.length === 0,
    `Diese Bildschirme haengen wieder statisch im Start-Buendel: ${statischeScreens.join(", ")}`);
}

// ===== 4. Der Bau-Waechter steht noch =======================================
// Er ist die eigentliche Schranke — er misst das FERTIGE Buendel und laesst den
// Bau rot laufen, wenn die Vorab-Ladung wieder waechst. Dieser Test hier kann das
// nicht: das Deploy-Gate laeuft VOR dem Bauen, `dist/` gibt es noch nicht.
{
  // Without comments: a commented-out line is no line (2373b).
  const cfg = code("vite.config.ts");
  warnPoint(/START_BUDGET_BYTES/.test(cfg) && /startPayloadGuardPlugin/.test(cfg),
    "Der Waechter ueber die Vorab-Ladung fehlt in vite.config.ts (startPayloadGuardPlugin)");
  // The real config, not its text: is the guard in the plugin array the build
  // gets? (No `globalThis.__dirname`: see tests/i18n-lazy-locales.smoke.mjs.)
  const konfig = await (await import("../vite.config.ts")).default({ command: "build", mode: "production" });
  const pluginNamen = konfig.plugins.flat(3).filter(Boolean).map((p) => p.name);
  warnPoint(pluginNamen.includes("vite-plugin-i18n-locales"), "counter-probe: the plugin array of vite.config.ts is read");
  ok(pluginNamen.includes("aregoland-start-payload-guard"),
    "startPayloadGuardPlugin is not in the plugin array of vite.config.ts — it never runs");
  // The guard's generateBundle, cut out and driven: with the `main` entry in
  // the bundle it must ask the doors (startTuerenPruefen) with the module
  // graph. The stand-in throws, so the drive stops right there; the error must
  // reach the build (rethrown) and be noted in startChunkError.
  {
    const HALT = new Error("doors asked");
    const tueren = [];
    const scope = {
      startTuerenPruefen: (graph) => { tueren.push(graph); throw HALT; },
      startChunkError: null,
    };
    const guard = drive(cut("vite.config.ts", "startPayloadGuardPlugin").text, scope).value();
    const ctx = { getModuleInfo: (id) => ({ id }) };
    // Counter-probe: a bundle without our entry leaves before the doors.
    await guard.generateBundle.call(ctx, {}, { "sw.js": { type: "chunk", isEntry: true, name: "sw", fileName: "sw.js" } });
    ok(tueren.length === 0, "counter-probe: a bundle without the main entry does not reach the doors");
    let geworfen = null;
    try {
      await guard.generateBundle.call(ctx, {}, { "main.js": { type: "chunk", isEntry: true, name: "main", fileName: "main.js" } });
    } catch (e) { geworfen = e; }
    ok(tueren.length === 1 && typeof tueren[0] === "function" && tueren[0]("x")?.id === "x",
      "the build guard does not ask startTuerenPruefen with the module graph — a screen can slide back to the start unseen");
    ok(geworfen === HALT && scope.startChunkError === HALT,
      "a failing door check must stop the build (rethrown, noted in startChunkError)");
  }
  warnPoint(/return 'unterbau'/.test(cfg),
    "Die Trennung des Unterbaus fehlt — ohne sie holt ein Geraet nach jeder Aenderung alles neu");
  // 3426al: the modules `main.tsx` imports statically stay OUT of the
  // foundation. Rollup runs every module of a chunk when the chunk loads — a
  // `main` that imported one piece of the foundation ran all of it before the
  // device vault opened, and every load-time read of the store found nothing.
  // Driven: the real unterbauChunk with a module graph of our making.
  {
    const MAIN = "/src/main.tsx", APP = "/src/main-app.tsx";
    const graph = {
      [MAIN]: ["/lib/local-store.ts"],
      ["/lib/local-store.ts"]: [],
      [APP]: ["/lib/local-store.ts", "/lib/call-diagnostics.ts"],
      ["/lib/call-diagnostics.ts"]: ["/lib/local-store.ts"],
    };
    const getModuleInfo = (id) => ({ importedIds: graph[id] ?? [] });
    const scope = {
      eagerSet: null, preVaultSet: null, APP_ROOT: APP, MAIN_ROOT: MAIN,
      BOOT_MODULES: /[\\/]src[\\/](main-app|main)\.tsx$/,
      collectStatic: drive(cut("vite.config.ts", "collectStatic").text, {}).value,
    };
    const chunkOf = drive(cut("vite.config.ts", "unterbauChunk").text, scope).value;
    ok(chunkOf("/lib/call-diagnostics.ts", getModuleInfo) === "unterbau",
      "counter-probe: a module only main-app needs goes into the foundation");
    ok(chunkOf("/lib/local-store.ts", getModuleInfo) !== "unterbau",
      "a module main.tsx imports statically lands in the foundation — the foundation then runs before the device vault opens (3426al)");
  }
  // Der Vorrat des Service Workers lagert nur die Start-Stuecke ein. Faellt die
  // Ausnahme weg, zieht ein frisch installiertes Geraet wieder JEDEN Bildschirm
  // im Hintergrund — das ist genau der Zustand, den Aras abgeschafft hat.
  warnPoint(/manifestTransforms:\s*\[nurStartStueckeVorabladen\]/.test(cfg),
    "Die Vorrats-Ausnahme fehlt — der Service Worker lagert dann wieder ALLE Bildschirm-Stuecke vorab ein");
  // Seit 1966 zwei Waechter statt einer Zahl: die Tueren halten den Bau an, die
  // Summe wird nur gemeldet (`start-last.json`). Faellt der Tueren-Aufruf weg,
  // rutscht ein Bildschirm wieder statisch an den Start, und der Bau bleibt gruen.
  warnPoint(/fileName:\s*START_LAST_DATEI/.test(cfg),
    "Die Rechnung der Start-Last (start-last.json) wird nicht mehr ins Buendel gelegt — AL hat dann nichts zu melden");
  // Zwei Hebel halten die reinen Installations-Icons aus dem Vorrat, und JEDER
  // ALLEIN taeuscht (gemessen 1787e). `globIgnores` allein senkt nur die Zahl,
  // die der Waechter zaehlt — vite-plugin-pwa haengt die Manifest-Icons danach
  // als `additionalManifestEntries` wieder an, hinter dem Ruecken von
  // `manifestTransforms`; im gebauten `dist/sw.js` stehen sie dann weiter drin.
  // `includeManifestIcons: false` allein raeumt nur die Doppelnennungen weg, der
  // Vorrat bleibt byte-genau gleich. Faellt einer der beiden weg, zieht jeder
  // Erstbesucher 282.073 Byte, die er nie anfordert — und beim ersten Hebel merkt
  // es niemand, weil der Bau gruen bleibt.
  // Gegen den eigenen Kommentar gemessen: die Erklaerung unten in vite.config.ts
  // schreibt `includeManifestIcons: false` aus, und ohne diesen Schnitt erfuellt
  // sie die Pruefung selbst — der Mutant „Option raus" blieb damit gruen (1787e).
  // Zeilenweise geschnitten, NICHT mit einem Block-Muster: `/\*[\s\S]*?\*\//`
  // verschluckt hier echten Code, weil der Glob `'**/locale-*.js'` die Zeichen
  // `*` und `/` nebeneinander traegt und damit ein Kommentar-Ende vortaeuscht
  // (gemessen 1787e: danach fehlte der ganze manifest-Block).
  const cfgOhneKommentar = cfg.split("\n")
    .filter((z) => { const t = z.trim(); return !t.startsWith("//") && !t.startsWith("*") && !t.startsWith("/*"); })
    .join("\n");
  warnPoint(/includeManifestIcons:\s*false/.test(cfgOhneKommentar),
    "includeManifestIcons: false fehlt — vite-plugin-pwa haengt die Manifest-Icons dann wieder an den Vorrat, NACH manifestTransforms");
  // Nach der FORM gefragt, nicht nach Namen: jedes Icon aus dem Manifest, das
  // keine Quelldatei je anfordert, gehoert in `globIgnores`. Ein durchgehend
  // umbenanntes Icon faellt damit nicht durch, ein neu dazugekommenes schon.
  {
    const iconsBlock = cfgOhneKommentar.match(/icons:\s*\[[\s\S]*?\n\s{8}\],/)?.[0] ?? "";
    const manifestIcons = [...iconsBlock.matchAll(/src:\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    warnPoint(manifestIcons.length > 0, "Im manifest-Block von vite.config.ts steht kein einziges Icon — das Muster passt nicht mehr");
    const globIgnores = cfgOhneKommentar.match(/globIgnores:\s*\[[^\]]*\]/)?.[0] ?? "";
    const quellen = quellDateien.map(lies).join("\n");
    for (const icon of manifestIcons) {
      const wirdAngefordert = quellen.includes(icon);
      warnPoint(wirdAngefordert || globIgnores.includes(icon),
        `${icon} steht im Manifest, wird von keiner Quelldatei angefordert und ist NICHT in globIgnores — es liegt dann umsonst im Vorrat jedes Erstbesuchers`);
    }
  }
  // 3192h: eine Seite, die nginx als `error_page` ausliefert, kommt IMMER mit
  // ihrem Fehler-Status — auch auf direkte Anfrage. Im Vorrat liesse sie jede
  // Installation des Service Workers scheitern (`bad-precaching-response`):
  // kein Service Worker, keine Erinnerung bei geschlossener App. Nach der Form
  // gefragt: jede `error_page`-Seite aus deploy/, die in public/ liegt.
  {
    const globIgnores = cfgOhneKommentar.match(/globIgnores:\s*\[[^\]]*\]/)?.[0] ?? "";
    const confs = ["deploy/nginx/aregoland.conf"].map(lies).join("\n");
    const fehlerSeiten = [...new Set([...confs.matchAll(/^\s*error_page\s+[\d\s]+\/([\w.-]+\.html);/gm)].map((m) => m[1]))];
    warnPoint(fehlerSeiten.length > 0, "In deploy/ steht keine error_page-Zeile mehr — das Muster passt nicht mehr");
    const oeffentlich = new Set(readdirSync(path.join(root, "public")));
    for (const seite of fehlerSeiten) {
      warnPoint(!oeffentlich.has(seite) || globIgnores.includes(`'${seite}'`),
        `${seite} ist eine nginx-Fehlerseite (Status 404) und fehlt in globIgnores — der Service Worker liesse sich dann nirgends installieren`);
    }
  }
  // Dasselbe fuer die Teil-Vorschaubilder (`og:image`/`twitter:image`, Deckblatt
  // 1787). Ein Sammler, der sie beim Teilen eines Links holt, benutzt keinen
  // Service Worker — kein Nutzer der App fordert sie je an, sie gehoeren also
  // nicht in den Vorrat.
  //
  // ZWEI MECHANISMEN koennen sie draussen halten, und heute traegt der ERSTE:
  // die Endung steht gar nicht in `globPatterns`. `globIgnores` ist damit im
  // Moment wirkungslos — deshalb fragt dieser Halt nach BEIDEN und nicht nach
  // einem. Sonst wuerde er gruen bleiben, wenn jemand die Endung aufnimmt und
  // die `globIgnores`-Zeile zugleich streicht.
  //
  // Warum es einen Halt braucht: `jpg` in `globPatterns` zieht beide Bilder in
  // den Vorrat, UND DER BAU BLEIBT GRUEN — gemessen 1787p, 28 Eintraege /
  // 2570.14 KiB gegen 26 / 2438.80 KiB, beides unter der Schranke von 2662 KiB.
  // Die Vorrats-Grenze faengt das also nicht; nur dieser Halt tut es.
  //
  // Nach der FORM gefragt, nicht nach Namen: die Bilder kommen aus den
  // Meta-Zeilen der zwei Einstiege. Ein durchgehend umbenanntes Bild bleibt
  // damit gruen, ein neu dazugekommenes wird geprueft.
  {
    // HTML-Kommentare weg, sonst zaehlt eine auskommentierte Meta-Zeile mit.
    // Hier ist das Block-Muster sicher: `-->` kann in keinem Attributwert stehen.
    const einstiege = ["index.html", "public.html"];
    const teilBilder = new Set();
    for (const datei of einstiege) {
      const html = lies(datei).replace(/<!--[\s\S]*?-->/g, "");
      const treffer = [...html.matchAll(/(?:property|name)="(?:og|twitter):image"\s+content="([^"]+)"/g)]
        .map((m) => m[1]);
      warnPoint(treffer.length > 0,
        `${datei} traegt keine og:image/twitter:image-Zeile mehr — ein geteilter Link erscheint dann wieder als nackte Adresse (Aras, Deckblatt 1787)`);
      for (const b of treffer) teilBilder.add(b.replace(/^\/+/, "").split("?")[0]);
    }

    // ERSTER WEG: `includeAssets`. Er geht an `globIgnores` VORBEI — das Plugin
    // schiebt diese Namen in dasselbe `globs`-Array wie die Manifest-Icons und
    // haengt sie als `additionalManifestEntries` an, hinter `manifestTransforms`
    // (vite-plugin-pwa/dist/index.js Z. 97-108; `globIgnores` kommt in der
    // Plugin-Datei 0-mal vor). Ein Teil-Bild dort erfuellt beide Bedingungen
    // unten und laege trotzdem im Vorrat — der Halt bliebe gruen.
    // Gemessen 1787t: `og-image.jpg` versuchsweise in `includeAssets`, obwohl in
    // `globIgnores` -> 27 statt 26 Eintraege, 1x im `dist/sw.js`, und die
    // gemeldete Groesse bleibt bei 2438.80 KiB. Die stillste der drei Stellen.
    const includeAssets = cfgOhneKommentar.match(/includeAssets:\s*\[[^\]]*\]/)?.[0] ?? null;
    warnPoint(includeAssets !== null,
      "includeAssets ist in vite.config.ts nicht mehr lesbar — der Teil-Bild-Halt kann dann nicht sehen, ob ein Bild auf diesem Weg doch in den Vorrat kommt");

    // Die Endungs-Liste aus `globPatterns`. Passt das Muster nicht mehr, muss
    // der Halt ROT werden statt still durchzurutschen — sonst hielte er jede
    // Endung fuer ungefaehrlich.
    const globPatterns = cfgOhneKommentar.match(/globPatterns:\s*\[[^\]]*\]/)?.[0] ?? "";
    const endungen = globPatterns.match(/\{([^}]*)\}/)?.[1]?.split(",").map((s) => s.trim()) ?? null;
    warnPoint(endungen !== null && endungen.length > 0,
      "Die Endungs-Liste in globPatterns (vite.config.ts) ist nicht mehr lesbar — der Teil-Bild-Halt misst dann nichts");

    const globIgnores = cfgOhneKommentar.match(/globIgnores:\s*\[[^\]]*\]/)?.[0] ?? "";
    for (const bild of teilBilder) {
      // Je Bedingung ein eigener Halt, damit ein Mutant zuordenbar stirbt.
      warnPoint(!(includeAssets ?? "").includes(bild),
        `${bild} ist ein Teil-Vorschaubild und steht in includeAssets — es liegt dann im Vorrat jedes Erstbesuchers, obwohl es in globIgnores steht und obwohl weder der Bau noch die gemeldete Groesse sich ruehren`);
      const endung = bild.split(".").pop();
      const wirdEingesammelt = (endungen ?? []).includes(endung);
      warnPoint(!wirdEingesammelt || globIgnores.includes(bild),
        `${bild} ist ein Teil-Vorschaubild, seine Endung .${endung} steht in globPatterns und es fehlt in globIgnores — es liegt dann im Vorrat jedes Erstbesuchers, ohne dass der Bau rot wird`);
    }
  }
  // Die Ausnahme darf NUR ueber Bau-Stuecke urteilen. Eine Bedingung am
  // Datei-Ende (`.js`) wuerde auch die Skripte aus `public/` treffen —
  // `boot-theme.js` setzt das Farbschema vor dem ersten Malen, ohne das Skript
  // blitzt beim Start das falsche Schema auf.
  const filterBlock = cfg.match(/const behalten = entries\.filter\([\s\S]*?\n  \}\);/)?.[0] ?? "";
  warnPoint(/stuecke\.has\(pfad\)/.test(filterBlock),
    "Die Vorrats-Ausnahme urteilt nicht mehr ueber die Liste der Bau-Stuecke (allChunkFiles)");
  warnPoint(!/pfad\.endsWith\(['\"]\.js['\"]\)/.test(filterBlock),
    "Die Vorrats-Ausnahme urteilt am Datei-Ende statt an den Bau-Stuecken — dann fallen Skripte aus public/ (boot-theme.js) mit heraus");
  // Wer die Nachlade-Aufrufe traegt, muss im kleinen Start-Stueck bleiben.
  warnPoint(/screen-chunks/.test(cfg.match(/const BOOT_MODULES = [^;]+;/)?.[0] ?? ""),
    "screen-chunks.ts fehlt in BOOT_MODULES — sonst landet die Stueck-Liste im Unterbau und der wird bei jeder Aenderung neu geladen");
}

/** Speicher-Attrappe: die Quelle liest localStorage/sessionStorage direkt. */
const fakeSpeicher = (m) => ({
  getItem: (k) => m.get(k) ?? null,
  setItem: (k, v) => m.set(k, String(v)),
  removeItem: (k) => m.delete(k),
});
const speicher = new Map();
const speicherSitzung = new Map();
globalThis.sessionStorage = fakeSpeicher(speicherSitzung);
// 4872: the remembered spot counts only inside the run that wrote it — its
// mark stands in sessionStorage (`ui-restore.ts`, runMark). This run's mark:
speicherSitzung.set("aregoland_run_mark", "bundle-split-run");
/** `navigator` ist in Node nur lesbar — nur ueber defineProperty stellbar. */
const setzeOnline = (wert) =>
  Object.defineProperty(globalThis, "navigator", { value: { onLine: wert }, configurable: true });

// ===== 5. Der Lande-Bildschirm wird richtig bestimmt ========================
// Reihenfolge wie in App.tsx: angetippte Meldung > gemerkter Ort > Einstellung.
// Stimmt sie nicht, holt die App das falsche Stueck vorab — einmal umsonst
// geladen UND trotzdem ein Ladezustand beim Start.
{
  globalThis.localStorage = fakeSpeicher(speicher);
  const { landingScreen, SCREEN_CHUNKS } = await import("../src/app/screen-chunks.ts");

  const frischerOrt = (screen) => JSON.stringify({ screen, at: Date.now(), run: "bundle-split-run" });

  speicher.clear();
  ok(landingScreen() === null, "Ohne alles muesste die Startseite kommen (null)");

  speicher.clear();
  speicher.set("aregoland_start_screen", "spaces");
  ok(landingScreen() === "spaces", "Einstellung „Startbildschirm\" wird nicht gelesen");

  speicher.clear();
  speicher.set("aregoland_start_screen", "community");
  ok(landingScreen() === "spaces", "Alter Name „community\" wird nicht mehr auf „spaces\" gezogen");

  speicher.clear();
  speicher.set("aregoland_start_screen", "spaces");
  speicher.set("aregoland_last_spot", frischerOrt("calendar"));
  ok(landingScreen() === "calendar", "Der gemerkte Ort muss die Einstellung schlagen");

  speicher.clear();
  speicher.set("aregoland_last_spot", JSON.stringify({ screen: "calendar", at: Date.now(), run: "frueherer-lauf" }));
  ok(landingScreen() === null, "4872: Ein Ort aus einem frueheren Lauf (Neustart) darf nicht mehr vorab geholt werden");

  speicher.clear();
  speicher.set("aregoland_start_screen", "spaces");
  speicher.set("aregoland_last_spot", JSON.stringify({ screen: "calendar", at: Date.now(), run: "frueherer-lauf" }));
  ok(landingScreen() === "spaces", "4872: Nach einem Neustart gilt die Einstellung, nicht die letzte Stelle");

  // Jeder Wert, den `landingScreen` liefern kann, muss auch ladbar sein — sonst
  // ist das Vorabholen fuer diesen Weg stumm wirkungslos.
  speicher.clear();
  speicher.set("aregoland_last_spot", frischerOrt("kreis"));
  ok(Object.hasOwn(SCREEN_CHUNKS, landingScreen()), "Der gemerkte Ort „kreis\" hat keinen Eintrag in SCREEN_CHUNKS");

  // The third way — the tapped notification — cannot be set from here: its
  // target sits in a module variable only the native shell fills
  // (notification-target.ts, `pendingTarget`). So the real `landingScreen` is
  // cut out and driven with the app lock and the notification target under
  // the test's control; the spot is read by the real `readSpot` from the same
  // fake storage. It must come BEFORE the other two (App.tsx does the same),
  // and the app lock must beat it: with the app locked the lock screen comes
  // first, a screen fetched ahead would be wasted.
  const CHUNKS = "src/app/screen-chunks.ts";
  const lage = { gesperrt: false, meldung: null };
  // 3642q: the stored setting is read by the real `storedStartScreen`
  // (start-screen.ts, the core's rule) from the same fake storage.
  const land = drive(cut(CHUNKS, "landingScreen").text, {
    ...(await importsFor(CHUNKS, ["readSpot", "storedStartScreen"])),
    isAppLockActive: () => lage.gesperrt,
    notificationStartState: () => (lage.meldung ? { screen: lage.meldung } : null),
  }, { strict: true }).value;

  speicher.clear();
  lage.gesperrt = false; lage.meldung = null;
  speicher.set("aregoland_start_screen", "spaces");
  ok(land() === "spaces", "counter-probe: the driven landingScreen reads the setting");
  speicher.set("aregoland_last_spot", frischerOrt("calendar"));
  ok(land() === "calendar", "counter-probe: the driven landingScreen reads the spot through readSpot");
  lage.meldung = "chat";
  ok(land() === "chat",
    "Order in landingScreen() is off: the tapped notification must beat spot and setting");
  lage.gesperrt = true;
  ok(land() === "calendar",
    "With the app lock active the notification target must not be fetched ahead (as in App.tsx)");

  // 2942ac: a landing screen this account does not get (tile gate) is not
  // fetched ahead — a chunk above the device's level must not even be loaded.
  const geholt = [];
  const ziel = { screen: "discover", erlaubt: false };
  const preload = drive(cut(CHUNKS, "preloadLandingScreen").text, {
    landingScreen: () => ziel.screen,
    preloadScreen: (screen) => geholt.push(screen),
  }, { strict: true }).value;
  preload(() => ziel.erlaubt);
  ok(geholt.length === 0, "preloadLandingScreen fetched a screen the tile gate refuses");
  ziel.erlaubt = true;
  preload(() => ziel.erlaubt);
  ok(geholt.join() === "discover", "counter-probe: preloadLandingScreen fetches a reachable screen");
  ok(/preloadLandingScreen\(isTileReachable\)/.test(lies("src/main-app.tsx")),
    "main-app.tsx must hand the tile gate (isTileReachable) to preloadLandingScreen");
}

// ===== 6. Selbstheilung, wenn ein Stueck nicht mehr da ist ==================
// Seit der Vorrat die Bildschirm-Stuecke nicht mehr einlagert, kann genau ein
// neuer Fall auftreten: nach einem Update sind die ALTEN Dateinamen vom Server
// verschwunden (am Live-Server nachgemessen: 404), und eine Seite, die noch vom
// alten Stand laeuft, kennt nur die alten. Ein frischer Start holt die neuen.
// Was hier festgehalten wird, ist die Bremse — ohne sie waere aus der
// Selbstheilung eine Neulade-Schleife geworden.
{
  const { withChunkRecovery } = await import("../src/app/screen-chunks.ts");
  const fehler = () => Promise.reject(new Error("Failed to fetch dynamically imported module"));
  const nieFertig = (p) => Promise.race([p.then(() => "fertig", () => "abgelehnt"),
    new Promise((r) => setTimeout(() => r("haengt"), 60))]);

  let neuladungen = 0;
  Object.defineProperty(globalThis, "location", { value: { reload: () => { neuladungen++; } }, configurable: true });

  speicherSitzung.clear();
  setzeOnline(true);
  ok(await nieFertig(withChunkRecovery(fehler)()) === "haengt",
    "Beim ersten Fehlschlag muss der Ladezustand stehen bleiben, nicht kurz eine Fehlermeldung aufblitzen");
  ok(neuladungen === 1, `Beim ersten Fehlschlag muss genau einmal neu geladen werden (waren ${neuladungen})`);

  ok(await nieFertig(withChunkRecovery(fehler)()) === "abgelehnt",
    "Der ZWEITE Fehlschlag im selben Bau-Stand darf nicht noch einmal neu laden — sonst dreht sich die Seite im Kreis");
  ok(neuladungen === 1, `Es darf bei einer Neuladung bleiben (waren ${neuladungen})`);

  speicherSitzung.clear();
  neuladungen = 0;
  setzeOnline(false);
  ok(await nieFertig(withChunkRecovery(fehler)()) === "abgelehnt",
    "Ohne Netz darf NICHT neu geladen werden — das naehme dem Nutzer nur die laufende Sitzung");
  ok(neuladungen === 0, `Ohne Netz keine Neuladung (waren ${neuladungen})`);

  setzeOnline(true);
  speicherSitzung.clear();
  ok(await withChunkRecovery(() => Promise.resolve("gut"))() === "gut",
    "Ein erfolgreicher Ladevorgang muss unveraendert durchgereicht werden");

  // 3200 (audit P3-2): only a failed load carries the mark; a screen that
  // crashed in its own render must not be told „could not be loaded".
  const { isScreenLoadError } = await import("../src/app/screen-chunks.ts");
  speicherSitzung.clear();
  setzeOnline(false);
  const abgelehnt = await withChunkRecovery(fehler)().catch((e) => e);
  ok(isScreenLoadError(abgelehnt), "Ein endgueltig fehlgeschlagenes Nachladen muss als Ladefehler markiert sein");
  const nackt = await withChunkRecovery(() => Promise.reject("weg"))().catch((e) => e);
  ok(isScreenLoadError(nackt), "Auch eine Ablehnung ohne Error-Objekt muss als Ladefehler markiert ankommen");
  ok(!isScreenLoadError(new RangeError("Invalid time value")),
    "Ein Absturz im Rendern darf NICHT als Ladefehler gelten");
  setzeOnline(true);

  // Die freundliche Meldung, wenn die Selbstheilung nicht mehr greift.
  const grenze = lies("src/app/components/ScreenLoadBoundary.tsx");
  warnPoint(/getDerivedStateFromError/.test(grenze) && /screenLoad\./.test(grenze),
    "ScreenLoadBoundary faengt keinen Fehler mehr ab oder hat keine Texte");
  warnPoint(/<ScreenLoadBoundary/.test(lies("src/app/App.tsx")),
    "Die Fehler-Grenze haengt nicht mehr in App.tsx — ein fehlendes Stueck zeigte dann die Entwickler-Fehlerseite");
  const texte = JSON.parse(lies("src/i18n/locales/de.json")).screenLoad ?? {};
  const fehlend = ["title", "offline", "retryHint", "reload", "crashTitle", "crashHint", "crashHintHome", "home"].filter((k) => !texte[k]);
  warnPoint(/componentDidCatch/.test(grenze) && /isScreenLoadError/.test(grenze),
    "ScreenLoadBoundary protokolliert nicht oder unterscheidet Ladefehler nicht von Abstuerzen (3200)");
  warnPoint(fehlend.length === 0, `Diese Texte fehlen in de.json unter screenLoad: ${fehlend.join(", ")}`);
}

// ===== 7. A piece that hangs (4156) =========================================
// elternteil's iPhone asked for the chat in a network stall; the import stayed
// pending 857 s, after the network was back too. Driven: the real stallWatch
// with short times, a stubbed fetch for „the server answers" and the hold.
// Measured mutants (each red): the `stallReloadHeld()` wait dropped -> 7 (held);
// the `serverAnswers()` check dropped -> 7 (silent); brake gap 0 -> 7 (second);
// 4202: the retry after the load error dropped -> 7 (gap over).
{
  const { stallWatch, holdStallReload, isScreenLoadError } = await import("../src/app/screen-chunks.ts");
  const nie = new Promise(() => {});
  const ergebnis = (p, ms = 120) => Promise.race([p.then(() => "fertig", (e) => (isScreenLoadError(e) ? "ladefehler" : "anders")),
    new Promise((r) => setTimeout(() => r("haengt"), ms))]);
  let neuladungen = 0;
  let antwortet = true;
  Object.defineProperty(globalThis, "location", { value: { reload: () => { neuladungen++; }, href: "https://dev.example/#x" }, configurable: true });
  globalThis.fetch = async () => { if (!antwortet) throw new TypeError("network"); return { ok: true }; };
  setzeOnline(true);

  speicherSitzung.clear();
  ok(await ergebnis(stallWatch(nie, 10, 10)) === "haengt" && neuladungen === 1,
    `7 a hung piece reloads the page once the server answers (reloads ${neuladungen})`);
  ok(await ergebnis(stallWatch(nie, 10, 10)) === "ladefehler" && neuladungen === 1,
    "7 a second hang inside the brake gap gets the load error, no second reload");
  // 4202: that load error was final — lazy keeps it, the chat stood dead 2368 s.
  const imSpalt = stallWatch(nie, 10, 10, 10);
  ok(await ergebnis(imSpalt) === "ladefehler" && neuladungen === 1,
    "7 inside the brake gap: the load error first");
  speicherSitzung.clear(); // the gap is over
  await new Promise((r) => setTimeout(r, 120));
  ok(neuladungen === 2, `7 once the brake gap is over the dead piece reloads the page after all (reloads ${neuladungen})`);
  neuladungen = 1;

  speicherSitzung.clear();
  neuladungen = 0;
  let imAnruf = true;
  holdStallReload(() => imAnruf);
  const gehalten = stallWatch(nie, 10, 10);
  ok(await ergebnis(gehalten) === "haengt" && neuladungen === 0,
    "7 held (a call rings or runs): no reload and no load error while it lasts");
  // 4166: a load error here was final — lazy keeps it until the page starts fresh.
  imAnruf = false;
  ok(await ergebnis(gehalten) === "haengt" && neuladungen === 1,
    `7 after the call the held hang reloads the page (reloads ${neuladungen})`);
  holdStallReload(() => false);
  neuladungen = 0;

  speicherSitzung.clear();
  ok(await ergebnis(stallWatch(Promise.resolve("da"), 10, 10)) === "haengt" && neuladungen === 0,
    "7 a piece that came is never reloaded for");

  // Last: its watch keeps probing — the server stays silent to the end.
  antwortet = false;
  ok(await ergebnis(stallWatch(nie, 10, 10)) === "haengt" && neuladungen === 0,
    "7 while the server is silent the hung piece waits — a reload would bring nothing");
  const app = lies("src/app/App.tsx");
  ok(/holdStallReload\(\(\) => activeCallRoomsRef\.current\.size > 0 \|\| incomingCallRef\.current !== null/.test(app),
    "7 App holds the stall reload while a call rings or runs");
  ok(/Promise\.race\(\[loading, stallWatch<T>\(loading[,)]/.test(lies("src/app/screen-chunks.ts")),
    "7 every lazy screen piece runs under the stall watch");
}

console.log(`\nbundle-split: ${pass} gruen, ${fail} rot`);
process.exit(fail === 0 ? 0 : 1);
