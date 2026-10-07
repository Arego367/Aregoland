// 2943bn (audit D8) / 3006a — the account truth again, not only at boot
// (src/app/lib/child-account-sync.ts).
//
// A child that edits its storage to level 18 / `is_child:false` must not keep
// that state in an app that stays open for days. The owner-proven `/whoami` is
// asked again and its answer applied. What each check guards:
//   1) no device id → nothing asked at all
//   2) the server's level is noted (`serverAccountState`) AND the stored level
//      follows it DOWN (a locally raised 18 falls back to the server's 6)
//   3) the child state is restored WITHOUT any anchor on the device (a child
//      that deleted its anchors and set `is_child:false` escaped before)
//   4) the stored guardian LIST takes only anchored ids — a server's word makes
//      nobody a guardian (834)
//   5) server says „no child" → this path does not touch the stored identity
//      (losing the child state stays with auth_ok / child_unlinked)
//   6) absence and doubt change nothing (S10): network error, 500, odd answer
//   7) throttle: foreground calls at most once a minute, forced re-checks at
//      most every 5 s; two calls at once share ONE request
//   8) `localLooserThanServer`: no answer yet / local level higher / server
//      child but local not → looser; equal state → not looser
//   9) the watch: an `aregoland-fsk-updated` event with a looser local state
//      triggers a forced re-ask; an equal state does not
//
// Run:  npx tsx tests/child-account-sync-truth.smoke.mjs

import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// The server's answer, switchable per section.
let answer = null; // null → network error
let status = 200;
let fetchCount = 0;
let release = null; // when set, the fetch waits for it
globalThis.fetch = async (input) => {
  const url = typeof input === "string" ? input : input?.url ?? "";
  if (!String(url).includes("/whoami/")) return { ok: true, status: 200, json: async () => ({}) };
  fetchCount++;
  if (release) await release;
  if (answer === null) throw new Error("offline (test)");
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => answer, text: async () => JSON.stringify(answer) };
};

const ME = "aa11bb22cc33";
const G1 = "112233445566";
const STRANGER = "ffeeddccbbaa";

const { GUARDIAN_ANCHORS_KEY } = await import("../src/app/lib/guardian-anchors-read.ts");
const childLock = await import("../src/app/lib/child-lock.ts");
const { syncAccountFromServer, localLooserThanServer, resetAccountSyncThrottle } =
  await import("../src/app/lib/child-account-sync.ts");

let passed = 0;
let failed = 0;
let n = 0;
const ok = (label, cond) => {
  n++;
  if (cond) { passed++; console.log(`  ok ${n} - ${label}`); }
  else { failed++; console.log(`  FAIL ${n} - ${label}`); }
};

const identity = { deviceId: ME, displayName: "Kid" };
const setIdentity = (extra) => store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Kid", ...extra }));
const readIdentity = () => JSON.parse(store.get("aregoland_identity"));
const setFsk = (level) => store.set("aregoland_fsk", JSON.stringify({ level, verified: true, verifiedAt: new Date(0).toISOString(), method: "eudi" }));
const storedLevel = () => JSON.parse(store.get("aregoland_fsk") ?? "{}").level;
const fresh = () => {
  resetAccountSyncThrottle();
  childLock.resetServerAccountState();
  fetchCount = 0;
  status = 200;
  release = null;
};

console.log("── 1) no device id ──");
fresh();
answer = { fsk_stufe: 6, is_child: true, guardian_1: G1, guardian_2: null };
await syncAccountFromServer(null);
await syncAccountFromServer({ displayName: "x" });
ok("no identity / no deviceId → /whoami not asked", fetchCount === 0);

console.log("── 2–4) edited storage is taken back ──");
fresh();
store.set(GUARDIAN_ANCHORS_KEY, JSON.stringify([{ id: G1, updatedAt: new Date().toISOString() }]));
setIdentity({ is_child: false });
setFsk(18);
answer = { fsk_stufe: 6, is_child: true, guardian_1: G1, guardian_2: STRANGER };
await syncAccountFromServer(identity);
ok("whoami asked (level + slots)", fetchCount >= 1);
ok("server state noted: level 6", childLock.serverAccountState().level === 6);
ok("server state noted: child", childLock.serverAccountState().isChild === true);
ok("stored level 18 follows the server down to 6", storedLevel() === 6);
ok("stored is_child is true again", readIdentity().is_child === true);
ok("guardian list = only the anchored id", JSON.stringify(readIdentity().guardians) === JSON.stringify([G1]));
ok("the unanchored server id is NOT a guardian", !(readIdentity().guardians ?? []).includes(STRANGER));

