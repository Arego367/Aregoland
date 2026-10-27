// Freigabe-Aufgaben (5.60) — „Erledigung muss ich bestätigen":
//
//   • Mitglied meldet erledigt → Schwebe-Zustand `pendingApproval` am eigenen
//     Mitglieder-Eintrag, Status bleibt `open` (Roll-Over/Filter unverändert)
//   • Urheber bestätigt (Status → done) oder lehnt ab (wieder offen)
//   • HÄRTUNG: direktes `done` via task_status_update / task_list_item_status
//     wird bei Freigabe-Aufgaben verworfen, wenn es nicht vom Urheber-Konto
//     kommt — die UI-only-Lücke der Haus-Variante wird nicht kopiert
//   • Entscheidung akzeptiert nur das Urheber-Konto (Kanal-Bindung + invitedBy)
//   • Rückzug der Meldung über den normalen Status-Weg räumt die Schwebe
//   • Invite-Merge (Sender-Edit) wischt eine frischere Meldung nicht weg
//
// Läuft als:  npx tsx tests/task-approval.smoke.mjs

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

// 3897b: card 5's task store runs in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const {
  handleTaskInvite,
  handleTaskStatusUpdate,
  handleTaskListItemStatus,
  handleTaskApprovalReport,
  handleTaskApprovalDecision,
} = await import("../src/app/lib/task-invitations.ts");
const {
  loadTasks,
  TASKS_KEY,
  reportLocalApproval,
  decideLocalApproval,
  applyRemoteApprovalReport,
  setLocalMemberStatus,
  applyReceivedInvite,
} = await import("../src/app/lib/tasks.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── Feste Welt ───────────────────────────────────────────────────────────────
// Ich:      M1 (Hauptgerät), M2 (eigenes verknüpftes Zweitgerät)
// Inviter:  Konto I mit Geräten I1 (bekannt) + I2 (Zweitgerät, per Roster geteilt)
// Kontakt A: Konto A mit Geräten A1 (bekannt) + A2 (Zweitgerät)
// Angreifer E: Kontakt mit einem Gerät E1 — Mitglied der Aufgabe, fälscht IDs
const rosterStamp = "2026-01-01T00:00:00.000Z";

// Die zwei BEGLAUBIGTEN Konten entstehen echt — der Nachbau
// (`attested: [...]` in den Speicher) geht seit 1606m nicht mehr, und er waere
// hier auch gefaehrlich: die Angriffs-Zeilen dieses Laufs waeren mit einer
// wirkungslosen Beglaubigung ALLE gruen, aus dem falschen Grund, weil dann gar
// nichts belegt ist. Begruendung im Helfer.
const { attestedAccount } = await import("./harness/attested-roster.mjs");
const { handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");
const { getAttestedContactDevices } = await import("../src/app/lib/contact-device-rosters.ts");

const kontoI = await attestedAccount(rosterStamp);
const kontoA = await attestedAccount(rosterStamp);
const I1 = kontoI.main.deviceId, I2 = kontoI.second.deviceId;
const A1 = kontoA.main.deviceId, A2 = kontoA.second.deviceId;

// Erst JETZT die eigene Welt — `attestedAccount` raeumt den Speicher.
localStorage.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "M1", displayName: "Ich" }));
localStorage.setItem("aregoland_device_sync_known_devices", JSON.stringify(["M1", "M2"]));

console.log("── Vorbedingung: zwei echt beglaubigte Konten ──");
ok(await handleIncomingDeviceRoster(I1, kontoI.msg), "Konto I: die beglaubigte Liste kommt an");
ok(await handleIncomingDeviceRoster(A1, kontoA.msg), "Konto A: die beglaubigte Liste kommt an");
ok(getAttestedContactDevices(I1).length === 2, "Konto I: BEIDE Geraete sind belegt");
ok(getAttestedContactDevices(A1).length === 2, "Konto A: BEIDE Geraete sind belegt");

