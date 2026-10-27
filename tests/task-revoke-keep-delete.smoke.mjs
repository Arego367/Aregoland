// Geteilte EINZEL-Aufgabe loeschen / Mitglied entfernen — Behalten/Loeschen (817g).
//
// Loescht der Ersteller A eine geteilte Aufgabe (oder wirft ein Mitglied raus),
// verschwindet sie beim Mitglied NICHT mehr hart (frueheres Verhalten), sondern
// wird entscheidungs-offen markiert (`Task.revoked`) → Banner mit 'Behalten'
// (eigene, entkoppelte Aufgabe) / 'Loeschen' (lokal weg + Tombstone). Dasselbe
// Modell wie bei Listen (817b), nur fuer die einzelne Aufgabe.
//
// Laeuft als:  npx tsx tests/task-revoke-keep-delete.smoke.mjs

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
const { handleTaskInviteRevoke, handleTaskInvite } =
  await import("../src/app/lib/task-invitations.ts");
const { loadTasks, removeTask, keepRevokedTask, deleteRevokedTask, TASKS_KEY } =
  await import("../src/app/lib/tasks.ts");
const { isResurrection } = await import("../src/app/lib/device-sync-tombstones.ts");
const { POT_TASK, initTasksSync } = await import("../src/app/lib/tasks-sync.ts");

// Sync-Toepfe registrieren (im App-Start durch initTasksSync), damit
// removeTaskInternal/removeTask die Loesch-Notizen (Tombstones) wirklich setzen.
initTasksSync();

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── Feste Welt ───────────────────────────────────────────────────────────────
// Alices (A1) geteilte Aufgabe T, Mitglieder Bob (B1) + Carol (C1).
const OLD = "2026-01-01T00:00:00.000Z";
const NEW = "2026-06-01T00:00:00.000Z";
const members = [
  { deviceId: "A1", name: "Alice", status: "open", updatedAt: OLD },
  { deviceId: "B1", name: "Bob", status: "open", updatedAt: OLD },
  { deviceId: "C1", name: "Carol", status: "open", updatedAt: OLD },
];
const taskT = (extra = {}) => ({
  id: "T", title: "Alices Aufgabe", status: "open", createdAt: OLD, updatedAt: OLD,
  invitedMembers: members, invitedBy: "A1", ...extra,
});

/** Bobs Geraet: die eingeladene Aufgabe T (Ersteller A1). */
function seedMember() {
  store.clear();
  sent.length = 0;
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "B1", displayName: "Bob" }));
  localStorage.setItem(TASKS_KEY, JSON.stringify([taskT()]));
}

/** Alices Geraet (Erstellerin): die eigene geteilte Aufgabe. */
function seedOwner() {
  store.clear();
  sent.length = 0;
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "A1", displayName: "Alice" }));
  localStorage.setItem(TASKS_KEY, JSON.stringify([taskT()]));
}

const find = () => loadTasks().find((t) => t.id === "T");
const revokeDeleted = { _t: "task_invite_revoke", taskId: "T", senderDeviceId: "A1", origin: "deleted", deletedAt: NEW };

// ── Empfang: der Ersteller loescht → entscheidungs-offen, NICHT hart geloescht ─
seedMember();
ok(handleTaskInviteRevoke(revokeDeleted, "A1") === true, "Bob nimmt den Rueckzug des Erstellers an");
ok(!!find(), "Die Aufgabe bleibt erhalten — nicht still geloescht");
ok(find()?.revoked?.origin === "deleted", "Die Aufgabe ist als 'vom Ersteller geloescht' markiert");

// ── Empfang: der Ersteller wirft mich raus (origin removed) ─────────────────
seedMember();
ok(handleTaskInviteRevoke({ ...revokeDeleted, origin: "removed" }, "A1") === true, "Bob nimmt den Rauswurf an");
ok(find()?.revoked?.origin === "removed", "Die Aufgabe ist als 'du wurdest entfernt' markiert");

// ── Empfang ohne origin (Alt-Sender) → als 'deleted' behandelt ──────────────
seedMember();
handleTaskInviteRevoke({ _t: "task_invite_revoke", taskId: "T", senderDeviceId: "A1", deletedAt: NEW }, "A1");
ok(find()?.revoked?.origin === "deleted", "Rueckzug ohne origin-Feld gilt als 'deleted'");

