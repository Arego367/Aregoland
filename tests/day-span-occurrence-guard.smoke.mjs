// 3005: Grenzen an der Leitung für Termin-Spannen und Aufgaben-Vorkommen.
//
// WAS DIESER LAUF ZUSICHERT:
//   S   Eine empfangene Termin-Einladung (und ein zurückgeholter eigener Termin)
//       mit einer Spanne über SPAN_DAYS_MAX — mit Serie über
//       RECURRING_SPAN_DAYS_MAX — wird abgewiesen; an der Grenze geht sie durch.
//   D   Eine solche Einladung, die am Eingang vorbei per Geräte-Sync
//       (`internalSaveInvitation`) im Speicher liegt, zeigt `loadInvitations`
//       nicht (und gibt sie damit auch nicht weiter).
//   O   `invitedMembers[].occurrences` einer empfangenen Aufgabe: kaputte Marken
//       (`null`, Text, falscher Status) fallen weg, heile bleiben; der
//       Geräte-Abgleich bricht an einer schon liegenden `null`-Marke nicht ab.
//
// Läuft als:  TZ=Europe/Berlin npx tsx tests/day-span-occurrence-guard.smoke.mjs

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

// 3897b: card 5's task store runs in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const G0 = await import("../src/app/lib/day-wire-guard.ts");
// Ohne die Grenzen (Gegenprobe vor dem Fix) mit ihren Werten weiterlaufen.
const G = { ...G0, SPAN_DAYS_MAX: G0.SPAN_DAYS_MAX ?? 3660, RECURRING_SPAN_DAYS_MAX: G0.RECURRING_SPAN_DAYS_MAX ?? 62 };
const CI = await import("../src/app/lib/calendar-invitations.ts");
const CS = await import("../src/app/lib/calendar-sync.ts");
const T = await import("../src/app/lib/tasks.ts");

