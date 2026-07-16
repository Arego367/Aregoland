// Smoke-Test für die OTA-Swap-Entscheidung der eingebetteten Hülle
// (src/app/lib/ota-swap.ts, Karte 2.9.5).
//
// Abgesichert:
//   • Der Kern-Fall des Frieren-Fixes: Drift OHNE gestagtes anderes Bundle darf
//     NIE "reload" ergeben — ein Reload servierte denselben Stand und
//     verbrennte nur das stille Reload-Budget (Schleifen-Reload hinterm Splash).
//   • Erst ein wirklich ANDERES gestagtes Bundle löst den Swap-Neustart aus.
//   • Das Budget-Rechnen (max. Versuche je Commit-Paar, Zeitfenster-Reset) —
//     dieselbe Rechnung, die version-sync.ts über localStorage anbindet.
//
// Läuft als:  npx tsx tests/ota-swap-decision.smoke.mjs

import {
  decideOtaSwap,
  nextReloadBudget,
  RELOAD_ATTEMPT_MAX,
  RELOAD_ATTEMPT_WINDOW_MS,
} from "../src/app/lib/ota-swap.ts";

let pass = 0;
let fail = 0;
const ok = (cond, name) => {
  if (cond) {
    pass++;
  } else {
    fail++;
    console.error(`  FAIL: ${name}`);
  }
};

// ── decideOtaSwap ─────────────────────────────────────────────────────────────

ok(
  decideOtaSwap({ driftState: "ok", serverCommit: "s1", localCommit: "l1", stagedVersion: "x1" }) === "none",
  "kein Drift → none (auch wenn ein Bundle gestaged ist)",
);
ok(
  decideOtaSwap({ driftState: "soft", serverCommit: null, localCommit: "l1", stagedVersion: "x1" }) === "none",
  "Server nicht erreichbar (serverCommit null) → none",
);
ok(
  decideOtaSwap({ driftState: "soft", serverCommit: "s1", localCommit: "l1", stagedVersion: null }) === "check",
  "Drift, nichts gestaged → check — NIE reload (Budget-Schutz)",
);
ok(
  decideOtaSwap({ driftState: "soft", serverCommit: "s1", localCommit: "l1", stagedVersion: "l1" }) === "check",
  "Drift, gestaged == laufend → check (Reload wäre wirkungslos)",
);
ok(
  decideOtaSwap({ driftState: "soft", serverCommit: "s1", localCommit: "l1", stagedVersion: "s1" }) === "reload",
  "Drift, neues Bundle gestaged → reload",
);
ok(
  decideOtaSwap({ driftState: "hard", serverCommit: "s1", localCommit: "l1", stagedVersion: "v2" }) === "reload",
  "auch hard-Drift: anderes gestagtes Bundle → reload",
);
ok(
  decideOtaSwap({ driftState: "hard", serverCommit: "s1", localCommit: "l1", stagedVersion: null }) === "check",
  "hard-Drift ohne Stage bleibt check (der manuelle Weg lädt selbst nach)",
);

// ── nextReloadBudget (Frieren-Fix 2 Versuche / 6 h) ──────────────────────────

const t0 = 1_000_000_000;
let r = nextReloadBudget(null, t0);
ok(r.allowed === true && r.next.count === 1 && r.next.last === t0, "frisches Paar → 1. Versuch erlaubt");

r = nextReloadBudget(r.next, t0 + 1_000);
ok(r.allowed === true && r.next.count === 2, "2. Versuch im Fenster erlaubt");

const r3 = nextReloadBudget(r.next, t0 + 2_000);
ok(r3.allowed === false, "3. Versuch im Fenster → Budget aufgebraucht");
ok(r3.next.count === r.next.count && r3.next.last === r.next.last, "aufgebraucht → Zählerstand unverändert (nichts zu speichern)");

const r4 = nextReloadBudget(r.next, r.next.last + RELOAD_ATTEMPT_WINDOW_MS + 1);
ok(r4.allowed === true && r4.next.count === 1, "Fenster abgelaufen → Budget beginnt frisch");

ok(RELOAD_ATTEMPT_MAX === 2, "Budget-Höchstzahl bleibt 2 (Frieren-Fix-Verhalten)");

const kaputt = nextReloadBudget({ count: 99, last: t0 }, t0 + 1);
ok(kaputt.allowed === false, "überhöhter Zähler (kaputter Eintrag) → nicht laden");

// ── Ergebnis ──────────────────────────────────────────────────────────────────

console.log(`ota-swap: ${pass} bestanden, ${fail} fehlgeschlagen`);
if (fail > 0) process.exit(1);
