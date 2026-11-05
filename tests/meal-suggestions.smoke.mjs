// Smoke for „Mahlzeiten teilen" (src/app/lib/meal-suggestions.ts, 0.1.106).
//
// Holds:
//   • buildMealSuggestion / cleanMeals: only meals with a name and a time
//     span go; none → nothing to send.
//   • isMealSuggestionSenderKnown: a contact or a member of a group I am in —
//     a stranger is not.
//   • applyReceivedMealSuggestion: only from its author; a newer one of the
//     same person replaces the older open card; the same packet twice is one.
//   • decideMealSuggestion „Übernehmen": one block „Essen" per meal, every day,
//     my other blocks untouched; a later suggestion of the same person replaces
//     its blocks instead of adding a second set; a meal I already have as a
//     block exactly is not laid twice. „Lassen" lays nothing. Both close the card.
//   • a decision from my own device (the pot) closes the card here too.
//   • pending outbox: one entry per line, newest wins.
//
// Runs as:  npx tsx tests/meal-suggestions.smoke.mjs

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

// 3642aa: card 14 lives in the core's cards module (card 0.134.5), which the
// app loads after the first paint; here it is waited for once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

const ms = await import("../src/app/lib/meal-suggestions.ts");
const { loadTimeBlocks, persistTimeBlockList } = await import("../src/app/lib/time-blocks-store.ts");
const { saveGroupMembers } = await import("../src/app/lib/menschen-group-members.ts");
const { savePersistedChat } = await import("../src/app/lib/chats.ts");
ms.initMealSuggestionSync();

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const later = (iso, ms_ = 60_000) => new Date(Date.parse(iso) + ms_).toISOString();

const karin = "karin1", lena = "lena1", fremd = "fremd1";
localStorage.setItem("aregoland_contacts", JSON.stringify([{ deviceId: karin, displayName: "Karin", publicKeyJwk: {}, addedAt: new Date().toISOString() }]));
savePersistedChat({ id: "g1", name: "Familie", avatarUrl: "", isGroup: true, lastMessage: "", time: "", sortKey: 1, unreadCount: 0, roomId: "g1" });
saveGroupMembers("g1", [{ deviceId: lena, role: "member", name: "Lena" }]);

// Building.
ok(ms.buildMealSuggestion([{ name: "Frühstück" }, { name: "Kaputt", from: "12:00", to: "11:00" }], { deviceId: karin, name: "Karin" }) === null, "no meal with a time span → nothing");
const fromKarin = ms.buildMealSuggestion([{ name: "Frühstück", from: "07:00", to: "07:30" }, { name: "Snack" }, { name: "Abendessen", from: "18:30", to: "19:15" }], { deviceId: karin, name: "Karin" });
ok(fromKarin && fromKarin.meals.length === 2 && fromKarin.meals[1].name === "Abendessen", "only meals with a time go");

// Who may send.
ok(ms.isMealSuggestionSenderKnown(karin), "a contact is known");
ok(ms.isMealSuggestionSenderKnown(lena), "a member of a group I am in is known");
ok(!ms.isMealSuggestionSenderKnown(fremd), "a stranger is not");

// Receiving.
ok(!ms.applyReceivedMealSuggestion(fromKarin, lena), "only from its author");
ok(ms.applyReceivedMealSuggestion(fromKarin, karin) && ms.openMealSuggestions().length === 1, "Karin's suggestion stands as a card");
ok(ms.applyReceivedMealSuggestion(fromKarin, karin) && ms.openMealSuggestions().length === 1, "the same packet twice is one card");
const newer = { ...fromKarin, id: "meals-newer", sentAt: later(fromKarin.sentAt), meals: [{ name: "Mittagessen", from: "12:00", to: "13:00" }] };
ok(ms.applyReceivedMealSuggestion(newer, karin), "a newer one arrives");
ok(ms.openMealSuggestions().map((s) => s.id).join() === "meals-newer", "…and replaces the older open card");
ok(ms.applyReceivedMealSuggestion({ ...fromKarin, id: "meals-old2", sentAt: fromKarin.sentAt }, karin) && ms.openMealSuggestions().map((s) => s.id).join() === "meals-newer", "an older one arriving late does not stand as a card");

// Übernehmen.
persistTimeBlockList([{ id: "work", name: "Arbeit", daysOfWeek: [0, 1, 2, 3, 4], startTime: "08:00", endTime: "16:00", isInterruptible: false, priority: 0 }]);
ok(ms.decideMealSuggestion("meals-newer", "taken"), "Übernehmen stores");
let blocks = loadTimeBlocks();
ok(blocks.length === 2 && blocks.some((b) => b.id === "work"), "my other block stays");
const meal = blocks.find((b) => b.name === "Mittagessen");
ok(meal && meal.blockType === "meal" && meal.startTime === "12:00" && meal.endTime === "13:00" && meal.daysOfWeek.length === 7, "one block „Essen\" per meal, every day");
ok(ms.openMealSuggestions().length === 0, "the card is closed");
const third = { ...fromKarin, id: "meals-third", sentAt: later(newer.sentAt), meals: [{ name: "Mittagessen", from: "12:30", to: "13:30" }, { name: "Arbeit", from: "08:00", to: "16:00" }] };
ms.applyReceivedMealSuggestion(third, karin);
ms.decideMealSuggestion("meals-third", "taken");
blocks = loadTimeBlocks();
ok(blocks.filter((b) => b.name === "Mittagessen").length === 1 && blocks.find((b) => b.name === "Mittagessen").startTime === "12:30", "a later suggestion of the same person replaces its blocks");
ok(blocks.filter((b) => b.name === "Arbeit").length === 1 && blocks.length === 2, "a meal I already have as a block exactly is not laid twice");

// Lassen.
const fromLena = ms.buildMealSuggestion([{ name: "Brunch", from: "10:00", to: "11:00" }], { deviceId: lena, name: "Lena" });
ms.applyReceivedMealSuggestion(fromLena, lena);
const before = loadTimeBlocks().length;
ok(ms.decideMealSuggestion(fromLena.id, "left") && loadTimeBlocks().length === before && ms.openMealSuggestions().length === 0, "Lassen lays nothing and closes the card");

// A decision from my other device.
const fromLena2 = { ...fromLena, id: "meals-lena2", sentAt: later(fromLena.sentAt) };
ms.applyReceivedMealSuggestion(fromLena2, lena);
ok(ms.openMealSuggestions().length === 1, "Lena's second suggestion stands");
ok(ms.applySyncedMealSuggestion({ ...fromLena2, decision: "left", decidedAt: later(fromLena2.sentAt) }) && ms.openMealSuggestions().length === 0, "a decision from my other device closes the card here");

// 4348: the queue lies in the travelling pot, addressed by the TARGET device — a
// room is a pair room of THIS device (`targetOfRoom`), so the world has one.
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "me", keyType: "jwk" }));
// Pending outbox.
ms.addMealSuggestionPending("me:peer", fromKarin, "ack-1");
ms.addMealSuggestionPending("me:peer", newer, "ack-2");
ok(ms.loadMealSuggestionPending("me:peer").length === 1 && ms.loadMealSuggestionPending("me:peer")[0].id === "meals-newer", "pending keeps the newest per line");
ms.removeMealSuggestionPending("me:peer", "meals-newer");
ok(ms.loadMealSuggestionPending("me:peer").length === 0 && ms.listMealSuggestionPendingRooms().length <= 1, "pending removed");

console.log(`meal-suggestions: ${pass} ok, ${fail} fail`);
if (fail) process.exit(1);