const OLD = "2026-01-01T00:00:00.000Z";
let tick = 0;
const fresh = () => `2026-02-01T00:00:${String(10 + tick++).padStart(2, "0")}.000Z`;

/** T1: ICH bin gemeldetes Mitglied, I ist Urheber. */
function seedAsMember(extra = {}) {
  localStorage.setItem(TASKS_KEY, JSON.stringify([{
    id: "T1",
    title: "Zimmer aufräumen",
    status: "open",
    createdAt: OLD,
    updatedAt: OLD,
    requiresApproval: true,
    invitedBy: I1,
    invitedMembers: [
      { deviceId: I1, name: "Inviter", status: "open", updatedAt: OLD },
      { deviceId: "M1", name: "Ich", status: "open", updatedAt: OLD },
      { deviceId: "E1", name: "Emil", status: "open", updatedAt: OLD },
    ],
    ...extra,
  }]));
}

/** T2: ICH bin der Urheber, A + E sind Mitglieder. */
function seedAsOwner() {
  localStorage.setItem(TASKS_KEY, JSON.stringify([{
    id: "T2",
    title: "Rasen mähen",
    status: "open",
    createdAt: OLD,
    updatedAt: OLD,
    requiresApproval: true,
    invitedBy: "M1",
    invitedMembers: [
      { deviceId: "M1", name: "Ich", status: "open", updatedAt: OLD },
      { deviceId: A1, name: "Anna", status: "open", updatedAt: OLD },
      { deviceId: "E1", name: "Emil", status: "open", updatedAt: OLD },
    ],
  }]));
}

const task = (id) => loadTasks().find((t) => t.id === id);
const member = (id, deviceId) => task(id)?.invitedMembers?.find((m) => m.deviceId === deviceId);

// ── 1. Melden + Rückzug (Mitglied-Seite, lokal) ─────────────────────────────
console.log("── reportLocalApproval + Rückzug ──");
seedAsMember();
let updated = reportLocalApproval("T1", "M1", "Ich", { reportedAt: fresh(), attachmentId: "att-1", attachmentMime: "image/jpeg" });
ok(!!updated, "Meldung wird angenommen");
ok(member("T1", "M1")?.pendingApproval?.attachmentId === "att-1", "Schwebe-Zustand mit Foto-Verweis am eigenen Eintrag");
ok(member("T1", "M1")?.status === "open", "eigener Mitglieds-Status bleibt offen");
ok(task("T1")?.status === "open", "Master-Status bleibt offen (Roll-Over unverändert)");
ok(task("T1")?.completedAt === undefined, "kein Erledigungs-Anker vor der Bestätigung");

updated = setLocalMemberStatus("T1", "M1", "Ich", "open");
ok(member("T1", "M1")?.pendingApproval === undefined, "Rückzug über Status-Weg räumt die Schwebe");

seedAsMember({ recurrence: "FREQ=DAILY" });
updated = reportLocalApproval("T1", "M1", "Ich", { reportedAt: fresh() });
ok(updated === undefined, "wiederkehrende Aufgabe: kein Melde-Weg (Freigabe nur ohne Wiederholung)");

// ── 2. Entscheidung empfangen (Mitglied-Seite) ──────────────────────────────
// Die Schwebe wird hier direkt geseedet (OLD-Stempel): `reportLocalApproval`
// stempelt echte Jetzt-Zeit, die künstlichen fresh()-Stempel der Decisions
// müssen für den LWW-Vergleich jünger als der Report sein.
console.log("\n── task_approval_decision (Empfang beim Mitglied) ──");
function seedAsMemberReported() {
  seedAsMember();
  const all = loadTasks();
  const mine = all[0].invitedMembers.find((m) => m.deviceId === "M1");
  mine.pendingApproval = { reportedAt: OLD };
  localStorage.setItem(TASKS_KEY, JSON.stringify(all));
}
seedAsMemberReported();

