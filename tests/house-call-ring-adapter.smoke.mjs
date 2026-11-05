// 4014a — the ring and key rules of the group call and the house call's guest
// line run on the core (card 6 part 7a): `group-call-ring-gate.ts`,
// `group-ring-give-up.ts`, `group-call.ts` and `house-call-guest.ts` are
// adapters. This drives the real adapters over the real core.
//
//   1 a stranger's group does not ring, a contact's does — only from a member
//   2 a group this device does not hold is no group of mine
//   3 a ring gives up on unverified lines, settles on the push, never after it rang
//   4 a group call's id and channel
//   5 the own key goes to every peer but me, with the name the rule allows
//   6 a group call key is filed; a house call key only along the guest line,
//     parked until the roster names its sender, dropped when the call ends
//
// MUTANT (tests/mutants/tests/house-call-ring-adapter.smoke.mjs.patch):
// the gate's adapter lets every ring through → ✗ 1.
//
// Lauf: npx tsx tests/house-call-ring-adapter.smoke.mjs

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
const Gate = await import("../src/app/lib/group-call-ring-gate.ts");
const GiveUp = await import("../src/app/lib/group-ring-give-up.ts");
const Call = await import("../src/app/lib/group-call.ts");
const Guest = await import("../src/app/lib/house-call-guest.ts");
const Keys = await import("../src/app/lib/sender-keys.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const ME = "a1a1a1a1a1a1a1a1a1a1a1a1";
const OWNER = "b1b1b1b1b1b1b1b1b1b1b1b1";
const PEER = "c1c1c1c1c1c1c1c1c1c1c1c1";
const STRANGER = "d1d1d1d1d1d1d1d1d1d1d1d1";
const G = "group-0123456789abcdef01234567";
const facts = (o = {}) => ({
  meta: { name: "Kreis" },
  members: [{ deviceId: OWNER, role: "owner" }, { deviceId: ME, role: "member" }, { deviceId: PEER, role: "member" }],
  own: [ME],
  blocked: () => false, removed: () => false, ended: () => false,
  unknown: (id) => id !== OWNER, accountProven: () => false,
  ...o,
});

// 1
ok(Gate.groupRingRefusalFrom(G, PEER, ME, facts()) === null, "1 a contact's group rings from a member");
ok(Gate.groupRingRefusalFrom(G, STRANGER, ME, facts()) === "absender-nicht-in-liste", "1 not from someone outside it");
ok(Gate.groupRingRefusalFrom(G, PEER, ME, facts({ unknown: () => true })) === "gruender-kein-kontakt", "1 a stranger's group does not ring");
ok(Gate.groupRingRefusalFrom(G, PEER, ME, facts({ blocked: (id) => id === PEER })) === "blockiert", "1 a blocked member does not ring");

// 2
ok(Gate.groupRingRefusal(G, PEER, ME) === "gruppe-nicht-hier", "2 a group this device does not hold", Gate.groupRingRefusal(G, PEER, ME));
ok(Gate.groupCountsAsMine("space-1", ME) === false, "2 a house id is no group");

// 3
const fired = [];
const all = GiveUp.createRingGiveUp(2, () => fired.push("all"), () => fired.push("push"));
all.gaveUp("ecdh"); all.gaveUp("ecdh"); all.gaveUp("ecdh");
const push = GiveUp.createRingGiveUp(2, () => fired.push("all2"), () => fired.push("push2"));
push.gaveUp("ecdh"); push.gaveUp("none");
const rang = GiveUp.createRingGiveUp(1, () => fired.push("all3"), () => fired.push("push3"));
rang.rang(); rang.gaveUp("ecdh");
ok(JSON.stringify(fired) === '["all","push2"]', "3 gives up once, settles on the push, never after it rang", JSON.stringify(fired));

// 4
const id = Call.generateGroupCallSpaceId();
ok(/^group:[0-9a-f]{24}$/.test(id) && Call.isGroupCallSpaceId(id) && !Call.isGroupCallSpaceId("space-1"), "4 a group call's id", id);
ok(Call.groupCallChannelId(id) === `call:${id}` && Guest.houseCallChannelId("space-1") === "call:space-1", "4 its channel");

// 5
const sent = [];
const e2ee = Call.buildGroupCallE2EE(id, ME, (peer, msg) => sent.push([peer, msg]));
await e2ee.distribute([ME, PEER, "", STRANGER]);
ok(sent.length === 2 && sent[0][0] === PEER && sent[1][0] === STRANGER, "5 the own key goes to every peer but me", JSON.stringify(sent.map((s) => s[0])));
const m = sent[0]?.[1] ?? {};
ok(m._t === "group_call_key" && m.channelId === `call:${id}` && m.senderDeviceId === ME && typeof m.keyBase64 === "string" && "senderName" in m, "5 the message carries the key and a name field", JSON.stringify(m));
Call.cleanupGroupCallKeys(id);

// 6
const key = (channelId, sender) => ({ _t: "group_call_key", channelId, senderDeviceId: sender, keyBase64: "a2V5", generatedAt: "t" });
Call.applyIncomingGroupCallKey(key("call:group:ab", PEER));
ok(!!Keys.loadReceivedSenderKey(PEER, "call:group:ab"), "6 a group call key is filed");
Call.applyIncomingGroupCallKey(key("call:space-1", PEER));
ok(!Keys.loadReceivedSenderKey(PEER, "call:space-1"), "6 no house call here: dropped");
Guest.setActiveHouseCall({ spaceId: "space-1", guestIds: [], asGuest: false });
Call.applyIncomingGroupCallKey(key("call:space-1", PEER));
ok(!Keys.loadReceivedSenderKey(PEER, "call:space-1"), "6 not yet a guest: parked, not filed");
Guest.setActiveHouseCall({ spaceId: "space-1", guestIds: [PEER], asGuest: false });
ok(!!Keys.loadReceivedSenderKey(PEER, "call:space-1"), "6 filed once the roster names him a guest");
Call.applyIncomingGroupCallKey(key("call:space-2", STRANGER));
ok(!Keys.loadReceivedSenderKey(STRANGER, "call:space-2"), "6 another house's call: dropped");
Guest.setActiveHouseCall(null);
Call.applyIncomingGroupCallKey(key("call:space-1", STRANGER));
ok(!Keys.loadReceivedSenderKey(STRANGER, "call:space-1"), "6 the call is over: dropped");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
