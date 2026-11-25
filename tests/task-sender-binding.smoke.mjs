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
// 1500b: Diese Gates fragen seit dem Umbau den BEWEIS-Modus des Personen-Index
// (`isSenderAccountProven`) statt der behauptbaren Fassung. Für die Fälle oben
// ändert das nichts, SOLANGE die geteilte Liste beglaubigt ist — darum tragen
// die Roster hier `attested`. Was sich ändert, steht in den zwei Abschnitten am
// Ende: eine UNBEGLAUBIGTE Liste trägt keine Berechtigung mehr (weder für den
// Angreifer noch für den ehrlichen Absender mit alter App-Fassung), und keine
// Berechtigungs-Zeile der fünf betroffenen Dateien nimmt mehr die behauptbare
// Fassung.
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

// 3897b: card 5's task store runs in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const {
  isSenderAccountBound,
  isSenderAccountProven,
  handleTaskStatusUpdate,
  handleTaskInviteDecline,
  handleTaskInviteRevoke,
  handleTaskListItemStatus,
  handleTaskInvite,
  handleTaskListInvite,
} = await import("../src/app/lib/task-invitations.ts");
const { loadTasks, TASKS_KEY, TASK_LISTS_KEY } = await import("../src/app/lib/tasks.ts");
// 1606m: die zwei BEGLAUBIGTEN Konten entstehen echt (siehe "Feste Welt").
const { handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");
const { getAttestedContactDevices } = await import("../src/app/lib/contact-device-rosters.ts");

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
const rosterStamp = "2026-01-01T00:00:00.000Z";

// Der beglaubigte Nachbau geht seit 1606m nicht mehr — der Helfer baut das
// Konto darum wirklich (Begruendung dort).
const { attestedAccount } = await import("./harness/attested-roster.mjs");

const kontoI = await attestedAccount();
const kontoA = await attestedAccount();
const I1 = kontoI.main.deviceId, I2 = kontoI.second.deviceId;
const A1 = kontoA.main.deviceId, A2 = kontoA.second.deviceId;

// Erst JETZT die eigene Welt — `attestedAccount` raeumt den Speicher.
store.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "M1", displayName: "Ich" }));
localStorage.setItem("aregoland_device_sync_known_devices", JSON.stringify(["M1", "M2"]));

// ── Vorbedingung, und sie ist die halbe Messung ──────────────────────────────
// Ohne diese vier Zeilen koennte der ganze Lauf gruen sein, weil NICHTS belegt
// ist — jede Abweisung waere dann richtig aus dem falschen Grund (1375).
console.log("── Vorbedingung: zwei echt beglaubigte Konten ──");
ok(await handleIncomingDeviceRoster(I1, kontoI.msg), "Konto I: die beglaubigte Liste kommt an");
ok(await handleIncomingDeviceRoster(A1, kontoA.msg), "Konto A: die beglaubigte Liste kommt an");
ok(getAttestedContactDevices(I1).length === 2, "Konto I: BEIDE Geraete sind belegt");
ok(getAttestedContactDevices(A1).length === 2, "Konto A: BEIDE Geraete sind belegt");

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
    invitedBy: I1,
    invitedMembers: [
      { deviceId: I1, name: "Inviter", status: "open", updatedAt: OLD },
      { deviceId: A1, name: "Anna", status: "open", updatedAt: OLD },
      { deviceId: "E1", name: "Emil", status: "open", updatedAt: OLD },
      { deviceId: "M1", name: "Ich", status: "open", updatedAt: OLD },
    ],
  }]));
}
const memberStatus = (deviceId) =>
  loadTasks().find((t) => t.id === "T1")?.invitedMembers?.find((m) => m.deviceId === deviceId)?.status;

// ── 1. Guard direkt ──────────────────────────────────────────────────────────
console.log("── isSenderAccountBound ──");
ok(isSenderAccountBound(A1, A1), "Kanal-Gleichheit: A1 über A1");
ok(isSenderAccountBound(A1, A2), "Konto-weit: Erstgeräte-Eintrag A1 über A-Zweitgerät A2");
ok(isSenderAccountBound(A2, A1), "Konto-weit auch andersrum: A2 über A1");
ok(isSenderAccountBound("M1", "M2"), "eigenes Konto: M1-Eintrag über eigenes Zweitgerät M2");
ok(!isSenderAccountBound(A1, "E1"), "Fälschung: E1 behauptet A1 → abgewiesen");
ok(!isSenderAccountBound(I1, A2), "Fälschung über Zweitgerät: A2 behauptet I1 → abgewiesen");
ok(!isSenderAccountBound("M1", "E1"), "Fälschung meiner eigenen ID durch E1 → abgewiesen");
ok(!isSenderAccountBound(A1, null), "ohne Transport-Peer → abgewiesen");
ok(!isSenderAccountBound("", A1), "leere behauptete ID → abgewiesen");

