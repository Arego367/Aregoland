// Aufgaben-Priorität + „mit Prio"-Steigerung (Aufgabe 803).
//
// Sichert die Lazy-Berechnung `effectiveTaskPriority` (tasks.ts) ab:
//
//   • fehlendes Feld → neutraler Default 5; clamp auf 1–10
//   • ohne „mit Prio"/Recurrence/dueDate → Basis unverändert
//   • verpasstes Vorkommen zählt erst, wenn der NÄCHSTE Termin erreicht ist
//   • +1 je verpasstem Vorkommen, Deckel 10
//   • Erledigung setzt die Steigerung zurück (zählt nur nach letzter Erledigung)
//   • Multi-Tap-Zähler 0 gilt als nicht erledigt
//
// Läuft als:  npx tsx tests/task-priority.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}

const { effectiveTaskPriority } = await import("../src/app/lib/tasks.ts");
const { clampTaskPriority, TASK_PRIORITY_DEFAULT } = await import("../src/app/types.ts");
// Card 5 (recurrence, series, day spans) runs in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// Feste Serie: alle 2 Wochen ab 1.7. → Termine 01.07. / 15.07. / 29.07.
const BIWEEKLY = "FREQ=WEEKLY;INTERVAL=2";
const base = {
  id: "T1",
  title: "Rasen mähen",
  status: "open",
  createdAt: "2026-06-01T00:00:00.000Z",
  dueDate: "2026-07-01",
  recurrence: BIWEEKLY,
  priorityEscalation: true,
};

// ── clamp / Default ──
ok(clampTaskPriority(undefined) === TASK_PRIORITY_DEFAULT, "fehlendes Feld → Default 5");
ok(clampTaskPriority(15) === 10 && clampTaskPriority(0) === 1, "clamp auf 1–10");
ok(clampTaskPriority(Number.NaN) === TASK_PRIORITY_DEFAULT, "kaputter Wert → Default 5");

// ── ohne Schalter / ohne Serie steigt nichts ──
ok(
  effectiveTaskPriority({ ...base, priorityEscalation: undefined }, "2026-07-29") === TASK_PRIORITY_DEFAULT,
  "ohne „mit Prio“ bleibt die Basis — auch bei verpassten Terminen",
);
ok(
  effectiveTaskPriority({ ...base, recurrence: undefined, priority: 4 }, "2026-07-29") === 4,
  "ohne Wiederholung steigt nichts (Dachboden darf liegen bleiben)",
);
ok(
  effectiveTaskPriority({ ...base, dueDate: undefined, priority: 4 }, "2026-07-29") === 4,
  "ohne Fälligkeitsdatum steigt nichts",
);

// ── Steigerung erst beim ERREICHEN des nächsten Termins ──
ok(
  effectiveTaskPriority({ ...base, priority: 5 }, "2026-07-14") === 5,
  "1. Termin fällig, 2. noch nicht erreicht → noch Basis",
);
ok(
  effectiveTaskPriority({ ...base, priority: 5 }, "2026-07-15") === 6,
  "2. Termin erreicht, 1. Vorkommen unerledigt → +1",
);
ok(
  effectiveTaskPriority({ ...base, priority: 5 }, "2026-07-29") === 7,
  "3. Termin erreicht, zwei Vorkommen unerledigt → +2",
);

// ── Tägliche Serie: mehrere verpasste am Stück ──
ok(
  effectiveTaskPriority(
    { ...base, dueDate: "2026-07-10", recurrence: "FREQ=DAILY;INTERVAL=1", priority: 3 },
    "2026-07-13",
  ) === 6,
  "tägliche Serie: 3 verpasste Vorkommen → +3",
);

// ── Erledigung setzt zurück ──
ok(
  effectiveTaskPriority(
    { ...base, priority: 5, completedDates: { "2026-07-01": 1 } },
    "2026-07-29",
  ) === 6,
  "1. Vorkommen erledigt, 2. verpasst → nur +1",
);
ok(
  effectiveTaskPriority(
    { ...base, priority: 5, completedDates: { "2026-07-15": 2 } },
    "2026-07-29",
  ) === 5,
  "letzte Erledigung deckt frühere Verpasste ab → zurück auf Basis",
);
ok(
  effectiveTaskPriority(
    { ...base, priority: 5, completedDates: { "2026-07-01": 0 } },
    "2026-07-15",
  ) === 6,
  "Multi-Tap-Zähler 0 gilt als nicht erledigt",
);

// ── Deckel bei 10 ──
ok(
  effectiveTaskPriority(
    { ...base, dueDate: "2026-07-01", recurrence: "FREQ=DAILY;INTERVAL=1", priority: 8 },
    "2026-07-20",
  ) === 10,
  "Deckel: 8 + 19 verpasste bleibt 10",
);
ok(
  effectiveTaskPriority({ ...base, priority: 10 }, "2026-07-29") === 10,
  "Basis 10 bleibt 10",
);

if (failed > 0) {
  console.error(`\n${failed} Prüfung(en) fehlgeschlagen`);
  process.exit(1);
}
console.log("\nAlle Prüfungen bestanden");
