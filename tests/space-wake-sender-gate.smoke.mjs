// 2957 — a member's wake choice only from that member or the founder.
//
// THE FINDING. `wake`/`wakeAt` (the per-member wake preference in the roster)
// merged last-writer-wins from ANY member's house sync: one member could set
// another member to "muted" with a fresher stamp and silence that member's
// wake-ups for the whole house.
//
// WHAT IS MEASURED (`mergeSpaceRoster` with the authenticated sender):
//   1. Sender = the member itself → its newer choice is taken.
//   2. Sender = the founder (also a sibling device of the founder) → taken.
//   3. Sender = another member → the LOCAL value stays (also on the old-client
//      replace path and for a member this device does not know yet).
//   4. Sender = a sibling device of the member → taken.
//   5. Unknown sender ('') → nothing changes.
//   6. Without the option → the merge as before (LWW).
//   7. The rest of the entry still merges from a foreign sender.
//
// Runs as:  npx tsx tests/space-wake-sender-gate.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { mergeSpaceRoster } = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };

const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const FOUNDER = "AC-FOUNDER";
const FOUNDER_2 = "AC-FOUNDER-TABLET";
const VICTIM = "AC-VICTIM";
const VICTIM_2 = "AC-VICTIM-PHONE";
const OTHER = "AC-OTHER";

const founder = { deviceId: FOUNDER, displayName: "F", role: "founder", roles: ["founder"], joinedAt: iso(NOW - 99000),
  memberDevices: { devices: [{ deviceId: FOUNDER }, { deviceId: FOUNDER_2 }] } };
const victimLocal = { deviceId: VICTIM, displayName: "V", role: "guest", roles: ["guest"], joinedAt: iso(NOW - 99000),
  updatedAt: iso(NOW - 9000), wake: "all", wakeAt: iso(NOW - 5000),
  memberDevices: { devices: [{ deviceId: VICTIM }, { deviceId: VICTIM_2 }] } };
const other = { deviceId: OTHER, displayName: "O", role: "guest", roles: ["guest"], joinedAt: iso(NOW - 99000) };
const local = { members: [founder, victimLocal, other], removedMembers: [] };
// The forged entry: newer roster stamp, newer wake stamp, "muted".
const victimForged = { deviceId: VICTIM, displayName: "V renamed", role: "guest", roles: ["guest"], joinedAt: iso(NOW - 99000),
  updatedAt: iso(NOW - 100), wake: "muted", wakeAt: iso(NOW - 1000) };
const incoming = { members: [founder, victimForged, other], removedMembers: [] };
const wakeOf = (r, id = VICTIM) => r.members.find((m) => m.deviceId === id)?.wake;

// 1. The member itself
ok(wakeOf(mergeSpaceRoster(local, incoming, FOUNDER, "AC-ME", { wakeSenderDeviceId: VICTIM })) === "muted",
  "1 the member's own newer choice is taken");
// 2. The founder (+ founder's sibling device)
ok(wakeOf(mergeSpaceRoster(local, incoming, FOUNDER, "AC-ME", { wakeSenderDeviceId: FOUNDER })) === "muted",
  "2a the founder may set it");
ok(wakeOf(mergeSpaceRoster(local, incoming, FOUNDER, "AC-ME", { wakeSenderDeviceId: FOUNDER_2 })) === "muted",
  "2b the founder's sibling device may set it");
// 3. Another member — the finding
{
  const r = mergeSpaceRoster(local, incoming, FOUNDER, "AC-ME", { wakeSenderDeviceId: OTHER });
  const v = r.members.find((m) => m.deviceId === VICTIM);
  ok(v.wake === "all" && v.wakeAt === victimLocal.wakeAt, "3a another member cannot mute the victim (local value stays)");
  ok(v.displayName === "V renamed", "3b the rest of the entry still merges (roster LWW unchanged)");
  // Old-client path (no removedMembers field → full replace).
  const alt = mergeSpaceRoster({ members: local.members }, { members: incoming.members }, FOUNDER, "AC-ME", { wakeSenderDeviceId: OTHER });
  ok(wakeOf(alt) === "all", "3c same on the old-client replace path");
  // A member this device does not know yet: no wake choice from a third party.
  const fresh = { deviceId: "AC-NEW", displayName: "N", role: "guest", roles: ["guest"], joinedAt: iso(NOW - 500), wake: "muted", wakeAt: iso(NOW - 400) };
  const r2 = mergeSpaceRoster(local, { members: [...incoming.members, fresh], removedMembers: [] }, FOUNDER, "AC-ME", { wakeSenderDeviceId: OTHER });
  const n = r2.members.find((m) => m.deviceId === "AC-NEW");
  ok(!!n && n.wake === undefined && n.wakeAt === undefined, "3d unknown member: a third party's wake choice is not taken");
  const r3 = mergeSpaceRoster(local, { members: [...incoming.members, fresh], removedMembers: [] }, FOUNDER, "AC-ME", { wakeSenderDeviceId: "AC-NEW" });
  ok(wakeOf(r3, "AC-NEW") === "muted", "3e unknown member: its own choice is taken");
  // Older entry branch (local roster stamp newer): still gated.
  const olderEntry = { ...victimForged, updatedAt: iso(NOW - 20000) };
  const r4 = mergeSpaceRoster(local, { members: [founder, olderEntry, other], removedMembers: [] }, FOUNDER, "AC-ME", { wakeSenderDeviceId: OTHER });
  ok(wakeOf(r4) === "all", "3f gated on the older-entry branch as well");
}
// 4. Sibling device of the member (verified local device list)
ok(wakeOf(mergeSpaceRoster(local, incoming, FOUNDER, "AC-ME", { wakeSenderDeviceId: VICTIM_2 })) === "muted",
  "4 the member's sibling device may set it");
// 5. Unknown sender
ok(wakeOf(mergeSpaceRoster(local, incoming, FOUNDER, "AC-ME", { wakeSenderDeviceId: "" })) === "all",
  "5 unknown sender changes nothing");
// 6. No option → as before
ok(wakeOf(mergeSpaceRoster(local, incoming, FOUNDER, "AC-ME")) === "muted",
  "6 without the option the merge stays LWW (local callers, old tests)");
// 7. The founder id comes from the caller, not the body: a sender claiming to
//    be founder in the payload is still just a member.
{
  const claimed = { members: [{ ...other, role: "founder", roles: ["founder"] }, victimForged], removedMembers: [] };
  ok(wakeOf(mergeSpaceRoster(local, claimed, FOUNDER, "AC-ME", { wakeSenderDeviceId: OTHER })) === "all",
    "7 a body claiming the founder role does not make the sender founder");
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
