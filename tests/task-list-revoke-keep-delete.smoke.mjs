// Geteilte Liste loeschen / Mitglied entfernen — Behalten/Loeschen-Modell (817b).
//
// Loescht der Ersteller A eine geteilte Liste (oder wirft ein Mitglied raus),
// verschwindet sie beim Mitglied NICHT still. Der `task_list_invite_revoke`
// markiert die Liste als entscheidungs-offen (`revoked`) → Banner mit
// 'Behalten' (eigene, entkoppelte Kopie) / 'Loeschen' (lokal weg + Tombstone).
// Nur der etablierte Ersteller darf zurueckziehen (konto-gebunden geprueft) —
// ein Mitglied kann die Liste nicht bei allen als geloescht markieren.
//
// Laeuft als:  npx tsx tests/task-list-revoke-keep-delete.smoke.mjs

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (typeof globalThis.Event !== "function") {
  globalThis.Event = class Event { constructor(type) { this.type = type; } };
}

// Ausgehende P2P-Pakete (Window-Events) abfangen.
const sent = [];
globalThis.dispatchEvent = (ev) => { sent.push(ev); return true; };
const lastSent = (type) => [...sent].reverse().find((e) => e.type === type)?.detail;

// 3897b: card 5's task store runs in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { handleTaskListInviteRevoke, handleTaskListInvite } =
  await import("../src/app/lib/task-invitations.ts");
const {
  loadTaskLists, loadTasks, keepRevokedList, deleteRevokedList,
  removeTaskList, setListMembers, TASKS_KEY, TASK_LISTS_KEY,
} = await import("../src/app/lib/tasks.ts");
const { isResurrection } = await import("../src/app/lib/device-sync-tombstones.ts");
const { POT_TASK, POT_TASK_LIST, initTasksSync } = await import("../src/app/lib/tasks-sync.ts");

// Sync-Toepfe am Verteiler registrieren (im App-Start durch initTasksSync), damit
// syncRemove die Loesch-Notizen (Tombstones) wirklich setzt — sonst prueft der
// Test den Loesch-Pfad ohne den Wiederbelebungs-Schutz.
initTasksSync();

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── Feste Welt ───────────────────────────────────────────────────────────────
// Alices (A1) geteilte Liste L1, Mitglieder Bob (B1) und Carol (C1).
//   X = Alices Eintrag (Urheber A1), Y = Bobs Eintrag (Urheber B1)
const OLD = "2026-01-01T00:00:00.000Z";
const NEW = "2026-06-01T00:00:00.000Z";

const members = [
  { deviceId: "A1", name: "Alice", status: "open", updatedAt: OLD },
  { deviceId: "B1", name: "Bob", status: "open", updatedAt: OLD },
  { deviceId: "C1", name: "Carol", status: "open", updatedAt: OLD },
];
const listMembers = [
  { deviceId: "A1", name: "Alice", role: "editor" },
  { deviceId: "B1", name: "Bob", role: "editor" },
  { deviceId: "C1", name: "Carol", role: "editor" },
];
const itemX = { id: "X", title: "Alices Eintrag", status: "open", listId: "L1", createdAt: OLD, updatedAt: OLD, invitedMembers: members, invitedBy: "A1" };
const itemY = { id: "Y", title: "Bobs Eintrag", status: "open", listId: "L1", createdAt: OLD, updatedAt: OLD, invitedMembers: members, invitedBy: "B1" };

/** Bobs Geraet: die eingeladene Liste L1 (Eigentuemer A1) + beide Items. */
function seedMember() {
  store.clear();
  sent.length = 0;
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "B1", displayName: "Bob" }));
  localStorage.setItem(TASKS_KEY, JSON.stringify([itemX, itemY]));
  localStorage.setItem(TASK_LISTS_KEY, JSON.stringify([
    { id: "L1", title: "Einkauf", createdAt: OLD, updatedAt: OLD, invitedMembers: listMembers, invitedBy: "A1" },
  ]));
}