let res = handleTaskApprovalDecision(
  { _t: "task_approval_decision", taskId: "T1", senderDeviceId: I1, memberDeviceId: "M1", decision: "approved", updatedAt: fresh() },
  "E1",
);
ok(res === false, "E1 fälscht Bestätigung als Urheber I1 → Kanal-Bindung weist ab");
ok(member("T1", "M1")?.status === "open", "Status bleibt offen");

res = handleTaskApprovalDecision(
  { _t: "task_approval_decision", taskId: "T1", senderDeviceId: "E1", memberDeviceId: "M1", decision: "approved", updatedAt: fresh() },
  "E1",
);
ok(res === false, "E1 als er selbst → invitedBy-Prüfung weist ab (nur Urheber entscheidet)");

res = handleTaskApprovalDecision(
  { _t: "task_approval_decision", taskId: "T1", senderDeviceId: I1, memberDeviceId: "M1", decision: "approved", updatedAt: fresh() },
  I2,
);
ok(res === true, "Urheber bestätigt über sein Zweitgerät I2 → geht durch");
ok(member("T1", "M1")?.status === "done", "mein Mitglieds-Status ist erledigt");
ok(member("T1", "M1")?.pendingApproval === undefined, "Schwebe ist geräumt");
ok(task("T1")?.status === "done", "Master-Status gespiegelt (eigener Eintrag)");
ok(!!task("T1")?.completedAt, "Erledigungs-Anker erst mit der Bestätigung gestempelt");

seedAsMemberReported();
res = handleTaskApprovalDecision(
  { _t: "task_approval_decision", taskId: "T1", senderDeviceId: I1, memberDeviceId: "M1", decision: "rejected", updatedAt: fresh() },
  I1,
);
ok(res === true, "Ablehnung vom Urheber → geht durch");
ok(member("T1", "M1")?.status === "open" && member("T1", "M1")?.pendingApproval === undefined,
  "abgelehnt: wieder offen, Schwebe geräumt (Ping-Pong möglich)");
ok(task("T1")?.status === "open", "Master-Status wieder offen");

// ── 3. Meldung empfangen (Urheber-Seite) ────────────────────────────────────
console.log("\n── task_approval_report (Empfang beim Urheber) ──");
seedAsOwner();
res = handleTaskApprovalReport(
  { _t: "task_approval_report", taskId: "T2", deviceId: A1, name: "Anna", reportedAt: fresh(), updatedAt: fresh() },
  A1,
);
ok(res === true, "Meldung von A1 über eigenen Kanal → angenommen");
ok(!!member("T2", A1)?.pendingApproval, "A1-Eintrag trägt die Schwebe");
ok(member("T2", A1)?.status === "open", "A1-Status bleibt offen (nur gemeldet)");

res = handleTaskApprovalReport(
  { _t: "task_approval_report", taskId: "T2", deviceId: A1, name: "Anna", reportedAt: fresh(), updatedAt: fresh() },
  "E1",
);
ok(res === false, "E1 fälscht Meldung für A1 → abgewiesen");

seedAsOwner();
res = applyRemoteApprovalReport("T2", { deviceId: A1, name: "Anna", updatedAt: OLD }, { reportedAt: OLD }, A1);
ok(res === false, "LWW: veraltete Meldung (Stempel nicht jünger) → verworfen");

localStorage.setItem(TASKS_KEY, JSON.stringify([{
  id: "T3", title: "Normale Aufgabe", status: "open", createdAt: OLD, updatedAt: OLD,
  invitedBy: "M1",
  invitedMembers: [
    { deviceId: "M1", name: "Ich", status: "open", updatedAt: OLD },
    { deviceId: A1, name: "Anna", status: "open", updatedAt: OLD },
  ],
}]));
res = applyRemoteApprovalReport("T3", { deviceId: A1, name: "Anna", updatedAt: fresh() }, { reportedAt: fresh() }, A1);
ok(res === false, "Aufgabe ohne Freigabe-Schalter: keine Schwebe erzeugbar");

