// Absender-Bindung Aufgaben-Sync — die P2P-Pakete `task_status_update`,
// `task_invite_decline`, `task_invite_revoke`, `task_list_item_status`,
// `task_invite` und `task_list_invite` tragen eine BEHAUPTETE Geräte-ID im
// Body. Die Empfangs-Handler binden sie KONTO-weit an den echten Absende-Kanal
// (Transport-Peer der E2E-Pair-Room):
//
//   • fremdes Mitglied fälscht die ID eines anderen Mitglieds → abgewiesen
//   • Zweitgerät desselben Kontos spricht für den Erstgeräte-Eintrag → geht durch
//     (Zuordnung über die P2P geteilten Geräte-Listen, `buildPersonIndex`)
//   • eigenes verknüpftes Zweitgerät spricht für den eigenen Eintrag → geht durch
//
// Zusätzlich: das Eigentum (`invitedBy`) einer ETABLIERTEN Aufgabe/Liste ist
// stabil — auch ein EHRLICH über den eigenen Kanal gesendeter Invite dreht es
// nicht auf den Absender (sonst bestünde dessen anschließender
// `task_invite_revoke` die eigene `invitedBy`-Prüfung → fremdes Löschen).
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
  handleTaskInvite,
  handleTaskListInvite,
} = await import("../src/app/lib/task-invitations.ts");
const { loadTasks, TASKS_KEY, TASK_LISTS_KEY } = await import("../src/app/lib/tasks.ts");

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
// 817g: der Rückzug löscht nicht mehr hart, sondern markiert entscheidungs-offen.
ok(loadTasks().find((t) => t.id === "T1")?.revoked?.origin === "deleted", "Aufgabe ist als vom Ersteller gelöscht markiert (Behalten/Löschen-Banner)");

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

// ── 6. task_invite ───────────────────────────────────────────────────────────
console.log("\n── task_invite ──");
const inviteMsg = (taskId, senderDeviceId, invitedBy, updatedAt) => ({
  _t: "task_invite",
  taskId,
  senderDeviceId,
  senderName: "X",
  task: {
    id: taskId,
    title: "Geteilt",
    status: "open",
    createdAt: OLD,
    updatedAt,
    invitedBy,
    invitedMembers: [
      { deviceId: senderDeviceId, name: "X", status: "open", updatedAt },
      { deviceId: "M1", name: "Ich", status: "open", updatedAt },
    ],
  },
  members: [],
});

seedTask();
res = handleTaskInvite(inviteMsg("T2", "I1", "I1", fresh()), "M1", "Ich", "E1");
ok(res === false, "E1 fälscht Invite als I1 → Handler weist ab");
ok(!loadTasks().some((t) => t.id === "T2"), "gefälschter Invite legt nichts an");

res = handleTaskInvite(inviteMsg("T2", "I1", "I1", fresh()), "M1", "Ich", "I1");
ok(res === true, "legitimer Invite von I1 über eigenen Kanal → geht durch");
ok(loadTasks().find((t) => t.id === "T2")?.invitedBy === "I1", "T2 angelegt, Urheber I1");

res = handleTaskInvite(inviteMsg("T3", "I1", "I1", fresh()), "M1", "Ich", "I2");
ok(res === true && loadTasks().some((t) => t.id === "T3"), "Invite mit I1-Absender vom I-Zweitgerät I2 → geht durch");

// Eigentums-Dreh (Kern-Angriff): E1 sendet EHRLICH über seinen eigenen Kanal
// einen Invite mit `task.invitedBy = E1` auf die etablierte T1 → die Bindung
// besteht (keine Fälschung), aber der etablierte Urheber bleibt; der
// anschließende Revoke von E1 scheitert an der `invitedBy`-Prüfung.
seedTask();
res = handleTaskInvite(inviteMsg("T1", "E1", "E1", fresh()), "M1", "Ich", "E1");
ok(res === true, "ehrlicher E1-Invite auf etablierte T1 wird angenommen (Inhalt via LWW)");
ok(loadTasks().find((t) => t.id === "T1")?.invitedBy === "I1", "Urheber bleibt I1 — E1 dreht das Eigentum nicht auf sich");
res = handleTaskInviteRevoke(
  { _t: "task_invite_revoke", taskId: "T1", senderDeviceId: "E1", deletedAt: fresh() },
  "E1",
);
ok(res === false && loadTasks().some((t) => t.id === "T1"), "Folge-Revoke von E1 scheitert — Aufgabe bleibt");

