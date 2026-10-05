// Smoke-Test 2941i: die Netz-Sonde der Diagnose (src/app/lib/diagnostics.ts)
// schreibt den Pfad nur noch als Gestalt in den teilbaren Mitschnitt — Kurzcodes,
// Einladungs-Codes, Aregoland-IDs und Kennungen werden zu „…".
//
// Läuft als:  npx tsx tests/diagnostics-path-mask.smoke.mjs
import { maskDiagPath } from "../src/app/lib/diagnostics.ts";
import { relayKind } from "../src/app/lib/guardian-bridge-diag.ts";

let failed = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — erwartet ${expected}, bekommen ${actual}`}`);
}

check("Kurzcode fällt heraus", maskDiagPath("/code/K7M2XQ"), "/code/…");
check("Einladungs-Code fällt heraus", maskDiagPath("/invite/QRABCDEFGH"), "/invite/…");
check("Aregoland-ID fällt heraus", maskDiagPath("/whoami/AC-1A2B-3C4D-5E6F-7A8B-9C0D-1E2F"), "/whoami/…");
check("Haus-Kennung mitten im Weg", maskDiagPath("/spaces/sp_9f8e7d6c/subscribe/0a1b2c"), "/spaces/…/subscribe/…");
check("reiner Wegname bleibt", maskDiagPath("/space-sync"), "/space-sync");
check("mehrteiliger Wegname bleibt", maskDiagPath("/join-requests/mine/AC-1234"), "/join-requests/mine/…");
check("Wurzel bleibt", maskDiagPath("/"), "/");
check("Datei der Anleitung fällt heraus", maskDiagPath("/bedienung/2%20Mein%20Konto.md"), "/bedienung/…");

// Die Verwalter-Sonde schreibt nur die Gestalt eines Sorten-Namens mit.
check("bekannte Sorte bleibt", relayKind({ t: "group_join_request" }), "group_join_request");
check("fehlende Sorte", relayKind({}), "?");
check("freier Text als Sorte fällt heraus", relayKind({ t: "Hallo Mama, ich bin bei Lea\nAdresse: …" }), "(ungültige Sorte)");
check("überlange Sorte fällt heraus", relayKind({ t: "a".repeat(80) }), "(ungültige Sorte)");

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot.`);
  process.exit(1);
}
console.log("\nalle Prüfungen grün.");