// ── 4. HÄRTUNG: direktes done wird verworfen ────────────────────────────────
console.log("\n── Härtung: task_status_update/list_item_status done ──");
seedAsOwner();
res = handleTaskStatusUpdate(
  { _t: "task_status_update", taskId: "T2", deviceId: A1, name: "Anna", status: "done", updatedAt: fresh() },
  A1,
);
ok(res === false, "Mitglied schickt direktes done auf Freigabe-Aufgabe → verworfen (Umgehung zu)");
ok(member("T2", A1)?.status === "open", "A1-Status bleibt offen");

res = handleTaskStatusUpdate(
  { _t: "task_status_update", taskId: "T2", deviceId: A1, name: "Anna", status: "snoozed", updatedAt: fresh() },
  A1,
);
ok(res === true && member("T2", A1)?.status === "snoozed", "snoozed bleibt frei (kein Erledigt-Behaupten)");

res = handleTaskListItemStatus(
  { _t: "task_list_item_status", listId: "L1", taskId: "T2", deviceId: A1, name: "Anna", status: "done", updatedAt: fresh() },
  A1,
);
ok(res === false, "gleiche Härtung auf dem Listen-Item-Weg");

seedAsMember();
res = handleTaskStatusUpdate(
  { _t: "task_status_update", taskId: "T1", deviceId: I1, name: "Inviter", status: "done", updatedAt: fresh() },
  I1,
);
ok(res === true && member("T1", I1)?.status === "done",
  "der Urheber selbst hakt SEINE Aufgabe direkt ab → geht durch (bestätigt sich nicht selbst)");

// ── 5. Entscheidung des Urhebers (lokal) ────────────────────────────────────
console.log("\n── decideLocalApproval ──");
seedAsOwner();
handleTaskApprovalReport(
  { _t: "task_approval_report", taskId: "T2", deviceId: A1, name: "Anna", reportedAt: fresh(), updatedAt: fresh() },
  A1,
);
updated = decideLocalApproval("T2", A1, "approved");
ok(!!updated, "Bestätigung einer schwebenden Meldung");
ok(member("T2", A1)?.status === "done" && member("T2", A1)?.pendingApproval === undefined,
  "A1 ist bestätigt erledigt, Schwebe geräumt");
ok(task("T2")?.status === "open", "eigener Status des Urhebers bleibt unberührt");
updated = decideLocalApproval("T2", A1, "approved");
ok(updated === undefined, "Doppel-Entscheidung ohne Schwebe → no-op");

seedAsOwner();
handleTaskApprovalReport(
  { _t: "task_approval_report", taskId: "T2", deviceId: A1, name: "Anna", reportedAt: fresh(), updatedAt: fresh() },
  A1,
);
updated = decideLocalApproval("T2", A1, "rejected");
ok(member("T2", A1)?.status === "open" && member("T2", A1)?.pendingApproval === undefined,
  "Ablehnung: A1 wieder offen, Schwebe geräumt");