// ── 2. task_status_update ────────────────────────────────────────────────────
console.log("\n── task_status_update ──");
seedTask();
let res = handleTaskStatusUpdate(
  { _t: "task_status_update", taskId: "T1", deviceId: A1, name: "Anna", status: "done", updatedAt: fresh() },
  "E1",
);
ok(res === false, "E1 fälscht Status für A1 → Handler weist ab");
ok(memberStatus(A1) === "open", "A1-Status bleibt unverändert offen");

res = handleTaskStatusUpdate(
  { _t: "task_status_update", taskId: "T1", deviceId: A1, name: "Anna", status: "done", updatedAt: fresh() },
  A2,
);
ok(res === true, "A-Zweitgerät A2 meldet Status für A1-Eintrag → geht durch");
ok(memberStatus(A1) === "done", "A1-Status ist jetzt erledigt");

res = handleTaskStatusUpdate(
  { _t: "task_status_update", taskId: "T1", deviceId: "E1", name: "Emil", status: "done", updatedAt: fresh() },
  "E1",
);
ok(res === true && memberStatus("E1") === "done", "E1 über eigenen Kanal für sich selbst → geht durch");

// ── 3. task_invite_decline ───────────────────────────────────────────────────
console.log("\n── task_invite_decline ──");
seedTask();
res = handleTaskInviteDecline(
  { _t: "task_invite_decline", taskId: "T1", deviceId: A1, name: "Anna", updatedAt: fresh() },
  "E1",
);
ok(res === "unproven", "E1 trägt A1 aus fremder Kopie aus → abgewiesen");
ok(memberStatus(A1) !== undefined, "A1 ist weiterhin Mitglied");

res = handleTaskInviteDecline(
  { _t: "task_invite_decline", taskId: "T1", deviceId: A1, name: "Anna", updatedAt: fresh() },
  A2,
);
ok(res === "applied", "A tritt über sein Zweitgerät A2 mit dem A1-Eintrag aus → geht durch");
ok(memberStatus(A1) === undefined, "A1 ist ausgetragen");

// ── 4. task_invite_revoke ────────────────────────────────────────────────────
console.log("\n── task_invite_revoke ──");
seedTask();
res = handleTaskInviteRevoke(
  { _t: "task_invite_revoke", taskId: "T1", senderDeviceId: I1, deletedAt: fresh() },
  "E1",
);
ok(res === false, "E1 fälscht Rückzug als Inviter I1 → abgewiesen");
ok(loadTasks().some((t) => t.id === "T1"), "Aufgabe existiert weiterhin");

res = handleTaskInviteRevoke(
  { _t: "task_invite_revoke", taskId: "T1", senderDeviceId: I1, deletedAt: fresh() },
  I2,
);
ok(res === true, "Inviter zieht über sein Zweitgerät I2 zurück → geht durch");
// 817g: der Rückzug löscht nicht mehr hart, sondern markiert entscheidungs-offen.
ok(loadTasks().find((t) => t.id === "T1")?.revoked?.origin === "deleted", "Aufgabe ist als vom Ersteller gelöscht markiert (Behalten/Löschen-Banner)");

// ── 5. task_list_item_status ─────────────────────────────────────────────────
console.log("\n── task_list_item_status ──");
seedTask();
res = handleTaskListItemStatus(
  { _t: "task_list_item_status", listId: "L1", taskId: "T1", deviceId: A1, name: "Anna", status: "done", updatedAt: fresh() },
  "E1",
);
ok(res === false && memberStatus(A1) === "open", "E1 fälscht Listen-Item-Status für A1 → abgewiesen");

res = handleTaskListItemStatus(
  { _t: "task_list_item_status", listId: "L1", taskId: "T1", deviceId: A1, name: "Anna", status: "done", updatedAt: fresh() },
  A1,
);
ok(res === true && memberStatus(A1) === "done", "A1 über eigenen Kanal → geht durch");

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
res = handleTaskInvite(inviteMsg("T2", I1, I1, fresh()), "M1", "Ich", "E1");
ok(res === false, "E1 fälscht Invite als I1 → Handler weist ab");
ok(!loadTasks().some((t) => t.id === "T2"), "gefälschter Invite legt nichts an");

