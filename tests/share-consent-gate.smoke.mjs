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
//  4. (3212j) Group areas from a member of that group go straight in: proven
//     sender + member in THIS device's `aregoland_group_members` -> "apply".
//     A non-member, an unproven sender, a share between people (shopping list),
//     a recorded decline and a locked child keep their old answer. A group area
//     parked before is taken over by `reconcilePendingShares` once its sender
//     is a member, without a notice.
//  5. (4175, was 4113) A calendar invitation from a fellow member of any of my
//     groups asks „Annehmen" like any other (adults and 12–17 alike); decline
//     and locked child keep their answer; reconcile files no parked one; the
//     own guardian's invitation goes straight in for a locked child.
//  6. (5156) „Annehmen" while the cards module still loads: the handler's
//     `apply` throws `CoreNotReady` -> `not-ready`, the question stays (the
//     dialog waits for the module and takes it then); once it stands the same
//     tap takes it; a real throw is `failed`, a question gone is `gone`.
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
  declinePendingShare,
  reconcilePendingShares,
  acceptPendingShare,
  acceptPendingShareResult,
  groupMemberShareAnswer,
} = await import("../src/app/lib/share-consent.ts");
const { CoreNotReady } = await import("../src/app/lib/core/app-core.ts");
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
const applied = [];
registerShareHandler("poll", {
  apply: (p) => { applied.push(p); },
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

// ── 4. group areas from a member go straight in (3212j) ─────────────────────
console.log("\n── 4. group areas from a group member need no consent (3212j) ──");
const MEMBERS = "aregoland_group_members";
const setMembers = (map) => localStorage.setItem(MEMBERS, JSON.stringify(map));
const pollIn = (objectId, from, peer, groupId) =>
  gateIncomingShare({ kind: "poll", objectId, fromDeviceId: from, peerId: peer, title: "q", payload: { poll: { id: objectId, groupId }, senderDeviceId: from } });
resetPending();
setMembers({ G1: [{ deviceId: "M1", role: "owner" }, { deviceId: A1, role: "member" }] });
ok(pollIn("G1-a", A1, A1, "G1") === "apply", "poll in G1 from member A1 over A1 -> apply");
ok(pollIn("G1-b", A2, A2, "G1") === "apply", "poll in G1 from A2, proven same account as member A1 -> apply");
ok(pollIn("G1-c", "E1", "E1", "G1") === "held", "poll in G1 from non-member E1 -> held as before");
ok(pollIn("G1-d", A1, "E1", "G1") === "held", "member id A1 claimed over unproven peer E1 -> held as before");
ok(pollIn("G2-a", A1, A1, "G2") === "held", "poll in G2, where A1 is no member here -> held as before");
ok(gateIncomingShare({ kind: "shopping_list", objectId: "L2", fromDeviceId: A1, peerId: A1, title: "List", payload: { id: "L2" } }) === "held",
  "shopping list (a share between people) from a group member -> still held");
ok(gateIncomingShare({ kind: "pinboard", objectId: "G1", fromDeviceId: A1, peerId: A1, title: "", payload: { items: [{ entry: { id: "e1", groupId: "G1" }, peerId: A1 }] } }) === "apply",
  "pinboard of G1 from member A1 -> apply (payload shape of the pinboard handler)");
resetPending();
ok(pollIn("G1-x", "E1", "E1", "G1") === "held", "E1 parks poll G1-x");
declinePendingShare(shareIdOf("poll", "G1-x"));
ok(pollIn("G1-x", A1, A1, "G1") === "dropped", "a declined poll stays declined, also from a member");
const ident = localStorage.getItem("aregoland_identity");
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "M1", displayName: "Me", is_child: true }));
ok(pollIn("G1-k", A1, A1, "G1") === "dropped", "locked child (level 0): poll from a member, not its guardian -> dropped as before");
localStorage.setItem("aregoland_identity", ident);
resetPending();
setMembers({ G1: [{ deviceId: "M1", role: "owner" }] });
ok(pollIn("G1-r", A1, A1, "G1") === "held", "A1 not yet a member -> poll G1-r parked");
ok(pollIn("G1-s", "E1", "E1", "G1") === "held", "E1 (never a member) parks poll G1-s");
setMembers({ G1: [{ deviceId: "M1", role: "owner" }, { deviceId: A1, role: "member" }] });
applied.length = 0;
events.length = 0;
reconcilePendingShares();
ok(applied.length === 1 && applied[0]?.poll?.id === "G1-r", "reconcile applies A1's parked poll once A1 is a member");
ok(!getPendingShare(shareIdOf("poll", "G1-r")), "its question is gone");
ok(!!getPendingShare(shareIdOf("poll", "G1-s")), "E1's question stays");
ok(notices().length === 0, "reconcile shows no notice");
localStorage.removeItem(MEMBERS);

