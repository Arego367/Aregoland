// Smoke-Test für das gemerkte Hilfe-Unterziel (src/app/lib/help-target.ts, 2941i).
// Notfall-Tab (Krisen-Suche, Karte 2.3.5) und Support-Fenster (Toast, 2.3.9)
// warten als gemerktes Ziel, bis die nachgeladene Hilfe-Seite steht — vorher ein
// fester 100-ms-Takt, der eine langsam ladende Seite verfehlte.
//
// Läuft als:  npx tsx tests/help-subpage.smoke.mjs
import { readFileSync } from "node:fs";
import { requestHelpSubpage, peekHelpSubpage, takeHelpSubpage } from "../src/app/lib/help-target.ts";

let failed = 0;
function check(name, ok) {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}`);
}

check("ohne Anforderung kein Ziel", peekHelpSubpage() === null);
requestHelpSubpage("emergency");
check("Lesen verbraucht nicht (doppelter Aufbau)", peekHelpSubpage() === "emergency" && peekHelpSubpage() === "emergency");
check("Abräumen liefert das Ziel", takeHelpSubpage() === "emergency");
check("danach ist es weg", peekHelpSubpage() === null);
requestHelpSubpage("emergency");
requestHelpSubpage("support");
check("das letzte Ziel gilt", takeHelpSubpage() === "support");

// Der Sprung hängt nicht mehr an einer Wartezeit.
const app = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
const block = app.slice(app.indexOf('"aregoland-open-emergency-help", open') - 900, app.indexOf("window.addEventListener(OPEN_SUPPORT_EVENT, openSupport)"));
check("App merkt das Notfall-Ziel", block.includes('requestHelpSubpage("emergency")'));
check("App merkt das Support-Ziel", block.includes('requestHelpSubpage("support")'));
check("kein setTimeout im Sprung", !block.includes("setTimeout"));
const help = readFileSync(new URL("../src/app/components/HelpScreen.tsx", import.meta.url), "utf8");
check("HelpScreen liest das Ziel beim Aufbau", help.includes("peekHelpSubpage()"));

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot.`);
  process.exit(1);
}
console.log("\nalle Prüfungen grün.");