fresh();
store.delete(GUARDIAN_ANCHORS_KEY);
setIdentity({ is_child: false, guardians: ["000000000001"] });
setFsk(6);
answer = { fsk_stufe: 6, is_child: true, guardian_1: G1, guardian_2: null };
await syncAccountFromServer(identity);
ok("no anchor at all → child flag still restored", readIdentity().is_child === true);
ok("no anchored id → stored guardian list untouched", JSON.stringify(readIdentity().guardians) === JSON.stringify(["000000000001"]));
ok("isChildAccount() true after the answer", childLock.isChildAccount() === true);

console.log("── 5) server says no child ──");
fresh();
setIdentity({ is_child: true, guardians: [G1] });
answer = { fsk_stufe: 18, is_child: false, guardian_1: null, guardian_2: null };
const before = store.get("aregoland_identity");
await syncAccountFromServer(identity);
ok("server isChild:false noted", childLock.serverAccountState().isChild === false);
ok("stored identity untouched by this path", store.get("aregoland_identity") === before);

console.log("── 6) doubt changes nothing ──");
for (const [label, a, s] of [
  ["network error", null, 200],
  ["server 500", { fsk_stufe: 6, is_child: true, guardian_1: G1 }, 500],
  ["odd answer (no fields)", { hello: 1 }, 200],
]) {
  fresh();
  setIdentity({ is_child: false });
  setFsk(18);
  answer = a;
  status = s;
  const id0 = store.get("aregoland_identity");
  await syncAccountFromServer(identity);
  ok(`${label}: level stays 18, identity unchanged, nothing noted`,
    storedLevel() === 18 && store.get("aregoland_identity") === id0
      && childLock.serverAccountState().level === null && childLock.serverAccountState().isChild === null);
}

console.log("── 7) throttle and shared request ──");
fresh();
setIdentity({ is_child: true });
setFsk(6);
answer = { fsk_stufe: 6, is_child: true, guardian_1: null, guardian_2: null };
await syncAccountFromServer(identity);
const afterFirst = fetchCount;
await syncAccountFromServer(identity);
ok("second foreground call inside 60 s asks nothing", fetchCount === afterFirst);
await syncAccountFromServer(identity, { force: true });
ok("forced call inside 5 s asks nothing", fetchCount === afterFirst);
resetAccountSyncThrottle();
fetchCount = 0;
let open;
release = new Promise((r) => { open = r; });
const p1 = syncAccountFromServer(identity);
const p2 = syncAccountFromServer(identity, { force: true });
ok("two calls at once share one promise", p1 === p2);
open();
await p1;
release = null;
ok("…and one whoami round (2 fetches: level + slots)", fetchCount === 2);

console.log("── 8) localLooserThanServer ──");
childLock.resetServerAccountState();
setIdentity({ is_child: true });
setFsk(6);
ok("no server answer yet → looser", localLooserThanServer() === true);
childLock.noteServerAccountState({ level: 6, isChild: true });
ok("equal state → not looser", localLooserThanServer() === false);
setFsk(16);
ok("local 16 above server 6 → looser", localLooserThanServer() === true);
setFsk(6);
setIdentity({ is_child: false });
ok("server child, local not → looser", localLooserThanServer() === true);

console.log("── 9) the watch ──");
fresh();
childLock.noteServerAccountState({ level: 6, isChild: true });
setIdentity({ is_child: true });
setFsk(6);
answer = { fsk_stufe: 6, is_child: true, guardian_1: null, guardian_2: null };
globalThis.dispatchEvent(new CustomEvent("aregoland-fsk-updated"));
await new Promise((r) => setTimeout(r, 20));
ok("equal state + fsk event → nothing asked", fetchCount === 0);
setFsk(18);
globalThis.dispatchEvent(new CustomEvent("aregoland-fsk-updated"));
await new Promise((r) => setTimeout(r, 50));
ok("looser state + fsk event → whoami asked again", fetchCount >= 1);
ok("…and the level is taken back to 6", storedLevel() === 6);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