// Meine eigene Aufgabe (lokal OHNE invitedBy): ein fremder Invite darf das
// Eigentum nicht setzen — sonst löschte der Absender sie anschließend bei mir.
localStorage.setItem(TASKS_KEY, JSON.stringify([{
  id: "T9", title: "Meine eigene", status: "open", createdAt: OLD, updatedAt: OLD,
}]));
res = handleTaskInvite(inviteMsg("T9", "E1", "E1", fresh()), "M1", "Ich", "E1");
ok(res === true && loadTasks().find((t) => t.id === "T9")?.invitedBy === undefined,
  "fremder Invite auf meine eigene Aufgabe setzt kein invitedBy");
res = handleTaskInviteRevoke(
  { _t: "task_invite_revoke", taskId: "T9", senderDeviceId: "E1", deletedAt: fresh() },
  "E1",
);
ok(res === false && loadTasks().some((t) => t.id === "T9"), "Folge-Revoke von E1 scheitert — meine Aufgabe bleibt");

// ── 7. task_list_invite ──────────────────────────────────────────────────────
console.log("\n── task_list_invite ──");
const listMsg = (senderDeviceId, updatedAt) => ({
  _t: "task_list_invite",
  listId: "L1",
  senderDeviceId,
  senderName: "X",
  list: {
    id: "L1",
    title: "Geteilte Liste",
    createdAt: OLD,
    updatedAt,
    invitedMembers: [
      { deviceId: "I1", name: "Inviter", role: "editor" },
      { deviceId: "E1", name: "Emil", role: "editor" },
      { deviceId: "M1", name: "Ich", role: "editor" },
    ],
    items: [],
  },
});
const storedLists = () => JSON.parse(localStorage.getItem(TASK_LISTS_KEY) ?? "[]");

res = handleTaskListInvite(listMsg("I1", fresh()), "M1", "Ich", "E1");
ok(res === false, "E1 fälscht Listen-Invite als I1 → Handler weist ab");
ok(!storedLists().some((l) => l.id === "L1"), "gefälschter Listen-Invite legt nichts an");

res = handleTaskListInvite(listMsg("I1", fresh()), "M1", "Ich", "I2");
ok(res === true, "Listen-Invite mit I1-Absender vom I-Zweitgerät I2 → geht durch");
ok(storedLists().find((l) => l.id === "L1")?.invitedBy === "I1", "L1 angelegt, Listen-Eigentümer I1");

// Eigentums-Dreh auf Listen-Ebene: E1 sendet EHRLICH einen Re-Invite mit
// frischem Stand → Bindung besteht, das etablierte Listen-Eigentum bleibt.
res = handleTaskListInvite(listMsg("E1", fresh()), "M1", "Ich", "E1");
ok(res === true, "ehrlicher E1-Re-Invite auf etablierte L1 wird angenommen");
ok(storedLists().find((l) => l.id === "L1")?.invitedBy === "I1", "Listen-Eigentümer bleibt I1 — E1 dreht das Eigentum nicht auf sich");

// Eigentums-Dreh am MITREISENDEN Item: die etablierte T1 (Urheber I1) reist in
// E1s Listen-Paket mit `invitedBy = E1` → der Item-Urheber bleibt stabil
// (E1 ist nicht das etablierte Urheber-Konto, darf das Eigentum nicht nehmen).
seedTask();
const listWithItem = {
  ...listMsg("E1", fresh()),
  list: {
    ...listMsg("E1", fresh()).list,
    items: [{
      id: "T1", title: "Geteilte Aufgabe", status: "open", listId: "L1",
      createdAt: OLD, updatedAt: fresh(), invitedBy: "E1",
      invitedMembers: [{ deviceId: "E1", name: "Emil", status: "open", updatedAt: OLD }],
    }],
  },
};
res = handleTaskListInvite(listWithItem, "M1", "Ich", "E1");
ok(res === true, "ehrliches E1-Listen-Paket mit mitreisendem Item wird angenommen");
ok(loadTasks().find((t) => t.id === "T1")?.invitedBy === "I1", "Item-Urheber bleibt I1 — E1 dreht das Item-Eigentum nicht per Listen-Paket");

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
