// Belohnungs-Bilanz im Haus (6.34f) — die Punkte/Sterne/Serie eines Kindes
// müssen den Räume-Sync überleben. Vorher gingen sie doppelt verloren: der
// Sender liess sie im Payload weg, und der Empfänger ersetzte die Mitglieder
// wholesale, wodurch jeder eingehende Sync die Bilanz jedes Kindes löschte.
//
// Die Bilanz ist deshalb ein append-only Ledger (`SpaceMember.rewardAwards`)
// und kein Zähler: Punkte vergibt das Gerät, das die Aufgabe auf `done` setzt —
// mal das Kind selbst, mal der Aufgabensteller beim Akzeptieren des Nachweises.
// Auf einem geteilten Zähler wäre jeder Award ein Read-modify-write auf
// repliziertem Zustand und zwei Geräte verlören sich gegenseitig die Awards.
//
// Abgesichert:
//   • Award schreibt einen Ledger-Eintrag und erhöht die Space-Version (sonst
//     verwirft das Versions-Gate des Empfängers den Sync).
//   • Bilanz wird aus dem Ledger abgeleitet (Punkte, Sterne, Serie).
//   • buildSyncPayload trägt `rewardAwards` (vorher gestrippt).
//   • mergeSpaceMembers vereinigt Ledger statt zu ersetzen — der Kernbug:
//     ein Sync ohne Bilanz-Felder darf lokale Punkte nicht löschen.
//   • Nebenläufigkeit: zwei Geräte, je ein Award ohne Sync dazwischen → beide
//     Awards überleben (auf einem Zähler wäre einer weg).
//   • Doppel-Award: Kind und Elternteil haken dieselbe Aufgabe ab → einmal
//     gezählt (Dedup über die Vorkommens-id).
//   • mergeRewardAwardsOnly: Ledger konvergiert auch, wenn das Versions-Gate
//     den Sync als Ganzes ablehnt (sonst verliert das Kind gegen den Gründer).
//   • Bestands-Bilanz wird beim nächsten Award verlustfrei in den Ledger
//     gehoben und dabei nicht doppelt gezählt.
//
// Läuft als:  npx tsx tests/room-task-rewards.smoke.mjs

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
  awardRoomTaskCompletion,
  getRewardBalance,
  aggregateRewardBalanceForChild,
  completeRoomTaskOccurrence,
  roomTaskOccurrenceId,
  saveRoomTasks,
} = await import("../src/app/lib/room-tasks.ts");
const { buildSyncPayload, mergeSpaceMembers, mergeRewardAwardsOnly } = await import("../src/app/lib/spaces-domain.ts");
const { SpaceVersionStore } = await import("../src/app/lib/gossip.ts");
// Card 5 (recurrence, series, day spans) runs in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── Welt ────────────────────────────────────────────────────────────────────
// Familien-Raum (Belohnung dort immer aktiv), ein Kind + ein Elternteil.
// 3404: Kein Haus trägt mehr, wer ein Kind ist. Den Award vergibt nur ein Gerät,
// das das Kind kennt: das eigene Kind-Konto (Identität `is_child`, Verwalter
// MUTTER) oder das Gerät des Verwalters (`linked_children`). Das `is_child` an
// den Mitglieds-Einträgen unten ist Altbestand und wird ignoriert.
const SPACE = "haus-familie";
const KIND = "kind-anna@aregoland";
const MUTTER = "mutter@aregoland";
const SPACES_KEY = "aregoland_spaces";

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function dayOffset(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Setzt die Welt zurück: ein Familien-Raum, Identität = `me`. */
function seed(me, members) {
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify(me === KIND
    ? { deviceId: me, displayName: me, is_child: true, guardians: [MUTTER] }
    : { deviceId: me, displayName: me }));
  if (me === MUTTER) localStorage.setItem("aregoland_linked_children", JSON.stringify([{ childId: KIND, displayName: "Anna" }]));
  localStorage.setItem(SPACES_KEY, JSON.stringify([{
    id: SPACE,
    name: "Familie",
    description: "",
    template: "family",
    color: "from-purple-600 to-fuchsia-500",
    founderId: MUTTER,
    members: members ?? [
      { deviceId: MUTTER, displayName: "Mutter", role: "founder", roles: ["founder"] },
      { deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"], is_child: true },
    ],
    channels: [], customRoles: [], posts: [], rooms: [], tags: [], visibility: "private",
  }]));
}

function membersOf() {
  return JSON.parse(localStorage.getItem(SPACES_KEY))[0].members;
}

function memberOf(deviceId) {
  return membersOf().find((m) => m.deviceId === deviceId);
}

// ── Award schreibt Ledger + bumpt Version ───────────────────────────────────
console.log("\n── Award: Ledger-Eintrag + Versions-Bump ──");
{
  seed(KIND);
  const before = SpaceVersionStore.get(SPACE).version;
  const awarded = awardRoomTaskCompletion(SPACE, [KIND], 5, "task-1");

  ok(awarded.length === 1 && awarded[0] === KIND, "Kind wird beschenkt");
  ok(memberOf(KIND).rewardAwards?.length === 1, "ein Ledger-Eintrag entstanden");
  ok(memberOf(KIND).rewardAwards[0].id === "task-1", "Eintrag trägt die Vorkommens-id");
  ok(memberOf(KIND).rewardAwards[0].points === 5, "Eintrag trägt die Punkte");
  ok(getRewardBalance(SPACE, KIND).points === 5, "Bilanz leitet 5 Punkte ab");
  ok(SpaceVersionStore.get(SPACE).version > before,
    "Space-Version erhöht — sonst verwirft das Gate des Empfängers den Sync");
}

{
  seed(MUTTER);
  awardRoomTaskCompletion(SPACE, [MUTTER], 5, "task-1");
  ok((memberOf(MUTTER).rewardAwards ?? []).length === 0,
    "Nicht-Kind kriegt keine Schatten-Bilanz");
  // 3404: der Verwalter (verknüpftes Kind) vergibt die Punkte seines Kindes.
  ok(awardRoomTaskCompletion(SPACE, [KIND], 3, "task-2").length === 1 && memberOf(KIND).rewardAwards.length === 1,
    "Verwalter-Gerät beschenkt sein verknüpftes Kind");
}

{
  // 3404: ein anderes Gerät weiß nicht, dass KIND ein Kind ist — keine Punkte,
  // auch wenn ein Alt-`is_child` am Eintrag steht.
  seed("tante@aregoland", [
    { deviceId: MUTTER, displayName: "Mutter", role: "founder", roles: ["founder"] },
    { deviceId: "tante@aregoland", displayName: "Tante", role: "admin", roles: ["admin"] },
    { deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"], is_child: true },
  ]);
  ok(awardRoomTaskCompletion(SPACE, [KIND], 3, "task-3").length === 0,
    "ein Gerät, das das Kind nicht kennt, vergibt keine Punkte");
}

// ── Ableitung: Punkte, Sterne, Serie ────────────────────────────────────────
console.log("\n── Ableitung aus dem Ledger ──");
{
  seed(KIND);
  awardRoomTaskCompletion(SPACE, [KIND], 12, "task-1");
  const b = getRewardBalance(SPACE, KIND);
  ok(b.points === 12 && b.stars === 1, "10 Punkte = 1 Stern");
  ok(b.streak === 1, "erster Tag → Serie 1");
  ok(b.lastTaskDoneDay === today(), "letzter Erledigungstag = heute");
}

{
  // Serie über drei zusammenhängende Tage — direkt am Ledger gesetzt, weil der
  // Award immer „heute" bucht.
  seed(KIND, [
    { deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"], is_child: true,
      rewardAwards: [
        { id: "a", points: 1, day: dayOffset(-2) },
        { id: "b", points: 1, day: dayOffset(-1) },
        { id: "c", points: 1, day: today() },
      ] },
  ]);
  ok(getRewardBalance(SPACE, KIND).streak === 3, "drei zusammenhängende Tage → Serie 3");
}

{
  seed(KIND, [
    { deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"], is_child: true,
      rewardAwards: [
        { id: "a", points: 1, day: dayOffset(-9) },
        { id: "b", points: 1, day: dayOffset(-1) },
      ] },
  ]);
  ok(getRewardBalance(SPACE, KIND).streak === 1, "Lücke bricht die Serie, gestern zählt noch");
}

{
  seed(KIND, [
    { deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"], is_child: true,
      rewardAwards: [{ id: "a", points: 4, day: dayOffset(-5) }] },
  ]);
  const b = getRewardBalance(SPACE, KIND);
  ok(b.streak === 0, "letzter Tag lange her → Serie 0");
  ok(b.points === 4, "Punkte bleiben trotzdem erhalten");
}

// ── Sendeseite: rewardAwards reisen mit ─────────────────────────────────────
console.log("\n── buildSyncPayload trägt den Ledger ──");
{
  seed(KIND);
  awardRoomTaskCompletion(SPACE, [KIND], 7, "task-1");
  const space = JSON.parse(localStorage.getItem(SPACES_KEY))[0];
  const payload = buildSyncPayload(space, MUTTER);
  const kindInPayload = payload.members.find((m) => m.deviceId === KIND);
  ok(kindInPayload?.rewardAwards?.length === 1, "Ledger ist im Sync-Payload");
  ok(kindInPayload.rewardAwards[0].points === 7, "Punkte reisen mit");
}

// ── Der Kernbug: eingehender Sync darf die Bilanz nicht löschen ─────────────
console.log("\n── mergeSpaceMembers: Sync löscht keine Punkte mehr ──");
{
  const local = [
    { deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"],
      rewardAwards: [{ id: "task-1", points: 5, day: today() }] },
  ];
  // Alt-Client (oder irgendein Sync vor dem Fix): kennt die Bilanz-Felder nicht.
  const incoming = [{ deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"] }];
  const merged = mergeSpaceMembers(local, incoming);
  ok(merged[0].rewardAwards?.length === 1,
    "Sync ohne Bilanz-Felder löscht den Ledger NICHT (der Kernbug)");
}

{
  const local = [
    { deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"], points: 9, streak: 2, lastTaskDoneDay: today() },
  ];
  const incoming = [{ deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"] }];
  const merged = mergeSpaceMembers(local, incoming);
  ok(merged[0].points === 9, "Bestands-Bilanz überlebt einen eingehenden Sync");
}

{
  // Rollen-Änderung reist weiter voll (nur die Bilanz ist ausgenommen).
  const local = [{ deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"] }];
  const incoming = [{ deviceId: KIND, displayName: "Anna", role: "admin", roles: ["admin"] }];
  const merged = mergeSpaceMembers(local, incoming);
  ok(merged[0].role === "admin", "Rollen-Wechsel kommt weiterhin durch");
}

{
  const merged = mergeSpaceMembers([{ deviceId: KIND, displayName: "Anna", role: "guest" }], undefined);
  ok(merged.length === 1 && merged[0].deviceId === KIND, "kein incoming → lokaler Stand bleibt");
}

{
  // Der Sende-Filter liefert jedem, den der Sender nicht als Mitglied führt,
  // eine leere Liste (fail-closed) — etwa bei einem noch nicht gesehenen
  // Beitritt. So ein Sync darf den lokalen Roster nicht leeren.
  const lokal = [{ deviceId: KIND, displayName: "Anna", role: "guest",
    rewardAwards: [{ id: "task-1", points: 5, day: today() }] }];
  const merged = mergeSpaceMembers(lokal, []);
  ok(merged.length === 1, "leerer eingehender Roster löscht die Mitgliederliste NICHT");
  ok(merged[0].rewardAwards?.length === 1, "… und auch nicht den Ledger");
}

// ── Nebenläufigkeit: der Grund für den Ledger ───────────────────────────────
console.log("\n── Nebenläufige Awards auf zwei Geräten ──");
{
  // Kind-Tablet hakt Aufgabe 1 ab, Mutter-Handy Aufgabe 2 — ohne Sync
  // dazwischen. Auf einem `points`-Zähler überlebte nur einer der beiden.
  const tablet = [{ deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"],
    rewardAwards: [{ id: "task-1", points: 5, day: today() }] }];
  const handy = [{ deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"],
    rewardAwards: [{ id: "task-2", points: 3, day: today() }] }];

  const aufTablet = mergeSpaceMembers(tablet, handy);
  const aufHandy = mergeSpaceMembers(handy, tablet);
  const summe = (m) => m[0].rewardAwards.reduce((s, a) => s + a.points, 0);

  ok(summe(aufTablet) === 8, "Tablet: beide Awards überleben (5 + 3 = 8, kein Lost-Update)");
  ok(summe(aufHandy) === 8, "Handy: gleicher Stand — Merge ist reihenfolge-unabhängig");

  const nochmal = mergeSpaceMembers(aufTablet, handy);
  ok(summe(nochmal) === 8, "wiederholter Sync zählt nicht doppelt (idempotent)");
}

{
  // Kind und Mutter haken DIESELBE Aufgabe ab, bevor der Aufgaben-Sync ankommt.
  // Gleiche Vorkommens-id → einmal gezählt.
  const tablet = [{ deviceId: KIND, displayName: "Anna", role: "guest",
    rewardAwards: [{ id: "task-1", points: 5, day: today() }] }];
  const handy = [{ deviceId: KIND, displayName: "Anna", role: "guest",
    rewardAwards: [{ id: "task-1", points: 5, day: today() }] }];
  const merged = mergeSpaceMembers(tablet, handy);
  ok(merged[0].rewardAwards.length === 1, "Doppel-Award desselben Vorkommens zählt einmal");
}

{
  // Zweiter Award auf dasselbe Vorkommen (Doppel-Klick) → kein zweiter Eintrag.
  seed(KIND);
  awardRoomTaskCompletion(SPACE, [KIND], 5, "task-1");
  awardRoomTaskCompletion(SPACE, [KIND], 5, "task-1");
  ok(getRewardBalance(SPACE, KIND).points === 5, "erneuter Award auf dasselbe Vorkommen prallt ab");
}

// ── Empfangs-Härtung: kaputte Einträge vom Peer ─────────────────────────────
console.log("\n── Härtung gegen defekte Ledger-Einträge ──");
{
  const lokal = [{ deviceId: KIND, displayName: "Anna", role: "guest",
    rewardAwards: [{ id: "gut", points: 5, day: today() }] }];
  // Der Schreibpfad lässt nur endliche, positive Punkte durch — der
  // Empfangspfad muss dieselbe Regel prüfen, sonst zieht ein einziger
  // negativer Eintrag die ganze Bilanz ins Minus.
  const kaputt = [{ deviceId: KIND, displayName: "Anna", role: "guest", rewardAwards: [
    { id: "negativ", points: -1000, day: today() },
    { id: "keine-zahl", points: "viel", day: today() },
    { id: "ohne-tag", points: 3 },
    { id: "krummer-tag", points: 3, day: "16.07.2026" },
    { id: "", points: 3, day: today() },
    { id: "sauber", points: 4, day: today() },
  ] }];
  const merged = mergeSpaceMembers(lokal, kaputt);
  const ids = merged[0].rewardAwards.map((a) => a.id).sort();
  ok(JSON.stringify(ids) === JSON.stringify(["gut", "sauber"]),
    "nur wohlgeformte Einträge kommen durch (defekte verworfen)");

  const summe = merged[0].rewardAwards.reduce((s, a) => s + a.points, 0);
  ok(summe === 9, "Bilanz bleibt heil (5 + 4 = 9, kein Minus)");
}

{
  // Zweite Ebene: auch die Ableitung selbst darf sich von einem defekten
  // Eintrag im Storage nicht die Bilanz zerschiessen lassen.
  seed(KIND, [
    { deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"], is_child: true,
      rewardAwards: [
        { id: "gut", points: 5, day: today() },
        { id: "negativ", points: -1000, day: today() },
      ] },
  ]);
  ok(getRewardBalance(SPACE, KIND).points === 5, "Ableitung ignoriert einen negativen Eintrag");
}

{
  // Zukunfts-Tag (falsch gestellte Uhr) darf die Serie nicht kappen.
  seed(KIND, [
    { deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"], is_child: true,
      rewardAwards: [
        { id: "a", points: 1, day: dayOffset(-1) },
        { id: "b", points: 1, day: today() },
        { id: "c", points: 1, day: dayOffset(+30) },
      ] },
  ]);
  ok(getRewardBalance(SPACE, KIND).streak === 2, "Zukunfts-Eintrag bricht die Serie nicht");
}

// ── Ledger konvergiert auch am Versions-Gate vorbei ─────────────────────────
console.log("\n── mergeRewardAwardsOnly (abgelehnter Sync) ──");
{
  // Bumpen Kind und Mutter dieselbe Version, lehnt das Gate einen der Syncs ab
  // — bei Gleichstand entscheidet die Rolle, das Kind (guest) verliert also
  // gegen den Gründer. Der Ledger muss trotzdem ankommen.
  const local = [
    { deviceId: KIND, displayName: "Anna", role: "guest", rewardAwards: [{ id: "task-1", points: 5, day: today() }] },
    { deviceId: MUTTER, displayName: "Mutter", role: "founder" },
  ];
  const incoming = [
    { deviceId: KIND, displayName: "GEFAELSCHT", role: "founder", rewardAwards: [{ id: "task-2", points: 3, day: today() }] },
  ];
  const { members, changed } = mergeRewardAwardsOnly(local, incoming);

  ok(changed === true, "neuer Award im abgelehnten Sync wird erkannt");
  ok(members[0].rewardAwards.length === 2, "Award aus dem abgelehnten Sync kommt an");
  ok(members[0].displayName === "Anna" && members[0].role === "guest",
    "sonst ändert der abgelehnte Sync NICHTS (nur der Ledger wird gerettet)");
  ok(members.length === 2, "lokale Mitgliederliste bleibt die Basis");

  const zweimal = mergeRewardAwardsOnly(members, incoming);
  ok(zweimal.changed === false, "nichts Neues → kein Schreibvorgang");
}

// ── Bestands-Bilanz wird in den Ledger gehoben ──────────────────────────────
console.log("\n── Migration der Bestands-Bilanz ──");
{
  seed(KIND, [
    { deviceId: KIND, displayName: "Anna", role: "guest", roles: ["guest"], is_child: true,
      points: 9, streak: 2, lastTaskDoneDay: dayOffset(-1) },
  ]);
  ok(getRewardBalance(SPACE, KIND).points === 9, "Bestands-Punkte zählen vor der Migration mit");

  awardRoomTaskCompletion(SPACE, [KIND], 4, "task-neu");
  const m = memberOf(KIND);
  ok(m.points === undefined, "Bestandsfeld ist nach dem Heben geräumt");
  ok(m.rewardAwards.length === 2, "Bestand + neuer Award liegen im Ledger");
  ok(m.rewardAwards.some((a) => a.id === `legacy:${KIND}`), "Bestands-Eintrag trägt die eigene Geräte-ID");
  ok(getRewardBalance(SPACE, KIND).points === 13, "9 + 4 = 13 — nichts verloren, nichts doppelt");
}

{
  // Zwei Geräte mit je eigenem Bestand: die Einträge tragen verschiedene IDs
  // und addieren sich, statt sich zu überschreiben.
  const vomTablet = { deviceId: KIND, displayName: "Anna", role: "guest",
    rewardAwards: [{ id: `legacy:${KIND}`, points: 9, day: today() }] };
  const vomHandy = { deviceId: KIND, displayName: "Anna", role: "guest",
    rewardAwards: [{ id: `legacy:${MUTTER}`, points: 6, day: today() }] };
  const merged = mergeSpaceMembers([vomTablet], [vomHandy]);
  const summe = merged[0].rewardAwards.reduce((s, a) => s + a.points, 0);
  ok(summe === 15, "Bestände zweier Geräte addieren sich (9 + 6 = 15)");
}

// ── Vorkommens-id: Serien vergeben pro Instanz ──────────────────────────────
console.log("\n── roomTaskOccurrenceId ──");
{
  const einfach = { id: "t1", spaceId: SPACE, title: "Zimmer", assignedTo: [KIND], status: "open",
    proofRequired: false, proofVisibility: "requester_and_assignee", tags: [], createdBy: MUTTER,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  ok(roomTaskOccurrenceId(einfach) === "t1", "einfache Aufgabe → id");

  const serie = { ...einfach, recurrence: "FREQ=DAILY", dueDate: "2026-07-16" };
  ok(roomTaskOccurrenceId(serie) === "t1:2026-07-16", "Serie → id + dueDate des Vorkommens");
}

{
  // Vorrücken einer Serie: der Award muss auf das ERLEDIGTE Vorkommen gehen,
  // nicht auf das nächste — sonst könnte das nächste nie gutgeschrieben werden.
  seed(KIND);
  saveRoomTasks(SPACE, [{
    id: "t-serie", spaceId: SPACE, title: "Müll", assignedTo: [KIND], status: "open",
    proofRequired: false, proofVisibility: "requester_and_assignee", tags: [], createdBy: MUTTER,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    recurrence: "FREQ=DAILY", dueDate: dayOffset(0), recurrenceStart: dayOffset(0), rewardPoints: 2,
  }]);
  const result = completeRoomTaskOccurrence(SPACE, "t-serie");
  ok(result.occurrenceId === `t-serie:${dayOffset(0)}`, "occurrenceId zeigt auf das erledigte Vorkommen");
  ok(result.advanced === true, "Serie ist vorgerückt");

  awardRoomTaskCompletion(SPACE, [KIND], 2, result.occurrenceId);
  const next = completeRoomTaskOccurrence(SPACE, "t-serie");
  awardRoomTaskCompletion(SPACE, [KIND], 2, next.occurrenceId);
  ok(getRewardBalance(SPACE, KIND).points === 4, "zwei Vorkommen → zwei Awards (2 + 2)");
}

// ── Aggregat über mehrere Räume ─────────────────────────────────────────────
console.log("\n── aggregateRewardBalanceForChild ──");
{
  seed(KIND);
  awardRoomTaskCompletion(SPACE, [KIND], 5, "task-1");
  const b = aggregateRewardBalanceForChild(KIND, [SPACE, "gibt-es-nicht"]);
  ok(b.points === 5, "unbekannter Raum trägt 0 bei");
}

console.log(failed === 0 ? "\nAlle Prüfungen grün." : `\n${failed} Prüfung(en) FEHLGESCHLAGEN.`);
process.exit(failed > 0 ? 1 : 0);
