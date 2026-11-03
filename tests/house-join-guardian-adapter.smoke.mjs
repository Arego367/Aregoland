// 4012c — the house join gate runs on the core (card 6 6.141 part 5c):
// `space-join-guardian.ts` is the adapter. This drives the real adapter over
// the real core; the facts of the other modules are handed in as the getters
// the core asks, and each read is counted.
//
//   1 the gate: free from 12 (reading only the level), guardian with a confirmed guardian, blocked with an unconfirmed one
//   2 the wall and the sentence for a blocked account
//   3 the wishes: asked with the event, withdrawn and kept as the anchor, waiting then unanswered, pruned from 12 except above-level
//
// MUTANT (tests/mutants/tests/house-join-guardian-adapter.smoke.mjs.patch):
// the adapter answers „confirmed" without asking → ✗ 1.
//
// Lauf: npx tsx tests/house-join-guardian-adapter.smoke.mjs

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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
const events = [];
globalThis.dispatchEvent = (e) => { events.push(e?.type); return true; };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const g = await import("../src/app/lib/space-join-guardian.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
function facts(o) {
  const read = [];
  const f = { fsk: 6, guardians: ["g1"], confirmed: true, child: true, unverified: false, ...o };
  const getters = Object.fromEntries(Object.keys(f).map((k) => [k, () => { read.push(k); return f[k]; }]));
  return { getters, read };
}

const adult = facts({ fsk: 18, child: false });
const kid = facts({});
const unconfirmed = facts({ confirmed: false });
ok(g.spaceJoinGateFrom(adult.getters) === "free" && adult.read.join() === "fsk"
  && g.spaceJoinGateFrom(kid.getters) === "guardian" && g.spaceJoinGateFrom(unconfirmed.getters) === "blocked",
  "1: free from 12 reading only the level; guardian only with a confirmed guardian", JSON.stringify({ adult: adult.read, kid: kid.read }));

ok(g.houseJoinWalledFrom(facts({ fsk: 0, unverified: true }).getters) === false
  && g.houseJoinWalledFrom(facts({ fsk: 0, unverified: true, child: false }).getters) === true
  && g.spaceJoinBlockedKeyFrom(facts({ guardians: [] }).getters) === "spaces.joinNoGuardian"
  && g.spaceJoinBlockedKeyFrom(unconfirmed.getters) === "spaces.joinGuardianCannot"
  && g.isSpaceSearchHiddenFrom(true, kid.getters) === true,
  "2: the wall holds an unverified adult, not a linked child; the sentence names who can help");

events.length = 0;
const added = g.addSpaceJoinWish("h1") && g.addSpaceJoinWish("h2", { aboveLevel: true });
const fresh = g.spaceJoinWishState(g.loadSpaceJoinWishes(), "h1");
const old = g.spaceJoinWishState([{ spaceId: "h1", askedAt: Date.now() - 4 * 24 * 3600_000 }], "h1");
const withdrawn = g.withdrawSpaceJoinWish("h1");
const anchor = g.hasSpaceJoinWish("h1") && g.spaceJoinWishState(g.loadSpaceJoinWishes(), "h1") === "none";
g.pruneSpaceJoinWishesIfSelfDeterminedFrom(facts({ fsk: 12 }).getters);
const left = g.loadSpaceJoinWishes().map((w) => w.spaceId).join();
ok(added && fresh === "waiting" && old === "unanswered" && withdrawn && anchor && left === "h2" && g.hasAboveLevelSpaceJoinWish("h2")
  && events.filter((e) => e === g.SPACE_JOIN_WISH_EVENT).length === 4,
  "3: asked with the event, withdrawn as the anchor, waiting then unanswered, pruned from 12 but the above-level one", JSON.stringify({ fresh, old, left, events }));

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
