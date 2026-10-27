// Austritt aus einer geteilten Aufgabe — der Rückzugs-blinde Re-Invite darf
// den Ausgetretenen nicht wieder hineinziehen (Folgefund der 3-Geräte-Abnahme
// zu „Rückzüge erreichen den Empfänger nicht").
//
// Der Fall: B tritt aus A's geteilter Aufgabe aus (`removeTask` → lokales
// Löschen + Lösch-Notiz via syncRemove + `task_invite_decline` an A). Bevor
// A den Austritt verarbeitet, bearbeitet A die Aufgabe — DayView schickt bei
// jedem Edit einen Re-Invite an ALLE aktuellen Mitglieder, mit frischem
// `updatedAt`. Der Wiederbelebungs-Schutz (`isResurrection`) wehrt bewusst nur
// ÄLTERE Stände ab — der jüngere Edit überholte die Lösch-Notiz regulär und
// drückte B die Aufgabe wieder rein.
//
// Unterscheidungs-Anker: MEIN Mitglieder-Eintrag im Paket. Ein Rückzugs-blinder
// Re-Invite trägt ihn UNVERÄNDERT ALT (der Sender kannte den Austritt nicht);
// eine bewusste Neu-Einladung (nach verarbeitetem Austritt war ich ausgetragen)
// legt ihn FRISCH an (`buildInvitedMembers`). Genau das prüft
// `applyReceivedInvite` jetzt zusätzlich zur Lösch-Notiz.
//
//   1) Austritt feuert den decline und hinterlässt die Lösch-Notiz
//   2) Nachzügler (älterer Content-Stand) bleibt draußen (Bestand)
//   3) Rückzugs-blinder Re-Invite (jüngerer Content, mein Eintrag alt) bleibt
//      draußen — DIE Resurrection aus der Abnahme
//   4) Bewusste Neu-Einladung (mein Eintrag frisch) kommt durch
//   5) Nach einem empfangenen Rückzug (`applyRemoteInviteRevoke`) hält
//      derselbe Anker auch einen jüngeren Alt-Invite draußen
//
// Läuft als:  npx tsx tests/task-decline-resurrection.smoke.mjs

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

// Ausgehende Events abfangen (decline/revoke-Versand).
const sent = [];
globalThis.dispatchEvent = (ev) => { sent.push(ev); return true; };
const lastSent = (type) => [...sent].reverse().find((e) => e.type === type)?.detail;

// 3897b: card 5's task store runs in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { removeTask, loadTasks, applyRemoteInviteRevoke, deleteRevokedTask, TASKS_KEY } = await import("../src/app/lib/tasks.ts");
const { handleTaskInvite } = await import("../src/app/lib/task-invitations.ts");
const { markTombstone, tombstonedAt } = await import("../src/app/lib/device-sync-tombstones.ts");
const { POT_TASK } = await import("../src/app/lib/tasks-sync.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── Feste Welt ───────────────────────────────────────────────────────────────
// A1 teilt Aufgabe T mit B1 (wir sind B1) und C1.
//
// Die Zeitpunkte stehen BEWUSST relativ zur echten Uhr, nie auf einem festen
// Kalender-Datum: die Lösch-Notiz (`markTombstone`) verfällt nach 180 Tagen, und
// `tombstonedAt` misst diese Frist gegen `Date.now()` — nicht gegen ein „Jetzt"
// von außen. Ein festes Datum wäre damit eine Zeitbombe: 180 Tage später ist die
// Notiz weggeräumt, der Rückzug lebt wieder auf und drei Prüfungen werden rot,
// ohne dass jemand Code angefasst hat (so geschehen bei Fehler #81 an einer
// anderen Frist, siehe `space-room-rights-signature.smoke.mjs`).
const ANKER = Date.now() - 3 * 60 * 60 * 1000;   // 3 h zurück: alles bleibt Vergangenheit
const T0 = new Date(ANKER - 30 * 86_400_000).toISOString(); // Erstellung / letzte Member-Stempel
const T1 = new Date(ANKER).toISOString();                   // B's Austritt
const T2 = new Date(ANKER + 60 * 60 * 1000).toISOString();  // A's Edit NACH dem Austritt
// Zeitbomben-Wächter (Fehler #81): die Aufbewahrung misst gegen die ECHTE Uhr, nicht
// gegen ANKER. Wer die Zeitpunkte wieder auf feste Daten setzt, soll HIER mit klarem
// Namen scheitern — statt weiter unten mit vier rätselhaften roten Häkchen.
ok(Date.now() - ANKER < 179 * 86_400_000 && Date.parse(T2) < Date.now(),
  "Zeit-Anker liegt in der Aufbewahrung der Lösch-Notizen und in der Vergangenheit (muss relativ bleiben)");

const member = (deviceId, name, updatedAt = T0) => ({ deviceId, name, status: "open", updatedAt });
const sharedTask = (overrides = {}) => ({
  id: "T",
  title: "Geteilte Aufgabe",
  status: "open",
  createdAt: T0,
  updatedAt: T0,
  invitedBy: "A1",
  invitedMembers: [member("A1", "Alice"), member("B1", "Bob"), member("C1", "Carol")],
  ...overrides,
});

function seedAsBob(tasks) {
  store.clear();
  sent.length = 0;
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "B1", displayName: "Bob" }));
  localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
}