// ── 5. calendar invitations from a fellow group member ask (4175) ───────────
console.log("\n── 5. a Termin invitation from a fellow group member asks first (4175) ──");
const META = "aregoland_group_meta";
const setMeta = (map) => localStorage.setItem(META, JSON.stringify(map));
const calApplied = [];
registerShareHandler("calendar", {
  apply: (p) => { calApplied.push(p); },
  isKnown: () => false,
});
const calIn = (eventId, from, peer) =>
  gateIncomingShare({ kind: "calendar", objectId: eventId, fromDeviceId: from, peerId: peer, title: "T", payload: { invite: { eventId, organizerDeviceId: from } } });
resetPending();
setMeta({ G1: { id: "G1", name: "Gruppe", createdAt: "2026-10-30T00:00:00.000Z" } });
setMembers({ G1: [{ deviceId: "M1", role: "owner" }, { deviceId: A1, role: "member" }] });
ok(calIn("C1", A1, A1) === "held", "invitation from member A1 of my group G1 -> held, asks first");
ok(calIn("C2", A2, A2) === "held", "invitation from A2, proven same account as member A1 -> held");
ok(calIn("C3", "E1", "E1") === "held", "invitation from E1, in none of my groups -> held as before");
ok(calApplied.length === 0, "nothing of it went into the calendar");
ok(!!getPendingShare(shareIdOf("calendar", "C1")), "A1's invitation stands as a question");
calApplied.length = 0;
reconcilePendingShares();
ok(calApplied.length === 0 && !!getPendingShare(shareIdOf("calendar", "C1")), "reconcile files no member's invitation, the question stays");
ok(acceptPendingShare(shareIdOf("calendar", "C1")) && calApplied.length === 1 && calApplied[0]?.invite?.eventId === "C1", "„Annehmen“ files A1's invitation");
declinePendingShare(shareIdOf("calendar", "C3"));
setMembers({ G1: [{ deviceId: "M1", role: "owner" }, { deviceId: A1, role: "member" }, { deviceId: "E1", role: "member" }] });
ok(calIn("C3", "E1", "E1") === "dropped", "a declined invitation stays declined, also from a member");
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "M1", displayName: "Me", is_child: true }));
ok(calIn("C6", A1, A1) === "dropped", "locked child (level 0): invitation from a member, not its guardian -> dropped, never asked");
localStorage.setItem("aregoland_identity", ident);
ok(groupMemberShareAnswer("calendar", true) === "ask", "the rule: a member's Termin asks");
ok(groupMemberShareAnswer("pinboard", true) === "apply", "…a member's group area goes in (3212j)");
ok(groupMemberShareAnswer("pinboard", false) === "ask", "…a non-member's group area asks");
localStorage.removeItem(MEMBERS);
localStorage.removeItem(META);

// ── 6. „Annehmen" before the cards module stands (5156) ─────────────────────
console.log("\n── 6. „Annehmen“ before the cards module stands is no silent nothing (5156) ──");
let cardsUp = false;
let cardsApplied = 0;
registerShareHandler("calendar", {
  apply: () => { if (!cardsUp) throw new CoreNotReady(5); cardsApplied++; },
  isKnown: () => false,
});
resetPending();
ok(calIn("N1", "E1", "E1") === "held", "invitation N1 from E1 -> held");
const n1 = shareIdOf("calendar", "N1");
ok(acceptPendingShareResult(n1) === "not-ready", "cards module still loading -> „not-ready“, not a silent false");
ok(!!getPendingShare(n1) && cardsApplied === 0, "…the question stays, nothing half-taken");
cardsUp = true;
ok(acceptPendingShareResult(n1) === "accepted" && cardsApplied === 1, "once the module stands the same tap takes it");
ok(!getPendingShare(n1), "…and the question is gone");
ok(acceptPendingShareResult(n1) === "gone", "a second tap on a taken question -> „gone“");
registerShareHandler("calendar", { apply: () => { throw new Error("broken"); }, isKnown: () => false });
ok(calIn("N2", "E1", "E1") === "held", "invitation N2 from E1 -> held");
ok(acceptPendingShareResult(shareIdOf("calendar", "N2")) === "failed" && !!getPendingShare(shareIdOf("calendar", "N2")), "a real failure -> „failed“, the question stays");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
