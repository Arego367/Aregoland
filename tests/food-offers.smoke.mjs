// Smoke for the group area „Essen" (src/app/lib/food-offers.ts, 0.1.107).
//
// Holds (local core and merge):
//   • createFoodOffer: title, day, recipe, „Ich koche"; count; sorted by day.
//   • setFoodCook / setFoodEating / updateFoodOffer / removeFoodOffer.
//   • applyReceivedFoodOffer from a MEMBER: a new offer only from its author;
//     title/day/recipe/delete only from the author; a cook may take an open
//     offer only for himself and release only his own; „Ich ess mit" only the
//     sender's own mark; per-person LWW keeps two marks made at once.
//   • refused / waits-for-author; pending outbox keeps one version per offer.
//   • „Rezept schicken" (kind "recipe"): only with a recipe, never a day or a
//     cook; the kind arrives with a member's new entry and stays on later
//     states; bringItemsOf turns ingredients into „Wer bringt was" items.
// (Sender proof and group membership are bound in use-p2p-handlers like
//  „Wer bringt was"; across devices the tester checks it.)
//
// Runs as:  npx tsx tests/food-offers.smoke.mjs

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

const fo = await import("../src/app/lib/food-offers.ts");
const { initGroupAreaContentSync } = await import("../src/app/lib/group-area-sync.ts");
initGroupAreaContentSync();
// Card 11: the food offers run in the core's cards module (3956d); their pot
// is registered once it stands — load it once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const later = (iso, ms = 1000) => new Date(Date.parse(iso) + ms).toISOString();

const G = "g1";
const me = { deviceId: "me1", name: "Aras" };
const karin = "karin1", lena = "lena1";

const recipe = { ingredients: [{ name: "Spaghetti", amount: "500 g" }], steps: ["Kochen."], servings: 4 };
const a = fo.createFoodOffer(G, { title: "Spaghetti", day: "2026-10-25", recipe, iCook: true }, me);
const b = fo.createFoodOffer(G, { title: "Pizza bestellen", iCook: false }, me);
ok(a && a.cookDeviceId === "me1" && a.recipe.steps[0] === "Kochen.", "create: recipe and „Ich koche\"");
ok(b && !b.cookDeviceId && !b.day, "create: free text, cook open, no day");
ok(fo.createFoodOffer(G, { title: "  ", iCook: false }, me) === null, "create: no title → nothing");
ok(fo.foodOfferCount(G) === 2 && fo.loadFoodOffers(G).map((o) => o.title).join() === "Spaghetti,Pizza bestellen", "sorted by day, „Ohne Tag\" last");

const eat = fo.setFoodEating(b.id, me, true);
ok(fo.eatersOf(eat).length === 1, "„Ich ess mit\" on");
ok(fo.eatersOf(fo.setFoodEating(b.id, me, false)).length === 0, "„Ich ess mit\" off again");

// A member (Karin) sends states of MY offer b.
const base = fo.loadFoodOffers(G).find((o) => o.id === b.id);
const t1 = later(base.contentUpdatedAt, 5000);
// Karin takes the open cooking for herself and marks herself as eating.
ok(fo.applyReceivedFoodOffer({ ...base, cookDeviceId: karin, cookName: "Karin", cookUpdatedAt: t1, eaters: [...base.eaters, { deviceId: karin, name: "Karin", on: true, updatedAt: t1 }] }, karin), "member state applies");
let cur = fo.loadFoodOffers(G).find((o) => o.id === b.id);
ok(cur.cookDeviceId === karin, "a member takes an open offer for herself");
ok(fo.eatersOf(cur).some((e) => e.deviceId === karin), "a member's own eat mark arrives");
// Karin tries to rename my offer and to set Lena as eater — both dropped.
const t2 = later(t1);
fo.applyReceivedFoodOffer({ ...cur, title: "Gekapert", contentUpdatedAt: t2, eaters: [...cur.eaters, { deviceId: lena, on: true, updatedAt: t2 }] }, karin);
cur = fo.loadFoodOffers(G).find((o) => o.id === b.id);
ok(cur.title === "Pizza bestellen", "only the author changes the title");
ok(!cur.eaters.some((e) => e.deviceId === lena), "nobody marks someone else as eating");
// Lena tries to take the cooking away from Karin for herself — allowed (LWW), but not to release Karin's.
const t3 = later(t2);
fo.applyReceivedFoodOffer({ ...cur, cookDeviceId: undefined, cookName: undefined, cookUpdatedAt: t3 }, lena);
ok(fo.loadFoodOffers(G).find((o) => o.id === b.id).cookDeviceId === karin, "a third member cannot release someone else's cooking");
// Karin says „doch nicht".
const t4 = later(t3);
fo.applyReceivedFoodOffer({ ...cur, cookDeviceId: undefined, cookName: undefined, cookUpdatedAt: t4 }, karin);
ok(!fo.loadFoodOffers(G).find((o) => o.id === b.id).cookDeviceId, "the cook releases her own cooking");
// Karin tries to delete my offer — dropped.
fo.applyReceivedFoodOffer({ ...cur, deleted: true, deletedAt: later(t4) }, karin);
ok(fo.foodOfferCount(G) === 2, "only the author deletes");
// Two eat marks at once from two devices both stay (per-person LWW).
const now = fo.loadFoodOffers(G).find((o) => o.id === b.id);
const t5 = later(t4, 3000);
fo.applyReceivedFoodOffer({ ...now, eaters: [{ deviceId: lena, name: "Lena", on: true, updatedAt: t5 }] }, lena);
ok(fo.eatersOf(fo.loadFoodOffers(G).find((o) => o.id === b.id)).map((e) => e.deviceId).sort().join() === [karin, lena].sort().join(), "two eat marks made apart both stay");

