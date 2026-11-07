// 4012ce — a soft-blocked member still asks for the sender keys it needs.
//
// THE FINDING (tester 4012ce, 6:P27 run 2): under a posting block a member
// read nothing in the house's chats. Its ask for an author's sender key goes
// as a sealed house sync to `/space-sync`, and that door answers a
// soft-blocked sender 403 — so the key never came and every message stayed
// undecrypted. A block blocks writing, not receiving (card 6.65, P36).
//
// The ask now carries the report mark (the one mark that passes a soft block
// at `/space-sync`, 2961ax), and the receiving app takes a key ask out of a
// marked packet besides the report — nothing else.
//
// Checked:
//   1. The ask goes out sealed to the one author device, with the report mark.
//   2. A packet under the report mark carries a report or a key ask.
//   3. Under the mark nothing else is taken: a full sync, a removal notice,
//      a malformed packet.
//
// Runs as:  npx tsx tests/sender-key-ask-blocked.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k), clear: () => ls.clear(), key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const { SENDER_KEY_ASK_SYNC_OPTS, SENDER_KEY_ASK_KIND, reportMarkCarries, askForMissingSenderKeys } = await import("../src/app/lib/sender-key-ask.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

// 1.
ok(SENDER_KEY_ASK_SYNC_OPTS.report === true, "1: the ask carries the report mark (passes the asker's posting block)");
ok(SENDER_KEY_ASK_SYNC_OPTS.noFanout === true, "1: sealed to the one author device, not to its siblings");
const sent = [];
await askForMissingSenderKeys({
  space: { id: "space-S", founderId: "F", members: [{ deviceId: "F", role: "founder" }, { deviceId: "B", role: "guest" }, { deviceId: "C", role: "guest" }] },
  channelId: "ch-1", authorDeviceIds: ["B"], myDeviceId: "C",
  send: async (target, msg) => { sent.push({ target, msg }); },
  askNodes: async () => [],
});
ok(sent.length === 1 && sent[0].target === "B" && sent[0].msg.kind === SENDER_KEY_ASK_KIND, "1: (rig) the ask goes to the author");

// 2.
const ask = { kind: SENDER_KEY_ASK_KIND, v: 1, space_id: "space-S", channel_id: "ch-1" };
const report = { kind: "space-report", space_id: "space-S", reports: [{ id: "r1" }] };
ok(reportMarkCarries(ask), "2: a key ask is taken out of a marked packet");
ok(reportMarkCarries(report), "2: a report is taken as before");
// 4015ah: a soft-blocked member may still leave — the leave rides the mark.
const leave = { kind: "space-leave", space_id: "space-S", leave: { v: 1, space_id: "space-S", member_id: "B", device_id: "B", founder_id: "F", left_at: 1, signature: "sig" } };
ok(reportMarkCarries(leave), "2: a leave is taken out of a marked packet");
ok(!reportMarkCarries({ kind: "space-leave-done", space_id: "space-S", member_id: "B", left_at: 1 }), "3: the founder's answer is not taken under the mark (it needs none)");

// 3.
ok(!reportMarkCarries({ space_id: "space-S", members: [], channels: [{ id: "ch-x" }], posts: [{ id: "p" }] }), "3: a full sync under the mark is not taken");
ok(!reportMarkCarries({ kind: "space-removal", space_id: "space-S" }), "3: a removal notice under the mark is not taken");
ok(!reportMarkCarries(null) && !reportMarkCarries("sender-key-ask") && !reportMarkCarries({ kind: "sender-key-ask-x" }), "3: nothing malformed is taken");

console.log(failed ? `\n${failed} failed` : "\nall green");
process.exit(failed ? 1 : 0);
