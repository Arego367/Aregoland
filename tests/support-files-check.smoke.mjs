// Smoke-Test 2941i — die Vorprüfung der Support-Anhänge (src/app/lib/support-message.ts,
// `checkSupportFiles`, Karte 2.3.9). Ein leerer Typ ist keine Absage: manche Auswahl-
// Dialoge reichen ein gültiges JPEG ohne Typ herein, und der Server prüft ohnehin die Bytes.
//
// Läuft als:  npx tsx tests/support-files-check.smoke.mjs
import { checkSupportFiles, supportDoneResult } from "../src/app/lib/support-message.ts";

// 3642bz: card 0's reports live in the core's cards module (card 0.134.5),
// which the app loads after the first paint; here it is waited for once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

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
// 3384i: closing a request — only a gone issue counts as closed among the 404s.
check("Schließen: 200 ist zu", JSON.stringify(supportDoneResult(200, undefined)), JSON.stringify({ ok: true }));
check("Schließen: Issue weg ist zu", JSON.stringify(supportDoneResult(404, "issue_gone")), JSON.stringify({ ok: true }));
check("Schließen: falsches Issue bleibt offen", JSON.stringify(supportDoneResult(404, "ticket_unknown")), JSON.stringify({ ok: false, reason: "unavailable" }));

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot.`);
  process.exit(1);
}
console.log("\nalle Prüfungen grün.");
