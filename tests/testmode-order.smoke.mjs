// 3964 — scenarios on the tester's order, and the held house call (card 0.130,
// card 2 P152). `house.call-questions` sets up a house call of elternteil and
// kind with a question standing and HOLDS it; it must never run in the round,
// run once per order, end when the tester ends it, and while kind holds the
// call nothing of kind's own may take the microphone or the screen:
//   1. an open order names its on-order scenario once — not an ended one, not
//      a round scenario, not one this page or a later run already took;
//   2. a held scenario's order stands until it is ended or replaced (a server
//      that did not answer keeps it standing);
//   3. the round leaves on-order scenarios out, asks the order first, and the
//      catalog marks house.call-questions so;
//   4. while kind holds the call: busy for partners' calls, no reload, no
//      scenario of its own, and only until the hold's time;
//   5. the child (skript-kind since 3964j) joins on the house screen as the house screen does — a child's
//      request straight to its own guardian as founder (3329au) — and names
//      what keeps P152 from it instead of setting it.
//
// Counter-check (tests/mutants/tests/testmode-order.smoke.mjs.patch): the
// round's on-order filter removed → 3 goes red.
//
// Runs as:  npx tsx tests/testmode-order.smoke.mjs

import { readFileSync } from "node:fs";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.document = { addEventListener() {}, removeEventListener() {}, documentElement: { style: {} }, createElement() { return { style: {} }; }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.location = { href: "https://dev.aregoland.eu/", origin: "https://dev.aregoland.eu", hostname: "dev.aregoland.eu", host: "dev.aregoland.eu", protocol: "https:" };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

const { orderedScenario, orderStands, markOrderTaken } = await import("../src/app/lib/testmode/order.ts");

// 1
const held = { id: "house.call-questions", onOrder: true, needs: [] };
const round = { id: "house.call", needs: [] };
const catalog = [round, held];
const never = () => undefined;
const order = { scenario: "house.call-questions", at: 1000, endedAt: null };
ok("an open order names its on-order scenario", orderedScenario(order, catalog, never) === held);
ok("no order, nothing", orderedScenario(null, catalog, never) === null && orderedScenario(undefined, catalog, never) === null);
ok("an ended order names nothing", orderedScenario({ ...order, endedAt: 2000 }, catalog, never) === null);
ok("a round scenario is never run on order", orderedScenario({ ...order, scenario: "house.call" }, catalog, never) === null);
ok("run here since the order's time: not again (after a reload)", orderedScenario(order, catalog, () => 1500) === null);
ok("run before the order: it runs", orderedScenario(order, catalog, () => 500) === held);
markOrderTaken(order);
ok("taken by this page: not again, whatever its clock says", orderedScenario(order, catalog, () => 500) === null);
ok("a new order runs it again", orderedScenario({ ...order, at: 3000 }, catalog, () => 500) === held);

// 2
ok("the order stands while open", orderStands(order, order));
ok("ended: the hold ends", !orderStands({ ...order, endedAt: 2000 }, order));
ok("replaced by a newer one: the hold ends", !orderStands({ ...order, at: 3000 }, order));
ok("gone: the hold ends", !orderStands(null, order));
ok("the server did not answer: it holds on", orderStands(undefined, order));

// 3
const run = read("src/app/lib/testmode/test-run.ts");
ok("the round leaves on-order scenarios out", /const catalog = all\.filter\(\(s\) => !s\.onOrder\);/.test(run) && /runnableScenarios\(catalog, caps/.test(run));
ok("the order goes first, once — after the camera lease wait (5365l) if one stands, never before it",
  /const ordered = orderedScenario\(order, all, lastRunAt\);\s*if \(order && ordered\) \{\s*(?:\/\/[^\n]*\n\s*)*(?:if \(!\(await mayRun\(ordered\)\)\) return \[\];\s*)?markOrderTaken\(order\);\s*return \[ordered\];/.test(run)
  && !/markOrderTaken\(order\);[\s\S]{0,200}mayRun\(ordered\)/.test(run));
const cat = read("src/app/lib/testmode/catalog.ts");
ok("house.call-questions runs on order only, and is in the catalog", /id: 'house\.call-questions',\s*onOrder: true,/.test(cat) && /houseCall,\s*houseCallQuestions,/.test(cat));
ok("its row stands in the core's table", /row\("house\.call-questions", "house"/.test(read("core/src/testmode/table.rs")));
ok("it ends on the tester's word", /if \(startedOn && !orderStands\(await fetchOrder\(\), startedOn\)\) return;/.test(cat));
ok("3964t: the child counts as in when the founder's app took it in by itself (3329az) — not only via a pending request",
  /await admitOwnChild\(identity, founded\.id, child\.deviceId, 150_000, ctx\.signal,/.test(cat) && /if \(inRoster\(\) \|\| why\(\)\) return true;/.test(cat));
ok("3964w: after taking the child in, the founder publishes the house lists as the house screen does", /publishFounderAcls\(withChild, identity\)/.test(cat));
ok("3964aa: while it holds, the founder votes for every question of someone else that arrived (P152's number and its arrival)",
  /if \(!q\.mine && q\.text !== null && q\.status === 'open' && !q\.voted\) m\.getQuestions\(\)\?\.vote\(q\.id, true\);/.test(cat));
ok("its child is the server child skript-kind, never a shared role (3964j)",
  /\(await partners\(\)\)\.find\(\(x\) => x\.role === SCRIPT_CHILD_ROLE\)/.test(cat.slice(cat.indexOf("const houseCallQuestions"), cat.indexOf("const familyChildSetup")))
  && !/x\.role === 'kind'/.test(cat.slice(cat.indexOf("const houseCallQuestions"), cat.indexOf("const familyChildSetup"))));

// 4
const { holdForHouseCall, houseCallHeld, servingPartnerCall } = await import("../src/app/lib/testmode/partner-half.ts");
ok("no hold at first", !houseCallHeld());
holdForHouseCall(Date.now() + 60_000);
ok("held: it serves a call — no reload for new code, partners answered busy", houseCallHeld() && servingPartnerCall());
holdForHouseCall(Date.now() - 1);
ok("past its time the hold is over", !houseCallHeld());
holdForHouseCall(null);
const half = read("src/app/lib/testmode/partner-half.ts");
ok("a held call answers announcements busy", /serving: serving \|\| houseCallHeld\(\)/.test(half));
ok("no scenario of its own while held", /if \(houseCallHeld\(\)\) return \[\];/.test(run));

// 5
const house = read("src/app/lib/testmode/house-partner.ts");
ok("the join takes the house screen's gate (3329au)", /const gate = inv\.needsGuardian \? spaceJoinGateAboveLevel\(\) : spaceJoinGate\(\);/.test(house)
  && /joinGoesStraightToGuardian\(gate, peer, inv\.inviteCode\)/.test(house));
ok("what keeps P152 from kind is named: child, below 12, linked, confirmed (no calls switch since 4703f)",
  ["isChildAccount()", "isChildSelfDetermined()", "isMyGuardianDevice(founderId)", "hasConfirmedVerwalter()"].every((c) => house.includes(c)));
ok("kind joins on the house screen, not on an engine of its own", /houseCall\.open\(sp\.id\)/.test(house) && !/new SpaceCallManager/.test(house));
const spaces = read("src/app/components/SpacesScreen.tsx");
ok("the house screen joins a link's call with the button's join", /void handleJoinSpaceCall\(want\.mediaType\);/.test(spaces));

if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks green");
