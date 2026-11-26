// Geteilten Termin absagen / Mitglied entfernen — Behalten/Loeschen (817h).
//
// Sagt der Organizer A einen geteilten Termin ab (oder wirft ein Mitglied raus),
// verschwindet die Einladung beim Empfaenger NICHT mehr still (frueheres
// Verhalten: onCalendarInviteCancel -> removeInvitation). Der Rueckzug markiert
// die Einladung entscheidungs-offen (ReceivedInvitation.revoked) -> der
// Detail-View zeigt den Behalten/Loeschen-Banner. Behalten = eigener,
// entkoppelter Termin; Loeschen = weg + Tombstone. Konto-fest gegen den
// gespeicherten organizerDeviceId geprueft (schliesst die alte Absender-Luecke).
//
// Laeuft als:  npx tsx tests/calendar-revoke-keep-delete.smoke.mjs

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
globalThis.dispatchEvent = () => true;

// 3897a: card 5's event store and day frame run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const {
  loadInvitations, addInvitation, handleCalendarInviteCancel,
  keepRevokedInvitation, deleteRevokedInvitation, deleteRevokedInvitations,
} = await import("../src/app/lib/calendar-invitations.ts");
const { loadCalendarEvents } = await import("../src/app/lib/calendar-events-store.ts");
const { POT_INVITATION, initCalendarSync } = await import("../src/app/lib/calendar-sync.ts");
const { tombstonedAt } = await import("../src/app/lib/device-sync-tombstones.ts");

// Sync-Toepfe registrieren (im App-Start durch initCalendarSync), damit
// removeInvitation die Loesch-Notiz (Tombstone) wirklich setzt.
initCalendarSync();

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const NEW = "2026-06-01T00:00:00.000Z";

/** Bobs Geraet: eine empfangene Einladung von Organizer A1. */
function seedInvite() {
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "B1", displayName: "Bob" }));
  addInvitation({
    eventId: "E1", title: "Team-Meeting", date: "2026-06-05", startTime: "10:00",
    duration: "1h", organizerDeviceId: "A1", organizerName: "Alice",
  });
}
const inv = () => loadInvitations().find((i) => i.eventId === "E1");
const cancelDeleted = { eventId: "E1", senderDeviceId: "A1", origin: "deleted", deletedAt: NEW };

// ── Empfang: der Organizer sagt ab → entscheidungs-offen, nicht still weg ────
seedInvite();
ok(handleCalendarInviteCancel(cancelDeleted, "A1") === true, "Bob nimmt die Absage des Organizers an");
ok(!!inv(), "Die Einladung bleibt erhalten — nicht still geloescht");
ok(inv()?.revoked?.origin === "deleted", "Die Einladung ist als 'vom Ersteller geloescht' markiert");

// ── Empfang: der Organizer wirft mich raus (origin removed) ─────────────────
seedInvite();
ok(handleCalendarInviteCancel({ ...cancelDeleted, origin: "removed" }, "A1") === true, "Bob nimmt den Rauswurf an");
ok(inv()?.revoked?.origin === "removed", "Die Einladung ist als 'du wurdest entfernt' markiert");

// ── Alt-Sender ohne origin → als 'deleted' behandelt ────────────────────────
seedInvite();
handleCalendarInviteCancel({ eventId: "E1" }, "A1");
ok(inv()?.revoked?.origin === "deleted", "Absage ohne origin-Feld gilt als 'deleted'");

// ── Sicherheit: ein Fremder (nicht der Organizer) kann nicht absagen ────────
seedInvite();
ok(handleCalendarInviteCancel(cancelDeleted, "C1") === false, "Ein fremder Kanal (C1 != Organizer) wird abgewiesen");
ok(!inv()?.revoked, "Nach der Fremd-Absage bleibt die Einladung unmarkiert");

