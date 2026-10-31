// Gemeinsame Flush-Kette der Task-Outbox (`flushTaskPendingQueue` in
// `src/app/lib/task-invitations.ts`) — EINE Quelle für Reconnect-Flush
// (use-p2p-handlers) und Initial-Mount-Pass (use-calendar-sync-outbox).
//
// Der Fehler dahinter: Der Mount-Pass hielt eine eigene, unvollständige Kopie
// der Typ-Kette. Ein `task_invite_revoke` am Queue-Anfang blieb dort ohne
// Sendeversuch auf ok=false und das `break` blockierte den ganzen Mount-Flush
// des Rooms — auch alles dahinter. Seit beide Aufrufer dieselbe Kette rufen,
// prüft dieser Test genau sie:
//
//   1) Alle acht Paket-Typen gehen raus und die Queue ist danach leer
//   2) Rückzug am Queue-Anfang blockiert die Pakete dahinter NICHT mehr
//   3) FIFO: scheitert ein Paket, bleibt alles dahinter unangetastet liegen
//      (kein Überholen — ein „hab ich gekauft" darf seine Listen-Einladung
//      nicht überholen)
//   4) Fremder kind (App-Downgrade): bleibt liegen UND hält die Reihenfolge
//
// Läuft als:  npx tsx tests/task-pending-flush.smoke.mjs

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
// Object.keys(localStorage) muss die Schlüssel liefern (listTaskPendingRooms).
globalThis.localStorage = new Proxy(globalThis.localStorage, {
  ownKeys: () => Array.from(store.keys()),
  getOwnPropertyDescriptor: (t, k) =>
    store.has(k) ? { enumerable: true, configurable: true, value: store.get(k) } : Object.getOwnPropertyDescriptor(t, k),
});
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

// 4099: the queue's rules run in the cards module — the app's callers stand after it.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { addTaskPending, loadTaskPending, flushTaskPendingQueue } =
  await import("../src/app/lib/task-invitations.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const ROOM = "A1:B1";
// 1817ag: Die Aufgaben-Warteschlange liegt im reisenden Topf und wird je
// ZIEL-GERAET gefuehrt — dafuer muss dieses Geraet wissen, wer es ist. Vorher lag
// sie unter dem rohen Raum-Namen und kam ohne Identitaet aus. Darum raeumt kein
// Fall mehr blank, sondern ueber `frischerSpeicher()`.
function frischerSpeicher() {
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "A1", keyType: "jwk" }));
}
frischerSpeicher();

/** Stub-Manager: protokolliert jede Sendung; `failOn` lässt gezielt scheitern. */
function makeManager(failOn = () => false) {
  const calls = [];
  const send = (method) => async (roomId, msg) => {
    calls.push({ method, roomId, msg });
    return !failOn(method, msg, calls.length);
  };
  return {
    calls,
    // 1975: die Gegenseite quittiert die drei Sorten dieses Hooks; ohne die
    // Antwort raeumte der Sende-Erfolg ihren Eintrag.
    peerSupportsPlanAck: () => true,
    sendTaskInvite: send("sendTaskInvite"),
    sendTaskStatusUpdate: send("sendTaskStatusUpdate"),
    sendTaskListInvite: send("sendTaskListInvite"),
    sendTaskListItemStatus: send("sendTaskListItemStatus"),
    sendTaskInviteRevoke: send("sendTaskInviteRevoke"),
    sendTaskInviteDecline: send("sendTaskInviteDecline"),
    sendTaskApprovalReport: send("sendTaskApprovalReport"),
    sendTaskApprovalDecision: send("sendTaskApprovalDecision"),
  };
}

/** Ein Beispiel-Item je Paket-Typ, in fester Einreihungs-Reihenfolge. */
function allKinds() {
  return [
    { kind: "task_invite", taskId: "T1", msg: { _t: "task_invite", taskId: "T1" } },
    { kind: "task_status_update", taskId: "T1", msg: { _t: "task_status_update", taskId: "T1" } },
    { kind: "task_list_invite", listId: "L1", msg: { _t: "task_list_invite", listId: "L1" } },
    { kind: "task_list_item_status", listId: "L1", taskId: "T2", msg: { _t: "task_list_item_status", listId: "L1", taskId: "T2" } },
    { kind: "task_invite_revoke", taskId: "T3", msg: { _t: "task_invite_revoke", taskId: "T3" } },
    { kind: "task_invite_decline", taskId: "T4", msg: { _t: "task_invite_decline", taskId: "T4" } },
    { kind: "task_approval_report", taskId: "T5", msg: { _t: "task_approval_report", taskId: "T5" } },
    { kind: "task_approval_decision", taskId: "T5", memberDeviceId: "B1", msg: { _t: "task_approval_decision", taskId: "T5", memberDeviceId: "B1" } },
  ];
}

