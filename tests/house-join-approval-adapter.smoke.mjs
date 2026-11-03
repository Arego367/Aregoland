// 4012b — the house join approval runs on the core (card 6 6.141 part 5b):
// `space-join-approve.ts`, `space-join-own-guardian.ts` and
// `space-join-approval.ts` are the adapters. This drives the real adapters
// over the real core, with the web's own answers (this account's devices,
// my linked children, my guardians) read from the real stores.
//
//   1 my house as founder — also through this account's second device; a house that only lists me is not mine
//   2 my own child's request goes in without a tap only on the guardian's path
//   3 a child's join by its own guardian's code goes straight to him, only for the guardian gate
//   4 the approval writes the requester into the roster once; a second run finds him a member
//   5 the guardian's payload keeps its member order, the bundle only when there is one; the answer carries the stored house
//
// MUTANT (tests/mutants/tests/house-join-approval-adapter.smoke.mjs.patch):
// the own-house adapter answers without this account's other devices → ✗ 1.
//
// Lauf: npx tsx tests/house-join-approval-adapter.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const ap = await import("../src/app/lib/space-join-approve.ts");
const og = await import("../src/app/lib/space-join-own-guardian.ts");
const sa = await import("../src/app/lib/space-join-approval.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const ME = "me0000000001", SIB = "sib000000001", OTHER = "oth000000001", KID = "kid000000001", G = "grd000000001";
const PUB = { kty: "EC", crv: "P-256", x: "xx", y: "yy" };
localStorage.setItem("aregoland_spaces", JSON.stringify([
  { id: "h1", name: "Haus Eins", template: "school", founderId: ME, members: [{ deviceId: ME, role: "founder" }] },
  { id: "h2", name: "Haus Zwei", founderId: OTHER, members: [{ deviceId: OTHER, role: "founder" }, { deviceId: ME, role: "admin" }] },
  { id: "h3", name: "Haus Drei", founderId: SIB, members: [{ deviceId: SIB, role: "founder" }] },
]));

const before = ap.isOwnHouseAsFounder("h3", ME);
localStorage.setItem("aregoland_device_sync_known_devices", JSON.stringify([SIB]));
ok(ap.isOwnHouseAsFounder("h1", ME) && !before && ap.isOwnHouseAsFounder("h3", ME) && !ap.isOwnHouseAsFounder("h2", ME),
  "1: my house as founder, also through my second device; a house that only lists me is not mine");

localStorage.setItem("aregoland_linked_children", JSON.stringify([{ childId: KID, deviceId: KID, displayName: "K" }]));
const req = { user_id: KID, space_id: "h1", status: "pending", guardian_path: true };
ok(ap.mayAutoApproveOwnChild(req, ME) && !ap.mayAutoApproveOwnChild({ ...req, guardian_path: "true" }, ME)
  && !ap.mayAutoApproveOwnChild({ ...req, user_id: OTHER }, ME) && !ap.mayAutoApproveOwnChild({ ...req, space_id: "h2" }, ME),
  "2: my own child goes in without a tap only on the guardian's path into my house");

localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "child-dev", displayName: "K", publicKeyJwk: PUB, guardians: [G] }));
ok(og.joinGoesStraightToGuardian("guardian", G, "CODE") && !og.joinGoesStraightToGuardian("free", G, "CODE")
  && !og.joinGoesStraightToGuardian("guardian", G, "") && !og.joinGoesStraightToGuardian("guardian", OTHER, "CODE"),
  "3: straight to the own guardian only for the guardian gate with a code");

const row = { space_id: "h1", user_id: "u1", user_name: "Uli", invite_role: "admin", al_id: "AL-11-22" };
const first = ap.applyApprovedJoin(row, { b: 1 }, true, ME);
const second = ap.applyApprovedJoin(row, { b: 1 }, true, ME);
const stored = JSON.parse(localStorage.getItem("aregoland_spaces"))[0].members;
const entry = stored.find((m) => m.deviceId === "u1");
ok(first.kind === "added" && first.approverRole === "founder" && second.kind === "member" && stored.length === 2
  && entry.role === "admin" && entry.alId === "AL-11-22" && entry.signalBundle?.b === 1 && ap.applyApprovedJoin({ ...row, space_id: "nope" }, null, false, ME).kind === "none",
  "4: the requester joins once with the invite's role, his AL-ID and his checked bundle", JSON.stringify({ first: first.kind, second: second.kind, entry }));

const pay = sa.spaceJoinApprovalPayload({ parentId: G, childId: KID, spaceId: "h1", gruenderId: ME, sealed: "s", spaceNameEncrypted: "e", parentPublicKeyJwk: PUB, signature: "sig", timestamp: "t" });
const withBundle = sa.spaceJoinApprovalPayload({ parentId: G, childId: KID, spaceId: "h1", gruenderId: ME, sealed: "s", spaceNameEncrypted: "e", parentPublicKeyJwk: PUB, childBundle: { b: 1 }, signature: "sig", timestamp: "t" });
const house = ap.joinAnswerHouse("h1");
ok(Object.keys(pay.payload).join() === "parent_id,child_id,space_id,gruender_id,sealed,space_name_encrypted,parent_public_key_jwk,signature,timestamp"
  && Object.keys(withBundle.payload).includes("child_bundle") && withBundle.delivery.type === "child_space_join_approved"
  && JSON.stringify(sa.spaceJoinApprovalPlan(undefined, null, "Haus")) === '{"sealed":"","sealName":false}'
  && house.space_name === "Haus Eins" && house.space_template === "school" && ap.joinAnswerHouse("nope").space_template === "community",
  "5: the payload's order, the bundle only when there is one, the plan, the answer's house", JSON.stringify({ pay, house }));

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
