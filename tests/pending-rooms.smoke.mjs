// Smoke für den zentralen Pending-Room-Sammler (getRoomsWithPending, chats.ts).
//
// 757be/757bh: Der zentrale Wieder-Online-Flush (flushAllPending) verbindet nur
// Rooms neu, die getRoomsWithPending liefert. Deckt der Sammler eine P2P-Pending-
// Warteschlange NICHT ab, hängt sie auf einem frisch verknüpften, noch nie per Chat
// aktiven Room fest (die Familien-Gruppe/-Moment erreichte das Kind nie). Dieser
// Guard stellt sicher, dass ALLE room-gekeyten Pending-Präfixe erfasst werden — leere
// Queues NICHT.
//
// Läuft als:  npm run test:pending-rooms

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
// Kein indexedDB → der Datei-Room-Scan in getRoomsWithPending wirft und wird
// abgefangen (degradiert auf localStorage-Rooms) — genau der dokumentierte Pfad.

const { getRoomsWithPending } = await import("../src/app/lib/chats.ts");

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.error("FAIL:", m); } };

// Je ein Wartendes unter verschiedenen Präfixen (nicht-leer) + eine LEERE Queue.
localStorage.setItem("aregoland_moments_pending_room-A-C", JSON.stringify([{ kind: "post", momentId: "m1" }]));
localStorage.setItem("aregoland_family_group_pending_room-A-C", JSON.stringify([{ id: "fg-1" }]));
localStorage.setItem("aregoland_family_round_pending_room-C-A", JSON.stringify([{ childId: "C" }]));
localStorage.setItem("aregoland_pocket_money_pending_room-P", JSON.stringify([{ id: "pm1" }]));
localStorage.setItem("aregoland_cost_pending_room-K", JSON.stringify([{ id: "c1" }]));
localStorage.setItem("aregoland_budget_pending_room-B", JSON.stringify([{ kind: "config", item: { groupId: "g", memberDeviceId: "d" } }]));
localStorage.setItem("aregoland_bring_pending_room-EMPTY", "[]"); // leer → NICHT dabei
localStorage.setItem("aregoland_unrelated_key", "x");             // kein Pending-Präfix

const rooms = new Set(await getRoomsWithPending());

ok(rooms.has("room-A-C"), "Momente-Pending-Room erfasst (757bh)");
ok(rooms.has("room-A-C"), "Familien-Gruppen-Pending-Room erfasst (757be)");
ok(rooms.has("room-C-A"), "Familien-Runden-Pending-Room erfasst");
ok(rooms.has("room-P"), "Taschengeld-Pending-Room erfasst");
ok(rooms.has("room-K"), "Kosten-Pending-Room erfasst");
ok(rooms.has("room-B"), "Budget-Pending-Room erfasst (11.23)");
ok(!rooms.has("room-EMPTY"), "leere Queue wird NICHT als Pending gezählt");
ok(!rooms.has("aregoland_unrelated_key"), "Nicht-Pending-Key ignoriert");

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
