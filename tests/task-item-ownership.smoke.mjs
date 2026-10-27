// Eigentum an Listen-Einträgen — `invitedBy` ist Urheber-Information und reist
// MIT dem Item, nicht mit dem Absender.
//
// Der Fall: Bob legt einen Eintrag in Alices geteilter Liste an. Bearbeitet
// Alice danach die Liste, geht die GANZE Liste (inkl. Bobs Item) als
// `task_list_invite` mit `senderDeviceId = A1` an alle Mitglieder zurück —
// auch an Bob. Würde der Absender das `invitedBy` setzen, kippte Bobs eigenes
// Item auf `invitedBy = A1` und Bob verlöre das Editier-Recht an seinem eigenen
// Eintrag (read-only rule `isContentLockedFor` in lib/tasks.ts, asked by DayView).
//
// Läuft als:  npx tsx tests/task-item-ownership.smoke.mjs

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

// Ausgehende P2P-Pakete abfangen, statt sie ins Leere laufen zu lassen.
const sent = [];
globalThis.dispatchEvent = (ev) => { sent.push(ev); return true; };
const lastSent = (type) => [...sent].reverse().find((e) => e.type === type)?.detail;

// 3897b: card 5's task store runs in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { handleTaskInvite, handleTaskListInvite, handleTaskInviteRevoke } =
  await import("../src/app/lib/task-invitations.ts");
const { loadTasks, removeTask, TASKS_KEY, TASK_LISTS_KEY, isContentLockedFor } = await import("../src/app/lib/tasks.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── Feste Welt ───────────────────────────────────────────────────────────────
// Alices (A1) geteilte Liste L1, Mitglieder Bob (B1) und Carol (C1).
//   Y = Bobs eigener Eintrag (Urheber B1)
//   X = Alices Eintrag (Urheber A1)
// Standard-Blickwinkel ist Bobs Gerät; der Lösch-Test wechselt zu Carol.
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
const itemY = (invitedBy) => ({
  id: "Y", title: "Bobs Eintrag", status: "open", listId: "L1",
  createdAt: OLD, updatedAt: OLD, invitedMembers: members, invitedBy,
});
const itemX = { id: "X", title: "Alices Eintrag", status: "open", listId: "L1",
  createdAt: OLD, updatedAt: OLD, invitedMembers: members, invitedBy: "A1" };

/** Seed für ein Gerät: sein lokaler Stand vor Alices Listen-Edit. */
function seed(tasks, deviceId = "B1", name = "Bob") {
  store.clear();
  sent.length = 0;
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId, displayName: name }));
  localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
  localStorage.setItem(TASK_LISTS_KEY, JSON.stringify([
    { id: "L1", title: "Einkauf", createdAt: OLD, updatedAt: OLD, invitedMembers: listMembers, invitedBy: "A1" },
  ]));
}

/** Alices Listen-Edit, wie `DayView.handleUpdateList` es verschickt:
 *  Alices lokale Item-Kopien reisen mit, jede mit ihrem echten Urheber. */
const aliceListEdit = (items, listStamp = NEW) => ({
  _t: "task_list_invite", listId: "L1", senderDeviceId: "A1", senderName: "Alice",
  list: { id: "L1", title: "Einkauf (neu)", createdAt: OLD, updatedAt: listStamp,
    invitedMembers: listMembers, items },
});

// The read-only rule itself, the one DayView asks (editor switch and save
// guard). Until 1352 this line rebuilt the rule here, and the test stayed green
// with DayView's guard commented out.
const mayEdit = (task, myDeviceId) => !isContentLockedFor(task, myDeviceId);
const find = (id) => loadTasks().find((t) => t.id === id);

// ── Der gemeldete Fehler: Eigentum wandert beim Listen-Edit ──────────────────
seed([itemY("B1"), itemX]);
handleTaskListInvite(aliceListEdit([itemY("B1"), itemX]), "B1", "Bob", "A1");
ok(find("Y")?.invitedBy === "B1", "Alices Listen-Edit lässt Bobs Item bei Bob als Urheber");
ok(mayEdit(find("Y"), "B1"), "Bob darf seinen eigenen Eintrag nach Alices Listen-Edit weiter bearbeiten");
ok(find("X")?.invitedBy === "A1", "Alices eigener Eintrag behält Alice als Urheber");
ok(!mayEdit(find("X"), "B1"), "Bob bleibt auf Alices Eintrag read-only");

// ── Bestandsdaten heilen über die Leitung ───────────────────────────────────
// Bobs Item ist durch den alten Fehler bereits auf `A1` gekippt. Alices Kopie
// trägt weiterhin den korrekten Urheber — ihr nächster Listen-Edit repariert es.
// Das geht, WEIL Alice hier das etablierte (gekippte) Urheber-Konto ist: der
// etablierte Urheber darf das Eigentum abgeben. Ein fremdes Konto könnte den
// Urheber nicht wechseln (Eigentums-Dreh, siehe task-sender-binding).
seed([itemY("A1")]);
ok(!mayEdit(find("Y"), "B1"), "Vorbedingung: gekippter Bestand sperrt Bob aus");
handleTaskListInvite(aliceListEdit([itemY("B1")]), "B1", "Bob", "A1");
ok(find("Y")?.invitedBy === "B1", "Gekippter Bestandswert heilt beim nächsten Listen-Edit");
ok(mayEdit(find("Y"), "B1"), "Bob bekommt sein Editier-Recht zurück");