// ── Sicherheit: ein Mitglied (Carol) kann die Aufgabe nicht zurueckziehen ────
seedMember();
ok(handleTaskInviteRevoke({ ...revokeDeleted, senderDeviceId: "C1" }, "C1") === false, "Carol (Mitglied) kann die Aufgabe nicht zurueckziehen");
ok(!find()?.revoked, "Nach dem Fremd-Rueckzug bleibt die Aufgabe unmarkiert");

// ── Sicherheit: behaupteter Absender A1 ueber Carols Kanal ──────────────────
seedMember();
ok(handleTaskInviteRevoke({ ...revokeDeleted, senderDeviceId: "A1" }, "C1") === false, "Behaupteter Absender A1 ueber Carols Kanal wird abgewiesen");

// ── Idempotenz ──────────────────────────────────────────────────────────────
seedMember();
handleTaskInviteRevoke(revokeDeleted, "A1");
const firstAt = find()?.revoked?.at;
ok(handleTaskInviteRevoke(revokeDeleted, "A1") === true, "Zweiter identischer Rueckzug ist idempotent");
ok(find()?.revoked?.at === firstAt, "Zustand bleibt beim zweiten Rueckzug unveraendert");

// ── Behalten: Aufgabe wird eigene, entkoppelte Kopie ────────────────────────
seedMember();
handleTaskInviteRevoke(revokeDeleted, "A1");
keepRevokedTask("T");
ok(!!find() && !find()?.revoked, "Nach 'Behalten' verschwindet der Banner");
ok(!find()?.invitedBy && !find()?.invitedMembers, "Nach 'Behalten' ist die Aufgabe entkoppelt (nicht mehr geteilt)");

// ── Behalten-Haertung: nachzuegelnder Invite re-teilt die behaltene Aufgabe NICHT
seedMember();
handleTaskInviteRevoke(revokeDeleted, "A1");
keepRevokedTask("T");
handleTaskInvite({ _t: "task_invite", taskId: "T", task: taskT({ updatedAt: OLD }), senderDeviceId: "A1", senderName: "Alice" }, "B1", "Bob", "A1");
ok(!find()?.invitedBy && !find()?.invitedMembers, "Behalten ueberlebt einen nachzuegelnden Invite — nicht wieder geteilt");

// ── Loeschen: lokal weg + Tombstone gegen Wiederbelebung ────────────────────
seedMember();
handleTaskInviteRevoke(revokeDeleted, "A1");
deleteRevokedTask("T");
ok(!find(), "Nach 'Loeschen' ist die Aufgabe weg");
ok(isResurrection(POT_TASK, "T", Date.parse(OLD)), "Tombstone auf der Aufgabe — ein alter Invite prallt ab");
handleTaskInvite({ _t: "task_invite", taskId: "T", task: taskT({ updatedAt: OLD }), senderDeviceId: "A1", senderName: "Alice" }, "B1", "Bob", "A1");
ok(!find(), "Ein nachzuegelnder Invite belebt die geloeschte Aufgabe nicht wieder");

// ── Sendeseite: der Ersteller loescht → Rueckzug (deleted) an die Mitglieder ─
seedOwner();
removeTask("T");
const rv = lastSent("aregoland-send-task-invite-revoke");
ok(rv?.msg?._t === "task_invite_revoke" && rv?.msg?.origin === "deleted", "Der Ersteller schickt einen Rueckzug mit origin deleted");
ok(rv?.recipientDeviceIds?.includes("B1") && rv?.recipientDeviceIds?.includes("C1"), "Der Rueckzug geht an alle Mitglieder");
ok(!rv?.recipientDeviceIds?.includes("A1"), "Der Rueckzug geht NICHT an das eigene Geraet");
ok(!find(), "Beim Ersteller ist die eigene Aufgabe weg (harter Loesch-Pfad des Erstellers unveraendert)");

console.log(failed === 0 ? "\nAlle Pruefungen bestanden." : `\n${failed} Pruefung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
