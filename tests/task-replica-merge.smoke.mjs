// 2944 (step-e): Aufgaben-Merge nach Teilen, Mitglieder-Stand pro Vorkommen und
// die Härtungen rund um geteilte Aufgaben/Listen.
//
// Sichert ab:
//   • mergeTaskReplicas (e9): zwei Geräte haken VERSCHIEDENE Tage einer Serie ab →
//     beide Haken bleiben; derselbe Tag → der neuere `occStamps`-Stempel gewinnt;
//     ein Mitglieder-Eintrag, den nur die ältere Fassung NACH der neueren bekam,
//     bleibt; ein vorher entfernter fällt.
//   • internalSaveTask: ältere Fassung bringt trotzdem ihren Tag mit.
//   • applyRemoteMemberStatus (e6): mit Datum → `occurrences[date]`, Gesamt-Status
//     bleibt; ohne Datum (alte Version) → Gesamt-Status; Unbekannter ohne Listen-
//     Mitgliedschaft wird NICHT angehängt (step-e Kopf).
//   • memberStatusOn: Vorkommen-Stand, alter Eintrag ohne Map → Gesamt-Status.
//   • setLocalMemberStatus mit Vorkommen-ID: nur dieser Tag.
//   • updateTask(occ, done) zweimal → Zähler bleibt 1 (e24).
//   • removeTask(parent) nimmt Sub-Aufgaben mit (step-e Kopf).
//   • decideLocalApproval (e4): Stempel liegt nach dem (vorauslaufenden) Melde-Stempel.
//   • applyReceivedListInvite (e7): Titel/Mitglieder einer etablierten Liste nur
//     vom Eigentümer-Konto.
//   • readTaskStore (e15): unlesbarer Bestand wird vor `[]` beiseitegelegt.
//
// Läuft als:  TZ=Europe/Berlin npx tsx tests/task-replica-merge.smoke.mjs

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
const tasksMod = await import("../src/app/lib/tasks.ts");
const syncMod = await import("../src/app/lib/tasks-sync.ts");
const {
  loadTasks, addTask, removeTask, updateTask, TASKS_KEY, TASK_LISTS_KEY,
  applyRemoteMemberStatus, memberStatusOn, setLocalMemberStatus, decideLocalApproval,
  applyReceivedListInvite, loadTaskLists,
} = tasksMod;
const { mergeTaskReplicas, internalSaveTask, readTaskStore } = syncMod;

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const T0 = "2026-09-01T08:00:00.000Z";
const T1 = "2026-09-02T08:00:00.000Z";
const T2 = "2026-09-03T08:00:00.000Z";
const T3 = "2026-09-04T08:00:00.000Z";

function me(deviceId = "meDev", name = "Ich") {
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId, displayName: name }));
}