res = handleTaskInvite(inviteMsg("T2", I1, I1, fresh()), "M1", "Ich", I1);
ok(res === true, "legitimer Invite von I1 über eigenen Kanal → geht durch");
ok(loadTasks().find((t) => t.id === "T2")?.invitedBy === I1, "T2 angelegt, Urheber I1");

res = handleTaskInvite(inviteMsg("T3", I1, I1, fresh()), "M1", "Ich", I2);
ok(res === true && loadTasks().some((t) => t.id === "T3"), "Invite mit I1-Absender vom I-Zweitgerät I2 → geht durch");

// Eigentums-Dreh (Kern-Angriff): E1 sendet EHRLICH über seinen eigenen Kanal
// einen Invite mit `task.invitedBy = E1` auf die etablierte T1 → die Bindung
// besteht (keine Fälschung), aber der etablierte Urheber bleibt; der
// anschließende Revoke von E1 scheitert an der `invitedBy`-Prüfung.
seedTask();
res = handleTaskInvite(inviteMsg("T1", "E1", "E1", fresh()), "M1", "Ich", "E1");
ok(res === true, "ehrlicher E1-Invite auf etablierte T1 wird angenommen (Inhalt via LWW)");
ok(loadTasks().find((t) => t.id === "T1")?.invitedBy === I1, "Urheber bleibt I1 — E1 dreht das Eigentum nicht auf sich");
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
      { deviceId: I1, name: "Inviter", role: "editor" },
      { deviceId: "E1", name: "Emil", role: "editor" },
      { deviceId: "M1", name: "Ich", role: "editor" },
    ],
    items: [],
  },
});
const storedLists = () => JSON.parse(localStorage.getItem(TASK_LISTS_KEY) ?? "[]");

res = handleTaskListInvite(listMsg(I1, fresh()), "M1", "Ich", "E1");
ok(res === false, "E1 fälscht Listen-Invite als I1 → Handler weist ab");
ok(!storedLists().some((l) => l.id === "L1"), "gefälschter Listen-Invite legt nichts an");

res = handleTaskListInvite(listMsg(I1, fresh()), "M1", "Ich", I2);
ok(res === true, "Listen-Invite mit I1-Absender vom I-Zweitgerät I2 → geht durch");
ok(storedLists().find((l) => l.id === "L1")?.invitedBy === I1, "L1 angelegt, Listen-Eigentümer I1");

// Eigentums-Dreh auf Listen-Ebene: E1 sendet EHRLICH einen Re-Invite mit
// frischem Stand → Bindung besteht, das etablierte Listen-Eigentum bleibt.
res = handleTaskListInvite(listMsg("E1", fresh()), "M1", "Ich", "E1");
ok(res === true, "ehrlicher E1-Re-Invite auf etablierte L1 wird angenommen");
ok(storedLists().find((l) => l.id === "L1")?.invitedBy === I1, "Listen-Eigentümer bleibt I1 — E1 dreht das Eigentum nicht auf sich");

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
ok(loadTasks().find((t) => t.id === "T1")?.invitedBy === I1, "Item-Urheber bleibt I1 — E1 dreht das Item-Eigentum nicht per Listen-Paket");

