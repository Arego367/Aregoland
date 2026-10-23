// Smoke-Test 3295 — „Diagnose mitsenden" im Support-Fenster (src/app/lib/support-diagnostics.ts,
// Karte 2.3.9). Was mitgeht, ist genau der Mitschnitt der Diagnose-Seite: nur Sonden mit
// Einträgen, Anruf zuerst; ohne Einträge geht nichts; über der Grenze fällt der älteste Teil
// weg, und die Grenze ist dieselbe wie beim Server.
//
// Läuft als:  npx tsx tests/support-diagnostics.smoke.mjs
import { readFileSync } from "node:fs";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
  clear: () => store.clear(),
};

const { setProbeEnabled, logDiag } = await import("../src/app/lib/diagnostics.ts");
const { SUPPORT_DIAG_MAX, buildSupportDiagnostics, supportDiagnosticsCount, REPORT_TITLE_DE } = await import("../src/app/lib/support-diagnostics.ts");

let failed = 0;
function check(name, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — ${detail}`}`);
}
const title = (id) => `Titel ${id}`;

check("ohne Mitschnitt: nichts zu senden", supportDiagnosticsCount() === 0 && buildSupportDiagnostics(title) === "");

setProbeEnabled("connection", true);
logDiag("connection", "ws open", "x");
logDiag("connection", "ws close");
setProbeEnabled("push", true);
logDiag("push", "token");
const text = buildSupportDiagnostics(title);
check("die Einträge aller Sonden zählen", supportDiagnosticsCount() === 3, String(supportDiagnosticsCount()));
check("jede Sonde mit Einträgen steht im Text", text.includes("Aregoland — Titel connection") && text.includes("Aregoland — Titel push"), text);
check("eine Sonde ohne Einträge nicht", !text.includes("Titel sync"), text);

// 3630k: without a title function the headings are the fixed German ones,
// word for word the German page titles — the same on every device language.
check("ohne Titel-Funktion deutsche Ueberschriften", buildSupportDiagnostics().includes("Aregoland — Verbindung\n") && buildSupportDiagnostics().includes("Aregoland — Push-Zustellung\n"));
const deTitles = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8")).settings.diagnostics;
check("die festen Ueberschriften sind die deutschen Seiten-Titel",
  Object.entries(REPORT_TITLE_DE).every(([id, t]) => deTitles[id]?.title === t),
  JSON.stringify(Object.entries(REPORT_TITLE_DE).filter(([id, t]) => deTitles[id]?.title !== t)));

// 3390d: a driven browser says so in the head (the CEO round marks it „Testlauf").
check("ein normaler Browser trägt keine Steuer-Zeile", !text.includes("Gesteuert:"), text);
Object.defineProperty(globalThis, "navigator", { value: { ...(globalThis.navigator ?? {}), webdriver: true }, configurable: true });
check("ein gesteuerter Browser sagt es im Kopf", buildSupportDiagnostics(title).includes("\nGesteuert: ja (automatisierter Browser)\n"));
Object.defineProperty(globalThis, "navigator", { value: { ...(globalThis.navigator ?? {}), webdriver: false }, configurable: true });

// 3630j: distinct lines — identical ones are counted on one entry.
for (let i = 0; i < 240; i++) logDiag("connection", `${i} ${"x".repeat(2500)}`);
for (let i = 0; i < 240; i++) logDiag("push", `${i} ${"y".repeat(2500)}`);
const lang = buildSupportDiagnostics(title);
check("über der Grenze gekürzt, mit Hinweis vorn", lang.length <= SUPPORT_DIAG_MAX && lang.startsWith("(gekürzt"), String(lang.length));

const server = readFileSync(new URL("../signaling-server/support-intake.js", import.meta.url), "utf8");
check("dieselbe Grenze wie beim Server", server.includes(`SUPPORT_DIAG_MAX = ${SUPPORT_DIAG_MAX.toLocaleString("en").replace(/,/g, "_")};`));

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot.`);
  process.exit(1);
}
console.log("\nalle Prüfungen grün.");
