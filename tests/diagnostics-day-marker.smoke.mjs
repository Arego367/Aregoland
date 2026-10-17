// Smoke-Test 3360b: Zeit im teilbaren Mitschnitt.
//  1) Native Push-Zeilen behalten die Zeit, zu der die Hülle den Push bekam, und
//     stehen an ihrer Stelle — nicht alle in der Millisekunde der Übernahme.
//  2) Bei ausgeschalteter Push-Sonde rückt der Wasserstand trotzdem vor:
//     Einschalten lädt nicht den ganzen nativen Ring nach.
//  3) Vor der ersten Zeile und bei jedem Datumswechsel steht eine Tages-Marke —
//     in den Sonden und in der Anruf-Diagnose.
//
// Läuft als:  npx tsx tests/diagnostics-day-marker.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
  clear: () => store.clear(),
};
const listeners = {};
globalThis.window = globalThis;
globalThis.location = { href: "http://localhost/", origin: "http://localhost", hostname: "localhost" };
globalThis.addEventListener = (n, f) => ((listeners[n] ??= []).push(f));
globalThis.fetch = async () => ({ status: 200 });
const fire = (n, detail) => (listeners[n] ?? []).forEach((f) => f({ detail }));

// Mittags gerechnet, damit kein Zeitzonen-Versatz einen Tag verschiebt.
const DAY = 24 * 3600 * 1000;
const d1 = Date.UTC(2026, 9, 16, 12, 0, 0);
const d2 = d1 + DAY;
let now = d2 + 3600 * 1000;
Date.now = () => now;

const diag = await import("../src/app/lib/diagnostics.ts");
const call = await import("../src/app/lib/call-diagnostics.ts");
const { dayMarker } = await import("../src/app/lib/diag-time.ts");

let failed = 0;
function check(name, ok, info = "") {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — ${info}`}`);
}
const rows = (text) => text.split("\n").filter((l) => /^\d\d:\d\d:\d\d\.\d{3} /.test(l) || l.startsWith("── "));

diag.initDiagnosticsProbes();

// ── 2) Sonde aus: nichts übernommen, Wasserstand rückt trotzdem vor ─────────
diag.setProbeEnabled("push", false);
fire("aregolandnative:call-native-diag", {
  entries: [
    { t: d1 - 5000, ev: "fcm:push", d: "type=wakeup" },
    { t: d1 - 4000, ev: "fcm:push", d: "type=wakeup" },
  ],
});
diag.setProbeEnabled("push", true);
diag.clearProbe("push");
fire("aregolandnative:call-native-diag", {
  entries: [
    { t: d1 - 5000, ev: "fcm:push", d: "type=wakeup" },
    { t: d1 - 4000, ev: "fcm:push", d: "type=wakeup" },
  ],
});
check("Einschalten lädt den alten nativen Ring nicht nach", diag.probeCount("push") === 0, String(diag.probeCount("push")));

// ── 1) Native Zeilen behalten ihre Zeit und stehen an ihrer Stelle ───────────
now = d2;
diag.logDiag("push", "web vorher");
now = d2 + 2000;
diag.logDiag("push", "web nachher");
now = d2 + 60_000;
fire("aregolandnative:call-native-diag", {
  entries: [
    { t: d1 - 4000, ev: "fcm:push", d: "type=wakeup" }, // schon gesehen
    { t: d2 + 1000, ev: "fcm:push", d: "type=a" },
    { t: d2 + 1500, ev: "fcm:push", d: "type=b" },
    { t: d2 + 1700, ev: "call:ring" }, // kein Push
  ],
});
check("nur neue Push-Zeilen übernommen", diag.probeCount("push") === 4, String(diag.probeCount("push")));
const pushRows = rows(diag.getProbeText("push", "Push"));
const evs = pushRows.filter((l) => !l.startsWith("── ")).map((l) => l.replace(/^\S+\s+\S+\s+/, ""));
check(
  "native Zeilen zwischen den Web-Zeilen einsortiert",
  JSON.stringify(evs) === JSON.stringify(["web vorher", "［nativ］ Push angekommen  type=a", "［nativ］ Push angekommen  type=b", "web nachher"]),
  JSON.stringify(evs),
);
check("native Zeile trägt ihren eigenen Abstand", pushRows.some((l) => /\+1000ms\s+［nativ］ Push angekommen  type=a/.test(l)), pushRows.join(" | "));

// ── 3) Tages-Marke vor der ersten Zeile und beim Datumswechsel ───────────────
diag.clearProbe("connection");
diag.setProbeEnabled("connection", true);
now = d1; diag.logDiag("connection", "eins");
now = d1 + 1000; diag.logDiag("connection", "zwei");
now = d2; diag.logDiag("connection", "drei");
const conn = rows(diag.getProbeText("connection", "Verbindung"));
check("Sonde: Marke zuerst", conn[0] === dayMarker(d1), conn.join(" | "));
check("Sonde: eine Marke je Tag", conn.filter((l) => l.startsWith("── ")).length === 2, conn.join(" | "));
check("Sonde: Marke beim Wechsel", conn[3] === dayMarker(d2) && conn[4].includes("drei"), conn.join(" | "));
check("Marke trägt das Datum", /^── \d\d\.\d\d\.2026 ──$/.test(dayMarker(d1)), dayMarker(d1));

call.setCallDiagnosticsEnabled(true);
call.clearCallDiagnostics();
now = d1 + 5000; call.logCallDiag("anruf eins");
now = d2 + 5000; call.logCallDiag("anruf zwei");
const callRows = rows(call.getCallDiagnosticsText());
check(
  "Anruf-Diagnose: Marke zuerst und beim Wechsel",
  callRows.length === 4 && callRows[0] === dayMarker(d1) && callRows[2] === dayMarker(d2),
  callRows.join(" | "),
);

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot.`);
  process.exit(1);
}
console.log("\nalle Prüfungen grün.");
process.exit(0);
