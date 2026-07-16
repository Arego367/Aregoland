// Aufgabe als Ablage-Ort (805) — mehrere Blocker + Termin-Quellen:
//
//   • Bestand-Migration: `dependsOn` als Einzelobjekt wird beim Laden zur Liste
//   • `taskDependencies` normalisiert defensiv (Objekt / Array / fehlend)
//   • UND-Logik: ALLE Blocker müssen erfüllt sein, erst dann sichtbar
//   • Termin-Blocker: vorbei = erfüllt (gestern ja, morgen nein, heute nach
//     Endzeit); Ganztags-Termine erst am Folgetag; Serien über `sourceEventDate`
//   • Gelöschte Quellen (Task wie Termin) blockieren großzügig NICHT
//   • `getTaskBecameVisibleDate`: der SPÄTESTE Blocker bestimmt das Datum
//   • `markTaskDone` stempelt `lastResolvedAt` auf ALLE Einträge
//
// Läuft als:  npx tsx tests/task-blockers.smoke.mjs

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

const {
  loadTasks,
  taskDependencies,
  isTaskVisible,
  getTaskBecameVisibleDate,
  markTaskDone,
  TASKS_KEY,
} = await import("../src/app/lib/tasks.ts");
const { CALENDAR_EVENTS_KEY } = await import("../src/app/lib/calendar-events-store.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── Feste Welt ───────────────────────────────────────────────────────────────
// LOKALE Datums-Konvention (wie DayView/day-widget sie an isTaskVisible geben) —
// UTC-Slices würden in West-/Ost-Zeitzonen vom „echten Heute"-Guard der
// Termin-Endzeit-Prüfung abweichen und die Tests dort flaky machen.

const localIso = (d) => {
  const m = d.getMonth() + 1;
  const day = d.getDate();
  return `${d.getFullYear()}-${m < 10 ? "0" : ""}${m}-${day < 10 ? "0" : ""}${day}`;
};
const isoDay = (offsetDays) => localIso(new Date(Date.now() + offsetDays * 86_400_000));
const TODAY = localIso(new Date());
const YESTERDAY = isoDay(-1);
const TOMORROW = isoDay(1);

const baseTask = (id, extra = {}) => ({
  id,
  title: id,
  status: "open",
  createdAt: "2026-07-01T08:00:00.000Z",
  ...extra,
});

const setTasks = (tasks) => localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
const setEvents = (events) => localStorage.setItem(CALENDAR_EVENTS_KEY, JSON.stringify(events));

// ── 1. Bestand-Migration + Normalisierung ────────────────────────────────────

setTasks([
  baseTask("dep-legacy", { dependsOn: { sourceTaskId: "quelle", threshold: 2 } }),
  baseTask("quelle"),
]);
{
  const all = loadTasks();
  const legacy = all.find((t) => t.id === "dep-legacy");
  ok(Array.isArray(legacy.dependsOn), "loadTasks migriert Einzelobjekt-dependsOn zur Liste");
  ok(legacy.dependsOn.length === 1 && legacy.dependsOn[0].threshold === 2, "Migration erhält die Schwellen-Felder");
  ok(taskDependencies({ id: "x", dependsOn: { sourceTaskId: "y" } }).length === 1, "taskDependencies normalisiert rohe Einzelobjekte (P2P-Replikat)");
  ok(taskDependencies({ id: "x" }).length === 0, "taskDependencies liefert [] ohne dependsOn");
}

// ── 2. UND-Logik über mehrere Task-Blocker ───────────────────────────────────

setEvents([]);
setTasks([
  baseTask("reparatur", {
    dependsOn: [
      { sourceTaskId: "hammer", threshold: 1 },
      { sourceTaskId: "frage-nachbar", threshold: 1 },
    ],
  }),
  baseTask("hammer", { listId: "einkauf" }),
  baseTask("frage-nachbar"),
]);
{
  let all = loadTasks();
  const rep = () => all.find((t) => t.id === "reparatur");
  ok(!isTaskVisible(rep(), all, TODAY), "zwei offene Blocker: Aufgabe unsichtbar");
  markTaskDone("hammer");
  all = loadTasks();
  ok(!isTaskVisible(rep(), all, TODAY), "nur EIN Blocker erledigt: bleibt unsichtbar (UND)");
  markTaskDone("frage-nachbar");
  all = loadTasks();
  ok(isTaskVisible(rep(), all, TODAY), "beide Blocker erledigt: sichtbar");
}

// ── 3. Termin-Blocker ────────────────────────────────────────────────────────

const evBase = (id, extra = {}) => ({
  id,
  title: id,
  date: TODAY,
  startTime: "09:00",
  duration: "1h",
  reminder: "none",
  color: "blue",
  ...extra,
});

setEvents([
  evBase("ev-gestern", { date: YESTERDAY }),
  evBase("ev-morgen", { date: TOMORROW }),
  evBase("ev-heute-zukunft", { startTime: "23:59", duration: "custom", customDurationMinutes: 120 }),
  evBase("ev-allday-heute", { duration: "allday" }),
  evBase("ev-allday-gestern", { date: YESTERDAY, duration: "allday" }),
  evBase("ev-serie", { date: "2026-01-05", rrule: "FREQ=WEEKLY;INTERVAL=1" }),
]);
const evDep = (id, eventId, extra = {}) =>
  baseTask(id, { dependsOn: [{ sourceEventId: eventId, ...extra }] });
setTasks([
  evDep("nach-gestern", "ev-gestern"),
  evDep("nach-morgen", "ev-morgen"),
  evDep("nach-heute-zukunft", "ev-heute-zukunft"),
  evDep("nach-allday-heute", "ev-allday-heute"),
  evDep("nach-allday-gestern", "ev-allday-gestern"),
  evDep("nach-geloescht", "ev-existiert-nicht"),
  evDep("nach-serie-gestern", "ev-serie", { sourceEventDate: YESTERDAY }),
  evDep("nach-serie-morgen", "ev-serie", { sourceEventDate: TOMORROW }),
]);
{
  const all = loadTasks();
  const vis = (id) => isTaskVisible(all.find((t) => t.id === id), all, TODAY);
  ok(vis("nach-gestern"), "Termin gestern vorbei: sichtbar");
  ok(!vis("nach-morgen"), "Termin morgen: unsichtbar");
  ok(!vis("nach-heute-zukunft"), "Termin heute mit Endzeit in der Zukunft: unsichtbar");
  ok(!vis("nach-allday-heute"), "Ganztags-Termin heute: erst am Folgetag vorbei");
  ok(vis("nach-allday-gestern"), "Ganztags-Termin gestern: sichtbar");
  ok(vis("nach-geloescht"), "gelöschter Termin blockiert großzügig nicht");
  ok(vis("nach-serie-gestern"), "Serien-Vorkommen (sourceEventDate) gestern: sichtbar");
  ok(!vis("nach-serie-morgen"), "Serien-Vorkommen (sourceEventDate) morgen: unsichtbar");
  // Am echten Heute mit vergangener Endzeit — nur prüfbar, wenn genug Tag vergangen ist.
  const now = new Date();
  if (now.getHours() > 0 || now.getMinutes() >= 20) {
    setEvents([evBase("ev-heute-vorbei", { startTime: "00:00", duration: "15min" })]);
    setTasks([evDep("nach-heute-vorbei", "ev-heute-vorbei")]);
    const all2 = loadTasks();
    ok(
      isTaskVisible(all2.find((t) => t.id === "nach-heute-vorbei"), all2, TODAY),
      "Termin heute mit vergangener Endzeit: sichtbar",
    );
  } else {
    console.log("· (übersprungen: Endzeit-heute-Fall kurz nach Mitternacht nicht deterministisch)");
  }
}

// ── 4. Gemischte Blocker + Sichtbar-ab-Datum ─────────────────────────────────

setEvents([evBase("ev-beratung", { date: TOMORROW })]);
setTasks([
  baseTask("projekt", {
    dependsOn: [
      { sourceTaskId: "material", threshold: 1 },
      { sourceEventId: "ev-beratung" },
    ],
  }),
  baseTask("material", { status: "done", completedAt: `${YESTERDAY}T10:00:00.000Z` }),
]);
{
  const all = loadTasks();
  const projekt = all.find((t) => t.id === "projekt");
  ok(!isTaskVisible(projekt, all, TODAY), "gemischt: Task erledigt, Termin steht aus → unsichtbar");
  ok(
    getTaskBecameVisibleDate(projekt, all) === TOMORROW,
    "Sichtbar-ab-Datum = spätester Blocker (der Termin morgen)",
  );
  ok(isTaskVisible(projekt, all, isoDay(2)), "übermorgen (Termin vorbei): sichtbar");
}

// ── 5. markTaskDone stempelt lastResolvedAt auf ALLE Einträge ────────────────

setEvents([evBase("ev-x", { date: YESTERDAY })]);
setTasks([
  baseTask("multi", {
    dependsOn: [
      { sourceTaskId: "q1", threshold: 1 },
      { sourceEventId: "ev-x" },
    ],
  }),
  baseTask("q1", { status: "done", completedAt: `${YESTERDAY}T10:00:00.000Z` }),
]);
{
  markTaskDone("multi");
  const all = loadTasks();
  const multi = all.find((t) => t.id === "multi");
  ok(multi.status === "done", "Aufgabe mit Blockern lässt sich normal erledigen");
  const deps = taskDependencies(multi);
  ok(
    deps.length === 2 && deps.every((d) => !!d.lastResolvedAt),
    "Erledigung stempelt lastResolvedAt auf alle Blocker-Einträge",
  );
  // Nach dem Stempel zählt die alte Quell-Erledigung nicht mehr → wieder blockiert.
  const reopened = { ...multi, status: "open" };
  ok(
    !isTaskVisible(reopened, [reopened, all.find((t) => t.id === "q1")], TODAY, [
      { id: "ev-x", title: "ev-x", date: YESTERDAY, startTime: "09:00", duration: "1h", reminder: "none", color: "blue" },
    ]),
    "nach Resolve zählt die alte Task-Erledigung nicht mehr (Zählung zurückgesetzt)",
  );
}

// ── 6. Alt-Client-Korruption ({0:…, 1:…, lastResolvedAt}) wird zurückgewonnen ─
// Ein ALTES Gerät (Einzel-Trigger-Code) stempelt ein Array-dependsOn per
// Objekt-Spread kaputt und LWW trägt die Form zurück — der Normalisierer
// gewinnt die Liste zurück statt die Blocker still zu verlieren.

setTasks([
  baseTask("korrupt", {
    dependsOn: {
      0: { sourceTaskId: "q-a", threshold: 2 },
      1: { sourceEventId: "ev-z" },
      lastResolvedAt: "2026-07-10T08:00:00.000Z",
    },
  }),
  baseTask("q-a"),
]);
{
  const all = loadTasks();
  const t = all.find((x) => x.id === "korrupt");
  ok(
    Array.isArray(t.dependsOn) && t.dependsOn.length === 2,
    "Alt-Client-Korruption wird beim Laden zur 2er-Liste zurückgewonnen",
  );
  ok(
    t.dependsOn.every((d) => d.lastResolvedAt === "2026-07-10T08:00:00.000Z"),
    "Top-Level-Resolve-Stempel wandert auf alle Einträge",
  );
  ok(
    t.dependsOn[0].sourceTaskId === "q-a" && t.dependsOn[1].sourceEventId === "ev-z",
    "Quellen bleiben in Reihenfolge erhalten",
  );
  ok(!isTaskVisible(t, all, TODAY, []), "zurückgewonnene Blocker wirken (Aufgabe blockiert)");
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────

if (failed > 0) {
  console.error(`\n${failed} Prüfung(en) fehlgeschlagen.`);
  process.exit(1);
}
console.log("\nAlle Blocker-Prüfungen bestanden.");