// ── Fallback: Item ohne Urheber (vor dem Teilen angelegt) ───────────────────
// `setListMembers` setzt `invitedBy` an Bestands-Items nicht nach — die reisen
// ohne Urheber. Dort ist der sendende Listen-Eigentümer tatsächlich der Urheber.
seed([]);
handleTaskListInvite(aliceListEdit([{ ...itemX, invitedBy: undefined }]), "B1", "Bob", "A1");
ok(find("X")?.invitedBy === "A1", "Item ohne Urheber erbt den Absender als Urheber");
ok(!mayEdit(find("X"), "B1"), "Bob bleibt auf dem geerbten Alt-Item read-only");

// ── Urheber und Inhalt kommen aus verschiedenen Quellen ────────────────────
// Der Urheber steht außerhalb der Inhalts-Entscheidung: hier gewinnt der lokale
// Stand den Inhalts-LWW (frischerer Stempel, z.B. weil Bob seinen Status gesetzt
// hat), trägt aber einen gekippten Urheber. Der Urheber muss trotzdem aus dem
// Paket kommen (Absender = etabliertes Urheber-Konto darf abgeben) — sonst
// bliebe der Bestand ungeheilt.
seed([{ ...itemY("A1"), title: "Lokal frischer Titel", updatedAt: NEW }]);
handleTaskListInvite(aliceListEdit([itemY("B1")], OLD), "B1", "Bob", "A1");
ok(find("Y")?.title === "Lokal frischer Titel", "Inhalts-LWW: der frischere lokale Titel gewinnt");
ok(find("Y")?.invitedBy === "B1", "Urheber kommt trotzdem aus dem Paket, nicht vom Inhalts-Gewinner");

// ── Einzel-Invite (`task_invite`) bleibt unverändert ────────────────────────
// Nur der Urheber selbst darf ein Item-Invite senden — Absender und Urheber
// sind hier identisch.
seed([], "A1", "Alice");
handleTaskInvite({ _t: "task_invite", taskId: "Y", task: itemY("B1"), senderDeviceId: "B1", senderName: "Bob" }, "A1", "Alice", "B1");
ok(find("Y")?.invitedBy === "B1", "Einzel-Invite trägt den Urheber unverändert ein");

seed([], "A1", "Alice");
handleTaskInvite({ _t: "task_invite", taskId: "Y", task: itemY(undefined), senderDeviceId: "B1", senderName: "Bob" }, "A1", "Alice", "B1");
ok(find("Y")?.invitedBy === "B1", "Einzel-Invite ohne Urheber im Paket fällt auf den Absender zurück");

// ── Lösch-Kette: Bobs Rückzug erreicht auch dritte Mitglieder ──────────────
// `applyRemoteInviteRevoke` verlangt `senderDeviceId === task.invitedBy`. Kippt
// der Urheber bei Carol auf Alice, prallt Bobs Rückzug dort ab und sein Eintrag
// bleibt bei ihr verwaist liegen — ein zweites Symptom desselben Fehlers.
//
// Geprüft wird die Empfangs-Seite: WENN der Rückzug ankommt, nimmt Carol ihn an.
// Ob er ankommt, ist eine Frage der Outbox/Zustellung und liegt bewusst außerhalb
// dieses Tests (`handleTaskInviteRevoke` wird direkt gerufen, ohne Transport).
seed([itemY("B1")]);
removeTask("Y");
const revoke = lastSent("aregoland-send-task-invite-revoke");
ok(revoke?.msg?.senderDeviceId === "B1", "Bob zieht seinen eigenen Eintrag als Urheber zurück");
ok(revoke?.recipientDeviceIds?.includes("C1"), "Bobs Rückzug geht auch an Carol");

// Carol lernt Bobs Eintrag auf beiden real vorkommenden Wegen: direkt von Bob
// (`handleAddListItem` lädt alle Listen-Mitglieder ein) und später erneut über
// Alices Listen-Paket. Beide müssen Bob als Urheber liefern, sonst prallt sein
// Rückzug ab.
const bobsInvite = { _t: "task_invite", taskId: "Y", task: itemY("B1"), senderDeviceId: "B1", senderName: "Bob" };
const carolRevoke = () =>
  handleTaskInviteRevoke({ _t: "task_invite_revoke", taskId: "Y", senderDeviceId: "B1", deletedAt: NEW }, "B1");

seed([], "C1", "Carol");
handleTaskInvite(bobsInvite, "C1", "Carol", "B1");
ok(find("Y")?.invitedBy === "B1", "Carol lernt Bob als Urheber direkt von Bob");
ok(carolRevoke() === true, "Carol nimmt Bobs Rückzug an (Eintrag kam direkt von Bob)");
// 817g: der Rückzug markiert entscheidungs-offen statt hart zu löschen — Carol
// bekommt den Behalten/Löschen-Banner, kein verwaister Rest.
ok(find("Y")?.revoked?.origin === "deleted", "Bobs Rückzug markiert Carols Kopie als entscheidungs-offen");

seed([], "C1", "Carol");
handleTaskInvite(bobsInvite, "C1", "Carol", "B1");
handleTaskListInvite(aliceListEdit([itemY("B1")]), "C1", "Carol", "A1");
ok(find("Y")?.invitedBy === "B1", "Alices späteres Listen-Paket lässt Bob als Urheber stehen");
ok(carolRevoke() === true, "Carol nimmt Bobs Rückzug auch nach Alices Listen-Edit an");

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