// ── mergeTaskReplicas ────────────────────────────────────────────────────────
const base = { id: "S", title: "Müll", status: "open", dueDate: "2026-09-01", recurrence: "FREQ=DAILY", createdAt: T0 };
{
  const a = { ...base, updatedAt: T1, completedDates: { "2026-09-01": 1 }, occStamps: { "2026-09-01": T1 } };
  const b = { ...base, updatedAt: T2, completedDates: { "2026-09-02": 1 }, occStamps: { "2026-09-02": T2 } };
  const m = mergeTaskReplicas(a, b);
  ok(m.completedDates?.["2026-09-01"] === 1 && m.completedDates?.["2026-09-02"] === 1, "zwei Geräte, zwei Tage → beide Haken bleiben");
  ok(m.updatedAt === T2, "Inhalt: neuere Fassung");
}
{
  // Gleicher Tag: auf A später gesnoozt (T3), auf B früher abgehakt (T2), B ist aber insgesamt neuer.
  const a = { ...base, updatedAt: T1, snoozedDates: { "2026-09-05": "2026-09-06" }, occStamps: { "2026-09-05": T3 } };
  const b = { ...base, title: "Müll raus", updatedAt: T3, completedDates: { "2026-09-05": 1 }, occStamps: { "2026-09-05": T2 } };
  const m = mergeTaskReplicas(a, b);
  ok(m.snoozedDates?.["2026-09-05"] === "2026-09-06" && !m.completedDates?.["2026-09-05"], "gleicher Tag: der neuere Tages-Stempel gewinnt, nicht die neuere Aufgabe");
  ok(m.title === "Müll raus", "Titel kommt trotzdem aus der neueren Aufgabe");
}
{
  // Alte Fassung ohne occStamps (ältere Version): ihr updatedAt steht für jeden Tag.
  const a = { ...base, updatedAt: T1, completedDates: { "2026-09-01": 1 } };
  const b = { ...base, updatedAt: T2, completedDates: { "2026-09-02": 1 }, occStamps: { "2026-09-02": T2 } };
  const m = mergeTaskReplicas(a, b);
  ok(m.completedDates?.["2026-09-01"] === 1 && m.completedDates?.["2026-09-02"] === 1, "Fassung ohne Tages-Stempel bringt ihren Tag trotzdem mit");
}
{
  // Newer copy WITHOUT occStamps that never ticked the date (a title edit on a
  // device that had not seen the tick yet): it must not erase the other tick.
  const ticked = { ...base, updatedAt: T1, completedDates: { "2026-09-01": 1 }, occStamps: { "2026-09-01": T1 } };
  const edited = { ...base, title: "Müll raus", updatedAt: T2 };
  const m = mergeTaskReplicas(ticked, edited);
  ok(m.completedDates?.["2026-09-01"] === 1, "neuere Fassung ohne Tages-Stempel löscht den Haken des anderen Geräts nicht");
  ok(m.title === "Müll raus", "Titel kommt aus der neueren Fassung");
  const m2 = mergeTaskReplicas(edited, ticked);
  ok(m2.completedDates?.["2026-09-01"] === 1, "dasselbe in umgekehrter Richtung");
  // A legacy copy that DOES carry the date still counts with its updatedAt.
  const legacySnooze = { ...base, updatedAt: T3, snoozedDates: { "2026-09-01": "2026-09-02" } };
  const m3 = mergeTaskReplicas(ticked, legacySnooze);
  ok(m3.snoozedDates?.["2026-09-01"] === "2026-09-02" && !m3.completedDates?.["2026-09-01"], "Alt-Fassung mit eigenem Stand für den Tag gewinnt weiter über updatedAt");
}
{
  const shared = { ...base, recurrence: undefined, invitedBy: "meDev" };
  const newer = { ...shared, updatedAt: T2, invitedMembers: [{ deviceId: "x", name: "X", status: "open", updatedAt: T0 }] };
  const older = { ...shared, updatedAt: T1, invitedMembers: [
    { deviceId: "x", name: "X", status: "done", updatedAt: T3 },
    { deviceId: "y", name: "Y", status: "done", updatedAt: T3 },
    { deviceId: "z", name: "Z", status: "open", updatedAt: T0 },
  ] };
  const m = mergeTaskReplicas(newer, older);
  const ids = (m.invitedMembers ?? []).map((x) => x.deviceId).sort().join(",");
  ok(m.invitedMembers.find((x) => x.deviceId === "x").status === "done", "Mitglieder-Eintrag: neuerer Eintrag gewinnt (pro Eintrag)");
  ok(ids === "x,y", "nur-ältere Einträge: nach der neueren Fassung geändert bleibt (y), vorher geändert fällt (z)");
}

// ── internalSaveTask (Geräte-Abgleich) ───────────────────────────────────────
me();
localStorage.setItem(TASKS_KEY, JSON.stringify([{ ...base, updatedAt: T2, completedDates: { "2026-09-02": 1 }, occStamps: { "2026-09-02": T2 } }]));
ok(internalSaveTask({ ...base, updatedAt: T1, completedDates: { "2026-09-01": 1 }, occStamps: { "2026-09-01": T1 } }) === true, "ältere Fassung mit neuem Tag wird übernommen");
{
  const t = loadTasks().find((x) => x.id === "S");
  ok(t.completedDates["2026-09-01"] === 1 && t.completedDates["2026-09-02"] === 1, "gespeichert: beide Tage");
  ok(internalSaveTask({ ...base, updatedAt: T1, completedDates: { "2026-09-01": 1 }, occStamps: { "2026-09-01": T1 } }) === false, "dieselbe Fassung erneut → nichts zu tun");
}

