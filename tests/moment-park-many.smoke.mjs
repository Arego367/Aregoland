// Smoke 5309 — one post into a group writes the delivery queue ONCE.
//
// Since 4348c the queue of all lines is ONE stored text
// (`aregoland_delivery_queue`), and every waiting post rewrote it whole: one
// post into a group of 99 offline members was 99 whole rewrites (~70 ms per
// MiB lying there, ~35 s near a full store, on the main thread). Now the door
// hands the moment's wire every target at once (`parkMany`) and the queue is
// read once and written once (`addMomentPendingMany`).
//
// Held here:
//   [core] a post on 40 lines is ONE write of the queue, and every line holds it
//          as one by one would
//   [core] at a full store the lines that still fit wait and the rest is
//          refused (`false`), nothing that waited is pushed out — the answers
//          of the lines one by one
//   [core] a revoke on many lines always waits and clears what waited for its moment
//   [core] a room named twice goes line by line, nothing lost
//   [core] the door's face: a wire with `parkMany` gets ONE `parkMany` step with
//          every target before any send, and a refused line stands refused
//
// Runs as:  npx tsx tests/moment-park-many.smoke.mjs

let CAP = Infinity;
const store = new Map();
const writes = new Map();
const used = () => { let n = 0; for (const [k, v] of store) n += k.length + v.length; return n; };
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    const s = String(v);
    if (used() - (store.has(k) ? k.length + store.get(k).length : 0) + k.length + s.length > CAP) {
      const e = new Error("QuotaExceededError"); e.name = "QuotaExceededError"; throw e;
    }
    writes.set(k, (writes.get(k) ?? 0) + 1);
    store.set(k, s);
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;
const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
globalThis.indexedDB = makeIndexedDB().indexedDB;

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const M = await import("../src/app/lib/moments.ts");
const { deliveryAct } = await import("../src/app/lib/core/delivery-core.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const ME = "AL7Q2K9M4X8P3V6T1R5N0H2J8";
store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Ich" }));
const id = (i) => `AL${String(i).padStart(4, "0")}Q2K9M4X8P3V6T1R5N0H`;
const people = (n) => Array.from({ length: n }, (_, i) => ({ deviceId: id(i), name: `Mitglied Nummer ${i}` }));
const GROUP = "group-" + "e".repeat(24);
const room = (i) => `${ME}:${id(i)}`;
const KEY = "aregoland_delivery_queue";
const queued = () => JSON.parse(store.get(KEY) ?? "[]");
async function post(text) {
  const r = await M.addOwnMoment({ authorDeviceId: ME, authorName: "Ich", text, recipients: people(40), groupId: GROUP });
  return r.done;
}
const parks = (m, n, kind = "post") => Array.from({ length: n }, (_, r) => ({
  roomId: room(r),
  item: kind === "post" ? { kind, momentId: m.id, moment: m } : { kind, momentId: m.id, msg: { _t: "moment_revoke", momentId: m.id }, groupId: GROUP },
  ack: `ob-${kind}-${m.id}-${r}`,
}));
const waitingPosts = (r) => M.loadMomentPending(room(r)).filter((x) => x.kind === "post").map((x) => x.momentId);

// ── one write for a whole post ──────────────────────────────────────────────
const first = await post("Erster");
writes.clear();
const held = M.addMomentPendingMany(parks(first, 40));
ok(held.length === 40 && held.every((x) => x === true), "a post on 40 offline lines waits on every line");
ok(writes.get(KEY) === 1, `and the queue is written once, not once per line (${writes.get(KEY)} writes) [core]`);
ok([0, 17, 39].every((r) => waitingPosts(r).includes(first.id)), "every line hands the post out");
const second = await post("Zweiter");
writes.clear();
M.addMomentPendingMany(parks(second, 40));
ok(writes.get(KEY) === 1 && waitingPosts(5).length === 2, "a second post: one write again, and the first one still waits");

// ── the wall ────────────────────────────────────────────────────────────────
const before = queued().length;
const perLine = Math.ceil((store.get(KEY).length / before));
CAP = used() + perLine * 15;
const third = await post("Dritter");
CAP = used() + perLine * 15;
const atWall = M.addMomentPendingMany(parks(third, 40));
const fit = atWall.filter((x) => x).length;
const firstNo = atWall.indexOf(false);
ok(fit > 1 && fit < 40, `at a full store some lines still take the post (${fit} of 40), the rest is refused (false), not thrown [core]`);
ok(firstNo > 0 && atWall.slice(firstNo).every((x) => x === false), "the lines one by one: those before the wall wait, those after are refused");
ok(queued().length === before + fit, "nothing that waited is pushed out at the wall");
ok(waitingPosts(0).includes(third.id) && !waitingPosts(39).includes(third.id), "a refused line holds nothing of the post");
CAP = Infinity;

// ── a revoke always waits ───────────────────────────────────────────────────
writes.clear();
const revoked = M.addMomentPendingMany(parks(first, 40, "revoke"));
ok(revoked.every((x) => x === true) && writes.get(KEY) === 1, "a revoke on 40 lines waits on every line, one write");
ok(!waitingPosts(3).includes(first.id) && M.loadMomentPending(room(3)).some((x) => x.kind === "revoke" && x.momentId === first.id),
  "and clears what waited for its moment");

// ── a room twice ────────────────────────────────────────────────────────────
const fourth = await post("Vierter");
const twice = [...parks(fourth, 3), parks(fourth, 1)[0]];
ok(M.addMomentPendingMany(twice).every((x) => x === true) && waitingPosts(0).filter((p) => p === fourth.id).length === 1,
  "a room named twice goes line by line, the post waits once");

// ── the door's face ─────────────────────────────────────────────────────────
const targets = [0, 1, 2].map((i) => ({ deviceId: id(i), roomId: room(i), isMain: true, isAnchor: true }));
let r = deliveryAct({
  op: "doorStart", kind: "group-moment", targets, same: [], acknowledges: targets.map((t) => t.deviceId), receiptId: null, revoke: false,
  has: { ensure: true, park: true, unpark: true, awaitSpread: false, note: false, wake: false, mirror: false, parkMany: true }, now: Date.now(),
});
const door = r.door;
const seen = [];
for (let n = 0; n < 50 && r.step.do !== "finished"; n++) {
  const s = r.step;
  seen.push(s.do);
  let answer = null;
  if (s.do === "mint") answer = `ob-door-${n}`;
  else if (s.do === "parkMany") answer = s.targets.map((_, i) => i !== 1);
  else if (s.do === "send") answer = false;
  r = deliveryAct({ op: "doorNext", door, answer, now: Date.now() });
}
ok(!seen.includes("park") && seen.filter((d) => d === "parkMany").length === 1, "a wire with parkMany gets ONE parkMany step, no park [core]");
ok(seen.indexOf("parkMany") < seen.indexOf("send"), "the parks come before any send");
ok(JSON.stringify(r.outcome?.parkedDeviceIds) === JSON.stringify([id(0), id(2)]), "a line the wire refused stands refused in the outcome");

if (failed) { console.error(`\n${failed} rot`); process.exit(1); }
console.log("\nAlle Pruefungen gruen");
process.exit(0);