// ── 6. Invite-Merge wischt frische Meldung nicht weg ────────────────────────
// Direkt geseedet (kontrollierte Stempel), damit der Vergleich nicht gegen die
// echte nowIso()-Zeit des Urheber-Bumps läuft. A1 hat eine schwebende Meldung
// mit mittlerem Stempel; der Sender-Edit-Invite trägt einen NEUEREN Task-Stempel
// (Titel gewinnt) aber einen ÄLTEREN A1-Member-Stempel (Meldung bleibt).
console.log("\n── applyReceivedInvite bewahrt jüngere Schwebe ──");
const T_MID = "2026-03-01T00:00:00.000Z";
const T_LATE = "2026-04-01T00:00:00.000Z";
localStorage.setItem(TASKS_KEY, JSON.stringify([{
  id: "T2", title: "Rasen mähen", status: "open", createdAt: OLD, updatedAt: T_MID,
  requiresApproval: true, invitedBy: "M1",
  invitedMembers: [
    { deviceId: "M1", name: "Ich", status: "open", updatedAt: OLD },
    { deviceId: A1, name: "Anna", status: "open", updatedAt: T_MID, pendingApproval: { reportedAt: T_MID } },
    { deviceId: "E1", name: "Emil", status: "open", updatedAt: OLD },
  ],
}]));
applyReceivedInvite({
  id: "T2", title: "Rasen mähen (edit)", status: "open", createdAt: OLD, updatedAt: T_LATE,
  requiresApproval: true, invitedBy: "M1",
  invitedMembers: [
    { deviceId: "M1", name: "Ich", status: "open", updatedAt: OLD },
    { deviceId: A1, name: "Anna", status: "open", updatedAt: OLD },
    { deviceId: "E1", name: "Emil", status: "open", updatedAt: OLD },
  ],
}, "M1", "Ich", "M1", true);
ok(!!member("T2", A1)?.pendingApproval, "Member-LWW: frische Meldung überlebt den älteren Invite-Stand");
ok(task("T2")?.title === "Rasen mähen (edit)", "Inhalt folgt trotzdem dem jüngeren Sender-Edit");

// ── 7. HÄRTUNG: task_invite umgeht die Freigabe NICHT ───────────────────────
// Der neue Guard schließt den ungebundenen Invite-Weg (Sicherheits-Review):
// ein manipulierter Mitglieder-Client darf über einen gefälschten task_invite
// weder seinen Status auf done heben noch den Urheber wechseln noch die Pflicht
// abschalten. Nur das Urheber-Konto (kanal-gebunden) darf das.
console.log("\n── Härtung: task_invite-Umgehung ──");

// 7a. Angreifer-Mitglied E1 schickt Invite mit eigenem done → verworfen.
seedAsMember(); // invitedBy=I1, ich=M1 Mitglied, E1 Mitglied
handleTaskInvite({
  _t: "task_invite", taskId: "T1", senderDeviceId: "E1", senderName: "Emil",
  task: {
    id: "T1", title: "Zimmer aufräumen", status: "open", createdAt: OLD, updatedAt: fresh(),
    requiresApproval: true, invitedBy: I1,
    invitedMembers: [
      { deviceId: I1, name: "Inviter", status: "open", updatedAt: OLD },
      { deviceId: "M1", name: "Ich", status: "open", updatedAt: OLD },
      { deviceId: "E1", name: "Emil", status: "done", updatedAt: fresh() },
    ],
  },
  members: [],
}, "M1", "Ich", "E1");
ok(member("T1", "E1")?.status === "open", "E1 kann sich per task_invite nicht selbst auf done heben (Guard greift)");

// 7b. Angreifer setzt sich per Invite als Urheber (invitedBy=E1) → verworfen.
handleTaskInvite({
  _t: "task_invite", taskId: "T1", senderDeviceId: "E1", senderName: "Emil",
  task: {
    id: "T1", title: "Zimmer aufräumen", status: "open", createdAt: OLD, updatedAt: fresh(),
    requiresApproval: true, invitedBy: "E1",
    invitedMembers: (loadTasks().find((t) => t.id === "T1")?.invitedMembers) ?? [],
  },
  members: [],
}, "M1", "Ich", "E1");
ok(task("T1")?.invitedBy === I1, "invitedBy bleibt beim etablierten Urheber (kein Angreifer-Wechsel)");

