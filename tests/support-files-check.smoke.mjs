// Smoke-Test 2941i — die Vorprüfung der Support-Anhänge (src/app/lib/support-message.ts,
// `checkSupportFiles`, Karte 2.3.9). Ein leerer Typ ist keine Absage: manche Auswahl-
// Dialoge reichen ein gültiges JPEG ohne Typ herein, und der Server prüft ohnehin die Bytes.
//
// Läuft als:  npx tsx tests/support-files-check.smoke.mjs
import { checkSupportFiles } from "../src/app/lib/support-message.ts";

let failed = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — erwartet ${expected}, bekommen ${actual}`}`);
}

check("JPEG mit Typ", checkSupportFiles([{ type: "image/jpeg", size: 1000 }]), null);
check("Datei ohne Typ geht an den Server", checkSupportFiles([{ type: "", size: 1000 }]), null);
check("fremder Typ bleibt abgewiesen", checkSupportFiles([{ type: "application/zip", size: 1000 }]), "file-type");
check("ohne Typ gilt die Größe weiter", checkSupportFiles([{ type: "", size: 11 * 1024 * 1024 }]), "file-too-large");

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot.`);
  process.exit(1);
}
console.log("\nalle Prüfungen grün.");
