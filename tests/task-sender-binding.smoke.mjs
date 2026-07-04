// Absender-Bindung Aufgaben-Sync — die P2P-Pakete `task_status_update`,
// `task_invite_decline`, `task_invite_revoke` und `task_list_item_status`
// tragen eine BEHAUPTETE Geräte-ID im Body. Die Empfangs-Handler binden sie
// KONTO-weit an den echten Absende-Kanal (Transport-Peer der E2E-Pair-Room):
//
//   • fremdes Mitglied fälscht die ID eines anderen Mitglieds → abgewiesen
//   • Zweitgerät desselben Kontos spricht für den Erstgeräte-Eintrag → geht durch
//     (Zuordnung über die P2P geteilten Geräte-Listen, `buildPersonIndex`)
//   • eigenes verknüpftes Zweitgerät spricht für den eigenen Eintrag → geht durch
//
// Läuft als:  npx tsx tests/task-sender-binding.smoke.mjs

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
  isSenderAccountBound,
  handleTaskStatusUpdate,
  handleTaskInviteDecline,
  handleTaskInviteRevoke,
  handleTaskListItemStatus,
} = await import("../src/app/lib/task-invitations.ts");
const { loadTasks, TASKS_KEY } = await import("../src/app/lib/tasks.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── Feste Welt ───────────────────────────────────────────────────────────────
// Ich:      M1 (Hauptgerät), M2 (eigenes verknüpftes Zweitgerät)
// Inviter:  Konto I mit Geräten I1 (bekannt) + I2 (Zweitgerät, per Roster geteilt)
// Kontakt A: Konto A mit Geräten A1 (bekannt) + A2 (Zweitgerät, per Roster geteilt)
// Angreifer E: Kontakt mit einem Gerät E1 — Mitglied der Aufgabe, fälscht fremde IDs
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "M1", displayName: "Ich" }));
localStorage.setItem("aregoland_device_sync_known_devices", JSON.stringify(["M1", "M2"]));
const rosterStamp = "2026-01-01T00:00:00.000Z";
localStorage.setItem("aregoland_contact_device_rosters", JSON.stringify({
  I1: { devices: [
    { deviceId: "I1", publicKeyJwk: {}, isMain: true, updatedAt: rosterStamp },
    { deviceId: "I2", publicKeyJwk: {}, isMain: false, updatedAt: rosterStamp },
  ], updatedAt: rosterStamp },
  A1: { devices: [
    { deviceId: "A1", publicKeyJwk: {}, isMain: true, updatedAt: rosterStamp },
    { deviceId: "A2", publicKeyJwk: {}, isMain: false, updatedAt: rosterStamp },
  ], updatedAt: rosterStamp },
}));

const OLD = "2026-01-01T00:00:00.000Z";
let tick = 0;
const fresh = () => `2026-02-01T00:00:${String(10 + tick++).padStart(2, "0")}.000Z`;

function seedTask() {
  localStorage.setItem(TASKS_KEY, JSON.stringify([{
    id: "T1",
    title: "Geteilte Aufgabe",
    status: "open",
    createdAt: OLD,
    updatedAt: OLD,
    invitedBy: "I1",
    invitedMembers: [
      { deviceId: "I1", name: "Inviter", status: "open", updatedAt: OLD },
      { deviceId: "A1", name: "Anna", status: "open", updatedAt: OLD },
      { deviceId: "E1", name: "Emil", status: "open", updatedAt: OLD },
      { deviceId: "M1", name: "Ich", status: "open", updatedAt: OLD },
    ],
  }]));
}
const memberStatus = (deviceId) =>
  loadTasks().find((t) => t.id === "T1")?.invitedMembers?.find((m) => m.deviceId === deviceId)?.status;

// ── 1. Guard direkt ──────────────────────────────────────────────────────────
console.log("── isSenderAccountBound ──");
ok(isSenderAccountBound("A1", "A1"), "Kanal-Gleichheit: A1 über A1");
ok(isSenderAccountBound("A1", "A2"), "Konto-weit: Erstgeräte-Eintrag A1 über A-Zweitgerät A2");
ok(isSenderAccountBound("A2", "A1"), "Konto-weit auch andersrum: A2 über A1");
ok(isSenderAccountBound("M1", "M2"), "eigenes Konto: M1-Eintrag über eigenes Zweitgerät M2");
ok(!isSenderAccountBound("A1", "E1"), "Fälschung: E1 behauptet A1 → abgewiesen");
ok(!isSenderAccountBound("I1", "A2"), "Fälschung über Zweitgerät: A2 behauptet I1 → abgewiesen");
ok(!isSenderAccountBound("M1", "E1"), "Fälschung meiner eigenen ID durch E1 → abgewiesen");
ok(!isSenderAccountBound("A1", null), "ohne Transport-Peer → abgewiesen");
ok(!isSenderAccountBound("", "A1"), "leere behauptete ID → abgewiesen");

