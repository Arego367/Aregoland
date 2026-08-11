// Smoke-Test Deckblatt 1003 — welches System steht neben der Fassungs-Zahl?
//
// WORUM ES GEHT. Im Über-Bildschirm stehen zwei Zahlen: der Stand der App
// (überall gleich) und die Fassung (pro System gezählt). Neben der Fassung
// steht das System — „Windows v0.0.48". Diese Zuordnung kommt aus der
// Kennung des Webviews, und genau dort liegt eine Falle:
//
//   **Android meldet in seiner Kennung ebenfalls „Linux".** Android IST Linux.
//   Wer nur auf „Linux" prüft, beschriftet jedes Handy als Linux-Fassung — und
//   zwar still, ohne dass irgendwo etwas rot wird. In der Fehlersuche wäre das
//   schlimmer als gar keine Angabe: eine falsche Auskunft, der man glaubt.
//
// Der Ablauf fängt Android vorher ab (die Hülle meldet sich selbst), aber die
// Zuordnung fängt es zusätzlich selbst ab — damit sie auch dann richtig
// bleibt, wenn jemand sie später an anderer Stelle benutzt. Dieser Test nagelt
// beides fest.
//
// Lauf: npx tsx tests/edition-version.smoke.mjs

import { systemNameFromUserAgent, formatEdition } from "../src/app/lib/edition-version.ts";

let bestanden = 0;
const gefallen = [];
function ok(bedingung, was) {
  if (bedingung) { bestanden++; console.log("  ok: " + was); }
  else { gefallen.push(was); console.error("  FAIL: " + was); }
}

// Echte Kennungen, wie sie die jeweilige Hülle schickt.
const UA_ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const UA_WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const UA_LINUX =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const UA_LINUX_WEBKIT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const UA_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

console.log("Die Falle: Android meldet „Linux“");
ok(systemNameFromUserAgent(UA_ANDROID) === null,
  `Android wird NICHT als Linux beschriftet (${systemNameFromUserAgent(UA_ANDROID)})`);

console.log("Die PC-Systeme");
ok(systemNameFromUserAgent(UA_WINDOWS) === "Windows", "Windows erkannt");
ok(systemNameFromUserAgent(UA_LINUX) === "Linux", "Linux erkannt");
ok(systemNameFromUserAgent(UA_LINUX_WEBKIT) === "Linux", "Linux auch im WebKit-Webview erkannt (die PC-Hülle nutzt WebKitGTK)");
ok(systemNameFromUserAgent(UA_MAC) === "macOS", "macOS erkannt");

console.log("Unbekanntes lieber weglassen als raten");
ok(systemNameFromUserAgent("") === null, "leere Kennung → kein System");
ok(systemNameFromUserAgent("irgendein Bastel-Webview") === null, "unbekannte Kennung → kein System");

console.log("Anzeige-Text");
ok(formatEdition({ system: "Windows", version: "0.0.48" }) === "Windows v0.0.48",
  "mit System: „Windows v0.0.48“");
ok(formatEdition({ system: null, version: "0.0.48" }) === "v0.0.48",
  "ohne System: nur die Zahl, kein leerer Platzhalter");

console.log();
if (gefallen.length) {
  console.error(`ROT: ${bestanden} bestanden, ${gefallen.length} gefallen`);
  process.exit(1);
}
console.log(`OK: ${bestanden} bestanden, 0 gefallen`);
