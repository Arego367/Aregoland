// Share-consent gate regression (3041j, review 3040 T4) for commit e5326ba3
// (task 2943bp) in src/app/lib/share-consent.ts.
//
// Three behaviours of `gateIncomingShare`, driven against the REAL module
// (only browser globals are faked):
//
//  1. (H MED 9) The "already known" shortcut (`handler.isKnown` -> "apply")
//     only carries a sender whose claimed id is PROVEN to be the authenticated
//     transport peer (`isSenderAccountProven`: same device, or proven same
//     account via a real attested device roster). An unproven sender (claimed
//     id != peer, no proof) falls through to the normal gate and is parked.
//  2. No foreign merge: a parked request is only supplemented by the SAME
//     sender; another sender's request for the same thing is "dropped" and the
//     parked one keeps its content and sender.
//  3. Caps: at most 10 parked requests per sender and 100 in total; above that
//     "dropped", the parked ones untouched. Only one in-app notice
//     (PENDING_SHARE_ADDED_EVENT) per sender while something from him waits.
//
// Run:  npx tsx tests/share-consent-gate.smoke.mjs

// ── localStorage + browser globals (before any import) ──────────────────────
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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (typeof globalThis.Event !== "function") {
  globalThis.Event = class Event { constructor(type) { this.type = type; } };
}
// Record every dispatched event so the "one notice per sender" rule is measurable.
const events = [];
globalThis.dispatchEvent = (ev) => { events.push(ev); return true; };

const {
  gateIncomingShare,
  registerShareHandler,
  loadPendingShares,
  getPendingShare,
  shareIdOf,
  PENDING_SHARE_ADDED_EVENT,
  PENDING_SHARES_KEY,
} = await import("../src/app/lib/share-consent.ts");
const { isSenderAccountProven } = await import("../src/app/lib/task-invitations.ts");
const { handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");
const { getAttestedContactDevices } = await import("../src/app/lib/contact-device-rosters.ts");
const { attestedAccount } = await import("./harness/attested-roster.mjs");

let failed = 0;
let passed = 0;
function ok(cond, label) {
  if (cond) { passed++; console.log(`ok   ${label}`); }
  else { failed++; console.error(`FAIL ${label}`); }
}

// ── Fixed world ──────────────────────────────────────────────────────────────
// Me: M1. Contact A: real attested account with devices A1 + A2 (so A2 claiming
// A1 is PROVEN same account). Attacker E1: a plain contact without proof.
const kontoA = await attestedAccount();
const A1 = kontoA.main.deviceId, A2 = kontoA.second.deviceId;
// `attestedAccount` clears the store — set up my own world only now.
store.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "M1", displayName: "Me" }));
localStorage.setItem("aregoland_device_sync_known_devices", JSON.stringify(["M1"]));

console.log("── precondition: proven / unproven as the real code learns it ──");
ok(await handleIncomingDeviceRoster(A1, kontoA.msg), "account A: the attested roster arrives");
ok(getAttestedContactDevices(A1).length === 2, "account A: both devices are attested");
ok(isSenderAccountProven(A1, A1), "A1 over A1 (same device) is proven");
ok(isSenderAccountProven(A1, A2), "A1 over A2 (attested same account) is proven");
ok(!isSenderAccountProven(A1, "E1"), "A1 claimed over peer E1 is NOT proven");

// A handler for which the object "L1" is already known locally.
const KNOWN = new Set(["L1"]);
registerShareHandler("shopping_list", {
  apply: () => {},
  isKnown: (p) => KNOWN.has(p?.id),
});
registerShareHandler("poll", {
  apply: () => {},
  isKnown: () => false,
});

const resetPending = () => { localStorage.removeItem(PENDING_SHARES_KEY); events.length = 0; };
const notices = () => events.filter((e) => e?.type === PENDING_SHARE_ADDED_EVENT);

// ── 1. known shortcut only for a proven sender ──────────────────────────────
console.log("\n── 1. 'already known' shortcut needs a proven sender ──");
resetPending();
ok(gateIncomingShare({ kind: "shopping_list", objectId: "L1", fromDeviceId: A1, peerId: A1, title: "List", payload: { id: "L1", v: "a" } }) === "apply",
  "known payload, sender A1 over peer A1 (same device) -> apply");
ok(gateIncomingShare({ kind: "shopping_list", objectId: "L1", fromDeviceId: A1, peerId: A2, title: "List", payload: { id: "L1", v: "b" } }) === "apply",
  "known payload, A1 claimed over attested second device A2 -> apply");
ok(loadPendingShares().length === 0, "proven updates park nothing");

const unproven = gateIncomingShare({ kind: "shopping_list", objectId: "L1", fromDeviceId: A1, peerId: "E1", title: "List", payload: { id: "L1", v: "evil" } });
ok(unproven !== "apply", `known payload, A1 claimed over unproven peer E1 -> NOT apply (got ${unproven})`);
ok(unproven === "held", "unproven sender falls through to the gate and is parked for consent");
ok(getPendingShare(shareIdOf("shopping_list", "L1"))?.payload?.v === "evil", "the parked entry waits for 'Annehmen' instead of being applied");