// ── 1500b: eine UNBEGLAUBIGTE Liste trägt keine Berechtigung mehr ───────────
// Der Kern des Umbaus. Bis 1500 fragten diese Gates den vollen Personen-Index
// (`isSenderAccountBound`), und der glaubt jeder geteilten Liste. Gemessen
// (1414bn): Ben trägt ANNAS Gerät in seine EIGENE Liste, unterschreibt sie ECHT
// — und darf danach für Anna handeln. Jetzt fragen sie `isSenderAccountProven`,
// und das sieht nur den BEGLAUBIGTEN Teil einer Liste.
//
// Zwei Fälle, und der zweite ist der Angriff:
//   • Konto U: eigene Liste, aber OHNE Beglaubigung (alte App-Fassung) — sein
//     Zweitgerät U2 darf NICHT für den U1-Eintrag sprechen. Das ist die
//     benannte Restfläche (P14): ehrlich, und trotzdem zu, bis er aktualisiert.
//   • Angreifer E1 führt in seiner eigenen Liste ANNAS Zweitgerät A2 auf.
//     Beglaubigt ist sie nicht — er könnte sie gar nicht beglaubigen, dafür
//     bräuchte er A2s privaten Geräte-Schlüssel (Glied 4).
//
// WARUM A2 UND NICHT A1 — der erste Versuch hier nahm A1, und die Gegenprobe
// fiel um: A1 hat MIR selbst schon eine Liste geschickt, also greift das
// Hebel-2-Veto (691) und der volle Index vereinigt gar nicht erst. Genau das
// steht auch im Befund von 1414bn: der Angriff wirkt bei einem Gerät, das mir
// gegenüber NIE selbst gesprochen hat — dessen eigene Liste kann nicht
// widersprechen. A2 ist so ein Gerät. Ohne diesen Unterschied misst der Fall
// den Riegel gar nicht, sondern nur das Veto daneben.
const rostersBefore = JSON.parse(localStorage.getItem("aregoland_contact_device_rosters"));
localStorage.setItem("aregoland_contact_device_rosters", JSON.stringify({
  ...rostersBefore,
  U1: { devices: [
    { deviceId: "U1", publicKeyJwk: {}, isMain: true, updatedAt: rosterStamp },
    { deviceId: "U2", publicKeyJwk: {}, isMain: false, updatedAt: rosterStamp },
  ], updatedAt: rosterStamp },                       // KEIN `attested`
  E1: { devices: [
    { deviceId: "E1", publicKeyJwk: {}, isMain: true, updatedAt: rosterStamp },
    { deviceId: A2, publicKeyJwk: {}, isMain: false, updatedAt: rosterStamp },
  ], updatedAt: rosterStamp },                       // KEIN `attested` — 1414bn
}));

// Gegenprobe zuerst: der volle Index vereinigt beides weiterhin. Ohne sie hieße
// „geht nicht" womöglich nur, dass die Welt gar nicht steht (1375).
ok(isSenderAccountBound("U1", "U2") === true,
  "Gegenprobe: der VOLLE Index führt U1 und U2 weiter zusammen (Anzeige bleibt)");
ok(isSenderAccountBound(A2, "E1") === true,
  "Gegenprobe: der VOLLE Index glaubt E1 auch Annas Zweitgerät — die Behauptung von 1414bn");

ok(isSenderAccountProven("U1", "U2") === false,
  "unbeglaubigte Liste: U2 spricht NICHT für den U1-Eintrag (Restfläche, P14)");
ok(isSenderAccountProven(A2, "E1") === false,
  "eingekopiertes Fremd-Gerät: E1 spricht NICHT für A2 (1414bn ist zu)");
// Und weil A2 über Annas BEGLAUBIGTE Liste zu A1 gehört, hätte E1 damit auch
// für den A1-Eintrag gesprochen — der Angriff geht über die Vereinigung, nicht
// über die eine Kennung.
ok(isSenderAccountBound(A1, "E1") === true,
  "Gegenprobe: über die Vereinigung reichte die Behauptung bis zum A1-Eintrag");
ok(isSenderAccountProven(A1, "E1") === false,
  "und auch dorthin nicht mehr");

// Und jetzt durch einen echten Handler — die Zeile, um die es geht.
seedTask();
res = handleTaskStatusUpdate({ taskId: "T1", deviceId: A1, status: "done", updatedAt: fresh() }, "E1");
ok(res === false, "E1 meldet Status als A1 über die eingekopierte Liste → Handler weist ab");
ok(loadTasks().find((t) => t.id === "T1")?.invitedMembers.find((m) => m.deviceId === A1)?.status !== "done",
  "A1-Status ist NICHT erledigt — die Behauptung wurde keine Berechtigung");

// Die Gegenrichtung im selben Atemzug: das BEGLAUBIGTE Zweitgerät trägt weiter.
res = handleTaskStatusUpdate({ taskId: "T1", deviceId: A1, status: "done", updatedAt: fresh() }, A2);
ok(res === true, "Gegenrichtung: das beglaubigte Zweitgerät A2 spricht weiter für A1");

