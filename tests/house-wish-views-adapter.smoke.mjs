// 4016e — what the Wünsche screens show runs on the core (card 6 part 9e):
// `space-wishes-list.ts` and `space-wishes-moderation.ts` are adapters. This
// drives the real adapters over the real core and the real store.
//
//   1 the views: counts, my vote, status, hide; sub-points oldest first
//   2 a sort hands back the caller's own objects in the new order
//   3 the rejected ones filtered; a page of ten
//   4 the similar wishes: „Straße" finds „strasse", a hidden one never
//   5 points, the preview, the report queue, the people, the suggested lock
//
// MUTANT (tests/mutants/tests/house-wish-views-adapter.smoke.mjs.patch):
// the adapter ignores the core's positions → ✗ 2.
//
// Lauf: npx tsx tests/house-wish-views-adapter.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const list = await import("../src/app/lib/space-wishes-list.ts");
const mod = await import("../src/app/lib/space-wishes-moderation.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const S = "space-smoke-wish-views";
const DAY = 86_400_000;
const now = Date.now();
const at = (d) => new Date(now + d * DAY).toISOString();
const B0 = { spaceId: S };
const W = (id, d, text, category, authorId) => ({ ...B0, id, updatedAt: at(d), text, category, authorId, createdAt: at(d) });
ls.set("aregoland_space_wishes", JSON.stringify([W("w-1", -3, "Eine Bank am Bach", "Idee", "a"), W("w-2", -2, "Die Straße reparieren", "Allgemein", "b"), W("w-3", -1, "Bank zerstören", "Idee", "c"), W("w-4", -4, "Ein Pool", "Fehler", "a")]));
ls.set("aregoland_space_wish_points", JSON.stringify([{ ...B0, id: "p-2", updatedAt: at(-1), wishId: "w-1", text: "Mit Dach", authorId: "b", createdAt: at(-1) }, { ...B0, id: "p-1", updatedAt: at(-2), wishId: "w-1", text: "Aus Holz", authorId: "c", createdAt: at(-2) }]));
ls.set("aregoland_space_wish_ballots", JSON.stringify([
  { ...B0, id: "ballot:a", updatedAt: at(-1), voterId: "a", votes: { "w-2": "ja" }, egal: ["w-1"] },
  { ...B0, id: "ballot:b", updatedAt: at(-1), voterId: "b", votes: { "w-1": "ja", "w-2": "nein" } },
  { ...B0, id: "ballot:c", updatedAt: at(-1), voterId: "c", votes: { "w-2": "ja" } },
]));
ls.set("aregoland_space_wish_verdicts", JSON.stringify([{ ...B0, id: "verdict:w-4", updatedAt: at(-1), itemId: "w-4", itemKind: "wish", status: "abgelehnt", reason: "Zu teuer", byId: "m" }]));
ls.set("aregoland_space_wish_hides", JSON.stringify([{ ...B0, id: "hide:w-3", updatedAt: at(-1), targetId: "w-3", targetKind: "wish", hidden: true, reason: "Aufruf", byId: "m" }]));
ls.set("aregoland_space_wish_reports", JSON.stringify([{ ...B0, id: "r-1", updatedAt: at(-1), targetId: "w-3", targetKind: "wish", offence: "insult", reporterId: "a", createdAt: at(-1) }]));
ls.set("aregoland_space_wish_decisions", JSON.stringify([{ ...B0, id: "decision:w-3", updatedAt: at(-2), targetId: "w-3", targetKind: "wish", personId: "c", offence: "insult", outcome: "violation", points: 2, decidedAt: at(-2), expiresAt: at(88), revoked: false, byId: "m" }]));

// 1
const views = list.buildWishViews(S, "a");
const w1 = views.find((v) => v.id === "w-1");
ok(views.length === 4 && w1.counts.ja === 1 && w1.counts.egal === 1 && w1.mine === "egal" && w1.points.map((p) => p.id).join() === "p-1,p-2", "1 counts, my vote, sub-points oldest first", JSON.stringify(w1).slice(0, 200));
ok(views.find((v) => v.id === "w-4").status === "abgelehnt" && !!views.find((v) => v.id === "w-3").hidden, "1 the status and the hide");
// 2
const sorted = list.sortWishes(views, "stimmen");
ok(sorted[0].id === "w-2" && sorted.every((v) => views.includes(v)), "2 a sort hands back the caller's own objects", sorted.map((v) => v.id).join());
ok(list.sortWishes(views, "neu").map((v) => v.id).join() === "w-3,w-2,w-1,w-4", "2 newest first");
// 3
ok(list.filterWishes(views, false).length === 3 && list.filterWishes(views, true).length === 4, "3 the rejected ones filtered");
ok(list.wishPage(Array.from({ length: 25 }, (_, i) => i), 2).length === 20 && list.wishPage([1, 2], 0).length === 2, "3 pages of ten");
// 4
ok(list.similarWishes(views, "strasse").map((v) => v.id).join() === "w-2", "4 „strasse“ finds „Straße“");
ok(!list.similarWishes(views, "Bank").some((v) => v.id === "w-3"), "4 a hidden wish never comes up");
// 5
ok(mod.personWishPoints(S, "c").total === 2 && mod.previewWishDecision(S, "c", "insult").lockDays === 7, "5 points and the preview", JSON.stringify(mod.previewWishDecision(S, "c", "insult")));
ok(mod.wishReportQueue(S)[0]?.open === true && mod.wishSanctionPeople(S)[0]?.personId === "c" && mod.suggestedLockDays(S, "c") === 1, "5 the queue (reported after its decision: open), the people, the suggested lock");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