// 7c. Angreifer schaltet per Invite die Pflicht ab (kein requiresApproval) → bleibt an.
handleTaskInvite({
  _t: "task_invite", taskId: "T1", senderDeviceId: "E1", senderName: "Emil",
  task: {
    id: "T1", title: "Zimmer aufräumen", status: "open", createdAt: OLD, updatedAt: fresh(),
    invitedBy: I1,
    invitedMembers: (loadTasks().find((t) => t.id === "T1")?.invitedMembers) ?? [],
  },
  members: [],
}, "M1", "Ich", "E1");
ok(task("T1")?.requiresApproval === true, "requiresApproval bleibt an (kein Angreifer-Abschalten)");
// Danach greift der done-Guard weiter: E1 kann kein direktes done durchbringen.
ok(handleTaskStatusUpdate(
  { _t: "task_status_update", taskId: "T1", deviceId: "E1", name: "Emil", status: "done", updatedAt: fresh() },
  "E1",
) === false, "done-Guard nach dem Abschalt-Versuch weiterhin aktiv");

// 7d. Der ECHTE Urheber (kanal-gebunden über sein Zweitgerät I2) darf per Invite done tragen.
handleTaskInvite({
  _t: "task_invite", taskId: "T1", senderDeviceId: I1, senderName: "Inviter",
  task: {
    id: "T1", title: "Zimmer aufräumen", status: "open", createdAt: OLD, updatedAt: fresh(),
    requiresApproval: true, invitedBy: I1,
    invitedMembers: [
      { deviceId: I1, name: "Inviter", status: "open", updatedAt: OLD },
      { deviceId: "M1", name: "Ich", status: "open", updatedAt: OLD },
      { deviceId: "E1", name: "Emil", status: "done", updatedAt: fresh() },
    ],
  },
  members: [],
}, "M1", "Ich", I2);
ok(member("T1", "E1")?.status === "done", "Urheber-Invite (über Zweitgerät I2) darf done tragen — legitimer Edit nach Bestätigung");

// ── WIEDERKEHRENDE Freigabe-Aufgabe — pro Vorkommen (11.24) ──────────────────
function seedRecurringOwner() {
  localStorage.setItem(TASKS_KEY, JSON.stringify([{
    id: "T3", title: "Bett machen", status: "open", createdAt: OLD, updatedAt: OLD,
    requiresApproval: true, recurrence: "FREQ=DAILY", invitedBy: "M1",
    invitedMembers: [
      { deviceId: "M1", name: "Ich", status: "open", updatedAt: OLD },
      { deviceId: A1, name: "Anna", status: "open", updatedAt: OLD },
    ],
  }]));
}
seedRecurringOwner();
applyRemoteApprovalReport("T3", { deviceId: A1, name: "Anna", updatedAt: fresh() }, { reportedAt: fresh() }, A1, "2026-06-15");
ok(!!member("T3", A1)?.pendingApprovals?.["2026-06-15"], "wiederkehrend: Meldung → pendingApprovals[Vorkommen]");
ok(!member("T3", A1)?.pendingApproval, "wiederkehrend: Einzel-Slot pendingApproval bleibt leer");
applyRemoteApprovalReport("T3", { deviceId: A1, name: "Anna", updatedAt: fresh() }, { reportedAt: fresh() }, A1, "2026-06-16");
ok(!!member("T3", A1)?.pendingApprovals?.["2026-06-15"] && !!member("T3", A1)?.pendingApprovals?.["2026-06-16"], "zwei Vorkommen schweben gleichzeitig (kein Wholesale-Verlust)");
decideLocalApproval("T3", A1, "approved", "2026-06-15");
ok(!!member("T3", A1)?.approvedDates?.["2026-06-15"], "Bestätigung stempelt approvedDates[Montag]");
ok(!member("T3", A1)?.pendingApprovals?.["2026-06-15"], "bestätigtes Vorkommen ist nicht mehr in Schwebe");
ok(!!member("T3", A1)?.pendingApprovals?.["2026-06-16"], "Dienstag bleibt unabhängig in Schwebe");
ok(!task("T3").completedDates, "completedDates bleibt LEER (Bestätigt-Stand lebt in approvedDates)");
decideLocalApproval("T3", A1, "rejected", "2026-06-16");
ok(!member("T3", A1)?.pendingApprovals?.["2026-06-16"] && !member("T3", A1)?.approvedDates?.["2026-06-16"], "Ablehnung räumt nur die Schwebe des Vorkommens");
ok(!!member("T3", A1)?.approvedDates?.["2026-06-15"], "Montag bleibt bestätigt");
// Einmalige Aufgabe ist unberührt (kein occDate → Einzel-Slot)
seedAsOwner();
applyRemoteApprovalReport("T2", { deviceId: A1, name: "Anna", updatedAt: fresh() }, { reportedAt: fresh() }, A1);
ok(!!member("T2", A1)?.pendingApproval && !member("T2", A1)?.pendingApprovals, "einmalig: weiterhin Einzel-Slot, keine Vorkommens-Map");