// ── 1) Alle acht Typen gehen raus, Queue leer ────────────────────────────────
frischerSpeicher();
for (const item of allKinds()) addTaskPending(ROOM, item);
{
  const m = makeManager();
  await flushTaskPendingQueue(m, ROOM);
  ok(m.calls.length === 8, "alle acht Paket-Typen werden versendet");
  ok(
    m.calls.map((c) => c.method).join(",") ===
      "sendTaskInvite,sendTaskStatusUpdate,sendTaskListInvite,sendTaskListItemStatus,sendTaskInviteRevoke,sendTaskInviteDecline,sendTaskApprovalReport,sendTaskApprovalDecision",
    "Versand in Einreihungs-Reihenfolge (FIFO)",
  );
  ok(loadTaskPending(ROOM).length === 0, "Queue ist nach vollem Flush leer");
}

// ── 2) Die gemeldete Regression: Rückzug am Queue-Anfang blockiert nicht ─────
frischerSpeicher();
addTaskPending(ROOM, { kind: "task_invite_revoke", taskId: "T-DEL", msg: { _t: "task_invite_revoke", taskId: "T-DEL" } });
addTaskPending(ROOM, { kind: "task_invite", taskId: "T-NEU", msg: { _t: "task_invite", taskId: "T-NEU" } });
{
  const m = makeManager();
  await flushTaskPendingQueue(m, ROOM);
  ok(m.calls[0]?.method === "sendTaskInviteRevoke", "Rückzug am Queue-Anfang wird versendet");
  ok(m.calls[1]?.method === "sendTaskInvite", "das Paket dahinter kommt trotzdem dran (vorher blockiert)");
  ok(loadTaskPending(ROOM).length === 0, "beide Einträge sind geräumt");
}

// ── 3) FIFO bei Sende-Fehler: nichts überholt das liegengebliebene Paket ─────
frischerSpeicher();
addTaskPending(ROOM, { kind: "task_list_invite", listId: "L9", msg: { _t: "task_list_invite", listId: "L9" } });
addTaskPending(ROOM, { kind: "task_list_item_status", listId: "L9", taskId: "T9", msg: { _t: "task_list_item_status", listId: "L9", taskId: "T9" } });
{
  // Die Listen-Einladung scheitert (Leitung bricht) — der Item-Status dahinter
  // darf sie nicht überholen, sonst verpufft er beim Empfänger ohne Liste.
  const m = makeManager((method) => method === "sendTaskListInvite");
  await flushTaskPendingQueue(m, ROOM);
  ok(m.calls.length === 1, "nach dem Fehlschlag wird nichts weiter versucht (kein Überholen)");
  ok(loadTaskPending(ROOM).length === 2, "beide Pakete warten weiter in der Queue");
}

// ── 4) Fremder kind (App-Downgrade): bleibt liegen, Reihenfolge bleibt ───────
frischerSpeicher();
// 1817ag: Seit die Warteschlange im Topf liegt, entsteht dieser Fall dort und
// nicht mehr unter einem rohen Speicher-Schluessel — eine Art, die DIESE
// App-Fassung nicht kennt, kommt vom eigenen Geraet mit neuerer Fassung ueber den
// Abgleich herein. Also genau so eingereiht, statt den toten Schluessel zu
// beschreiben.
addTaskPending(ROOM, { kind: "task_paket_aus_der_zukunft", taskId: "TX", msg: {} });
addTaskPending(ROOM, { kind: "task_invite", taskId: "T-DANACH", msg: { _t: "task_invite", taskId: "T-DANACH" } });
{
  const m = makeManager();
  await flushTaskPendingQueue(m, ROOM);
  ok(m.calls.length === 0, "fremder kind: kein Sendeversuch, nichts überholt ihn");
  ok(loadTaskPending(ROOM).length === 2, "fremder kind + Folge-Paket bleiben in Reihenfolge liegen");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