// ── 3785: eine geblockte Einladung (Privacy-Shield) geht mit der Absage ────
// Gemessen auf dev: Lena hatte „Geblockt 19:30–21:00" angenommen, Jonas sagte
// ab — die Absage kam an (Quittung ging), aber das Zeitfenster blieb stehen und
// hielt einen „1 Termin-Konflikt". „Behalten" hat hier nichts zu übernehmen.
store.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "B1", displayName: "Bob" }));
addInvitation({ eventId: "E1", title: "", date: "2026-06-05", startTime: "19:30", duration: "custom", customDurationMinutes: 90, organizerDeviceId: "A1", organizerName: "Alice", blocked: true });
ok(inv()?.blocked === true, "Vorbedingung: Bob hat eine geblockte Einladung");
ok(handleCalendarInviteCancel(cancelDeleted, "A1") === true, "die Absage der geblockten Einladung gilt als abgelegt");
ok(!inv(), "…und die geblockte Einladung ist weg, kein Behalten/Loeschen-Rest");
ok(tombstonedAt(POT_INVITATION, "E1") > 0, "…mit Tombstone");
addInvitation({ eventId: "E1", title: "", date: "2026-06-05", startTime: "19:30", duration: "1h", organizerDeviceId: "A1", organizerName: "Alice", blocked: true });
ok(!inv(), "…ein nachzuegelnder Invite belebt sie nicht wieder");
seedInvite();
ok(handleCalendarInviteCancel(cancelDeleted, "C1") === false && !!inv(), "Gegenprobe: ein Fremder entfernt keine Einladung");

// ── Unbekannte Einladung → No-Op ────────────────────────────────────────────
seedInvite();
ok(handleCalendarInviteCancel({ ...cancelDeleted, eventId: "NOPE" }, "A1") === false, "Absage fuer eine unbekannte Einladung tut nichts");

// ── Idempotenz ──────────────────────────────────────────────────────────────
seedInvite();
handleCalendarInviteCancel(cancelDeleted, "A1");
const firstAt = inv()?.revoked?.at;
ok(handleCalendarInviteCancel(cancelDeleted, "A1") === true, "Zweite identische Absage ist idempotent");
ok(inv()?.revoked?.at === firstAt, "Zustand bleibt bei der zweiten Absage unveraendert");

// ── Behalten: als eigener, entkoppelter Termin uebernehmen ──────────────────
seedInvite();
handleCalendarInviteCancel(cancelDeleted, "A1");
keepRevokedInvitation("E1");
ok(!inv(), "Nach 'Behalten' ist die Einladung weg");
const own = loadCalendarEvents().find((e) => e.title === "Team-Meeting" && !e.id.startsWith("invite-"));
ok(!!own && !own.organizerDeviceId, "Nach 'Behalten' liegt ein eigener, entkoppelter Termin (kein Organizer) im Kalender");

// ── Behalten-Haertung: nachzuegelnder Invite legt die Einladung nicht neu an ─
addInvitation({ eventId: "E1", title: "Team-Meeting", date: "2026-06-05", startTime: "10:00", duration: "1h", organizerDeviceId: "A1", organizerName: "Alice" });
ok(!inv(), "Nach 'Behalten' belebt ein nachzuegelnder Invite die Einladung nicht wieder (Tombstone)");

// ── Loeschen: Einladung weg + Tombstone gegen Wiederbelebung ────────────────
seedInvite();
handleCalendarInviteCancel(cancelDeleted, "A1");
deleteRevokedInvitation("E1");
ok(!inv(), "Nach 'Loeschen' ist die Einladung weg");
ok(tombstonedAt(POT_INVITATION, "E1") > 0, "Tombstone auf der Einladung gesetzt");
addInvitation({ eventId: "E1", title: "Team-Meeting", date: "2026-06-05", startTime: "10:00", duration: "1h", organizerDeviceId: "A1", organizerName: "Alice" });
ok(!inv(), "Ein nachzuegelnder Invite belebt die geloeschte Einladung nicht wieder");

