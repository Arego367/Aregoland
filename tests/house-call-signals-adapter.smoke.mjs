// 4014f — the house call manager's decisions beside the call machine run on
// the core (card 6 part 7f): the seams of `space-call-manager.ts` are
// adapters. This drives the real adapters over the real core.
//
//   1 the sealed-signal buffer keeps the newest 200; a flush drops what is a minute old and other kinds
//   2 early candidates: 64 peers, 64 each
//   3 offer, answer and glare plans; the roster's tiles and the key channel
//
// MUTANT (tests/mutants/tests/house-call-signals-adapter.smoke.mjs.patch):
// glare never rolls back → ✗ 3.
//
// Lauf: npx tsx tests/house-call-signals-adapter.smoke.mjs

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
const M = await import("../src/app/lib/space-call-manager.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

// 1
let pending = [];
for (let i = 0; i < 205; i++) pending = M.sealedSignalBuffer(pending, { type: "space_call_ice", i }, 1000 + i);
ok(pending.length === 200 && pending[0].msg.i === 5, "1 the newest 200");
const flushed = M.sealedSignalFlush([{ msg: { type: "space_call_sdp" }, at: 100_000 }, { msg: { type: "space_call_kick" }, at: 100_000 }, { msg: { type: "space_call_ice" }, at: 1 }], 100_000);
ok(flushed.length === 1 && flushed[0].route === "sdp", "1 a flush drops the old and other kinds", JSON.stringify(flushed));

// 2
let early = [];
for (let i = 0; i < 70; i++) early = M.earlyIceAdd(early, `p${i}`, { c: i });
ok(early.length === 64, "2 64 peers");

// 3
ok(M.sdpOfferPlan({ signalingState: "stable", hasRemote: true }) === "renegotiate" && M.sdpOfferPlan({ signalingState: "closed", hasRemote: true }) === "replace" && M.sdpOfferPlan(null) === "new", "3 offer plans");
ok(M.renegotiationPlan("a1", "b1", "have-local-offer") === "rollback" && M.renegotiationPlan("b1", "a1", "have-local-offer") === "ignore" && M.renegotiationPlan("a1", "b1", "stable") === "answer", "3 glare");
ok(M.sdpAnswerPlan({ signalingState: "have-local-offer" }) === "apply" && M.sdpAnswerPlan(null) === "drop", "3 answer plan");
ok(JSON.stringify(M.callParticipantIds({ mode: "sfu", sfuStranded: false, participantIds: ["a", "b"], myDeviceId: "a" })) === '["b"]' && M.callParticipantIds({ mode: "mesh", sfuStranded: false, participantIds: ["a"], myDeviceId: "a" }) === null, "3 the roster's tiles");
ok(M.callChannelOf("space-1") === "call:space-1" && M.callChannelOf(null) === null, "3 the key channel");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
