// Smoke für die Familien-Gruppen-Projektion (family-group-materialize.ts, 757l Teil 2).
//
// Abgesichert:
//   • materializeFamilyGroups: legt PersistedChat(isGroup) + GroupMeta(system.kind=family)
//     + group_members an; Ersteller = owner, Kind = member; eigener Name = defaultName,
//     fremde Namen via resolveName.
//   • idempotent (keine Doppel-Mitglieder/-Chats).
//   • verwaiste Projektion (Familie aufgelöst / ich raus) wird entfernt.
//   • isFamilyGroup.
//   • fg-… hängt am normalen Gruppen-Pfad: isGroupId erkennt die Id (Verbinden/
//     Fanout in App.tsx), saveHistory/loadHistory legen den Verlauf ab — beides
//     über die zentrale Raum-Kennungs-Weiche (room-id.ts). Vorher kannten beide
//     Prüfungen nur `group-`: kein Verlauf, keine Verbindung, kein Senden.
//   • saveGroupMeta erzwingt für fg-… die Familien-Markierung (system.kind) aus
//     dem Präfix — das Wire-Format trägt sie nicht, und ein Empfangs-Bootstrap
//     ohne sie legte die Familie als normale, voll verwaltbare Gruppe an.
//
// Läuft als:  npm run test:family-group-materialize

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const { createFamilyGroup, removeFamilyGroupsFromCreator } = await import("../src/app/lib/family-group.ts");
const { materializeFamilyGroups, isFamilyGroup } = await import("../src/app/lib/family-group-materialize.ts");
const { loadPersistedChats, saveHistory, loadHistory } = await import("../src/app/lib/chats.ts");
const { loadGroupMembers, loadGroupMeta, saveGroupMeta, isGroupId } = await import("../src/app/lib/menschen-group-members.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

const resolve = (id) => ({ A: "Anna", B: "Ben", C: "Kai" }[id] ?? id);
const familyOf = (name) => `Familie von ${name}`;

// Familie: Verwalter A (Ersteller) + Kind C. OHNE eigenen Namen → Default-Name greift.
const g = createFamilyGroup({ creatorId: "A", members: [{ deviceId: "C", role: "child" }] });
ok(materializeFamilyGroups("A", resolve, "Anna", familyOf) === true, "materialize: true bei einer Familie");

const chat = loadPersistedChats().find((c) => c.id === g.id);
ok(chat && chat.isGroup === true, "PersistedChat als Gruppe angelegt");
ok(chat && chat.roomId === g.id, "roomId = Familien-Gruppen-Id");
ok(loadGroupMeta(g.id)?.system?.kind === "family", "GroupMeta.system.kind = family");
ok(isFamilyGroup(g.id) === true, "isFamilyGroup true");
// Befund 1 (757bc): Karten-Name aus dem ERSTELLER, nicht aus dem eigenen Namen.
ok(chat && chat.name === "Familie von Anna", "Karten-Name aus Ersteller (Verwalter-Sicht)");

const members = loadGroupMembers(g.id);
ok(members.length === 2, "2 Mitglieder projiziert (A + C)");
ok(members.find((m) => m.deviceId === "A")?.role === "owner", "Ersteller A = owner");
ok(members.find((m) => m.deviceId === "A")?.displayName === "Anna", "eigener Name = defaultName");
ok(members.find((m) => m.deviceId === "C")?.displayName === "Kai", "Kind-Name via resolveName");
ok(members.find((m) => m.deviceId === "C")?.role === "member", "Kind C = member");

// Gruppen-Pfad: die Familien-Id muss als Gruppen-Raum erkannt werden (daran
// hängen Verbinden beim Öffnen und der Sende-Fanout) und ihr Verlauf muss
// die Ablage-Weiche passieren (daran hängt saveHistory/loadHistory).
ok(isGroupId(g.id) === true, "isGroupId erkennt fg-… als Gruppen-Raum");
saveHistory(g.id, [{ id: "fg-m1", text: "Hallo Familie", sender: "me", timestamp: "12:00", status: "sent", type: "text" }]);
ok(loadHistory(g.id).some((m) => m.id === "fg-m1"), "Familien-Verlauf wird abgelegt und wieder geladen");

// Empfangs-Bootstrap-Schutz: das Gruppen-Wire-Format trägt nur {name, avatar} —
// legt der Empfang eine unbekannte fg-Gruppe an (saveGroupMeta OHNE system),
// muss die Familien-Markierung aus dem Präfix erzwungen werden. Sonst stünde
// die Familie als normale Gruppe in der Menschen-Liste (menschen.ts filtert
// über system) und „Gruppe verlassen" wäre entsperrt (GroupProfileScreen).
saveGroupMeta({ id: "fg-bootstrap112233445566aa", name: "Familie X", createdAt: "2026-01-01T00:00:00.000Z" });
ok(loadGroupMeta("fg-bootstrap112233445566aa")?.system?.kind === "family", "saveGroupMeta erzwingt family-Markierung für fg-…");
saveGroupMeta({ id: "group-bootstrap1122334455", name: "Normale Gruppe", createdAt: "2026-01-01T00:00:00.000Z" });
ok(loadGroupMeta("group-bootstrap1122334455")?.system === undefined, "saveGroupMeta lässt normale Gruppen unmarkiert");

// Befund 1 (757bc), Kern: aus KIND-Sicht heißt dieselbe Familie NICHT nach dem
// Kind, sondern nach dem Ersteller — sonst wären zwei Familien-Karten (getrennte
// Eltern) beim Kind gleichnamig. materialize aus C's Sicht (defaultName = "Kai").
ok(materializeFamilyGroups("C", resolve, "Kai", familyOf) === true, "materialize aus Kind-Sicht");
ok(loadPersistedChats().find((c) => c.id === g.id)?.name === "Familie von Anna", "Karten-Name aus Ersteller (Kind-Sicht) — nicht 'Kai'");

// Idempotent.
ok(materializeFamilyGroups("A", resolve, "Anna", familyOf) === true, "idempotent: erneut ok");
ok(loadGroupMembers(g.id).length === 2, "keine Doppel-Mitglieder");
ok(loadPersistedChats().filter((c) => c.id === g.id).length === 1, "kein Doppel-Chat");

// Verwaiste Projektion: Familie aufgelöst → materialize entfernt Projektion.
removeFamilyGroupsFromCreator(["A"]);
ok(materializeFamilyGroups("A", resolve, "Anna", familyOf) === true, "materialize meldet Entfernung (removed)");
ok(!loadPersistedChats().some((c) => c.id === g.id), "PersistedChat entfernt (verwaist)");
ok(loadGroupMeta(g.id) === null, "GroupMeta entfernt");
ok(isFamilyGroup(g.id) === false, "isFamilyGroup false nach Entfernen");

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
