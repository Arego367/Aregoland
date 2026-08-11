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
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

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
  ok(direkt.length === 0,
    `livekit-client wird statisch importiert (zieht ~0,49 MB ins Start-Buendel): ${direkt.join(", ")}`);

  const nutzer = quellDateien.filter((f) =>
    f !== path.join("src", "app", "lib", "livekit-manager.ts") &&
    statischeImporte(lies(f)).some((s) => s.endsWith("/livekit-manager")));
  ok(nutzer.length === 0,
    `livekit-manager wird statisch importiert — das zieht livekit-client mit: ${nutzer.join(", ")}`);

  const scm = lies("src/app/lib/space-call-manager.ts");
  ok(/await import\(['"][^'"]*livekit-manager['"]\)/.test(scm),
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
  ok(direkt.length === 0,
    `emoji-mart wird ausserhalb von EmojiPicker.tsx statisch importiert (~0,51 MB): ${direkt.join(", ")}`);

  const nutzer = quellDateien.filter((f) =>
    f !== erlaubt && statischeImporte(lies(f)).some((s) => s.endsWith("/EmojiPicker")));
  ok(nutzer.length === 0,
    `EmojiPicker wird statisch importiert — das zieht die Emoji-Datenbank mit: ${nutzer.join(", ")}`);

  ok(/lazy\(\s*\(\)\s*=>\s*import\(["'][^"']*EmojiPicker["']\)\s*\)/.test(lies("src/app/components/ChatScreen.tsx")),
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
  ok(eigenbau.length === 0,
    `App.tsx laedt an SCREEN_CHUNKS vorbei nach (kein Vorabholen moeglich): ${eigenbau.join(", ")}`);

  const benutzt = [...app.matchAll(/lazy\(SCREEN_CHUNKS\.([A-Za-z]+)\)/g)].map((m) => m[1]);
  const bekannt = new Set([...chunks.matchAll(/^\s{2}([A-Za-z]+):\s*\(\)\s*=>\s*import\(/gm)].map((m) => m[1]));
  ok(benutzt.length >= 15, `Es sind nur ${benutzt.length} Bildschirme nachladbar — waren einmal 17`);
  const unbekannt = benutzt.filter((k) => !bekannt.has(k));
  ok(unbekannt.length === 0, `App.tsx nutzt SCREEN_CHUNKS-Eintraege, die es nicht gibt: ${unbekannt.join(", ")}`);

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
  ]);
  const statischeScreens = statischeImporte(app)
    .map((s) => s.split("/").pop())
    .filter((n) => /Screen$/.test(n ?? "") && !bootKritisch.has(n));
  ok(statischeScreens.length === 0,
    `Diese Bildschirme haengen wieder statisch im Start-Buendel: ${statischeScreens.join(", ")}`);
}

// ===== 4. Der Bau-Waechter steht noch =======================================
// Er ist die eigentliche Schranke — er misst das FERTIGE Buendel und laesst den
// Bau rot laufen, wenn die Vorab-Ladung wieder waechst. Dieser Test hier kann das
// nicht: das Deploy-Gate laeuft VOR dem Bauen, `dist/` gibt es noch nicht.
{
  const cfg = lies("vite.config.ts");
  ok(/START_BUDGET_BYTES/.test(cfg) && /startPayloadGuardPlugin/.test(cfg),
    "Der Waechter ueber die Vorab-Ladung fehlt in vite.config.ts (startPayloadGuardPlugin)");
  ok(/startPayloadGuardPlugin\(\)/.test(cfg.split("plugins:")[1] ?? ""),
    "startPayloadGuardPlugin ist definiert, aber nicht in `plugins` eingehaengt — er laeuft dann nie");
  ok(/return 'unterbau'/.test(cfg),
    "Die Trennung des Unterbaus fehlt — ohne sie holt ein Geraet nach jeder Aenderung alles neu");
  // Wer die Nachlade-Aufrufe traegt, muss im kleinen Start-Stueck bleiben.
  ok(/screen-chunks/.test(cfg.match(/const BOOT_MODULES = [^;]+;/)?.[0] ?? ""),
    "screen-chunks.ts fehlt in BOOT_MODULES — sonst landet die Stueck-Liste im Unterbau und der wird bei jeder Aenderung neu geladen");
}

// ===== 5. Der Lande-Bildschirm wird richtig bestimmt ========================
// Reihenfolge wie in App.tsx: angetippte Meldung > gemerkter Ort > Einstellung.
// Stimmt sie nicht, holt die App das falsche Stueck vorab — einmal umsonst
// geladen UND trotzdem ein Ladezustand beim Start.
{
  const speicher = new Map();
  globalThis.localStorage = {
    getItem: (k) => speicher.get(k) ?? null,
    setItem: (k, v) => speicher.set(k, String(v)),
    removeItem: (k) => speicher.delete(k),
  };
  const { landingScreen, SCREEN_CHUNKS } = await import("../src/app/screen-chunks.ts");

  const frischerOrt = (screen) => JSON.stringify({ screen, at: Date.now() });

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
  speicher.set("aregoland_last_spot", JSON.stringify({ screen: "calendar", at: Date.now() - 13 * 60 * 60 * 1000 }));
  ok(landingScreen() === null, "Ein abgelaufener Ort (aelter als 12 h) darf nicht mehr vorab geholt werden");

  // Jeder Wert, den `landingScreen` liefern kann, muss auch ladbar sein — sonst
  // ist das Vorabholen fuer diesen Weg stumm wirkungslos.
  speicher.clear();
  speicher.set("aregoland_last_spot", frischerOrt("kreis"));
  ok(Object.hasOwn(SCREEN_CHUNKS, landingScreen()), "Der gemerkte Ort „kreis\" hat keinen Eintrag in SCREEN_CHUNKS");

  // Der dritte Weg — die angetippte Meldung — laesst sich hier nicht stellen:
  // das Ziel liegt in einer Modul-Variablen, die nur die native Huelle fuellt
  // (notification-target.ts, `pendingTarget`). Gesichert wird darum, dass er in
  // der Quelle VOR den anderen beiden steht; App.tsx richtet sich genauso.
  // Und dass die App-Sperre ihn aussticht: bei gesperrter App kommt zuerst der
  // Sperrbildschirm, ein vorab geholter Bildschirm waere dann verschwendet.
  const quelle = lies("src/app/screen-chunks.ts");
  const posMeldung = quelle.indexOf("notificationStartState()");
  const posOrt = quelle.indexOf("readSpot()");
  const posEinstellung = quelle.indexOf("aregoland_start_screen");
  ok(posMeldung > 0 && posMeldung < posOrt && posOrt < posEinstellung,
    "Reihenfolge in landingScreen() stimmt nicht mehr: angetippte Meldung > gemerkter Ort > Einstellung");
  ok(/isAppLockActive\(\)\s*\?\s*null\s*:\s*notificationStartState\(\)/.test(quelle),
    "Bei aktiver App-Sperre darf das Ziel der Meldung nicht vorab geholt werden (wie in App.tsx)");
}

console.log(`\nbundle-split: ${pass} gruen, ${fail} rot`);
process.exit(fail === 0 ? 0 : 1);