// ── 5373: Loeschen von vielen in einem Zug — nur zurueckgezogene, je mit Tombstone ─
{
  const seed = (eventId) => addInvitation({ eventId, title: "Team-Meeting", date: "2026-06-05", startTime: "10:00", duration: "1h", organizerDeviceId: "A1", organizerName: "Alice" });
  ["M1", "M2", "M3"].forEach(seed);
  handleCalendarInviteCancel({ ...cancelDeleted, eventId: "M1" }, "A1");
  handleCalendarInviteCancel({ ...cancelDeleted, eventId: "M2" }, "A1");
  const gone = deleteRevokedInvitations(["M1", "M2", "M3", "fehlt"]);
  const ids = new Set(loadInvitations().map((i) => i.eventId));
  ok(gone.join(",") === "M1,M2", "Viele loeschen nimmt nur die zurueckgezogenen (" + gone.join(",") + ")");
  ok(!ids.has("M1") && !ids.has("M2") && ids.has("M3"), "Die nicht zurueckgezogene Einladung bleibt");
  ok(tombstonedAt(POT_INVITATION, "M1") > 0 && tombstonedAt(POT_INVITATION, "M2") > 0, "Jede geloeschte hat ihren Tombstone");
  ok(!(tombstonedAt(POT_INVITATION, "M3") > 0), "Die gebliebene hat keinen");
}

// ── 2076bf: die Absage einer Einladung, die noch auf „Annehmen" wartet ──────
// Gemessen am Tester: die Einladung lag im Zustimmungs-Stapel (gehalten, nicht
// in loadInvitations), die Absage fand nichts, ihre Quittung blieb für immer
// aus — und Bob hätte den abgesagten Termin noch annehmen können. Der Lauf
// beginnt genau dort: eine GEHALTENE Einladung, dann die Absage.
{
  const { gateIncomingShare, getPendingShare, shareIdOf } = await import("../src/app/lib/share-consent.ts");
  const { handleTaskInviteRevoke, handleTaskListInviteRevoke } = await import("../src/app/lib/task-invitations.ts");
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "B1", displayName: "Bob" }));
  const halten = (kind, objectId) => gateIncomingShare({ kind, objectId, fromDeviceId: "A1", peerId: "A1", title: "X", payload: {} });
  ok(halten("calendar", "E2") === "held", "Vorbedingung: die Einladung E2 liegt gehalten im Zustimmungs-Stapel, nicht bei den Einladungen");
  ok(handleCalendarInviteCancel({ ...cancelDeleted, eventId: "E2" }, "X9") === false && !!getPendingShare(shareIdOf("calendar", "E2")),
    "Gegenprobe: ein Fremder auf der Leitung zieht die gehaltene Einladung NICHT zurück");
  ok(handleCalendarInviteCancel({ ...cancelDeleted, eventId: "E2" }, "A1") === true,
    "die Absage des Organizers gilt als abgelegt — ihre Quittung darf gehen");
  ok(!getPendingShare(shareIdOf("calendar", "E2")), "…und die gehaltene Einladung ist weg: Bob kann den abgesagten Termin nicht mehr annehmen");
  ok(!loadInvitations().some((i) => i.eventId === "E2"), "…und sie steht auch nicht plötzlich als Einladung da");
  ok(handleCalendarInviteCancel({ ...cancelDeleted, eventId: "E3" }, "A1") === false,
    "Gegenprobe: zu einer Absage ohne jede Einladung bleibt es beim Zurückhalten");

  ok(halten("task", "T2") === "held", "Vorbedingung: die Aufgaben-Einladung T2 liegt gehalten");
  ok(handleTaskInviteRevoke({ _t: "task_invite_revoke", taskId: "T2", senderDeviceId: "A1", origin: "deleted", deletedAt: NEW }, "A1") === true
    && !getPendingShare(shareIdOf("task", "T2")), "der Rückzug einer gehaltenen Aufgabe gilt als abgelegt, die Einladung ist weg");
  ok(halten("task_list", "L2") === "held", "Vorbedingung: die Listen-Einladung L2 liegt gehalten");
  ok(handleTaskListInviteRevoke({ _t: "task_list_invite_revoke", listId: "L2", senderDeviceId: "A1", origin: "deleted", deletedAt: NEW }, "A1") === true
    && !getPendingShare(shareIdOf("task_list", "L2")), "der Rückzug einer gehaltenen Liste ebenso");
}

console.log(failed === 0 ? "\nAlle Pruefungen bestanden." : `\n${failed} Pruefung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