// ── applyRemoteMemberStatus / memberStatusOn ─────────────────────────────────
me();
const sharedSeries = {
  ...base, invitedBy: "meDev", updatedAt: T1,
  invitedMembers: [
    { deviceId: "meDev", name: "Ich", status: "open", updatedAt: T0 },
    { deviceId: "kid", name: "Kind", status: "open", updatedAt: T0 },
  ],
};
localStorage.setItem(TASKS_KEY, JSON.stringify([sharedSeries]));
ok(applyRemoteMemberStatus("S", { deviceId: "kid", name: "Kind", status: "done", updatedAt: T2 }, "kid", "2026-09-03") === true, "Status mit Datum angewandt");
{
  const kid = loadTasks()[0].invitedMembers.find((m) => m.deviceId === "kid");
  ok(kid.status === "open", "Gesamt-Status bleibt offen");
  ok(kid.occurrences?.["2026-09-03"]?.status === "done", "Vorkommen 03.09. erledigt");
  ok(memberStatusOn(kid, "2026-09-03") === "done" && memberStatusOn(kid, "2026-09-04") === "open", "memberStatusOn: pro Tag");
}
ok(applyRemoteMemberStatus("S", { deviceId: "kid", name: "Kind", status: "open", updatedAt: T1 }, "kid", "2026-09-03") === false, "älterer Stand für denselben Tag → verworfen");
ok(memberStatusOn({ deviceId: "a", name: "A", status: "done", updatedAt: T0 }, "2026-09-03") === "done", "Eintrag ohne Vorkommen-Map (alte Version) → Gesamt-Status");
ok(applyRemoteMemberStatus("S", { deviceId: "kid", name: "Kind", status: "done", updatedAt: T3 }, "kid") === true, "ohne Datum (alte Version) → task-weit");
ok(loadTasks()[0].invitedMembers.find((m) => m.deviceId === "kid").status === "done", "task-weiter Status gesetzt");
ok(applyRemoteMemberStatus("S", { deviceId: "stranger", name: "S", status: "done", updatedAt: T3 }, "stranger") === false, "Unbekannter ohne Listen-Mitgliedschaft wird nicht angehängt");
ok(!loadTasks()[0].invitedMembers.some((m) => m.deviceId === "stranger"), "kein Fremd-Eintrag");

// ── setLocalMemberStatus mit Vorkommen-ID (Mitglied-Sicht) ───────────────────
me("kid", "Kind");
localStorage.setItem(TASKS_KEY, JSON.stringify([{ ...sharedSeries, completedDates: { "2026-09-01": 1 }, occStamps: { "2026-09-01": T1 } }]));
{
  const t = setLocalMemberStatus("S@2026-09-02", "kid", "Kind", "done");
  const kid = t.invitedMembers.find((m) => m.deviceId === "kid");
  ok(kid.status === "open" && kid.occurrences?.["2026-09-02"]?.status === "done", "eigener Haken nur für dieses Vorkommen");
  ok(t.completedDates["2026-09-02"] === 1 && t.completedDates["2026-09-01"] === 1, "eigene Tages-Map: neuer Tag dazu, alter bleibt");
}

// ── updateTask(occ, done) idempotent ─────────────────────────────────────────
me();
localStorage.setItem(TASKS_KEY, JSON.stringify([{ ...base, updatedAt: T1, allowMultiTap: true }]));
updateTask("S@2026-09-02", { status: "done" });
updateTask("S@2026-09-02", { status: "done" });
ok(loadTasks()[0].completedDates["2026-09-02"] === 1, "updateTask(occ, done) zweimal → Zähler 1");

// ── removeTask nimmt Sub-Aufgaben mit ────────────────────────────────────────
me();
const parent = addTask({ title: "Umzug" });
addTask({ title: "Kisten", parentTaskId: parent.id });
addTask({ title: "Anderes" });
removeTask(parent.id);
ok(loadTasks().length === 1 && loadTasks()[0].title === "Anderes", "Parent gelöscht → Sub-Aufgabe weg, Fremdes bleibt");

// ── decideLocalApproval: Stempel nach dem vorauslaufenden Melde-Stempel ─────
me();
const future = new Date(Date.now() + 3600_000).toISOString();
localStorage.setItem(TASKS_KEY, JSON.stringify([{
  id: "A", title: "Zimmer", status: "open", createdAt: T0, updatedAt: T1, invitedBy: "meDev", requiresApproval: true,
  invitedMembers: [{ deviceId: "kid", name: "Kind", status: "open", updatedAt: future, pendingApproval: { reportedAt: future } }],
}]));
{
  const t = decideLocalApproval("A", "kid", "approved");
  const kid = t?.invitedMembers.find((m) => m.deviceId === "kid");
  ok(!!kid && Date.parse(kid.updatedAt) > Date.parse(future), "Entscheidung liegt nach der Meldung, auch wenn die Uhr des Kindes vorgeht");
}