// ── 1500b: keine Berechtigungs-Zeile nimmt mehr die behauptbare Fassung ─────
// Die Faelle oben fahren die Aufgaben-Handler wirklich. Die uebrigen
// Berechtigungs-Gates liegen in einem React-Hook und in Modulen, die man hier
// nicht als Einheit fahren kann — fuer sie steht diese Quelltext-Pruefung, nach
// demselben Muster wie Abschnitt 6 in `group-actor-proof.smoke.mjs`.
//
// Die Liste ist die Flaeche, die in 1500b gezaehlt wurde: 32 umgestellte
// Stellen (task-invitations 13, use-p2p-handlers 15, calendar-invitations 1,
// calendar-resync 1, share-consent 2).
const { readFileSync } = await import("node:fs");
const rechteDateien = [
  "src/app/lib/task-invitations.ts",
  "src/app/hooks/use-p2p-handlers.ts",
  "src/app/lib/calendar-invitations.ts",
  "src/app/lib/calendar-resync.ts",
];
// Nur Code-Zeilen, und ohne die DEFINITION: `task-invitations.ts` erklaert
// beide Fassungen, und `isSenderAccountBound` bleibt als Funktion bestehen —
// die Anzeige braucht sie. Geprueft wird, dass sie dort nicht mehr AUFGERUFEN
// wird. Ohne diesen Ausschluss faende die Pruefung ihre eigene Ueberschrift.
const codeZeilen = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8")
  .split("\n")
  .filter((l) => {
    const t = l.trimStart();
    return !t.startsWith("*") && !t.startsWith("//") && !t.startsWith("/*")
      && !t.startsWith("export function") && !t.startsWith("function");
  });

// 4393u: in use-p2p-handlers.ts two DIAGNOSTIC lines read the claimable form —
// a waiting heart or comment names in the report whether its sender was
// „belegt", „behauptet" or „fremd". That is a log line, no permission; like
// share-consent below it is named here, so that a third use (or a log line
// turned into a check) goes red.
const istDiagnose = (f, l) => f === "src/app/hooks/use-p2p-handlers.ts"
  && (l.trimStart().startsWith("const claimed = ") || l.includes("logDiag("));
{
  const diag = codeZeilen("src/app/hooks/use-p2p-handlers.ts").filter((l) => l.includes("isSenderAccountBound(") && istDiagnose("src/app/hooks/use-p2p-handlers.ts", l));
  ok(diag.length === 2, `use-p2p-handlers.ts: genau die zwei Diagnose-Zeilen lesen die behauptbare Fassung (${diag.length})`);
}
for (const f of rechteDateien) {
  const zeilen = codeZeilen(f).filter((l) => !istDiagnose(f, l));
  // Gegenprobe zuerst: die Datei muss ueberhaupt eine Bindungs-Pruefung haben.
  // Sonst hiesse „kein Treffer" nur, dass der Pfad falsch ist (1375).
  ok(zeilen.some((l) => l.includes("isSenderAccountProven(")),
    `Gegenprobe: ${f} prueft ueberhaupt die Absender-Bindung`);
  ok(!zeilen.some((l) => l.includes("isSenderAccountBound(")),
    `${f} nimmt an KEINER Berechtigungs-Zeile die behauptbare Fassung`);
}

// `share-consent.ts` ist die AUSNAHME und darum eigens aufgefuehrt: dort sind
// zwei Zeilen umgestellt (Verwalter-Bypass, eigenes-Konto-Bypass), und EINE
// bleibt bewusst auf der behauptbaren Fassung — `pendingSharesFromPerson`
// gruppiert offene Freigaben unter der Vertreter-Zeile eines Multi-Geraet-
// Kontos. Das ist Anzeige, keine Berechtigung; enger gestellt verschwaende eine
// ehrliche Freigabe vom Zweitgeraet aus der Liste, ohne dass es jemand saehe
// (P14). Faellt diese Zeile um, hat jemand die Grenze verschoben — in die eine
// oder die andere Richtung.
{
  const zeilen = codeZeilen("src/app/lib/share-consent.ts");
  const behauptbar = zeilen.filter((l) => l.includes("isSenderAccountBound("));
  ok(zeilen.some((l) => l.includes("isSenderAccountProven(")),
    "Gegenprobe: share-consent.ts prueft ueberhaupt die Absender-Bindung");
  ok(behauptbar.length === 1 && behauptbar[0].includes("pendingSharesFromPerson")
     || behauptbar.length === 1 && behauptbar[0].includes("s.fromDeviceId"),
    "share-consent.ts: GENAU EINE behauptbare Zeile, und es ist die Anzeige-Gruppierung");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