// ── Rückzug einer Vorkommens-Meldung (P8-3) ─────────────────────────────────
console.log("── wiederkehrend: Meldung eines Vorkommens zurückziehen ──");
// Mitglied-Seite: pending[Mo] + pending[Di] geseedet, der Tap auf Montag räumt
// nur Montag.
seedAsMember({ recurrence: "FREQ=DAILY" });
{
  const all = loadTasks();
  const me = all[0].invitedMembers.find((m) => m.deviceId === "M1");
  me.pendingApprovals = { "2026-06-15": { reportedAt: OLD }, "2026-06-16": { reportedAt: OLD } };
  localStorage.setItem(TASKS_KEY, JSON.stringify(all));
}
setLocalMemberStatus("T1@2026-06-15", "M1", "Ich", "open");
ok(!member("T1", "M1")?.pendingApprovals?.["2026-06-15"], "Rückzug räumt die Schwebe des Vorkommens");
ok(!!member("T1", "M1")?.pendingApprovals?.["2026-06-16"], "das andere Vorkommen bleibt gemeldet");
// Urheber-Seite: das `open` des Mitglieds räumt seine Meldung — nur wenn es
// jünger ist als die Meldung.
seedRecurringOwner();
const repAt = fresh();
applyRemoteApprovalReport("T3", { deviceId: A1, name: "Anna", updatedAt: repAt }, { reportedAt: repAt }, A1, "2026-06-15");
ok(handleTaskStatusUpdate({ _t: "task_status_update", taskId: "T3", deviceId: A1, name: "Anna", status: "open", updatedAt: OLD, date: "2026-06-15" }, A1),
  "älteres open kommt an");
ok(!!member("T3", A1)?.pendingApprovals?.["2026-06-15"], "ein open ÄLTER als die Meldung räumt sie nicht");
handleTaskStatusUpdate({ _t: "task_status_update", taskId: "T3", deviceId: A1, name: "Anna", status: "open", updatedAt: fresh(), date: "2026-06-15" }, A1);
ok(!member("T3", A1)?.pendingApprovals?.["2026-06-15"], "Rückzug des Mitglieds räumt pendingApprovals[Vorkommen] beim Urheber");
const lateAt = "2026-02-01T00:00:01.000Z";
applyRemoteApprovalReport("T3", { deviceId: A1, name: "Anna", updatedAt: lateAt }, { reportedAt: lateAt }, A1, "2026-06-15");
ok(!member("T3", A1)?.pendingApprovals?.["2026-06-15"], "eine verspätete ältere Meldung bleibt zurückgezogen");
applyRemoteApprovalReport("T3", { deviceId: A1, name: "Anna", updatedAt: fresh() }, { reportedAt: fresh() }, A1, "2026-06-15");
ok(!!member("T3", A1)?.pendingApprovals?.["2026-06-15"], "neue Meldung danach kommt wieder an");

