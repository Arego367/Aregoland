// 4015bc (P288 red on dev) — a house change seconds after another reaches the
// member who sits in the house.
//
// The founder saves the write roles, then 4 s later the chat's new name. The
// member asks for each (`space-version-sync-request`); the founder's answer is
// throttled per member (BackfillThrottle, 5 s). Before, the second request was
// dropped and the member kept the old name for good. Driven here: the real
// throttle (core) and LaterAnswer, as the meta line's handler in
// SpacesScreen.tsx wires them.
//
//   1 the first request is answered at once with the house as it is
//   2 a request inside the cooldown is answered once after it — with the NEWEST house
//   3 several refusals for one member coalesce into that one answer; others wait apart
//   4 the line's end clears what waits
//
// MUTANT (tests/mutants/tests/sync-answer-later.smoke.mjs.patch): a refused
// request is dropped again → ✗ 2.
//
// Lauf: npx tsx tests/sync-answer-later.smoke.mjs

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {}, key: () => null, length: 0 };
globalThis.window = globalThis;

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const { BackfillThrottle, BACKFILL_COOLDOWN_MS } = await import("../src/app/lib/gossip.ts");
const { LaterAnswer, LATER_MAX } = await import("../src/app/lib/sync-answer-later.ts");

let failed = 0;
const ok = (cond, msg, extra) => {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
};

// A clock and timers the test moves by hand.
let now = 1_000_000;
const timers = [];
const setTimer = (run, ms) => { const t = { at: now + ms, run, off: false }; timers.push(t); return t; };
const clearTimer = (t) => { t.off = true; };
const advance = (ms) => {
  now += ms;
  for (const t of timers.filter((x) => !x.off && x.at <= now)) { t.off = true; t.run(); }
};

// The handler as SpacesScreen wires it: the house as it is when the answer runs.
let house = { name: "Prüf-Lesen", writeRoles: [] };
const sent = [];
const throttle = new BackfillThrottle();
const later = new LaterAnswer(BACKFILL_COOLDOWN_MS + 500, setTimer, clearTimer);
const request = (requesterId) => {
  const answer = () => {
    if (!throttle.tryAcquire(requesterId, now)) { later.later(requesterId, answer); return; }
    sent.push({ to: requesterId, at: now, house: { ...house } });
    throttle.release();
  };
  answer();
};

// 1
house = { name: "Prüf-Lesen", writeRoles: ["guest"] };
request("C");
ok(sent.length === 1 && sent[0].house.writeRoles[0] === "guest", "1 the role change goes out at once");
// 2
advance(4000);
house = { name: "Prüf-Neu", writeRoles: ["guest"] };
request("C");
ok(sent.length === 1 && later.waiting === 1, "2 the rename's request inside the cooldown waits (not answered yet)");
advance(BACKFILL_COOLDOWN_MS + 500);
ok(sent.length === 2 && sent[1].house.name === "Prüf-Neu", "2 after the cooldown it is answered with the new name", JSON.stringify(sent));
// 3
advance(1000);
house = { name: "Prüf-Drei", writeRoles: [] };
request("C"); request("C"); request("C");
request("B");
ok(later.waiting === 1 && sent.at(-1).to === "B", "3 refusals for C coalesce; B (not throttled) is answered at once");
advance(BACKFILL_COOLDOWN_MS + 500);
ok(sent.filter((s) => s.to === "C").length === 3 && sent.at(-1).house.name === "Prüf-Drei", "3 C gets one answer, with the newest house");
for (let i = 0; i < LATER_MAX + 10; i++) later.later(`peer-${i}`, () => {});
ok(later.waiting === LATER_MAX, "3 at most LATER_MAX members wait");
// 4
later.stop();
const before = sent.length;
advance(60_000);
ok(later.waiting === 0 && sent.length === before, "4 the line's end clears what waits");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