let failed = 0;
function ok(cond, label) {
  if (cond) console.log(`✓ ${label}`);
  else { failed += 1; console.log(`✗ ${label}`); }
}
function shift(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// ── S: Spannen-Grenze an der Leitung ────────────────────────────────────────
const D = "2026-10-05";
const invite = {
  _t: "calendar_invite", eventId: "ev-span", title: "Kurs", date: D, startTime: "09:00",
  duration: "1h", organizerDeviceId: "dev-org", organizerName: "Org",
};
ok(G0.SPAN_DAYS_MAX === 3660, "SPAN_DAYS_MAX = MAX_SPAN_DAYS der Spannen-Logik (3660)");
ok(G.parseCalendarInvite({ ...invite, endDate: "9999-12-31" }) === null, "S: Spanne bis 9999 → abgewiesen");
ok(G.parseCalendarInvite({ ...invite, endDate: shift(D, G.SPAN_DAYS_MAX) }) === null, "S: SPAN_DAYS_MAX + 1 Tage → abgewiesen");
ok(G.parseCalendarInvite({ ...invite, endDate: shift(D, G.SPAN_DAYS_MAX - 1) })?.endDate === shift(D, G.SPAN_DAYS_MAX - 1), "S: genau SPAN_DAYS_MAX Tage → durch");
ok(G.parseCalendarInvite({ ...invite, endDate: shift(D, 2) })?.endDate === shift(D, 2), "S: drei Tage → durch");
const daily = { ...invite, rrule: "FREQ=DAILY" };
ok(G.parseCalendarInvite({ ...daily, endDate: shift(D, 365) }) === null, "S: Serie mit einem Jahr Spanne → abgewiesen");
ok(G.parseCalendarInvite({ ...daily, endDate: shift(D, G.RECURRING_SPAN_DAYS_MAX) }) === null, "S: Serie, RECURRING_SPAN_DAYS_MAX + 1 Tage → abgewiesen");
ok(G.parseCalendarInvite({ ...daily, endDate: shift(D, G.RECURRING_SPAN_DAYS_MAX - 1) })?.rrule === "FREQ=DAILY", "S: Serie, genau RECURRING_SPAN_DAYS_MAX Tage → durch");
ok(G.parseCalendarInvite(daily)?.rrule === "FREQ=DAILY", "S: Serie ohne Spanne → durch");
const own = { eventId: "own-1", title: "Eigen", date: D, startTime: "09:00", duration: "1h" };
ok(G.parseResyncOwnEvent({ ...own, endDate: "9999-12-31" }) === null, "S: Rückholung mit Spanne bis 9999 → abgewiesen");
ok(G.parseResyncOwnEvent({ ...own, rrule: "FREQ=WEEKLY", endDate: shift(D, 100) }) === null, "S: Rückholung, Serie mit 101 Tagen Spanne → abgewiesen");
ok(G.parseResyncOwnEvent({ ...own, endDate: shift(D, 100) })?.endDate === shift(D, 100), "S: Rückholung ohne Serie, 101 Tage → durch");

// ── D: Geräte-Sync am Eingang vorbei ────────────────────────────────────────
const stored = (eventId, extra) => ({
  eventId, title: "X", date: D, startTime: "09:00", duration: "1h",
  organizerDeviceId: "dev-org", organizerName: "Org", myStatus: "pending",
  receivedAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z", ...extra,
});
CS.internalSaveInvitation(stored("inv-ok", { endDate: shift(D, 3) }));
CS.internalSaveInvitation(stored("inv-huge", { endDate: "9999-12-31" }));
CS.internalSaveInvitation(stored("inv-daily-year", { rrule: "FREQ=DAILY", endDate: shift(D, 365) }));
const ids = CI.loadInvitations().map((i) => i.eventId).sort().join(",");
ok(ids === "inv-ok", `D: per Geräte-Sync abgelegte Riesen-Spannen werden nicht gezeigt (${ids})`);

// ── O: Pro-Vorkommen-Marken einer empfangenen Aufgabe ───────────────────────
store.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "meDev", displayName: "Ich" }));
const TA = "2026-10-01T08:00:00.000Z";
const TB = "2026-10-02T08:00:00.000Z";
const task = {
  id: "task-occ", title: "Müll", status: "open", dueDate: "2026-10-01", recurrence: "FREQ=DAILY",
  createdAt: TA, updatedAt: TA, invitedBy: "ownerDev",
  invitedMembers: [
    { deviceId: "ownerDev", name: "Owner", status: "open", updatedAt: TA, occurrences: {
      "2026-10-01": { status: "done", updatedAt: TA },
      "2026-10-02": null,
      "2026-10-03": "kaputt",
      "2026-10-04": { status: "weg", updatedAt: TA },
      "nicht-datum": { status: "done", updatedAt: TA },
    } },
    { deviceId: "otherDev", name: "Other", status: "open", updatedAt: TA, occurrences: null },
    { deviceId: "thirdDev", name: "Third", status: "open", updatedAt: TA, occurrences: "text" },
  ],
};
let threw = null;
try { T.applyReceivedInvite(task, "meDev", "Ich", "ownerDev", true); } catch (e) { threw = e; }
ok(!threw, `O: Empfang mit kaputten Marken wirft nicht${threw ? ` (${threw.message})` : ""}`);
const got = T.loadTasks().find((t) => t.id === "task-occ");
const ownerEntry = got?.invitedMembers?.find((m) => m.deviceId === "ownerDev");
ok(JSON.stringify(Object.keys(ownerEntry?.occurrences ?? {})) === JSON.stringify(["2026-10-01"]), "O: nur die heile Marke bleibt liegen");
ok(ownerEntry?.occurrences?.["2026-10-01"]?.status === "done", "O: die heile Marke ist unverändert");
ok(got?.invitedMembers?.find((m) => m.deviceId === "otherDev")?.occurrences === undefined, "O: occurrences null → keine Map");
ok(got?.invitedMembers?.find((m) => m.deviceId === "thirdDev")?.occurrences === undefined, "O: occurrences als Text → keine Map");

// Ein Melde-Eintrag (`pendingApprovals`) als `null` bricht den Empfang nicht ab.
store.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "meDev", displayName: "Ich" }));
const approvalTask = {
  ...task, id: "task-appr", invitedMembers: [
    { deviceId: "ownerDev", name: "Owner", status: "open", updatedAt: TA,
      pendingApprovals: { "2026-10-02": { deviceId: "ownerDev", reportedAt: TA } } },
    { deviceId: "meDev", name: "Ich", status: "open", updatedAt: TA },
  ],
};
T.applyReceivedInvite(approvalTask, "meDev", "Ich", "ownerDev", true);
const poisonedAppr = { ...approvalTask, updatedAt: TB, invitedMembers: [
  { deviceId: "ownerDev", name: "Owner", status: "open", updatedAt: TB, pendingApprovals: { "2026-10-02": null } },
  { deviceId: "meDev", name: "Ich", status: "open", updatedAt: TA },
] };
threw = null;
try { T.applyReceivedInvite(poisonedAppr, "meDev", "Ich", "ownerDev", true); } catch (e) { threw = e; }
ok(!threw, `O: pendingApprovals mit null-Eintrag wirft nicht${threw ? ` (${threw.message})` : ""}`);
const apprEntry = T.loadTasks().find((t) => t.id === "task-appr")?.invitedMembers?.find((m) => m.deviceId === "ownerDev");
ok(apprEntry?.pendingApprovals?.["2026-10-02"]?.reportedAt === TA, "O: der null-Eintrag verdrängt den heilen nicht");

if (failed) {
  console.log(`\n${failed} Prüfung(en) fehlgeschlagen`);
  process.exit(1);
}
console.log("\nalle Prüfungen grün");