// ── Sub-Merge + Urheber-Guard der Vorkommens-Maps (Sicherheit) ───────────────
// Lokal: I1 Urheber, A1 hat pending[Mo] + approved[Di]; ICH (M1) bin Mitglied.
localStorage.setItem(TASKS_KEY, JSON.stringify([{
  id: "T4", title: "Abwasch", status: "open", createdAt: OLD, updatedAt: OLD,
  requiresApproval: true, recurrence: "FREQ=DAILY", invitedBy: I1,
  invitedMembers: [
    { deviceId: I1, name: "Inviter", status: "open", updatedAt: OLD },
    { deviceId: A1, name: "Anna", status: "open", updatedAt: OLD, pendingApprovals: { "2026-06-15": { reportedAt: OLD } }, approvedDates: { "2026-06-16": OLD } },
    { deviceId: "M1", name: "Ich", status: "open", updatedAt: OLD },
  ],
}]));
const incomingT4 = (senderApproved) => ({
  id: "T4", title: "Abwasch", status: "open", createdAt: OLD, updatedAt: fresh(),
  requiresApproval: true, recurrence: "FREQ=DAILY", invitedBy: I1,
  invitedMembers: [
    { deviceId: I1, name: "Inviter", status: "open", updatedAt: OLD },
    { deviceId: A1, name: "Anna", status: "open", updatedAt: fresh(), approvedDates: senderApproved },
    { deviceId: "M1", name: "Ich", status: "open", updatedAt: OLD },
  ],
});
// Urheber-Invite (I1) bringt approved[Mi] — Union, lokale Maps bleiben erhalten.
applyReceivedInvite(incomingT4({ "2026-06-17": fresh() }), "M1", "Ich", I1, true);
ok(!!member("T4", A1)?.approvedDates?.["2026-06-16"] && !!member("T4", A1)?.approvedDates?.["2026-06-17"], "Urheber-Invite: approvedDates werden per Schlüssel UNIONIERT");
ok(!!member("T4", A1)?.pendingApprovals?.["2026-06-15"], "Invite überschreibt laufende pendingApprovals NICHT (Sub-Merge)");
// Nicht-Urheber-Invite (E1) will approved[Do] einschleusen → ABGEWIESEN.
applyReceivedInvite(incomingT4({ "2026-06-18": fresh() }), "M1", "Ich", "E1", false);
ok(!member("T4", A1)?.approvedDates?.["2026-06-18"], "Nicht-Urheber kann approvedDates NICHT wachsen lassen (Härtung)");

// ── Foto-Beweis: Empfänger je PERSON, nicht je hinterlegter Kennung (1681) ───
// Die Aufgabe kennt vom Urheber nur I1. Er darf aber an I2 entscheiden, und
// dort muss das Foto auch liegen — also muss I2 im Fanout stehen. E1 hat keine
// belegte Liste und bleibt genau er selbst (Anker fällt nie weg, P16).
console.log("── Foto-Beweis: Fanout an alle belegten Geräte ──");
{
  const { announceAttachment } = await import("../src/app/lib/group-attachments.ts");
  const fired = [];
  const prevDispatch = globalThis.dispatchEvent;
  globalThis.dispatchEvent = (ev) => { if (ev?.type === "aregoland-send-attachment") fired.push(ev.detail); return true; };
  announceAttachment("att-proof", { dataUrl: "data:image/jpeg;base64,AAAA", mime: "image/jpeg", groupId: "T1", scope: "task" }, [I1, "E1"]);
  globalThis.dispatchEvent = prevDispatch;
  const to = fired[0]?.recipientDeviceIds ?? [];
  ok(fired.length === 1 && to.includes(I1), "Anker: die hinterlegte Urheber-Kennung bleibt Ziel");
  ok(to.includes(I2), "Zweitgerät des Urhebers (belegt) bekommt das Foto mit");
  ok(to.includes("E1") && to.length === 3, "unbelegtes Mitglied: genau sein Anker, nichts dazuerfunden");
  ok(!to.includes(A2), "fremdes Zweitgerät (nicht adressiert) steht NICHT im Ziel");
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log(failed === 0 ? "\nAlle Freigabe-Tests grün." : `\n${failed} Test(s) rot.`);
process.exit(failed === 0 ? 0 : 1);
