// Alltag-Homescreen-Widget — Schnappschuss-Filterung (Forgejo #63).
//
// Der Kern-Bug: das „Heute"-Widget zog seine Aufgaben aus getOpenTasksForToday(),
// das bei wiederkehrenden Aufgaben ALLE nie abgehakten Alt-Vorkommen seit
// Serienstart mitrollt — Einträge, die in der App-Tagesansicht nirgends sichtbar
// sind (dort zählt nur das Vorkommen GENAU des Tages). Dieser Test sichert:
//
//   • Serien-Aufgabe, heute KEIN Serientag → 0 Einträge (kein Alt-Roll-Over)
//   • Serien-Aufgabe, heute Serientag, offen → genau 1 Eintrag (nur heute)
//   • heutiges Vorkommen abgehakt → 0 Einträge
//   • einmalige überfällige offene Aufgabe → rollt weiter mit (wie in der App)
//   • einmalige erledigte Aufgabe → nie im Widget
//   • Trigger-gesperrte Aufgabe (dependsOn) → verborgen wie in der App
//   • Folgetag: exakt dort fällige offene Aufgabe ja, vorab abgehaktes
//     Serien-Vorkommen nein
//   • Monats-Raster: abgehaktes Serien-Vorkommen trägt keine Aufgaben-Marke
//
// Läuft als:  npx tsx tests/day-widget.smoke.mjs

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
// Theme nicht angewendet → resolveThemeColors liefert null, Widget-Fallback-Farben.
globalThis.getComputedStyle = () => ({ getPropertyValue: () => "", color: "" });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}

const { buildSnapshot } = await import("../src/app/lib/day-widget.ts");
const { TASKS_KEY } = await import("../src/app/lib/tasks.ts");
const { toDateStr } = await import("../src/app/lib/calendar-grid.ts");
// Card 5 (recurrence, series, day spans) runs in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// Frisch pro Aufruf, damit ein Lauf über die Tagesgrenze nicht mit dem
// internen `new Date()` von buildSnapshot() auseinanderläuft.
const iso = (offsetDays) => {
  const now = new Date();
  return toDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays));
};
const STAMP = "2026-01-01T00:00:00.000Z";

function seed(tasks, { widgetTitles = true } = {}) {
  store.clear();
  localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
  // 2944d #13: names only with the switch (default off) — these checks read titles.
  localStorage.setItem("aregoland_notifications", JSON.stringify({ widgetTitles }));
}

function snap() {
  return JSON.parse(buildSnapshot());
}

/** Aufgaben-Einträge (kind task/list, ohne Überschriften) eines Widget-Tags. */
function taskItems(s, dayIndex) {
  const day = s.days[dayIndex];
  if (!day) return [];
  return day.items.filter((i) => i.kind === "task" || i.kind === "list");
}

function baseTask(overrides) {
  return { id: "T", title: "Ozempic", status: "open", createdAt: STAMP, updatedAt: STAMP, ...overrides };
}

// ── 1. Serien-Aufgabe, heute KEIN Serientag: keine Alt-Vorkommen (Kern-Bug) ──
console.log("── Heute: kein Alt-Roll-Over von Serien-Vorkommen ──");
seed([baseTask({ dueDate: iso(-22), recurrence: "FREQ=WEEKLY" })]);
// Serientage: -22, -15, -8, -1 — alle offen, keiner ist heute.
ok(taskItems(snap(), 0).length === 0, "wöchentliche Serie ohne heutigen Serientag → 0 Einträge heute");

// ── 2. Heute Serientag, offen: genau EIN Eintrag ──
seed([baseTask({ dueDate: iso(-21), recurrence: "FREQ=WEEKLY" })]);
// Serientage: -21, -14, -7, heute — nur das heutige Vorkommen zählt.
const s2 = taskItems(snap(), 0);
ok(s2.length === 1 && s2[0].title === "Ozempic", "heutiger Serientag offen → genau 1 Eintrag");

// ── 3. Heutiges Vorkommen abgehakt: kein Eintrag ──
seed([baseTask({ dueDate: iso(-21), recurrence: "FREQ=WEEKLY", completedDates: { [iso(0)]: 1 } })]);
ok(taskItems(snap(), 0).length === 0, "heutiges Vorkommen abgehakt → 0 Einträge");

// ── 4. Einmalige überfällige offene Aufgabe rollt mit (wie in der App) ──
seed([baseTask({ id: "T4", title: "Überfällig", dueDate: iso(-5) })]);
ok(taskItems(snap(), 0).some((i) => i.title === "Überfällig"), "einmalige überfällige offene Aufgabe erscheint heute");

// ── 5. Einmalige erledigte Aufgabe nie im Widget ──
seed([baseTask({ id: "T5", title: "Fertig", status: "done", dueDate: iso(0) })]);
ok(taskItems(snap(), 0).length === 0, "einmalige erledigte Aufgabe erscheint nicht");

// ── 6. Trigger-gesperrte Aufgabe (dependsOn) verborgen wie in der App ──
seed([
  baseTask({ id: "SRC", title: "Quelle" }),
  baseTask({ id: "DEP", title: "Gesperrt", dependsOn: { sourceTaskId: "SRC", threshold: 1 } }),
]);
const s6 = taskItems(snap(), 0).map((i) => i.title);
ok(s6.includes("Quelle") && !s6.includes("Gesperrt"), "dependsOn-gesperrte Aufgabe bleibt verborgen");