/** Alices Geraet (Erstellerin): eigene geteilte Liste ohne `invitedBy`. */
function seedOwner() {
  store.clear();
  sent.length = 0;
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "A1", displayName: "Alice" }));
  localStorage.setItem(TASKS_KEY, JSON.stringify([itemX]));
  localStorage.setItem(TASK_LISTS_KEY, JSON.stringify([
    { id: "L1", title: "Einkauf", createdAt: OLD, updatedAt: OLD, invitedMembers: listMembers },
  ]));
}

const list = () => loadTaskLists().find((l) => l.id === "L1");
const listItems = () => loadTasks().filter((t) => t.listId === "L1");
const revokeDeleted = { _t: "task_list_invite_revoke", listId: "L1", senderDeviceId: "A1", origin: "deleted", deletedAt: NEW };

// ── Empfang: der Ersteller loescht → entscheidungs-offen, NICHTS verschwindet ─
seedMember();
ok(handleTaskListInviteRevoke(revokeDeleted, "A1") === true, "Bob nimmt den Listen-Rueckzug des Erstellers an");
ok(!!list(), "Die Liste bleibt erhalten — nicht still geloescht");
ok(list()?.revoked?.origin === "deleted", "Die Liste ist als 'vom Ersteller geloescht' markiert");
ok(listItems().length === 2, "Beide Items bleiben unangetastet (keine Geisterliste)");

// ── Empfang: der Ersteller wirft mich raus ──────────────────────────────────
seedMember();
ok(handleTaskListInviteRevoke({ ...revokeDeleted, origin: "removed" }, "A1") === true, "Bob nimmt den Rauswurf an");
ok(list()?.revoked?.origin === "removed", "Die Liste ist als 'du wurdest entfernt' markiert");
ok(listItems().length === 2, "Auch beim Rauswurf bleiben die Items zunaechst erhalten");

// ── Sicherheit: ein MITGLIED kann die Liste nicht bei mir zurueckziehen ──────
// Carol sendet ehrlich ueber ihren Kanal, ist aber nicht die Erstellerin.
seedMember();
ok(handleTaskListInviteRevoke({ ...revokeDeleted, senderDeviceId: "C1" }, "C1") === false, "Ein Mitglied (Carol) kann die Liste nicht zurueckziehen");
ok(!list()?.revoked, "Nach dem Fremd-Rueckzug bleibt die Liste unmarkiert");

// ── Sicherheit: behaupteter Absender A1 ueber einen fremden Kanal (C1) ───────
seedMember();
ok(handleTaskListInviteRevoke({ ...revokeDeleted, senderDeviceId: "A1" }, "C1") === false, "Behaupteter Absender A1 ueber Carols Kanal wird abgewiesen");
ok(!list()?.revoked, "Ungebundener Rueckzug aendert nichts");

// ── Unbekannte Liste: kein lokaler Treffer → No-Op ──────────────────────────
seedMember();
ok(handleTaskListInviteRevoke({ ...revokeDeleted, listId: "NOPE" }, "A1") === false, "Rueckzug fuer eine unbekannte Liste tut nichts");

// ── Idempotenz: ein zweiter identischer Rueckzug aendert nichts ─────────────
seedMember();
handleTaskListInviteRevoke(revokeDeleted, "A1");
const firstAt = list()?.revoked?.at;
ok(handleTaskListInviteRevoke(revokeDeleted, "A1") === true, "Zweiter identischer Rueckzug ist idempotent (kein Fehler)");
ok(list()?.revoked?.at === firstAt && list()?.revoked?.origin === "deleted", "Der Zustand bleibt beim zweiten Rueckzug unveraendert");

// ── Behalten: Liste + Items werden zur eigenen, entkoppelten Kopie ──────────
seedMember();
handleTaskListInviteRevoke(revokeDeleted, "A1");
keepRevokedList("L1");
ok(!!list() && !list()?.revoked, "Nach 'Behalten' verschwindet der Banner");
ok(!list()?.invitedBy && !list()?.invitedMembers, "Nach 'Behalten' ist die Liste entkoppelt (nicht mehr geteilt)");
ok(listItems().length === 2, "Nach 'Behalten' bleiben die Items erhalten");
ok(listItems().every((t) => !t.invitedBy && !t.invitedMembers), "Nach 'Behalten' sind auch die Items entkoppelt (meine eigenen)");