// ── applyReceivedListInvite: Meta nur vom Eigentümer ─────────────────────────
me();
localStorage.setItem(TASK_LISTS_KEY, JSON.stringify([{
  id: "L", title: "Haushalt", createdAt: T0, updatedAt: T1, invitedBy: "owner",
  invitedMembers: [{ deviceId: "owner", name: "O", role: "editor" }, { deviceId: "meDev", name: "Ich", role: "editor" }, { deviceId: "mem", name: "M", role: "editor" }],
}]));
const evil = { id: "L", title: "Gekapert", createdAt: T0, updatedAt: T3, items: [],
  invitedMembers: [{ deviceId: "mem", name: "M", role: "editor" }, { deviceId: "meDev", name: "Ich", role: "editor" }, { deviceId: "stranger", name: "S", role: "editor" }] };
applyReceivedListInvite(evil, "meDev", "Ich", "mem", (ref) => ref === "mem");
{
  const l = loadTaskLists().find((x) => x.id === "L");
  ok(l.title === "Haushalt" && !l.invitedMembers.some((m) => m.deviceId === "stranger"), "Mitglied ändert Titel/Mitglieder einer fremden Liste nicht");
}
applyReceivedListInvite({ ...evil, title: "Haushalt neu" }, "meDev", "Ich", "owner", (ref) => ref === "owner");
ok(loadTaskLists().find((x) => x.id === "L").title === "Haushalt neu", "Eigentümer ändert den Titel");

// ── 3005: eine liegende `null`-Marke bricht den Geräte-Abgleich nicht ab ─────
{
  const task = { id: "N", title: "Gießen", status: "open", dueDate: "2026-10-01", recurrence: "FREQ=DAILY", createdAt: T0, updatedAt: T1 };
  const mine = { ...task, invitedMembers: [{ deviceId: "ownerDev", name: "Owner", status: "open", updatedAt: T1, occurrences: { "2026-10-02": { status: "done", updatedAt: T1 } } }] };
  const poisoned = { ...task, updatedAt: T2, invitedMembers: [{ deviceId: "ownerDev", name: "Owner", status: "open", updatedAt: T2, occurrences: { "2026-10-02": null } }] };
  let merged = null;
  let threw = null;
  try { merged = mergeTaskReplicas(mine, poisoned); } catch (e) { threw = e; }
  ok(!threw, `O: Geräte-Abgleich mit liegender null-Marke wirft nicht${threw ? ` (${threw.message})` : ""}`);
  ok(merged?.invitedMembers?.[0]?.occurrences?.["2026-10-02"]?.status === "done", "O: die null-Marke verdrängt die heile nicht");
  // Die null-Marke in der ÄLTEREN Fassung: dort griff `v.updatedAt` auf null.
  const mineNewer = { ...mine, updatedAt: T2, invitedMembers: [{ ...mine.invitedMembers[0], updatedAt: T2 }] };
  const poisonedOlder = { ...poisoned, updatedAt: T1, invitedMembers: [{ ...poisoned.invitedMembers[0], updatedAt: T1 }] };
  for (const [a, b, label] of [[mineNewer, poisonedOlder, "null in der älteren Fassung"], [poisonedOlder, mineNewer, "andersherum übergeben"]]) {
    threw = null;
    merged = null;
    try { merged = mergeTaskReplicas(a, b); } catch (e) { threw = e; }
    ok(!threw && merged?.invitedMembers?.[0]?.occurrences?.["2026-10-02"]?.status === "done", `O: ${label} → kein Abbruch, heile Marke bleibt${threw ? ` (${threw.message})` : ""}`);
  }
}

// ── readTaskStore: Unlesbares wird beiseitegelegt ────────────────────────────
me();
localStorage.setItem(TASKS_KEY, "{kaputt");
ok(readTaskStore(TASKS_KEY).length === 0, "unlesbarer Bestand → []");
ok(localStorage.getItem("aregoland_tasks_corrupt") === "{kaputt", "Rohtext liegt unter aregoland_tasks_corrupt");

if (failed > 0) {
  console.error(`\n${failed} Prüfung(en) fehlgeschlagen.`);
  process.exit(1);
}
console.log("\nAlle Prüfungen bestanden.");