// ── 2. task_status_update ────────────────────────────────────────────────────
console.log("\n── task_status_update ──");
seedTask();
let res = handleTaskStatusUpdate(
  { _t: "task_status_update", taskId: "T1", deviceId: "A1", name: "Anna", status: "done", updatedAt: fresh() },
  "E1",
);
ok(res === false, "E1 fälscht Status für A1 → Handler weist ab");
ok(memberStatus("A1") === "open", "A1-Status bleibt unverändert offen");

res = handleTaskStatusUpdate(
  { _t: "task_status_update", taskId: "T1", deviceId: "A1", name: "Anna", status: "done", updatedAt: fresh() },
  "A2",
);
ok(res === true, "A-Zweitgerät A2 meldet Status für A1-Eintrag → geht durch");
ok(memberStatus("A1") === "done", "A1-Status ist jetzt erledigt");

res = handleTaskStatusUpdate(
  { _t: "task_status_update", taskId: "T1", deviceId: "E1", name: "Emil", status: "done", updatedAt: fresh() },
  "E1",
);
ok(res === true && memberStatus("E1") === "done", "E1 über eigenen Kanal für sich selbst → geht durch");

// ── 3. task_invite_decline ───────────────────────────────────────────────────
console.log("\n── task_invite_decline ──");
seedTask();
res = handleTaskInviteDecline(
  { _t: "task_invite_decline", taskId: "T1", deviceId: "A1", name: "Anna", updatedAt: fresh() },
  "E1",
);
ok(res === false, "E1 trägt A1 aus fremder Kopie aus → abgewiesen");
ok(memberStatus("A1") !== undefined, "A1 ist weiterhin Mitglied");

res = handleTaskInviteDecline(
  { _t: "task_invite_decline", taskId: "T1", deviceId: "A1", name: "Anna", updatedAt: fresh() },
  "A2",
);
ok(res === true, "A tritt über sein Zweitgerät A2 mit dem A1-Eintrag aus → geht durch");
ok(memberStatus("A1") === undefined, "A1 ist ausgetragen");

// ── 4. task_invite_revoke ────────────────────────────────────────────────────
console.log("\n── task_invite_revoke ──");
seedTask();
res = handleTaskInviteRevoke(
  { _t: "task_invite_revoke", taskId: "T1", senderDeviceId: "I1", deletedAt: fresh() },
  "E1",
);
ok(res === false, "E1 fälscht Rückzug als Inviter I1 → abgewiesen");
ok(loadTasks().some((t) => t.id === "T1"), "Aufgabe existiert weiterhin");

res = handleTaskInviteRevoke(
  { _t: "task_invite_revoke", taskId: "T1", senderDeviceId: "I1", deletedAt: fresh() },
  "I2",
);
ok(res === true, "Inviter zieht über sein Zweitgerät I2 zurück → geht durch");
ok(!loadTasks().some((t) => t.id === "T1"), "Aufgabe ist entfernt");

// ── 5. task_list_item_status ─────────────────────────────────────────────────
console.log("\n── task_list_item_status ──");
seedTask();
res = handleTaskListItemStatus(
  { _t: "task_list_item_status", listId: "L1", taskId: "T1", deviceId: "A1", name: "Anna", status: "done", updatedAt: fresh() },
  "E1",
);
ok(res === false && memberStatus("A1") === "open", "E1 fälscht Listen-Item-Status für A1 → abgewiesen");

res = handleTaskListItemStatus(
  { _t: "task_list_item_status", listId: "L1", taskId: "T1", deviceId: "A1", name: "Anna", status: "done", updatedAt: fresh() },
  "A1",
);
ok(res === true && memberStatus("A1") === "done", "A1 über eigenen Kanal → geht durch");

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
