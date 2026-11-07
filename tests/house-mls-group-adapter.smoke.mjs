// 4018a — the house's MLS group rules run on the core (card 6 part 11):
// `mls/welcome.ts`, `mls/welcome-pending.ts`, `mls/member-device-resolution.ts`,
// `mls/mode.ts`, `mls/auto-switch.ts` and `mls/commit-broadcast.ts` keep their
// exports as adapters. This drives the real adapters over the real core.
//
//   1 a Welcome is taken only from the founder or his sibling of a house this device holds
//   2 the Welcome outbox keeps one per house, a fresher one replacing the older; removed when empty
//   3 who gets a leaf: a member's own list; a withheld list removes nobody, a node's leaf goes
//   4 the house wants MLS from the threshold on; the switch runs only on the acting founder device
//   5 the broadcast's wire form, which frame is one, and the receiver's route
//
// MUTANT (tests/mutants/tests/house-mls-group-adapter.smoke.mjs.patch):
// the adapter hands the core the house without its members → ✗ 4.
//
// Lauf: npx tsx tests/house-mls-group-adapter.smoke.mjs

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
const welcome = await import("../src/app/lib/mls/welcome.ts");
const pending = await import("../src/app/lib/mls/welcome-pending.ts");
const res = await import("../src/app/lib/mls/member-device-resolution.ts");
const mode = await import("../src/app/lib/mls/mode.ts");
const sw = await import("../src/app/lib/mls/auto-switch.ts");
const bc = await import("../src/app/lib/mls/commit-broadcast.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const S = "space-smoke-mls";
const F = "f0f0f0f0f0f0f0f0f0f0f0f0", SIB = "f1f1f1f1f1f1f1f1f1f1f1f1", M = "a1a1a1a1a1a1a1a1a1a1a1a1";
// 1
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: S, founderId: F, members: [{ deviceId: F, role: "founder", memberDevices: { devices: [{ deviceId: SIB }] } }, { deviceId: M, role: "guest" }] }]));
const v = await Promise.all([F, SIB, M].map((d) => welcome.judgeWelcomeSender(S, d)));
ok(v.join() === "founder,founder,not-founder", "1 the founder and his sibling, never a member", v.join());
ok(await welcome.judgeWelcomeSender("space-unbekannt", F) === "unknown-space", "1 a house this device does not hold is held, not taken");
ok(welcome.isMlsWelcomeInner({ v: 1, spaceId: S, welcome: "AA==", ownKeyPackage: "AA==", epoch: 1 }) && !welcome.isMlsWelcomeInner({ v: 2, spaceId: S, welcome: "AA==", ownKeyPackage: "AA==" }), "1 only the Welcome's own form");
// 2
const room = `${F}:${M}`;
pending.addWelcomePending(room, { v: 1, spaceId: S, welcome: "AA==", ownKeyPackage: "AA==", epoch: 1 });
pending.addWelcomePending(room, { v: 1, spaceId: S, welcome: "AQ==", ownKeyPackage: "AA==", epoch: 2 });
pending.addWelcomePending(room, { v: 1, spaceId: "space-andere", welcome: "AA==", ownKeyPackage: "AA==", epoch: 1 });
const q = pending.loadWelcomePending(room);
ok(q.length === 2 && q[1].inner.spaceId === "space-andere" && q[0].inner.epoch === 2 && q[0].key === `welcome:${S}`, "2 one per house, the fresher one", JSON.stringify(q));
pending.removeWelcomePending(room, `welcome:${S}`);
pending.removeWelcomePending(room, "welcome:space-andere");
ok(localStorage.getItem(`aregoland_mls_welcome_pending_${room}`) === null, "2 an empty outbox leaves no entry");
// 3
const r = res.resolveSpaceMemberDevices([{ deviceId: F, memberDevices: { devices: [{ deviceId: SIB }] } }, { deviceId: M }]);
ok(r.devices.join() === [F, SIB, M].join() && r.pending.join() === M && r.complete === false, "3 the lists resolve, a member without one is pending", JSON.stringify(r));
const p = res.planMlsMembership({ myDeviceId: F, resolution: res.withHouseNodes(r, ["node-abcdefgh"]), currentLeaves: [F, M, "c1c1c1c1c1c1c1c1c1c1c1c1", "node-zweiterK"] });
ok(p.missing.join() === [SIB, "node-abcdefgh"].join() && p.stale.join() === "node-zweiterK", "3 a withheld list removes nobody, a node's leaf goes", JSON.stringify(p));
// 4
const two = { founderId: F, members: [{ deviceId: F }, { deviceId: M }] };
ok(mode.getDesiredEncryptionMode(two, 2) === "mls" && mode.getDesiredEncryptionMode(two, 3) === "sender-keys" && mode.getActiveEncryptionMode(two) === "sender-keys", "4 MLS from the threshold on");
localStorage.setItem("aregoland_mls_threshold", "2");
ok(sw.shouldRunSwitch({ space: two, acting: true }) && !sw.shouldRunSwitch({ space: two, acting: false }) && !sw.shouldRunSwitch({ space: { ...two, encryptionProtocol: "mls" }, acting: true }), "4 the switch runs once, on the acting founder device");
localStorage.removeItem("aregoland_mls_threshold");
// 5
const frame = bc.encodeBroadcastMessage({ kind: "commit", mlsMessageBytes: new Uint8Array([0, 1, 2]), epoch: 2, senderRegistrationId: 7, senderDeviceId: F });
ok(JSON.stringify(frame) === `{"algo":"mls-rfc9420-v1","kind":"commit","msg":"AAEC","epoch":2,"senderRegistrationId":7,"senderDeviceId":"${F}"}`, "5 the wire form", JSON.stringify(frame));
ok(bc.isMlsBroadcastMessage(frame) && !bc.isMlsBroadcastMessage({ type: "joined" }) && bc.mlsBroadcastRoute(frame, M) === "commit" && bc.mlsBroadcastRoute(frame, F) === "ignore", "5 a frame is one, its own echo is ignored");
const inner = sw.mlsWelcomeInnerFor(S, "V0U=", "S1A=", 3);
ok(JSON.stringify(inner) === `{"v":1,"spaceId":"${S}","welcome":"V0U=","ownKeyPackage":"S1A=","epoch":3}`, "5 the Welcome of an added device");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