resetPending();
ok(gateIncomingShare({ kind: "shopping_list", objectId: "L1", fromDeviceId: A1, peerId: null, title: "List", payload: { id: "L1" } }) !== "apply",
  "known payload without any transport peer -> NOT apply");

// ── 2. no foreign merge ──────────────────────────────────────────────────────
console.log("\n── 2. a foreign sender cannot replace a parked request ──");
resetPending();
const pid = shareIdOf("poll", "P1");
ok(gateIncomingShare({ kind: "poll", objectId: "P1", fromDeviceId: A1, peerId: A1, title: "Poll", payload: { q: "orig" } }) === "held",
  "A1 parks poll P1");
const foreign = gateIncomingShare({ kind: "poll", objectId: "P1", fromDeviceId: "E1", peerId: "E1", title: "Poll", payload: { q: "forged" } });
ok(foreign === "dropped", `E1 sends the same poll P1 -> dropped (got ${foreign})`);
ok(getPendingShare(pid)?.payload?.q === "orig", "parked P1 keeps A1's content");
ok(getPendingShare(pid)?.fromDeviceId === A1, "parked P1 keeps sender A1");
ok(gateIncomingShare({ kind: "poll", objectId: "P1", fromDeviceId: A1, peerId: A1, title: "Poll", payload: { q: "update" } }) === "held",
  "the SAME sender A1 may still supplement P1");
ok(getPendingShare(pid)?.payload?.q === "update", "A1's re-announce refreshes the content");
ok(loadPendingShares().length === 1, "still exactly one parked entry for P1");

// ── 3a. per-sender cap ───────────────────────────────────────────────────────
console.log("\n── 3a. at most 10 parked requests per sender ──");
resetPending();
let allHeld = true;
for (let i = 0; i < 10; i++) {
  const r = gateIncomingShare({ kind: "poll", objectId: `S${i}`, fromDeviceId: "E1", peerId: "E1", title: `p${i}`, payload: { n: i } });
  if (r !== "held") allHeld = false;
}
ok(allHeld, "10 requests from E1 are all parked");
const eleventh = gateIncomingShare({ kind: "poll", objectId: "S10", fromDeviceId: "E1", peerId: "E1", title: "p10", payload: { n: 10 } });
ok(eleventh === "dropped", `the 11th from E1 -> dropped (got ${eleventh})`);
ok(loadPendingShares().length === 10, "exactly 10 parked");
ok(!getPendingShare(shareIdOf("poll", "S10")), "the 11th is not parked");
ok(loadPendingShares().every((s, i) => s.objectId === `S${i}` && s.payload?.n === i), "the 10 parked are untouched");
ok(gateIncomingShare({ kind: "poll", objectId: "OTHER", fromDeviceId: A1, peerId: A1, title: "o", payload: {} }) === "held",
  "another sender is not hit by E1's cap");

// ── 3b. total cap ────────────────────────────────────────────────────────────
console.log("\n── 3b. at most 100 parked requests in total ──");
resetPending();
allHeld = true;
for (let s = 0; s < 10; s++) {
  for (let i = 0; i < 10; i++) {
    const r = gateIncomingShare({ kind: "poll", objectId: `T${s}-${i}`, fromDeviceId: `X${s}`, peerId: `X${s}`, title: "t", payload: { s, i } });
    if (r !== "held") allHeld = false;
  }
}
ok(allHeld, "100 requests from 10 senders are all parked");
ok(loadPendingShares().length === 100, "exactly 100 parked");
const over = gateIncomingShare({ kind: "poll", objectId: "T-new", fromDeviceId: "NEW", peerId: "NEW", title: "t", payload: {} });
ok(over === "dropped", `the 101st (fresh sender) -> dropped (got ${over})`);
ok(loadPendingShares().length === 100, "still exactly 100 parked");
ok(!getPendingShare(shareIdOf("poll", "T-new")), "the 101st is not parked");

// ── 3c. one notice per sender ────────────────────────────────────────────────
console.log("\n── 3c. one in-app notice per sender while something waits ──");
resetPending();
for (let i = 0; i < 5; i++) {
  gateIncomingShare({ kind: "poll", objectId: `N${i}`, fromDeviceId: "E1", peerId: "E1", title: "n", payload: {} });
}
ok(loadPendingShares().length === 5, "5 requests from E1 parked");
ok(notices().length === 1, `exactly one notice for E1 (got ${notices().length})`);
gateIncomingShare({ kind: "poll", objectId: "N-A", fromDeviceId: A1, peerId: A1, title: "n", payload: {} });
gateIncomingShare({ kind: "poll", objectId: "N-B", fromDeviceId: A1, peerId: A1, title: "n", payload: {} });
ok(notices().length === 2, `a second sender gets his own single notice (got ${notices().length})`);
ok(notices()[0]?.detail?.fromDeviceId === "E1" && notices()[1]?.detail?.fromDeviceId === A1, "notices carry the first record of each sender");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