// ── Behalten-Härtung: ein NACHZÜGELNDER Invite MIT Items re-teilt das behaltene
//    (entkoppelte) Item NICHT. Sonst trüge es wieder Mitglieder und ein späteres
//    Abhaken schickte einen Status-Ping an ein längst zurückgezogenes Ex-Mitglied.
seedMember();
handleTaskListInviteRevoke(revokeDeleted, "A1");
keepRevokedList("L1");
handleTaskListInvite(
  { _t: "task_list_invite", listId: "L1", senderDeviceId: "A1", senderName: "Alice",
    list: { id: "L1", title: "Einkauf", createdAt: OLD, updatedAt: OLD, invitedMembers: listMembers, items: [itemX, itemY] } },
  "B1", "Bob", "A1",
);
ok(listItems().length === 2 && listItems().every((t) => !t.invitedBy && !t.invitedMembers), "Behalten überlebt einen nachzügelnden Invite MIT Items — das behaltene Item wird nicht wieder geteilt");

// ── Loeschen: Liste + Items lokal weg + Tombstones gegen Wiederbelebung ─────
seedMember();
handleTaskListInviteRevoke(revokeDeleted, "A1");
deleteRevokedList("L1");
ok(!list(), "Nach 'Loeschen' ist die Liste weg");
ok(listItems().length === 0, "Nach 'Loeschen' sind auch die Items weg");
ok(isResurrection(POT_TASK_LIST, "L1", Date.parse(OLD)), "Tombstone auf der Liste — ein alter Invite prallt ab");
ok(isResurrection(POT_TASK, "X", Date.parse(OLD)), "Tombstone auf Item X");
ok(isResurrection(POT_TASK, "Y", Date.parse(OLD)), "Tombstone auf Item Y");

// Nachzuegelnder Invite mit altem Stand belebt die geloeschte Liste nicht wieder.
handleTaskListInvite(
  { _t: "task_list_invite", listId: "L1", senderDeviceId: "A1", senderName: "Alice",
    list: { id: "L1", title: "Einkauf", createdAt: OLD, updatedAt: OLD, invitedMembers: listMembers, items: [] } },
  "B1", "Bob", "A1",
);
ok(!list(), "Ein nachzuegelnder Invite belebt die geloeschte Liste nicht wieder");

// ── Sendeseite: der Ersteller loescht → Rueckzug an alle Mitglieder ─────────
seedOwner();
removeTaskList("L1");
const rvDel = lastSent("aregoland-send-task-list-invite-revoke");
ok(rvDel?.msg?._t === "task_list_invite_revoke" && rvDel?.msg?.origin === "deleted", "Der Ersteller schickt einen Listen-Rueckzug (origin deleted)");
ok(rvDel?.recipientDeviceIds?.includes("B1") && rvDel?.recipientDeviceIds?.includes("C1"), "Der Rueckzug geht an alle Mitglieder");
ok(!rvDel?.recipientDeviceIds?.includes("A1"), "Der Rueckzug geht NICHT an das eigene Geraet (Geraete-Sync macht das)");
ok(!loadTaskLists().find((l) => l.id === "L1"), "Beim Ersteller ist die Liste weg");
const exX = loadTasks().find((t) => t.id === "X");
ok(exX && !exX.listId && !exX.invitedMembers && !exX.invitedBy, "Das Ex-Item ist entkoppelt (privat, freistehend) — kein Weiter-Broadcast an Ex-Mitglieder");

// ── Sendeseite: der Ersteller wirft EIN Mitglied raus → nur an dieses ───────
seedOwner();
setListMembers("L1", [
  { deviceId: "A1", name: "Alice", role: "editor" },
  { deviceId: "B1", name: "Bob", role: "editor" },
]);
const rvRem = lastSent("aregoland-send-task-list-invite-revoke");
ok(rvRem?.msg?.origin === "removed", "Der Rauswurf schickt origin removed");
ok(rvRem?.recipientDeviceIds?.includes("C1") && !rvRem?.recipientDeviceIds?.includes("B1"), "Der Rauswurf geht NUR an das rausgeworfene Mitglied (C1), nicht an B1");

console.log(failed === 0 ? "\nAlle Pruefungen bestanden." : `\n${failed} Pruefung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