const find = (id) => loadTasks().find((t) => t.id === id);
/** Re-Invite von A1, wie DayView.handleUpdateTask ihn baut (an alle aktuellen
 *  Mitglieder). handleTaskInvite meldet nur die Absender-Bindung (boolean) —
 *  ob der Invite ANGENOMMEN wurde, zeigt allein der Storage-Zustand. */
const inviteFromAlice = (task) => handleTaskInvite(
  { _t: "task_invite", taskId: task.id, senderDeviceId: "A1", senderName: "Alice", task, members: task.invitedMembers ?? [] },
  "B1", "Bob", "A1",
);

// ── 1) Austritt: decline geht raus, Lösch-Notiz bleibt zurück ───────────────
seedAsBob([sharedTask()]);
removeTask("T");
// Die Lösch-Notiz setzt in der App `broadcastTaskRemove` → `syncRemove`
// (sync-engine.ts, „Hinterlässt AUCH lokal die Lösch-Notiz"). Der Sync-Verteiler
// ist hier nicht verdrahtet (initTasksSync braucht die App) — die Notiz wird
// deshalb wie dort gesetzt, mit dem Austritts-Zeitpunkt T1.
markTombstone(POT_TASK, "T", Date.parse(T1));
ok(!find("T"), "Austritt entfernt die Aufgabe lokal");
const decline = lastSent("aregoland-send-task-invite-decline");
ok(decline?.msg?._t === "task_invite_decline" && decline?.msg?.taskId === "T", "Austritt feuert task_invite_decline");
ok((decline?.recipientDeviceIds ?? []).includes("A1") && (decline?.recipientDeviceIds ?? []).includes("C1"), "Austritt geht an Sender + übrige Mitglieder");
ok(tombstonedAt(POT_TASK, "T") === Date.parse(T1), "Lösch-Notiz steht auf dem Austritts-Zeitpunkt");

// ── 2) Nachzügler: älterer Content-Stand bleibt draußen (Bestand) ────────────
{
  inviteFromAlice(sharedTask()); // updatedAt = T0 < T1
  ok(!find("T"), "Nachzügler-Invite (älterer Stand) bleibt draußen");
}

// ── 3) DIE Resurrection: jüngerer Content, mein Mitglieder-Eintrag alt ───────
{
  // A editierte NACH B's Austritt, kannte ihn aber nicht: Content-Stempel frisch
  // (T2 > T1), B's Mitglieder-Eintrag unverändert alt (T0 < T1).
  inviteFromAlice(sharedTask({ title: "Frischer Titel", updatedAt: T2 }));
  ok(!find("T"), "Rückzugs-blinder Re-Invite wird verworfen — keine Resurrection");
  ok(tombstonedAt(POT_TASK, "T") > 0, "die Lösch-Notiz überlebt den verworfenen Re-Invite");
}

// ── 4) Bewusste Neu-Einladung: mein Eintrag frisch → kommt durch ─────────────
{
  // Nach verarbeitetem Austritt war B ausgetragen; A lädt B bewusst wieder ein —
  // buildInvitedMembers legt B als NEUEN Eintrag mit frischem Stempel an.
  const reinvite = sharedTask({
    updatedAt: T2,
    invitedMembers: [member("A1", "Alice"), member("B1", "Bob", T2), member("C1", "Carol")],
  });
  inviteFromAlice(reinvite);
  ok(!!find("T"), "bewusste Neu-Einladung (frischer eigener Eintrag) kommt durch");
  ok(tombstonedAt(POT_TASK, "T") === 0, "die Lösch-Notiz ist danach geräumt");
}

// ── 5) Nach empfangenem Rückzug (817g: soft-mark → „Löschen") ────────────────
// Der Rückzug LÖSCHT nicht mehr hart, sondern markiert die Aufgabe als
// entscheidungs-offen (Behalten/Löschen-Banner). Erst „Löschen" (deleteRevokedTask)
// setzt die Lösch-Notiz — danach hält der Wiederbelebungs-Schutz wie beim Austritt.
seedAsBob([sharedTask()]);
ok(applyRemoteInviteRevoke("T", "A1", "deleted", Date.parse(T1)) === true, "Rueckzug des Erstellers wird angenommen");
ok(find("T")?.revoked?.origin === "deleted", "Aufgabe ist nach dem Rueckzug entscheidungs-offen, nicht still geloescht");
deleteRevokedTask("T");
ok(!find("T"), "nach 'Loeschen' ist die Aufgabe entfernt");
{
  // Ein juengerer Alt-Invite derselben ID (z.B. Outbox-Artefakt) bleibt draussen —
  // die Loesch-Notiz von 'Loeschen' schuetzt.
  inviteFromAlice(sharedTask({ updatedAt: T2 }));
  ok(!find("T"), "juengerer Alt-Invite nach Rueckzug+Loeschen bleibt draussen");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