// ── 7. Folgetag (rollierende Tage, Default 3 Tage, alle Wochentage) ──
seed([
  baseTask({ id: "T7a", title: "Morgen fällig", dueDate: iso(1) }),
  baseTask({ id: "T7b", title: "Morgen erledigt", dueDate: iso(1), status: "done" }),
  baseTask({ id: "T7c", title: "Serie morgen abgehakt", dueDate: iso(1), recurrence: "FREQ=WEEKLY", completedDates: { [iso(1)]: 1 } }),
]);
const s7 = snap();
ok(s7.days.length >= 2 && s7.days[1].date === iso(1), "Folgetag im Schnappschuss vorhanden");
const t7 = taskItems(s7, 1).map((i) => i.title);
ok(t7.includes("Morgen fällig"), "morgen fällige offene Aufgabe erscheint am Folgetag");
ok(!t7.includes("Morgen erledigt"), "morgen erledigte Aufgabe erscheint nicht am Folgetag");
ok(!t7.includes("Serie morgen abgehakt"), "vorab abgehaktes Serien-Vorkommen erscheint nicht am Folgetag");

// ── 8. Sub-Aufgaben nur genestet in der App — nie als eigene Widget-Zeile ──
seed([
  baseTask({ id: "P", title: "Parent" }),
  baseTask({ id: "S", title: "Sub", parentTaskId: "P" }),
  baseTask({ id: "SR", title: "Sub-Serie", parentTaskId: "P", dueDate: iso(0), recurrence: "FREQ=DAILY" }),
]);
const s8 = taskItems(snap(), 0).map((i) => i.title);
ok(s8.includes("Parent") && !s8.includes("Sub") && !s8.includes("Sub-Serie"), "Sub-Aufgaben (auch Serien) erscheinen nicht als eigene Zeile");

// ── 9. Serie ohne dueDate (Altbestand-Kante): nirgends, wie in der App ──
seed([baseTask({ id: "T9", title: "Kaputte Serie", recurrence: "FREQ=DAILY" })]);
ok(taskItems(snap(), 0).length === 0, "Serie ohne dueDate erscheint nicht");

// ── 10. Monats-Raster: abgehaktes Vorkommen ohne Aufgaben-Marke ──
seed([
  baseTask({ id: "T8a", title: "Täglich offen", dueDate: iso(0), recurrence: "FREQ=DAILY" }),
]);
const cellToday = snap().month.cells.find((c) => c.iso === iso(0));
ok(cellToday?.mark === "task", "Monats-Raster: offenes Vorkommen heute trägt Aufgaben-Marke");
seed([
  baseTask({ id: "T8b", title: "Täglich abgehakt", dueDate: iso(0), recurrence: "FREQ=DAILY", completedDates: { [iso(0)]: 1 } }),
]);
const cellDone = snap().month.cells.find((c) => c.iso === iso(0));
ok(cellDone?.mark !== "task", "Monats-Raster: abgehaktes Vorkommen heute trägt keine Aufgaben-Marke");

// ── 2944s (4): the next month travels along (month change without the app) ──
{
  const n = new Date(); const next = new Date(n.getFullYear(), n.getMonth() + 1, 1);
  const ym = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
  const cells = snap().nextMonth?.cells ?? [];
  ok(cells.some((c) => c.iso === `${ym}-01`), "nextMonth carries the 1st of the next month");
  ok(cells.every((c) => !c.iso || c.iso.startsWith(ym)), "nextMonth carries only days of the next month");
}

// ── 2944d #13: names hidden by default ──
seed([baseTask({ id: "N1", title: "Geheimtermin", dueDate: iso(0) })], { widgetTitles: false });
{
  const s13 = snap();
  const items13 = taskItems(s13, 0);
  ok(items13.length === 1 && items13[0].title !== "Geheimtermin", "switch off → neutral word instead of the task name");
  ok(!JSON.stringify(s13).includes("Geheimtermin"), "switch off → name nowhere in the snapshot (month cells too)");
}

// ── 2944d #12: one day in reserve for the day change ──
seed([]);
{
  const s12 = snap();
  ok(typeof s12.showDays === "number" && s12.days.length === s12.showDays + 1, "snapshot carries showDays + 1 days");
  // (i18n carries no resources under tsx — only the shape is checked here.)
  ok(["title", "empty", "updated", "more", "entriesOne", "entriesMany", "nothingPlanned"].every((k) => typeof s12.texts?.[k] === "string" && s12.texts[k]),
    "widget texts travel in the snapshot (2944d #17)");
}

// ── 3336 (5.66): set only for the others → not in my widget ──
seed([]);
{
  const inv = [{ deviceId: "dd44ee55ff66", displayName: "Mia", status: "pending" }];
  const ev = (id, title, extra = {}) => ({ id, title, date: iso(0), startTime: "23:58", duration: "30min", reminder: "none", color: "blue", ...extra });
  localStorage.setItem("aregoland_calendar_events", JSON.stringify([
    ev("E1", "Mein Termin"),
    ev("E2", "Nur für Mia", { invitees: inv, organizerAttending: false }),
  ]));
  const s14 = snap();
  const titles = s14.days[0].items.filter((i) => i.kind === "event").map((i) => i.title);
  ok(titles.includes("Mein Termin"), "own appointment stands in the widget");
  ok(!titles.includes("Nur für Mia"), "appointment set only for the others is not in the widget");
  ok(!JSON.stringify(s14).includes("Nur für Mia"), "… and nowhere in the snapshot (month cells too)");
}

console.log(failed === 0 ? "\nAlle Tests grün." : `\n${failed} Test(s) rot.`);
process.exit(failed === 0 ? 0 : 1);
