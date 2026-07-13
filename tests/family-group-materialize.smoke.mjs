// Smoke für die Familien-Gruppen-Projektion (family-group-materialize.ts, 757l Teil 2).
//
// Abgesichert:
//   • materializeFamilyGroups: legt PersistedChat(isGroup) + GroupMeta(system.kind=family)
//     + group_members an; Ersteller = owner, Kind = member; eigener Name = defaultName,
//     fremde Namen via resolveName.
//   • idempotent (keine Doppel-Mitglieder/-Chats).
//   • verwaiste Projektion (Familie aufgelöst / ich raus) wird entfernt.
//   • isFamilyGroup.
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
const { loadPersistedChats } = await import("../src/app/lib/chats.ts");
const { loadGroupMembers, loadGroupMeta } = await import("../src/app/lib/menschen-group-members.ts");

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