// A new offer only from its author.
const foreign = { ...a, id: "food-x", createdBy: karin, createdAt: t1, contentUpdatedAt: t1, cookUpdatedAt: t1, cookDeviceId: undefined, eaters: [] };
ok(fo.foodOfferWaitsForAuthor(foreign, lena), "an unknown offer from a non-author waits");
ok(!fo.applyReceivedFoodOffer(foreign, lena), "…and is not placed");
ok(fo.applyReceivedFoodOffer(foreign, karin) && fo.foodOfferCount(G) === 3, "the author's new offer is placed");
ok(fo.isFoodOfferRefused({ ...foreign, groupId: "other" }, karin), "a known id from another group is refused");

// The author edits: day off, recipe off, „Ich koche" released.
const up = fo.updateFoodOffer(a.id, { title: "Spaghetti Bolognese", iCook: false }, me);
ok(up.title === "Spaghetti Bolognese" && !up.day && !up.recipe && !up.cookDeviceId, "update: author's fields and own cooking");
ok(fo.removeFoodOffer(a.id).deleted && fo.foodOfferCount(G) === 2, "author deletes");

// 4348: the queue lies in the travelling pot, addressed by the TARGET device — a
// room is a pair room of THIS device (`targetOfRoom`), so the world has one.
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "me", keyType: "jwk" }));
// Pending outbox: one version per offer.
fo.addFoodPending("me:peer", cur);
fo.addFoodPending("me:peer", { ...cur, title: "v2" });
ok(fo.loadFoodPending("me:peer").length === 1 && fo.loadFoodPending("me:peer")[0].title === "v2", "pending keeps the newest version");
fo.removeFoodPending("me:peer", cur.id);
ok(fo.loadFoodPending("me:peer").length === 0, "pending removed");

// „Rezept schicken": the recipe only.
const sentR = fo.createFoodOffer(G, { title: "Curry", day: "2026-10-26", recipe, iCook: true, kind: "recipe" }, me);
ok(sentR && sentR.kind === "recipe" && !sentR.day && !sentR.cookDeviceId && sentR.recipe, "sent recipe: no day, no cook, recipe kept");
ok(fo.createFoodOffer(G, { title: "Leer", iCook: false, kind: "recipe" }, me) === null, "sent recipe without a recipe → nothing");
const theirs = { ...sentR, id: "food-sent-karin", createdBy: karin, createdByName: "Karin" };
ok(fo.applyReceivedFoodOffer(theirs, karin) && fo.loadFoodOffers(G).find((o) => o.id === theirs.id).kind === "recipe", "a member's sent recipe arrives as one");
ok(fo.applyReceivedFoodOffer({ ...theirs, kind: undefined, title: "Curry 2", contentUpdatedAt: later(theirs.contentUpdatedAt) }, karin)
  && fo.loadFoodOffers(G).find((o) => o.id === theirs.id).kind === "recipe", "the kind stays on a later state");
const { bringItemsOf } = await import("../src/app/lib/cooking-nav.ts");
ok(bringItemsOf({ ingredients: [{ id: "1", name: "Hackfleisch", amount: "500 g" }, { id: "2", name: " Salz " }, { id: "3", name: "" }] }).join("|") === "Hackfleisch (500 g)|Salz",
  "bring items from ingredients, amount in brackets, empty dropped");

// Leaving the group drops its offers here.
fo.removeGroupFoodOffersLocal(G);
ok(fo.foodOfferCount(G) === 0, "leave: offers gone locally");

console.log(`food-offers: ${pass} ok, ${fail} fail`);
if (fail) process.exit(1);
